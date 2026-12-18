#!/usr/bin/env python3
"""
Edge-fringe quality checker for transparent RGBA theme cutouts (W08k-3).

Measures semi-transparent boundary pixels (0.06 <= alpha <= 0.90) against:
1. Local solid interior foreground color (detects un-decontaminated sky/halo fringes).
2. Optional known original background color (--bg-fringe R,G,B, e.g. pale beige sky).

Optionally renders a 3-background visual verification strip (magenta #FF00FF,
pure black #000000, crash cloud blue-grey #2A3950) for 100% zoom inspection.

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


def local_interior_rgb(rgb: np.ndarray, solid_mask: np.ndarray, radius: int = 24) -> np.ndarray:
    """Computes nearest-neighborhood average RGB from solid interior pixels (alpha >= 0.95),
    falling back to global solid median RGB for thin stems protruding far from the solid core."""
    w = solid_mask.astype(np.float32)
    h, width = w.shape
    fallback = np.median(rgb[solid_mask], axis=0) if solid_mask.any() else np.array([100.0, 100.0, 100.0], dtype=np.float32)
    # Downscale 2x for wide-reach neighborhood averaging on thin protruding grass stems
    hw, hh = max(1, width // 2), max(1, h // 2)
    w_small = np.asarray(
        Image.fromarray(np.clip(w * 255.0, 0, 255).astype(np.uint8), mode="L")
        .resize((hw, hh), Image.Resampling.BOX)
        .filter(ImageFilter.GaussianBlur(radius=radius)),
        dtype=np.float32,
    ) / 255.0
    out_small = np.zeros((hh, hw, 3), dtype=np.float32)
    for c in range(3):
        ch = rgb[..., c] * w
        ch_small = np.asarray(
            Image.fromarray(np.clip(ch, 0, 255).astype(np.uint8), mode="L")
            .resize((hw, hh), Image.Resampling.BOX)
            .filter(ImageFilter.GaussianBlur(radius=radius)),
            dtype=np.float32,
        )
        out_small[..., c] = np.where(w_small > 0.015, np.clip(ch_small / np.maximum(w_small, 1e-4), 0.0, 255.0), fallback[c])
    out = np.asarray(
        Image.fromarray(np.clip(out_small, 0, 255).astype(np.uint8), mode="RGB").resize((width, h), Image.Resampling.BILINEAR),
        dtype=np.float32,
    )
    return out


def save_three_bg_previews(rgba: np.ndarray, out_dir: Path, stem: str) -> list[str]:
    out_dir.mkdir(parents=True, exist_ok=True)
    rgb = rgba[..., :3].astype(np.float32)
    a = rgba[..., 3:4].astype(np.float32) / 255.0
    bgs = {
        "magenta": np.array([255.0, 0.0, 255.0], dtype=np.float32),
        "black": np.array([0.0, 0.0, 0.0], dtype=np.float32),
        "crash_blue": np.array([42.0, 57.0, 80.0], dtype=np.float32),
    }
    saved: list[str] = []
    for name, bg in bgs.items():
        comp = np.clip(rgb * a + bg * (1.0 - a), 0, 255).astype(np.uint8)
        dest = out_dir / f"{stem}_on_{name}.png"
        Image.fromarray(comp, mode="RGB").save(dest)
        saved.append(str(dest))
    return saved


def check_cutout(
    path: Path,
    max_mean_delta: float,
    max_fringe_ratio: float,
    delta_threshold: float,
    bg_fringe: np.ndarray | None,
    preview_out: Path | None,
) -> dict:
    im = Image.open(path).convert("RGBA")
    rgba = np.asarray(im, dtype=np.uint8)
    rgb = rgba[..., :3].astype(np.float32)
    alpha = rgba[..., 3].astype(np.float32) / 255.0

    edge_mask = (alpha >= 0.06) & (alpha <= 0.90)
    solid_mask = alpha >= 0.95
    edge_count = int(edge_mask.sum())
    if edge_count == 0:
        return {
            "file": path.name,
            "size": list(im.size),
            "edgePixels": 0,
            "meanInteriorDelta": 0.0,
            "p95InteriorDelta": 0.0,
            "fringeRatio": 0.0,
            "passed": True,
        }

    interior = local_interior_rgb(rgb, solid_mask, radius=9)
    # Distance from each semi-transparent edge pixel's RGB to its local solid interior color
    edge_rgb = rgb[edge_mask]
    edge_int = interior[edge_mask]
    delta_int = np.linalg.norm(edge_rgb - edge_int, axis=1)

    mean_delta = float(delta_int.mean())
    p95_delta = float(np.percentile(delta_int, 95))

    # Detect pixels contaminated by background fringe:
    # - When --bg-fringe is provided, a pixel is contaminated if it is closer to bg_fringe
    #   than to its local solid interior foreground AND differs significantly from interior.
    #   (Legitimate dark watercolor ink outlines are far from pale bg_fringe, so never false-flagged.)
    # - Without --bg-fringe, flag any edge pixel whose RGB differs from interior by > delta_threshold.
    if bg_fringe is not None:
        dist_bg = np.linalg.norm(edge_rgb - bg_fringe[None, :], axis=1)
        contaminated = (delta_int > delta_threshold) & (dist_bg < delta_int * 0.90)
        mean_fringe_delta = float(delta_int[contaminated].mean()) if contaminated.any() else 0.0
        fringe_ratio = float(contaminated.mean())
        passed = fringe_ratio <= max_fringe_ratio
    else:
        contaminated = delta_int > delta_threshold
        mean_fringe_delta = mean_delta
        fringe_ratio = float(contaminated.mean())
        passed = (mean_delta <= max_mean_delta) and (fringe_ratio <= max_fringe_ratio)

    previews = save_three_bg_previews(rgba, preview_out, path.stem) if preview_out else []

    return {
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


def main() -> int:
    parser = argparse.ArgumentParser(description="Check transparent cutout edges for background color fringes.")
    parser.add_argument("files", nargs="+", type=Path, help="RGBA image files to inspect")
    parser.add_argument("--max-mean-delta", type=float, default=42.0, help="Max allowed mean RGB delta at alpha edge")
    parser.add_argument("--max-fringe-ratio", type=float, default=0.05, help="Max allowed contaminated edge pixel ratio")
    parser.add_argument("--delta-threshold", type=float, default=65.0, help="Per-pixel RGB delta threshold")
    parser.add_argument("--bg-fringe", type=str, default=None, help="Known removed background color as R,G,B (e.g. 225,210,180)")
    parser.add_argument("--preview-out", type=Path, default=None, help="Optional directory to save 3-background previews")
    args = parser.parse_args()

    bg_fringe = parse_rgb(args.bg_fringe) if args.bg_fringe else None
    results = []
    all_passed = True
    for file_path in args.files:
        res = check_cutout(
            file_path,
            max_mean_delta=args.max_mean_delta,
            max_fringe_ratio=args.max_fringe_ratio,
            delta_threshold=args.delta_threshold,
            bg_fringe=bg_fringe,
            preview_out=args.preview_out,
        )
        results.append(res)
        if not res["passed"]:
            all_passed = False

    print(json.dumps(results, indent=2))
    return 0 if all_passed else 1


if __name__ == "__main__":
    sys.exit(main())
