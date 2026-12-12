# -*- coding: utf-8 -*-
"""生成 App 图标 (Pillow)。"""

import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "icons"
FONT = r"C:\Windows\Fonts\msyhbd.ttc"
C1 = (27, 58, 92)   # 深蓝
C2 = (18, 128, 139) # 青


def gradient(size: int) -> Image.Image:
    img = Image.new("RGB", (size, size), C1)
    d = ImageDraw.Draw(img)
    for y in range(size):
        t = y / max(1, size - 1)
        c = tuple(int(C1[i] + (C2[i] - C1[i]) * t) for i in range(3))
        d.line([(0, y), (size, y)], fill=c)
    return img


def make(size: int, path: Path, pad_ratio: float = 0.0) -> None:
    img = gradient(size).convert("RGBA")
    # 左上角柔光
    glow = Image.new("L", (size, size), 0)
    gd = ImageDraw.Draw(glow)
    gd.ellipse([-size * 0.9, -size * 0.9, size * 0.75, size * 0.75], fill=255)
    glow = glow.filter(ImageFilter.GaussianBlur(size * 0.18)).point(lambda v: int(v * 0.16))
    img = Image.composite(Image.new("RGBA", (size, size), (255, 255, 255, 255)), img, glow)

    text = "词"
    fs = int(size * (1 - pad_ratio * 2) * 0.52)
    f = ImageFont.truetype(FONT, fs, index=0)
    d = ImageDraw.Draw(img)
    bbox = d.textbbox((0, 0), text, font=f)
    w, h = bbox[2] - bbox[0], bbox[3] - bbox[1]
    pos = ((size - w) / 2 - bbox[0], (size - h) / 2 - bbox[1])
    d.text(pos, text, font=f, fill=(255, 255, 255, 255))

    if pad_ratio:  # maskable: 内容收进安全区
        side = int(size * (1 - pad_ratio * 2))
        small = img.resize((side, side), Image.LANCZOS)
        canvas = Image.new("RGBA", (size, size), C1 + (255,))
        canvas.paste(small, (int(size * pad_ratio), int(size * pad_ratio)), small)
        img = canvas

    img.convert("RGB").save(path, "PNG", optimize=True)
    print("icon:", path.name, size)


OUT.mkdir(parents=True, exist_ok=True)
make(192, OUT / "icon-192.png")
make(512, OUT / "icon-512.png")
make(512, OUT / "icon-maskable-512.png", pad_ratio=0.12)
make(180, OUT / "apple-touch-icon.png")
make(32, OUT / "favicon.png")
