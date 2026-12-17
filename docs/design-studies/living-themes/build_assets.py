"""Builds the plates and masks of glow-pond, traveller and dusk-field.

Run from the repository root: python docs/design-studies/living-themes/build_assets.py
Needs numpy and Pillow. Coordinates below are in a 1600x900 view of each picture.

Painted fireflies, petals and flecks are removed, because the themes draw live
ones. Rough hand-drawn areas are snapped to the edges in the picture with a
guided filter. Mask channels are documented in each theme's plate.ts.
"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ART = Path("docs/design-studies/wallpaper-art")
OUT = Path("themes")
W, H = 1600, 900
SIZE = (2560, 1440)
MASK = (1280, 720)


def load(path):
    return np.asarray(Image.open(ART / path).convert("RGB").resize((W, H), Image.LANCZOS), np.float32) / 255


def blur(a, r):
    if a.ndim == 3:
        return np.dstack([blur(a[..., i], r) for i in range(a.shape[2])])
    pad = int(r * 3) + 1
    im = Image.fromarray(np.pad(a.astype(np.float32), pad, mode="edge"), "F")
    # Pillow blurs no float images, so do a separable box blur three times.
    x = np.asarray(im, np.float64)
    n = max(1, int(round(r)))
    for _ in range(3):
        for axis in (0, 1):
            c = np.cumsum(np.insert(x, 0, 0, axis=axis), axis=axis)
            k = 2 * n + 1
            s = (np.take(c, range(k, c.shape[axis]), axis) - np.take(c, range(0, c.shape[axis] - k), axis)) / k
            width = [(0, 0), (0, 0)]
            width[axis] = (n, n)
            x = np.pad(s, width, mode="edge")
    return x[pad:-pad, pad:-pad].astype(np.float32)


def poly(*shapes):
    im = Image.new("L", (W, H), 0)
    d = ImageDraw.Draw(im)
    for s in shapes:
        d.polygon(s, fill=255)
    return np.asarray(im, np.float32) / 255


def blob(x, y, rx, ry, power=1.0):
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    d = ((xx - x) / rx) ** 2 + ((yy - y) / ry) ** 2
    return np.exp(-d * power)


def guided(mask, img, r=10, eps=2e-4):
    """Snaps `mask` to edges of `img` (guided filter on luminance)."""
    g = img @ np.array([0.3, 0.55, 0.15], np.float32)
    mg, mm = blur(g, r), blur(mask, r)
    a = (blur(g * mask, r) - mg * mm) / (blur(g * g, r) - mg * mg + eps)
    b = mm - a * mg
    return np.clip(blur(a, r) * g + blur(b, r), 0, 1)


def smooth(a, lo, hi):
    t = np.clip((a - lo) / (hi - lo), 0, 1)
    return t * t * (3 - 2 * t)


def inpaint(img, hole, donor=(0, 46), ban=None):
    """Fills holes from coarse to fine, then adds the texture found `donor` pixels away.

    Colours inside `ban` are never spread into a hole.
    """
    hole = np.clip(blur(hole, 2) * 2.2, 0, 1)
    keep = (hole < 0.02).astype(np.float32)
    if ban is not None:
        keep *= ban < 0.02
    out = None
    for r in (64, 32, 16, 8, 4):
        w = blur(keep, r)
        est = blur(img * keep[..., None], r) / np.maximum(w, 1e-5)[..., None]
        t = np.clip(w * 4, 0, 1)[..., None]
        out = est if out is None else out * (1 - t) + est * t
    low = blur(img * keep[..., None], 6) / np.maximum(blur(keep, 6), 1e-3)[..., None]
    detail = np.where(keep[..., None] > 0, img - low, 0)
    detail = np.roll(detail, donor, (0, 1))
    h = hole[..., None]
    return np.clip(img * (1 - h) + (out + np.clip(detail, -0.06, 0.06)) * h, 0, 1)


def save_rgb(a, path, size, quality):
    path.parent.mkdir(parents=True, exist_ok=True)
    im = Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)).resize(size, Image.LANCZOS)
    if size == SIZE:
        im = im.filter(ImageFilter.UnsharpMask(1.6, 45, 2))
    im.save(path, quality=quality, method=6)
    print(path, path.stat().st_size // 1024, "kB")


def full(path):
    return np.asarray(Image.open(ART / path).convert("RGB"), np.float32) / 255


def save_plate(img, original, path):
    """Uses the original 1920x1080 pixels wherever nothing was removed."""
    big = np.asarray(Image.fromarray((img * 255).astype(np.uint8)).resize((1920, 1080), Image.BICUBIC), np.float32) / 255
    ref = np.asarray(Image.fromarray((load(original) * 255).astype(np.uint8)).resize((1920, 1080), Image.BICUBIC), np.float32) / 255
    t = np.clip(np.abs(big - ref).max(2) * 40, 0, 1)
    t = np.asarray(Image.fromarray((t * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(2)), np.float32)[..., None] / 255
    save_rgb(full(original) * (1 - t) + big * t, path, SIZE, 86)


def glow_pond():
    src = "candidates/g4-glow-pond/b.webp"
    img = load(src)
    lum = img.max(2)
    hole = np.zeros((H, W), np.float32)
    # Painted insects with their halo, then every other small bright spot.
    for x, y, r in [(678, 412, 52), (1085, 731, 34), (1294, 671, 32), (852, 673, 28), (303, 520, 36),
                    (1519, 302, 26), (1238, 417, 24), (1170, 678, 24), (907, 620, 20), (813, 469, 24),
                    (1111, 502, 20), (333, 369, 18), (379, 455, 18), (1188, 540, 16), (962, 664, 18),
                    (730, 460, 14), (995, 457, 12), (373, 378, 12), (1413, 374, 12), (1310, 527, 14),
                    (1393, 687, 14), (648, 583, 18), (652, 596, 16), (1537, 706, 12), (1239, 777, 12)]:
        hole = np.maximum(hole, smooth(blob(x, y, r, r), 0.30, 0.55))
    spots = smooth(lum - blur(lum, 7), 0.10, 0.20)
    area = poly([(640, 300), (1600, 300), (1600, 720), (960, 900), (600, 900), (620, 700)], [(200, 330), (480, 330), (480, 440), (200, 500)])
    keep = poly([(935, 715), (1040, 715), (1040, 800), (935, 800)], [(1245, 710), (1440, 710), (1440, 830), (1180, 830), (1180, 770)],
                [(960, 565), (1260, 565), (1260, 640), (960, 640)], [(620, 560), (720, 560), (720, 585), (620, 585)],
                [(900, 530), (1040, 530), (1040, 552), (900, 552)])
    hole = np.maximum(hole, blur(spots, 2) * 1.6 * area * (1 - keep) * (img[..., 2] > 0.3))
    nose = poly([(500, 380), (604, 380), (612, 425), (646, 446), (644, 478), (600, 500), (500, 500)])
    hole = np.maximum(hole, smooth(blob(690, 410, 78, 78), 0.25, 0.5)) * (1 - blur(nose, 1.5))
    plate = inpaint(img, np.clip(hole, 0, 1), (100, 0), blur(nose, 5))
    save_plate(plate, src, OUT / "glow-pond/assets/pond.webp")

    r, g, b = [blur(plate[..., i], 2) for i in range(3)]
    basin = poly([(110, 620), (580, 560), (720, 528), (1100, 522), (1240, 590), (1330, 625), (1600, 650), (1600, 900), (440, 900), (400, 840), (110, 660)])
    fox = poly([(236, 668), (300, 615), (345, 530), (430, 505), (520, 490), (540, 460), (525, 405), (548, 410), (575, 430), (590, 397), (604, 430),
                (642, 452), (636, 474), (606, 490), (604, 530), (560, 600), (580, 680), (530, 700), (500, 680), (500, 610), (440, 600), (475, 690), (380, 722), (362, 705), (372, 640), (330, 668), (280, 688)])
    log = poly([(0, 600), (60, 640), (70, 540), (110, 560), (120, 650), (230, 720), (380, 700), (560, 660), (640, 655), (725, 605), (795, 612), (790, 635), (720, 680),
                (850, 725), (955, 712), (955, 730), (890, 750), (955, 800), (860, 815), (760, 790), (600, 770), (430, 800), (500, 900), (0, 900)])
    fox, log = guided(fox, plate, 5), guided(log, plate, 5)
    water = basin * smooth(b - g, -0.005, 0.03) * smooth(b - r, 0.02, 0.07)
    water = np.clip(blur(water, 1.5) * (1 - np.maximum(fox, log)), 0, 1)

    foliage = smooth(0.02 + g - r, 0.0, 0.05)
    sway = np.zeros((H, W), np.float32)
    for x, y, rx, ry, k in [(1180, 175, 90, 130, 1), (1310, 190, 70, 120, 0.9), (1400, 250, 60, 100, 0.8), (1080, 90, 70, 90, 0.8), (1510, 90, 120, 100, 0.6),
                            (600, 80, 130, 90, 0.9), (440, 170, 140, 110, 0.6), (250, 60, 180, 70, 0.5), (640, 270, 90, 70, 0.4), (1120, 240, 90, 80, 0.4), (960, 340, 90, 50, 0.25),
                            (110, 810, 110, 70, 1), (215, 480, 60, 50, 0.7), (460, 800, 60, 60, 0.8), (1480, 780, 130, 130, 1), (1570, 580, 60, 60, 0.6), (1410, 490, 80, 40, 0.6),
                            (1180, 540, 60, 40, 0.7), (650, 535, 60, 30, 0.7), (240, 800, 60, 60, 0.7)]:
        sway = np.maximum(sway, blob(x, y, rx, ry) * k)
    sway = blur(sway * (0.35 + 0.65 * foliage), 5) * (1 - np.clip(blur(np.maximum(fox, log), 5) * 1.4, 0, 1))

    sky = poly([(500, 0), (1120, 0), (1090, 200), (1040, 330), (820, 350), (720, 290), (560, 180)])
    sky = guided(sky, plate, 8) * smooth(b - g, 0.04, 0.10)
    near = np.maximum(poly([(0, 0), (215, 0), (190, 250), (330, 620), (0, 700)], [(1410, 0), (1600, 0), (1600, 660), (1310, 620), (1480, 480)]), 0)
    near = blur(guided(near, plate, 8), 6) * 0.75
    depth = np.maximum.reduce([(1 - sky) * 0.3, near, fox, log, poly([(1340, 900), (1600, 640), (1600, 900)], [(0, 730), (190, 730), (230, 900), (0, 900)]) * 0.9])
    save_rgb(np.dstack([water, sway, depth]), OUT / "glow-pond/assets/masks.webp", MASK, 92)


def traveller():
    src = "candidates/g5/c.webp"
    img = load(src)
    r, g, b = [img[..., i] for i in range(3)]
    hole = np.zeros((H, W), np.float32)
    for x, y, rx, ry in [(402, 307, 24, 24), (584, 404, 20, 16), (196, 327, 16, 10), (948, 107, 14, 9), (1339, 166, 22, 20), (1356, 380, 20, 14), (1464, 295, 17, 15), (258, 229, 12, 9)]:
        hole = np.maximum(hole, smooth(blob(x, y, rx, ry), 0.30, 0.5))
    warm = (r + g) / 2 - b
    flecks = smooth(warm - blur(warm, 8), 0.05, 0.11) + smooth(r - blur(r, 6), 0.10, 0.18)
    sky_area = poly([(60, 0), (1600, 0), (1600, 400), (1270, 400), (1255, 290), (1090, 280), (1070, 400), (60, 400)])
    hole = np.maximum(hole, np.clip(blur(flecks, 1.5) * 1.8, 0, 1) * sky_area)
    plate = inpaint(img, np.clip(hole, 0, 1), (30, 38))
    save_plate(plate, src, OUT / "traveller/assets/hill.webp")

    person = poly([(1087, 360), (1095, 325), (1120, 300), (1150, 292), (1200, 310), (1250, 345), (1235, 400), (1210, 412), (1262, 432), (1270, 490), (1310, 590), (1350, 640), (1448, 670),
                   (1420, 705), (1370, 712), (1290, 745), (1230, 752), (1140, 735), (1118, 800), (1040, 805), (1035, 720), (940, 775), (830, 775), (805, 685), (830, 675), (920, 690), (945, 640), (975, 590), (965, 580), (985, 545), (1060, 500), (1100, 440), (1135, 425), (1100, 400)])
    hill = poly([(100, 900), (200, 872), (270, 830), (350, 800), (440, 765), (560, 738), (690, 700), (800, 672), (900, 655), (1000, 640), (1300, 590), (1420, 545), (1600, 505), (1600, 900)])
    stalks = poly([(230, 840), (350, 740), (440, 690), (540, 690), (560, 740), (700, 640), (740, 700), (300, 860)], [(1310, 590), (1340, 520), (1480, 470), (1600, 480), (1600, 520)])
    dark = smooth(blur(img.mean(2), 8) - img.mean(2), 0.02, 0.07)
    near = np.maximum.reduce([guided(person, img, 4, 1e-4), guided(hill, img, 6), stalks * dark])
    trees = poly([(0, 560), (90, 535), (200, 560), (270, 580), (370, 590), (440, 630), (560, 640), (660, 665), (400, 700), (0, 690)], [(740, 605), (850, 600), (900, 580), (990, 590), (930, 640), (760, 625)])
    mid = poly([(0, 480), (120, 470), (225, 443), (330, 480), (390, 505), (500, 515), (600, 545), (720, 565), (500, 600), (0, 600)], [(820, 545), (950, 505), (1100, 495), (1300, 480), (1500, 402), (1600, 402), (1600, 520), (1300, 590), (850, 560)])
    far = poly([(0, 465), (70, 457), (330, 480), (500, 473), (620, 497), (760, 490), (920, 463), (1090, 470), (1270, 445), (1400, 430), (1600, 410), (1600, 560), (0, 560)])
    depth = np.maximum.reduce([guided(far, img, 6) * 0.25, guided(mid, img, 6) * 0.45, guided(trees, img, 6) * 0.65, near])

    # Cloak and hair: still at the shoulders and scalp, freest at the hem and tips.
    inside = np.clip(blur(person, 6) * 1.6, 0, 1)
    cloth = np.maximum.reduce([blob(1445, 678, 115, 60), blob(1320, 700, 110, 70) * 0.75, blob(1230, 640, 90, 110) * 0.35, blob(1340, 590, 60, 90) * 0.45, blob(1255, 500, 40, 70) * 0.25])
    hair = np.maximum.reduce([blob(1248, 350, 46, 46), blob(1215, 400, 34, 26) * 0.6, blob(1130, 293, 34, 18) * 0.8])
    still = np.maximum.reduce([blob(1100, 380, 34, 60), blob(1080, 740, 55, 95), blob(880, 720, 110, 70)])
    flutter = blur(np.maximum(cloth * blur(inside, 8), hair), 6) * (1 - np.clip(still * 1.6, 0, 1))
    yy = np.mgrid[0:H, 0:W][0].astype(np.float32)
    grass = guided(np.maximum(hill, stalks), img, 6) * (1 - np.clip(blur(person, 5) * 1.5, 0, 1)) * (0.35 + 0.65 * smooth(yy, 560, 880))
    grass = np.maximum(blur(grass, 4), blur(stalks, 8) * 0.9) * (1 - blob(1080, 740, 60, 90))
    save_rgb(np.dstack([flutter, grass, depth]), OUT / "traveller/assets/masks.webp", MASK, 92)


def dusk_field():
    src = "candidates/g2/b.webp"
    img = load(src)
    save_rgb(full(src), OUT / "dusk-field/assets/field.webp", SIZE, 84)

    def alpha(name):
        return np.asarray(Image.open(ART / f"final/g2/{name}.webp").convert("RGBA").resize((W, H), Image.LANCZOS), np.float32)[..., 3] / 255

    far, mid, near = alpha("10-far"), alpha("20-mid"), alpha("40-near")
    sky = 1 - np.maximum.reduce([far, mid, near])
    yy = np.mgrid[0:H, 0:W][0].astype(np.float32)
    ground = np.clip((yy - 400) / 500, 0, 1)
    r, g, b = [blur(img[..., i], 2) for i in range(3)]
    grass = smooth(g - r, -0.02, 0.05) * mid * ground
    plants = near * (0.35 + 0.65 * smooth(900 - yy, 0, 260))
    sway = np.maximum(blur(grass, 3) * 0.6, blur(plants, 3))
    # Depth: 0 sky, 0.2 hills, then the ground from far (0.3) to near (1).
    depth = np.maximum.reduce([far * 0.2, mid * (0.3 + 0.55 * ground), near])
    save_rgb(np.dstack([sky, sway, depth]), OUT / "dusk-field/assets/masks.webp", MASK, 92)


if __name__ == "__main__":
    glow_pond()
    traveller()
    dusk_field()
