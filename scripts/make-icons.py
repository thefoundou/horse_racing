"""Generate the app icons and the link-preview image into public/.

Run with: python3 scripts/make-icons.py   (needs Pillow, macOS emoji font)
"""
from PIL import Image, ImageDraw, ImageFont

EMOJI_FONT = "/System/Library/Fonts/Apple Color Emoji.ttc"
TITLE_FONT = "/System/Library/Fonts/Supplemental/Rockwell.ttc"
SKY, SKY_DEEP = (169, 200, 189), (147, 184, 171)
PAPER, INK, RED, GOLD = (243, 234, 212), (31, 43, 46), (200, 68, 47), (227, 169, 43)
TURF_A, TURF_B = (111, 165, 83), (103, 156, 76)


def emoji(ch: str, size: int) -> Image.Image:
    # Apple Color Emoji only renders at its bitmap size (160); scale after.
    font = ImageFont.truetype(EMOJI_FONT, 160)
    img = Image.new("RGBA", (180, 180), (0, 0, 0, 0))
    ImageDraw.Draw(img).text((10, 10), ch, font=font, embedded_color=True)
    img = img.crop(img.getbbox())
    w, h = img.size
    s = size / max(w, h)
    return img.resize((round(w * s), round(h * s)), Image.LANCZOS)


def gradient(w: int, h: int) -> Image.Image:
    img = Image.new("RGB", (w, h), SKY)
    d = ImageDraw.Draw(img)
    for y in range(h):
        t = max(0.0, (y / h - 0.4) / 0.6)
        d.line([(0, y), (w, y)], fill=tuple(round(a + (b - a) * t) for a, b in zip(SKY, SKY_DEEP)))
    return img


def turf(img: Image.Image, top: int) -> None:
    w, h = img.size
    d = ImageDraw.Draw(img)
    stripe = max(8, (h - top) // 5)
    for i, y in enumerate(range(top, h, stripe)):
        d.rectangle([0, y, w, y + stripe], fill=TURF_A if i % 2 == 0 else TURF_B)
    rail = max(3, h // 60)
    d.rectangle([0, top - rail, w, top], fill=PAPER)
    for x in range(rail * 3, w, rail * 12):
        d.rectangle([x, top - rail * 5, x + rail, top], fill=PAPER)


def icon(size: int, maskable: bool = False) -> Image.Image:
    img = gradient(size, size)
    turf(img, round(size * 0.72))
    horse = emoji("🏇", round(size * (0.58 if maskable else 0.74)))
    x = (size - horse.width) // 2
    y = round(size * 0.80) - horse.height
    img.paste(horse, (x, y), horse)
    return img


def share_image() -> Image.Image:
    w, h = 1200, 630
    img = gradient(w, h)
    turf(img, 470)
    d = ImageDraw.Draw(img)
    title = ImageFont.truetype(TITLE_FONT, 150, index=1)  # Rockwell Bold
    sub = ImageFont.truetype(TITLE_FONT, 44, index=0)
    text = "HORSE RACE"
    tw = d.textlength(text, font=title)
    tx, ty = (w - tw) / 2, 70
    for dy in (3, 6, 9):
        d.text((tx, ty + dy), text, font=title, fill=INK)
    d.text((tx, ty), text, font=title, fill=RED)
    line = "Bet on six horses with friends, then race them"
    d.text(((w - d.textlength(line, font=sub)) / 2, 260), line, font=sub, fill=INK)
    for i, x in enumerate((150, 460, 770)):
        horse = emoji("🏇", 210)
        if i == 1:
            horse = emoji("🏇", 240)
        img.paste(horse, (x + (0 if i != 1 else -10), 530 - horse.height + (i % 2) * 20), horse)
    return img


if __name__ == "__main__":
    icon(180).save("public/apple-touch-icon.png")
    icon(192).save("public/icon-192.png")
    icon(512).save("public/icon-512.png")
    icon(512, maskable=True).save("public/icon-maskable-512.png")
    icon(32).save("public/favicon-32.png")
    share_image().save("public/og-image.png", optimize=True)
