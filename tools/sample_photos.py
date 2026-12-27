#!/usr/bin/env python3
"""Vẽ ba ảnh mẫu app/img/sample/1-3.jpg (1920×1080). Tranh phong cảnh tự vẽ bằng mã, không dùng ảnh của ai, không có chữ.

    python3 tools/sample_photos.py            # cần numpy và Pillow; chạy lại cho ra đúng ba ảnh đó
"""
import os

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


if __name__ == "__main__":
    misty_mountains()
    moonlit_bay()
    rice_terraces()
    print("app/img/sample/1.jpg, 2.jpg, 3.jpg")
