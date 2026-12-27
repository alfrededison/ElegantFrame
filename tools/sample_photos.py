#!/usr/bin/env python3
"""Vẽ ba ảnh mẫu app/img/sample/1-3.jpg (1920×1080), hai dải màu app/img/rainbow.png, rainbow-night.png của hai chủ
đề Cầu vồng, Cầu vồng đêm và mặt gỗ app/img/wood.jpg của chủ đề Khung gỗ. Tất cả tự vẽ bằng mã, không dùng ảnh của ai, không có chữ.

    python3 tools/sample_photos.py            # cần numpy và Pillow; chạy lại cho ra đúng các ảnh đó
    python3 tools/sample_photos.py rainbow    # chỉ hai dải màu
    python3 tools/sample_photos.py wood       # chỉ mặt gỗ
"""
import os
import sys

import numpy as np
from PIL import Image

W, H = 1920, 1080
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "app", "img", "sample")
X, Y = np.meshgrid(np.arange(W, dtype=np.float64), np.arange(H, dtype=np.float64))


def rgb(h):
    return np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], dtype=np.float64)


def sky(stops):
    """Vertical gradient through [(y, '#rrggbb'), …]."""
    ys = [s[0] for s in stops]
    cols = np.array([rgb(s[1]) for s in stops])
    return np.stack([np.interp(Y, ys, cols[:, c]) for c in range(3)], axis=-1)


def smooth(a, b, v):
    t = np.clip((v - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def paint(img, mask, colour):
    c = rgb(colour) if isinstance(colour, str) else colour
    return img + (c - img) * mask[..., None]


def ridge(rng, base, height, scale, rough=0.5, octaves=6):
    """A skyline: y of the crest for every x (sum of sines of falling size)."""
    x = np.arange(W) / scale
    y, amp, freq = np.zeros(W), 1.0, 1.0
    for _ in range(octaves):
        y += amp * np.sin(x * freq + rng.uniform(0, 2 * np.pi)) * np.cos(x * freq * 0.37 + rng.uniform(0, 2 * np.pi))
        amp *= rough
        freq *= 2.03
    return base - height * y


def below(crest):
    return smooth(-0.8, 0.8, Y - crest[None, :])


def disc(cx, cy, r):
    return smooth(0.8, -0.8, np.hypot(X - cx, Y - cy) - r)


def glow(cx, cy, r, power=2.0):
    return np.exp(-(np.hypot(X - cx, Y - cy) / r) ** power)


def save(img, name, rng):
    img = img + rng.normal(0, 1.6, (H, W, 1))   # a little grain: no bands in the sky on a big panel
    Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).save(os.path.join(OUT, name), quality=88, optimize=True, progressive=False)


def misty_mountains():
    rng = np.random.default_rng(11)
    img = sky([(0, "#2F4858"), (330, "#7C9AA0"), (560, "#E9C9A4"), (700, "#F3DDBE")])
    img = paint(img, 0.55 * glow(1330, 560, 420), "#FFE9C2")
    img = paint(img, disc(1330, 505, 46), "#FFF4DC")
    layers = [(590, 62, 330, "#A9B4AE"), (660, 74, 270, "#86999A"), (740, 80, 230, "#5F7B80"),
              (835, 82, 210, "#3F5E66"), (945, 78, 190, "#23404A")]
    for base, h, scale, colour in layers:
        crest = ridge(rng, base, h, scale)
        m = below(crest)
        img = paint(img, m, colour)
        soft = np.convolve(np.pad(crest, 150, mode="edge"), np.ones(301) / 301, "valid")   # mist ignores the small teeth
        img = paint(img, m * 0.55 * smooth(40, 240, Y - soft[None, :]), "#D9D3C2" if base < 900 else "#3C5A62")
    save(img, "1.jpg", rng)


def moonlit_bay():
    rng = np.random.default_rng(23)
    horizon = 640
    img = sky([(0, "#0B1230"), (300, "#1E2B5C"), (horizon, "#5B5F94"), (horizon + 1, "#2B376B"), (H, "#0A1029")])
    stars = np.zeros((H, W))
    for x, y, a in zip(rng.integers(0, W, 260), (rng.random(260) ** 1.4 * 520).astype(int), rng.uniform(0.25, 0.9, 260)):
        _dot(stars, x, y, a)
    img = paint(img, stars, "#F4F0E0")
    img = paint(img, 0.5 * glow(620, 300, 300), "#8E93C9")
    img = paint(img, disc(620, 300, 62), "#F8F1DC")
    # limestone islands standing in the water, the far ones paler
    for cx, w, h, colour, foot in [(1480, 210, 190, "#4A5188", 648), (300, 170, 150, "#434A80", 650), (1130, 120, 120, "#4D548B", 646),
                                   (1730, 260, 330, "#232C5C", 676), (60, 250, 290, "#262F60", 680)]:
        x = (np.arange(W) - cx) / w
        jag = ridge(rng, 0, 9, 34, 0.55, 5)
        crest = foot - h * np.clip(1 - np.abs(x) ** 3.2, 0, None) + jag * (np.abs(x) < 1)
        inside = below(crest) * (np.abs(x)[None, :] < 1) * smooth(1.5, -1.5, Y - foot)
        img = paint(img, inside, colour)
        img = paint(img, 0.45 * smooth(1, 0.55, np.abs(x))[None, :] * smooth(-1, 2, Y - foot) * smooth(foot + h * 0.55, foot, Y), colour)
    # the moon's path on the water, broken into strokes
    wave = np.sin(Y * 0.55 + 3 * np.sin(X * 0.011 + Y * 0.05)) + np.sin(Y * 0.23 + X * 0.02)
    path = np.exp(-((X - 620) / (46 + (Y - horizon) * 0.42)) ** 2) * (Y > horizon + 2)
    img = paint(img, 0.75 * path * smooth(0.35, 1.3, wave), "#EBE3C8")
    save(img, "2.jpg", rng)


def _dot(layer, x, y, a):
    y0, x0 = max(0, y - 3), max(0, x - 3)
    part = np.s_[y0:y + 4, x0:x + 4]
    layer[part] = np.maximum(layer[part], a * smooth(1.8, 0.4, np.hypot(X[part] - x, Y[part] - y)))


def rice_terraces():
    rng = np.random.default_rng(37)
    img = sky([(0, "#5E8FA8"), (260, "#A9C6C2"), (430, "#F2DDAE"), (520, "#F7E7C3")])
    img = paint(img, 0.6 * glow(420, 420, 380), "#FFF0C4")
    for base, h, scale, colour in [(430, 60, 300, "#8FAFA4"), (500, 58, 240, "#6B9486")]:
        img = paint(img, below(ridge(rng, base, h, scale)), colour)
    greens = ["#C9B653", "#B4B24F", "#9AAA4C", "#7F9E48", "#668F44", "#4F7E40", "#3C6C3B", "#2C5934", "#1F462C"]
    base = 560.0
    bend = ridge(rng, 0, 1, 420, 0.4, 3)
    for i, colour in enumerate(greens):
        crest = base + bend * (16 + 9 * i) + 10 * np.sin(np.arange(W) / (170 - 8 * i) + i * 1.9)
        m = below(crest)
        img = paint(img, m, colour)
        lip = m * smooth(9 + i, 4, Y - crest[None, :])          # the wet edge of the paddy catches the sky
        img = paint(img, 0.7 * lip, "#F4E9BE")
        img = paint(img, 0.35 * m * smooth(20, 60 + 8 * i, Y - crest[None, :]), "#17351F")
        base += 38 + 7 * i
    save(img, "3.jpg", rng)


def calm(light):
    """For Cầu vồng: The Frame shows its colours about twice as strong as a computer does (measured on a photo of the TV).
    In OKLab: 62% of the colour, the strongest held back most, red and green drawn towards violet, all a little darker."""
    to_lms = np.array([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]])
    to_lab = np.array([[0.2104542553, 0.7936177850, -0.0040720468], [1.9779984951, -2.4285922050, 0.4505937099], [0.0259040371, 0.7827717662, -0.8086757660]])
    lab = np.cbrt(light @ to_lms.T) @ to_lab.T
    colour = 0.62 * np.hypot(lab[..., 1], lab[..., 2])
    colour = np.where(colour > 0.049, 0.049 + 0.021 * np.tanh((colour - 0.049) / 0.021), colour)
    violet = np.radians(300)
    hue = np.angle(np.exp(1j * (np.arctan2(lab[..., 2], lab[..., 1]) - violet))) * 0.74 + violet
    lab = np.stack([lab[..., 0] - 0.02, colour * np.cos(hue), colour * np.sin(hue)], axis=-1)
    return np.clip((lab @ np.linalg.inv(to_lab).T) ** 3 @ np.linalg.inv(to_lms).T, 0, 1)


def melt(name, spots, top, grey, tone=None):
    """The panes of the themes Cầu vồng and Cầu vồng đêm: colours that melt into each other, 240×135 (the TV enlarges it,
    which keeps it smooth). `grey`: how much of the colour is taken out. No place is lighter than `top` (luminance 0..1),
    so white text can stand anywhere."""
    lum = np.array([0.2126, 0.7152, 0.0722])
    x, y = X[4::8, 4::8], Y[4::8, 4::8]
    x, y = x + 120 * np.sin(y / 260 + 0.6), y + 120 * np.sin(x / 420)
    total, weight = 0, 0
    for cx, cy, r, colour in spots:
        w = np.exp(-(np.hypot(x - cx, (y - cy) * 1.25) / r) ** 2)[..., None]
        total, weight = total + w * (rgb(colour) / 255) ** 2.2, weight + w      # mixed as light, not as sRGB numbers
    light = total / weight
    level = (light @ lum)[..., None]
    light = (light + (level - light) * grey) * np.minimum(1, top / level)
    if tone:
        light = tone(light)
    Image.fromarray(np.round(255 * light ** (1 / 2.2)).astype(np.uint8)).save(os.path.join(OUT, "..", name), optimize=True)


def rainbows():
    colours = [
        (0, 0, 420, "#1E6BFF"), (520, -60, 380, "#5A2BFF"), (1000, 60, 360, "#B41BE8"), (1480, 0, 380, "#FF1F7A"), (1920, 120, 400, "#FF4A1C"),
        (0, 560, 400, "#0FA5E8"), (480, 480, 340, "#2F46FF"), (940, 560, 360, "#8A25F5"), (1400, 520, 360, "#F8208A"), (1920, 620, 380, "#FF6A10"),
        (0, 1080, 420, "#08B89A"), (520, 1080, 380, "#0F7CFF"), (1000, 1100, 380, "#6A2DFF"), (1460, 1080, 380, "#E0208A"), (1920, 1080, 380, "#FF3E30")]
    melt("rainbow.png", colours, 0.055, 0.45, calm)
    melt("rainbow-night.png", colours, 0.055, 0.45)


def noise(rng, w, h, across, down):
    """Soft random hills between -1 and 1, one about every `across` × `down` pixels."""
    grid = rng.uniform(-1, 1, (int(h / down) + 3, int(w / across) + 3)).astype(np.float32)
    return np.asarray(Image.fromarray(grid).resize((w, h), Image.BICUBIC), dtype=np.float64)


def wood():
    """The panes of Khung gỗ: boards of dark walnut, 960×540. The grain is faint, since small text lies on it, and the
    brown is a greyish one: The Frame shows colours stronger (see calm)."""
    rng = np.random.default_rng(8)
    w, h, board = 960, 540, 90
    x, y = np.meshgrid(np.arange(w, dtype=np.float64), np.arange(h, dtype=np.float64))
    tone = np.zeros((h, w))
    for top in range(0, h, board):
        part = slice(top, top + board)
        px, py = x[part], y[part] - top
        # Yearly rings cut lengthwise: long ovals around a heart that lies somewhere beside or in the board.
        heart, across = rng.uniform(-200, w + 200), rng.uniform(-0.4, 1.4) * board
        bent = py - across + 9 * noise(rng, w, board, 260, 60) + 2 * noise(rng, w, board, 70, 14)
        rings = np.sqrt(bent ** 2 + ((px - heart) * 0.055) ** 2)
        tone[part] = 0.50 * np.sin(rings * 0.62) + 0.35 * noise(rng, w, board, 150, 2.2) + 0.30 * noise(rng, w, board, 46, 1.2) + rng.uniform(-0.55, 0.55)
        tone[top] -= 2.6                                 # the joint, and the light on the edge below it
        tone[top + 1] += 0.7
    light = (rgb("#40342C") / 255) ** 2.2 * (1 + 0.16 * tone[..., None])
    Image.fromarray(np.round(255 * np.clip(light, 0, 1) ** (1 / 2.2)).astype(np.uint8)).save(os.path.join(OUT, "..", "wood.jpg"), quality=86, optimize=True, progressive=False)


if __name__ == "__main__":
    only = sys.argv[1:]
    if only != ["wood"]:
        rainbows()
    if only != ["rainbow"]:
        wood()
    if not only:
        misty_mountains()
        moonlit_bay()
        rice_terraces()
