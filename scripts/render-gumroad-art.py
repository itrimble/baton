#!/usr/bin/env python3
"""Render studio-grade Gumroad Cover (1280x720) and Thumbnail (600x600) artwork."""

from __future__ import annotations

import os
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
LIVE_SHOT = ROOT / "docs" / "media" / "tui-live-run.png"
OUT_DIR = ROOT / "docs" / "gumroad" / "media"

BG = (9, 15, 25)
SURFACE = (17, 25, 39)
BORDER = (45, 59, 80)
TEXT = (241, 245, 249)
MUTED = (148, 163, 184)
CYAN = (56, 189, 248)
AMBER = (245, 158, 11)
EMERALD = (16, 185, 129)
VIOLET = (167, 139, 250)


def load_font(candidates: list[str], size: int) -> ImageFont.FreeTypeFont:
    for candidate in candidates:
        if os.path.exists(candidate):
            try:
                return ImageFont.truetype(candidate, size)
            except OSError:
                continue
    return ImageFont.load_default()


SANS_BOLD = [
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/System/Library/Fonts/SFNS.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]
SANS_REG = [
    "/System/Library/Fonts/SFNS.ttf",
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
]
MONO_BOLD = [
    str(Path.home() / "Library/Fonts/FiraCodeNerdFontMono-Bold.ttf"),
    "/System/Library/Fonts/SFNSMono.ttf",
    "/System/Library/Fonts/Menlo.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf",
]


def add_glow(canvas: Image.Image, center: tuple[int, int], radius: int, color: tuple[int, int, int], alpha: int) -> None:
    glow = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(glow)
    cx, cy = center
    draw.ellipse((cx - radius, cy - radius, cx + radius, cy + radius), fill=(*color, alpha))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=radius // 2))
    canvas.alpha_composite(glow)


def draw_grid(canvas: Image.Image, spacing: int = 40) -> None:
    grid = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(grid)
    w, h = canvas.size
    for x in range(0, w, spacing):
        draw.line((x, 0, x, h), fill=(148, 163, 184, 14), width=1)
    for y in range(0, h, spacing):
        draw.line((0, y, w, y), fill=(148, 163, 184, 14), width=1)
    canvas.alpha_composite(grid)


def draw_pill(
    canvas: Image.Image,
    xy: tuple[int, int],
    label: str,
    color: tuple[int, int, int],
    font: ImageFont.FreeTypeFont,
    pad_x: int = 14,
    pad_y: int = 7,
    fill_rgba: tuple[int, int, int, int] = (14, 24, 40, 235),
    text_color: tuple[int, int, int] | None = None,
) -> tuple[int, int]:
    tmp = ImageDraw.Draw(canvas)
    bbox = tmp.textbbox((0, 0), label, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    x, y = xy
    w, h = tw + pad_x * 2, th + pad_y * 2 + 2
    pill = Image.new("RGBA", (w + 2, h + 2), (0, 0, 0, 0))
    pdraw = ImageDraw.Draw(pill)
    pdraw.rounded_rectangle((0, 0, w, h), radius=h // 2, fill=fill_rgba, outline=(*color, 215), width=2)
    fg = text_color if text_color is not None else color
    pdraw.text((pad_x - bbox[0], pad_y - bbox[1] + 1), label, font=font, fill=(*fg, 255))
    canvas.alpha_composite(pill, (x, y))
    return w, h


def rounded_screenshot_card(shot_path: Path, target_w: int, radius: int = 16) -> Image.Image:
    raw = Image.open(shot_path).convert("RGBA")
    rw, rh = raw.size
    target_h = round(rh * target_w / rw)
    resized = raw.resize((target_w, target_h), Image.Resampling.LANCZOS)

    mask = Image.new("L", (target_w, target_h), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, target_w - 1, target_h - 1), radius=radius, fill=255)
    clipped = Image.new("RGBA", (target_w, target_h), (0, 0, 0, 0))
    clipped.paste(resized, (0, 0), mask)

    border_layer = Image.new("RGBA", (target_w, target_h), (0, 0, 0, 0))
    ImageDraw.Draw(border_layer).rounded_rectangle(
        (0, 0, target_w - 1, target_h - 1), radius=radius, outline=(72, 92, 122, 230), width=2
    )
    clipped.alpha_composite(border_layer)
    return clipped


def paste_with_shadow(canvas: Image.Image, card: Image.Image, xy: tuple[int, int], spread: int = 24) -> None:
    cw, ch = card.size
    shadow = Image.new("RGBA", (cw + spread * 4, ch + spread * 4), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle(
        (spread * 2, spread * 2 + 8, spread * 2 + cw, spread * 2 + ch + 8),
        radius=16,
        fill=(0, 0, 0, 175),
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=spread))
    x, y = xy
    canvas.alpha_composite(shadow, (x - spread * 2, y - spread * 2))
    canvas.alpha_composite(card, (x, y))


def render_cover() -> Path:
    W, H = 1280, 720
    canvas = Image.new("RGBA", (W, H), (*BG, 255))
    add_glow(canvas, (220, 120), 260, CYAN, 48)
    add_glow(canvas, (1080, 560), 300, AMBER, 42)
    add_glow(canvas, (760, 140), 200, VIOLET, 26)
    draw_grid(canvas, spacing=44)

    draw = ImageDraw.Draw(canvas)
    f_eyebrow = load_font(MONO_BOLD, 16)
    f_brand = load_font(SANS_BOLD, 28)
    f_h1 = load_font(SANS_BOLD, 56)
    f_sub = load_font(SANS_REG, 22)
    f_chip = load_font(MONO_BOLD, 15)
    f_stage = load_font(MONO_BOLD, 14)

    # Top brand header
    pad_x = 52
    draw.rounded_rectangle((pad_x, 44, pad_x + 38, 82), radius=9, fill=(*SURFACE, 255), outline=(*CYAN, 200), width=2)
    draw.line((pad_x + 11, 70, pad_x + 27, 54), fill=(*AMBER, 255), width=4)
    draw.ellipse((pad_x + 23, 50, pad_x + 31, 58), fill=(*CYAN, 255))
    draw.text((pad_x + 52, 48), "BATON", font=f_brand, fill=(*TEXT, 255))
    draw_pill(canvas, (pad_x + 170, 46), "DUAL-AI CODING HARNESS · MIT", CYAN, f_eyebrow, pad_x=14, pad_y=6)

    # Headline
    draw.text((pad_x, 122), "Cloud AI directs.", font=f_h1, fill=(*TEXT, 255))
    draw.text((pad_x, 186), "Local AI codes.", font=f_h1, fill=(*AMBER, 255))

    # Subhead
    sub_lines = [
        "Plan & review read-only with your existing Claude,",
        "Codex, or MiniMax subscription. Your local GPU",
        "writes files, runs tests, and streams live telemetry.",
    ]
    y_sub = 270
    for line in sub_lines:
        draw.text((pad_x, y_sub), line, font=f_sub, fill=(*MUTED, 255))
        y_sub += 31

    # 4-stage pipeline strip on left column
    stages = [
        ("1 PLAN", CYAN),
        ("2 CODE", AMBER),
        ("3 TEST", EMERALD),
        ("4 REVIEW", VIOLET),
    ]
    sx = pad_x
    sy = 402
    for idx, (label, col) in enumerate(stages):
        pw, _ = draw_pill(canvas, (sx, sy), label, col, f_stage, pad_x=12, pad_y=7)
        sx += pw + 8
        if idx < len(stages) - 1:
            draw.line((sx - 4, sy + 16, sx + 6, sy + 16), fill=(*MUTED, 180), width=2)
            sx += 10

    # Proof / metric chips
    chips = [
        ("107 t/s Eval", EMERALD),
        ("384k Ctx", CYAN),
        ("Zero API Lock-In", AMBER),
    ]
    cx = pad_x
    cy = 468
    for label, col in chips:
        cw, _ = draw_pill(canvas, (cx, cy), label, col, f_chip, pad_x=12, pad_y=7)
        cx += cw + 10

    # Bottom URL bar
    draw.text((pad_x, 646), "baton.remnantsecurity.com  ·  Free CLI + Portable macOS Binary + Pro Cluster Pack", font=f_chip, fill=(*MUTED, 220))

    # Right-side framed Retina screenshot card
    card = rounded_screenshot_card(LIVE_SHOT, target_w=624, radius=16)
    paste_with_shadow(canvas, card, (612, 160), spread=22)

    # Top floating badge overlapping corner of screenshot cleanly
    badge = Image.new("RGBA", (270, 42), (0, 0, 0, 0))
    bdraw = ImageDraw.Draw(badge)
    bdraw.rounded_rectangle((0, 0, 269, 41), radius=21, fill=(10, 18, 30, 245), outline=(*EMERALD, 220), width=2)
    bdraw.ellipse((14, 15, 24, 25), fill=(*EMERALD, 255))
    bdraw.text((34, 11), "LIVE HANDOFF · 107 t/s", font=f_stage, fill=(*TEXT, 255))
    canvas.alpha_composite(badge, (944, 132))

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out = OUT_DIR / "cover-1280x720.png"
    canvas.convert("RGB").save(out, format="PNG", optimize=True)
    return out


def render_thumbnail() -> Path:
    W, H = 600, 600
    canvas = Image.new("RGBA", (W, H), (*BG, 255))
    add_glow(canvas, (150, 110), 190, CYAN, 52)
    add_glow(canvas, (460, 470), 210, AMBER, 44)
    draw_grid(canvas, spacing=36)

    draw = ImageDraw.Draw(canvas)
    f_badge = load_font(MONO_BOLD, 14)
    f_title = load_font(SANS_BOLD, 56)
    f_tag = load_font(SANS_BOLD, 24)
    f_stage = load_font(MONO_BOLD, 12)

    # Top pill centered
    pill_text = "DUAL-AI CODING HARNESS"
    tb = draw.textbbox((0, 0), pill_text, font=f_badge)
    pw = (tb[2] - tb[0]) + 30
    draw_pill(canvas, ((W - pw) // 2, 34), pill_text, CYAN, f_badge, pad_x=15, pad_y=7)

    # Wordmark + Tagline centered
    title = "BATON"
    tb = draw.textbbox((0, 0), title, font=f_title)
    draw.text(((W - (tb[2] - tb[0])) // 2 - tb[0], 86), title, font=f_title, fill=(*TEXT, 255))

    tag1 = "Cloud AI directs."
    tag2 = "Local AI codes."
    b1 = draw.textbbox((0, 0), tag1, font=f_tag)
    b2 = draw.textbbox((0, 0), tag2, font=f_tag)
    w1 = b1[2] - b1[0]
    w2 = b2[2] - b2[0]
    gap = 10
    start_x = (W - (w1 + gap + w2)) // 2
    draw.text((start_x - b1[0], 158), tag1, font=f_tag, fill=(*MUTED, 255))
    draw.text((start_x + w1 + gap - b2[0], 158), tag2, font=f_tag, fill=(*AMBER, 255))

    # Mini 4-stage strip centered
    stages = [("PLAN", CYAN), ("CODE", AMBER), ("TEST", EMERALD), ("REVIEW", VIOLET)]
    widths = []
    for label, _ in stages:
        b = draw.textbbox((0, 0), label, font=f_stage)
        widths.append((b[2] - b[0]) + 22)
    total_w = sum(widths) + (len(stages) - 1) * 10
    sx = (W - total_w) // 2
    for (label, col), _sw in zip(stages, widths):
        pw, _ = draw_pill(canvas, (sx, 206), label, col, f_stage, pad_x=11, pad_y=5)
        sx += pw + 10

    # Screenshot card cleanly framed below
    card = rounded_screenshot_card(LIVE_SHOT, target_w=524, radius=14)
    paste_with_shadow(canvas, card, ((W - 524) // 2, 258), spread=18)

    out = OUT_DIR / "thumbnail-600x600.png"
    canvas.convert("RGB").save(out, format="PNG", optimize=True)
    return out


def main() -> None:
    cover = render_cover()
    thumb = render_thumbnail()
    print(f"Rendered {cover} ({Image.open(cover).size})")
    print(f"Rendered {thumb} ({Image.open(thumb).size})")


if __name__ == "__main__":
    main()
