"""Home-screen icons for the site, cut from the Mac app's Blender icon (mac/AppIcon.png).

Phones put their own shape on an icon (circle, squircle, rounded square), so these are
full-bleed squares: the reel from the Mac icon on the same graphite, edge to edge.
  assets/icon-180.png           iPhone / iPad home screen (apple-touch-icon)
  assets/icon-192.png, -512     Android and desktop installs (purpose "any")
  assets/icon-maskable-512.png  Android adaptive icons: the reel inside the 80% safe circle

  python3 mac/phone_icons.py    (re-run only when mac/AppIcon.png changes)
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
src = Image.open(ROOT / "mac/AppIcon.png").convert("RGBA")

# the reel in the Mac icon: centre and radius measured from the 1024 px render
CX, CY, R = 512, 498, 330
reel = src.crop((CX - R, CY - R, CX + R, CY + R))
mask = Image.new("L", reel.size, 0)
ImageDraw.Draw(mask).ellipse((0, 0, 2 * R - 1, 2 * R - 1), fill=255)
reel.putalpha(mask)

TOP, BOTTOM = (58, 59, 61), (38, 38, 40)   # the graphite tile's own falloff, top to bottom


def icon(size, reel_share):
    bg = Image.new("RGBA", (size, size))
    px = bg.load()
    for y in range(size):
        t = y / (size - 1)
        c = tuple(round(TOP[i] + (BOTTOM[i] - TOP[i]) * t) for i in range(3)) + (255,)
        for x in range(size):
            px[x, y] = c
    d = round(size * reel_share)
    r = reel.resize((d, d), Image.LANCZOS)
    off = ((size - d) // 2, (size - d) // 2)
    # the soft shadow the reel casts on the tile in the Mac icon
    shadow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).ellipse((off[0], off[1] + size * 0.02, off[0] + d, off[1] + d + size * 0.02), fill=(0, 0, 0, 150))
    bg = Image.alpha_composite(bg, shadow.filter(ImageFilter.GaussianBlur(size * 0.025)))
    bg.alpha_composite(r, off)
    return bg.convert("RGB")


out = ROOT / "assets"
icon(180, 0.80).save(out / "icon-180.png", optimize=True)
icon(192, 0.80).save(out / "icon-192.png", optimize=True)
icon(512, 0.80).save(out / "icon-512.png", optimize=True)
icon(512, 0.64).save(out / "icon-maskable-512.png", optimize=True)
print("wrote", ", ".join(p.name for p in sorted(out.glob("icon-*.png"))))
