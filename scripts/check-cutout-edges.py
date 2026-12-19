#!/usr/bin/env python3
"""
Edge-fringe, edge-padding, and background-ghosting quality checker for
transparent RGBA theme cutouts (W08k-3 / W08k-4).

Checks:
1. Semi-transparent alpha boundary (0.06 <= alpha <= 0.90) against local solid interior
   foreground color and optional removed background color (--bg-fringe R,G,B).
2. Edge padding (--check-edge-padding): verifies transparent pixels (alpha == 0) in a
   4px band outside the alpha boundary are NOT black (0,0,0), preventing dark mipmap halos.
3. Background outer-band ghosting (--bg <bg.webp> [--rect x,y,w,h]): inspects a 14px
   outer band in the inpainted background just outside the cutout's alpha edge for
   leftover high-frequency ink lines / ghost strokes.

Build/dev-time verification tool only; never packaged into the desktop app.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter


def parse_rgb(raw: str) -> np.ndarray:
    parts = [float(p.strip()) for p in raw.split(",")]
    if len(parts) != 3:
        raise ValueError(f"Expected R,G,B triple, got: {raw}")
    return np.array(parts, dtype=np.float32)


def parse_rect(raw: str) -> tuple[int, int, int, int]:
    parts = [int(round(float(p.strip()))) for p in raw.split(",")]
    if len(parts) != 4:
        raise ValueError(f"Expected x,y,w,h rect, got: {raw}")
    return parts[0], parts[1], parts[2], parts[3]


def local_interior_rgb(rgb: np.ndarray, solid_mask: np.ndarray, radius: int = 24) -> np.ndarray:
    """Computes nearest-neighborhood average RGB from solid interior pixels (alpha >= 0.95),
    falling back to global solid median RGB for thin stems protruding far from the solid core."""
    w = solid_mask.astype(np.float32)
    h, width = w.shape
    fallback = (
        np.median(rgb[solid_mask], axis=0)
        if solid_mask.any()
        else np.array([100.0, 100.0, 100.0], dtype=np.float32)
    )
    hw, hh = max(1, width // 2), max(1, h // 2)
    w_small = (
        np.asarray(
            Image.fromarray(np.clip(w * 255.0, 0, 255).astype(np.uint8), mode="L")
            .resize((hw, hh), Image.Resampling.BOX)
            .filter(ImageFilter.GaussianBlur(radius=radius)),
            dtype=np.float32,
        )
        / 255.0
    )
    out_small = np.zeros((hh, hw, 3), dtype=np.float32)
    for c in range(3):
        ch = rgb[..., c] * w
        ch_small = np.asarray(
            Image.fromarray(np.clip(ch, 0, 255).astype(np.uint8), mode="L")
            .resize((hw, hh), Image.Resampling.BOX)
            .filter(ImageFilter.GaussianBlur(radius=radius)),
            dtype=np.float32,
        )
        out_small[..., c] = np.where(
            w_small > 0.015,
            np.clip(ch_small / np.maximum(w_small, 1e-4), 0.0, 255.0),
            fallback[c],
        )
    return np.asarray(
        Image.fromarray(np.clip(out_small, 0, 255).astype(np.uint8), mode="RGB").resize(
            (width, h), Image.Resampling.BILINEAR
        ),
        dtype=np.float32,
    )


def save_three_bg_previews(
    rgba: np.ndarray,
    out_dir: Path,
    stem: str,
    dark_bg_rgb: np.ndarray,
) -> list[str]:
    out_dir.mkdir(parents=True, exist_ok=True)
    rgb = rgba[..., :3].astype(np.float32)
    a = rgba[..., 3:4].astype(np.float32) / 255.0
    bgs = {
        "magenta": np.array([255.0, 0.0, 255.0], dtype=np.float32),
        "black": np.array([0.0, 0.0, 0.0], dtype=np.float32),
        "theme_dark": dark_bg_rgb,
    }
    saved: list[str] = []
    for name, bg in bgs.items():
        comp = np.clip(rgb * a + bg * (1.0 - a), 0, 255).astype(np.uint8)
        dest = out_dir / f"{stem}_on_{name}.png"
        Image.fromarray(comp, mode="RGB").save(dest)
        saved.append(str(dest))
    return saved


def check_edge_padding(rgb: np.ndarray, alpha: np.ndarray, max_black_ratio: float = 0.05) -> dict:
    """Checks a 4px transparent band right outside alpha > 0 for unpadded black pixels."""
    opaque_or_edge = alpha > 0.02
    mask_img = Image.fromarray((opaque_or_edge * 255).astype(np.uint8), mode="L")
    dilated = np.asarray(mask_img.filter(ImageFilter.MaxFilter(9)), dtype=np.uint8) > 128
    outer_trans = dilated & (alpha <= 0.005)
    count = int(outer_trans.sum())
    if count == 0:
        return {"outerTransparentPixels": 0, "blackRatio": 0.0, "passed": True}
    outer_rgb = rgb[outer_trans]
    lum = 0.299 * outer_rgb[:, 0] + 0.587 * outer_rgb[:, 1] + 0.114 * outer_rgb[:, 2]
    black_ratio = float((lum < 6.0).mean())
    return {
        "outerTransparentPixels": count,
        "blackRatio": round(black_ratio, 4),
        "maxBlackRatio": max_black_ratio,
        "passed": black_ratio <= max_black_ratio,
    }


def check_bg_ghosting(
    bg_path: Path,
    alpha: np.ndarray,
    rect: tuple[int, int, int, int] | None,
    band_px: int = 14,
    grad_threshold: float = 34.0,
    max_ghost_ratio: float = 0.04,
) -> dict:
    """Inspects an outer band in bg_path right outside the cutout's alpha boundary for
    high-frequency leftover ink lines / ghost strokes."""
    bg_im = Image.open(bg_path).convert("RGB")
    bw, bh = bg_im.size
    ch, cw = alpha.shape

    if rect is not None:
        rx, ry, rw, rh = rect
        # Align cutout alpha to rect inside bg_im
        a_im = Image.fromarray(np.clip(alpha * 255.0, 0, 255).astype(np.uint8), mode="L")
        if (cw, ch) != (rw, rh):
            a_im = a_im.resize((rw, rh), Image.Resampling.BILINEAR)
        full_a = np.zeros((bh, bw), dtype=np.uint8)
        x0, y0 = max(0, rx), max(0, ry)
        x1, y1 = min(bw, rx + rw), min(bh, ry + rh)
        full_a[y0:y1, x0:x1] = np.asarray(a_im, dtype=np.uint8)[
            y0 - ry : y1 - ry, x0 - rx : x1 - rx
        ]
    else:
        a_im = Image.fromarray(np.clip(alpha * 255.0, 0, 255).astype(np.uint8), mode="L")
        if (cw, ch) != (bw, bh):
            a_im = a_im.resize((bw, bh), Image.Resampling.BILINEAR)
        full_a = np.asarray(a_im, dtype=np.uint8)

    fg_bin = full_a > 12
    fg_img = Image.fromarray((fg_bin * 255).astype(np.uint8), mode="L")
    # Dilate outward by ~band_px (skip 2px right on boundary to avoid partial overlap)
    inner_skip = np.asarray(fg_img.filter(ImageFilter.MaxFilter(5)), dtype=np.uint8) > 128
    outer_img = fg_img
    steps = max(1, band_px // 4)
    for _ in range(steps):
        outer_img = outer_img.filter(ImageFilter.MaxFilter(9))
    outer_band = (np.asarray(outer_img, dtype=np.uint8) > 128) & (~inner_skip)

    band_count = int(outer_band.sum())
    if band_count == 0:
        return {"bandPixels": 0, "highFreqRatio": 0.0, "p95Gradient": 0.0, "passed": True}

    bg_arr = np.asarray(bg_im, dtype=np.float32)
    lum = 0.299 * bg_arr[..., 0] + 0.587 * bg_arr[..., 1] + 0.114 * bg_arr[..., 2]
    # Sobel gradient magnitude detects sharp dark ink strokes vs smooth watercolor wash
    gx = (
        -np.roll(np.roll(lum, 1, 0), 1, 1)
        + np.roll(np.roll(lum, 1, 0), -1, 1)
        - 2.0 * np.roll(lum, 1, 1)
        + 2.0 * np.roll(lum, -1, 1)
        - np.roll(np.roll(lum, -1, 0), 1, 1)
        + np.roll(np.roll(lum, -1, 0), -1, 1)
    ) / 4.0
    gy = (
        -np.roll(np.roll(lum, 1, 0), 1, 1)
        - 2.0 * np.roll(lum, 1, 0)
        - np.roll(np.roll(lum, 1, 0), -1, 1)
        + np.roll(np.roll(lum, -1, 0), 1, 1)
        + 2.0 * np.roll(lum, -1, 0)
        + np.roll(np.roll(lum, -1, 0), -1, 1)
    ) / 4.0
    grad = np.hypot(gx, gy)
    # Exclude 2px border of the full image to avoid wrap-around artifacts
    outer_band[:2, :] = False
    outer_band[-2:, :] = False
    outer_band[:, :2] = False
    outer_band[:, -2:] = False

    band_grads = grad[outer_band]
    hf_ratio = float((band_grads > grad_threshold).mean()) if band_grads.size else 0.0
    p95_grad = float(np.percentile(band_grads, 95)) if band_grads.size else 0.0
    return {
        "bandPixels": int(band_grads.size),
        "highFreqRatio": round(hf_ratio, 4),
        "p95Gradient": round(p95_grad, 2),
        "gradThreshold": grad_threshold,
        "maxGhostRatio": max_ghost_ratio,
        "passed": hf_ratio <= max_ghost_ratio,
    }


def check_cutout(
    path: Path,
    max_mean_delta: float,
    max_fringe_ratio: float,
    delta_threshold: float,
    bg_fringe: np.ndarray | None,
    dark_bg: np.ndarray,
    preview_out: Path | None,
    do_edge_padding: bool,
    bg_path: Path | None,
    rect: tuple[int, int, int, int] | None,
    max_ghost_ratio: float,
) -> dict:
    im = Image.open(path).convert("RGBA")
    rgba = np.asarray(im, dtype=np.uint8)
    rgb = rgba[..., :3].astype(np.float32)
    alpha = rgba[..., 3].astype(np.float32) / 255.0

    edge_mask = (alpha >= 0.06) & (alpha <= 0.90)
    solid_mask = alpha >= 0.95
    edge_count = int(edge_mask.sum())

    if edge_count == 0:
        mean_delta = 0.0
        p95_delta = 0.0
        mean_fringe_delta = 0.0
        fringe_ratio = 0.0
        edge_passed = True
    else:
        interior = local_interior_rgb(rgb, solid_mask, radius=24)
        edge_rgb = rgb[edge_mask]
        edge_int = interior[edge_mask]
        delta_int = np.linalg.norm(edge_rgb - edge_int, axis=1)
        mean_delta = float(delta_int.mean())
        p95_delta = float(np.percentile(delta_int, 95))

        if bg_fringe is not None:
            dist_bg = np.linalg.norm(edge_rgb - bg_fringe[None, :], axis=1)
            contaminated = (delta_int > delta_threshold) & (dist_bg < delta_int * 0.90)
            mean_fringe_delta = float(delta_int[contaminated].mean()) if contaminated.any() else 0.0
            fringe_ratio = float(contaminated.mean())
            edge_passed = fringe_ratio <= max_fringe_ratio
        else:
            contaminated = delta_int > delta_threshold
            mean_fringe_delta = mean_delta
            fringe_ratio = float(contaminated.mean())
            edge_passed = (mean_delta <= max_mean_delta) and (fringe_ratio <= max_fringe_ratio)

    padding_res = check_edge_padding(rgb, alpha) if do_edge_padding else None
    ghost_res = (
        check_bg_ghosting(bg_path, alpha, rect, max_ghost_ratio=max_ghost_ratio)
        if bg_path is not None
        else None
    )
    previews = save_three_bg_previews(rgba, preview_out, path.stem, dark_bg) if preview_out else []

    passed = (
        edge_passed
        and (padding_res["passed"] if padding_res is not None else True)
        and (ghost_res["passed"] if ghost_res is not None else True)
    )

    result: dict = {
        "file": path.name,
        "size": list(im.size),
        "edgePixels": edge_count,
        "meanInteriorDelta": round(mean_delta, 2),
        "p95InteriorDelta": round(p95_delta, 2),
        "meanContaminatedDelta": round(mean_fringe_delta, 2),
        "fringeRatio": round(fringe_ratio, 4),
        "thresholds": {
            "maxMeanDelta": max_mean_delta,
            "maxFringeRatio": max_fringe_ratio,
            "deltaThreshold": delta_threshold,
        },
        "passed": passed,
        "previews": previews,
    }
    if padding_res is not None:
        result["edgePadding"] = padding_res
    if ghost_res is not None:
        result["bgGhosting"] = ghost_res
    return result


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Check transparent cutout edges for fringes, mipmap edge padding, and bg ghosting."
    )
    parser.add_argument("files", nargs="+", type=Path, help="RGBA image files to inspect")
    parser.add_argument("--max-mean-delta", type=float, default=42.0)
    parser.add_argument("--max-fringe-ratio", type=float, default=0.05)
    parser.add_argument("--delta-threshold", type=float, default=65.0)
    parser.add_argument("--bg-fringe", type=str, default=None, help="Removed bg color R,G,B")
    parser.add_argument(
        "--dark-bg",
        type=str,
        default="42,57,80",
        help="Darkest theme mood color R,G,B for 3-bg preview",
    )
    parser.add_argument("--preview-out", type=Path, default=None)
    parser.add_argument(
        "--check-edge-padding",
        action="store_true",
        help="Verify transparent pixels adjacent to alpha edge are edge-padded (not black)",
    )
    parser.add_argument("--bg", type=Path, default=None, help="Inpainted background plate for outer-band ghosting check")
    parser.add_argument("--rect", type=str, default=None, help="Cutout rect x,y,w,h in bg pixel coordinates")
    parser.add_argument("--max-ghost-ratio", type=float, default=0.04)
    args = parser.parse_args()

    bg_fringe = parse_rgb(args.bg_fringe) if args.bg_fringe else None
    dark_bg = parse_rgb(args.dark_bg)
    rect = parse_rect(args.rect) if args.rect else None

    results = []
    all_passed = True
    for file_path in args.files:
        res = check_cutout(
            file_path,
            max_mean_delta=args.max_mean_delta,
            max_fringe_ratio=args.max_fringe_ratio,
            delta_threshold=args.delta_threshold,
            bg_fringe=bg_fringe,
            dark_bg=dark_bg,
            preview_out=args.preview_out,
            do_edge_padding=args.check_edge_padding,
            bg_path=args.bg,
            rect=rect,
            max_ghost_ratio=args.max_ghost_ratio,
        )
        results.append(res)
        if not res["passed"]:
            all_passed = False

    print(json.dumps(results, indent=2))
    return 0 if all_passed else 1


if __name__ == "__main__":
    sys.exit(main())
