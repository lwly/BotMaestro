#!/usr/bin/env python3
"""BotMaestro 图标流水线：去水印 → Big Sur 圆角 → icns/PNG/托盘/favicon。"""
from __future__ import annotations

import os
import shutil
import subprocess
import tempfile

from pathlib import Path

from PIL import Image, ImageDraw

REPO_ROOT = Path(__file__).resolve().parent.parent
SRC = REPO_ROOT / "generated-images" / "macOS_Big_Sur_style_app_icon_a_2026-11-27T16-12-42.png"
DESKTOP_ASSETS = REPO_ROOT / "packages" / "desktop" / "assets"
UI_PUBLIC = REPO_ROOT / "packages" / "ui" / "public"
WORK = tempfile.mkdtemp(prefix="bm-icon-")

# ── 1. 载入并去水印（右下角区域用同行左侧背景色水平延展覆盖） ──────────
img = Image.open(SRC).convert("RGB")
w, h = img.size
assert (w, h) == (1024, 1024), f"unexpected size {w}x{h}"

px = img.load()
x0, y0 = 560, 880  # 水印区域左上角（右下角水印 + 一点余量）
for y in range(y0, h):
    # 取该行水印区域左侧一段像素的平均色作为填充色（背景是平滑渐变）
    sample = [px[x, y] for x in range(480, 560)]
    r = sum(p[0] for p in sample) // len(sample)
    g = sum(p[1] for p in sample) // len(sample)
    b = sum(p[2] for p in sample) // len(sample)
    for x in range(x0, w):
        px[x, y] = (r, g, b)

img.save(f"{WORK}/clean.png")

# ── 2. Big Sur 风格：1024 画布 + 824 圆角矩形（radius≈185）+ 透明四角 ──
CANVAS = 1024
TILE = 824
RADIUS = 185

art = Image.open(f"{WORK}/clean.png").resize((TILE, TILE), Image.LANCZOS)
mask = Image.new("L", (TILE, TILE), 0)
d = ImageDraw.Draw(mask)
d.rounded_rectangle([0, 0, TILE, TILE], radius=RADIUS, fill=255)

canvas = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
offset = (CANVAS - TILE) // 2
canvas.paste(art, (offset, offset), mask)
canvas.save(f"{DESKTOP_ASSETS}/icon.png")  # electron-builder win/linux 用

# ── 3. macOS iconset → icns ─────────────────────────────────────────
iconset = f"{WORK}/icon.iconset"
os.makedirs(iconset)
for size in (16, 32, 64, 128, 256, 512):
    canvas.resize((size, size), Image.LANCZOS).save(f"{iconset}/icon_{size}x{size}.png")
    canvas.resize((size * 2, size * 2), Image.LANCZOS).save(
        f"{iconset}/icon_{size}x{size}@2x.png"
    )
subprocess.run(
    ["iconutil", "-c", "icns", iconset, "-o", f"{DESKTOP_ASSETS}/icon.icns"],
    check=True,
)

# ── 4. UI favicon（方形原画，无圆角遮罩） ────────────────────────────
os.makedirs(UI_PUBLIC, exist_ok=True)
clean = Image.open(f"{WORK}/clean.png")
clean.resize((256, 256), Image.LANCZOS).save(f"{UI_PUBLIC}/favicon.png")
clean.resize((32, 32), Image.LANCZOS).save(f"{UI_PUBLIC}/favicon-32.png")

# ── 4b. 手机端 App 图标（uni-app / HBuilderX）：方形原画，系统自带圆角遮罩 ──
MOBILE_ICONS = REPO_ROOT / "apps" / "mobile-uniapp" / "src" / "static" / "icons"
ANDROID_SIZES = {"hdpi-72": 72, "xhdpi-96": 96, "xxhdpi-144": 144, "xxxhdpi-192": 192}
IOS_SIZES = {
    "appstore-1024": 1024,
    "app@2x-120": 120,
    "app@3x-180": 180,
    "spotlight@2x-80": 80,
    "spotlight@3x-120": 120,
    "settings@2x-58": 58,
    "settings@3x-87": 87,
    "notification@2x-40": 40,
    "notification@3x-60": 60,
    "ipad-app-76": 76,
    "ipad-app@2x-152": 152,
    "ipad-proapp@2x-167": 167,
    "ipad-spotlight-40": 40,
    "ipad-spotlight@2x-80": 80,
    "ipad-settings-29": 29,
    "ipad-settings@2x-58": 58,
    "ipad-notification-20": 20,
    "ipad-notification@2x-40": 40,
}
os.makedirs(MOBILE_ICONS, exist_ok=True)
for name, size in {**ANDROID_SIZES, **IOS_SIZES}.items():
    clean.resize((size, size), Image.LANCZOS).save(f"{MOBILE_ICONS}/{name}.png")

# ── 5. 托盘图标 32×32：手绘机器人头（青色，透明背景） ────────────────
S = 32
tray = Image.new("RGBA", (S, S), (0, 0, 0, 0))
t = ImageDraw.Draw(tray)
TEAL = (47, 168, 143, 255)
TEAL_DIM = (47, 168, 143, 200)
WHITE = (240, 255, 250, 255)
# 天线
t.line([(16, 3), (16, 7)], fill=TEAL, width=2)
t.ellipse([14, 1, 18, 5], fill=TEAL)
# 头（圆角矩形）
t.rounded_rectangle([5, 7, 27, 27], radius=7, fill=TEAL)
# 耳朵
t.rounded_rectangle([2, 14, 6, 21], radius=2, fill=TEAL_DIM)
t.rounded_rectangle([26, 14, 30, 21], radius=2, fill=TEAL_DIM)
# 面甲（白色横条）
t.rounded_rectangle([9, 14, 23, 20], radius=3, fill=WHITE)
tray.save(f"{DESKTOP_ASSETS}/tray-icon.png")

shutil.rmtree(WORK, ignore_errors=True)
print("OK")
