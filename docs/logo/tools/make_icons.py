"""Cab Deck's app and phone icons from logo B's PNGs (docs/logo/b-cab/png, made by make_logo.py).

The full tile for 48 px and up; the small-size tile (thicker parts, fewer of them) below that, where the full one's
details blur. Run from the repo root: python docs/logo/tools/make_icons.py
"""

from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[3]
PNG = ROOT / "docs/logo/b-cab/png"
ICONS = ROOT / "app/icons"
PUBLIC = ROOT / "ui/public"

FULL = Image.open(PNG / "tile-1024.png").convert("RGBA")
SMALL = Image.open(PNG / "tile-small-1024.png").convert("RGBA")
SQUARE = Image.open(PNG / "square-1024.png").convert("RGB")
MASKABLE = Image.open(PNG / "maskable-1024.png").convert("RGB")


def tile(size: int) -> Image.Image:
    return (SMALL if size < 48 else FULL).resize((size, size), Image.LANCZOS)


def main() -> None:
    # Tauri's set (same names and sizes as before: the bundle, the Windows Store logos, the tablet's shop icon).
    for name, size in {
        "32x32.png": 32,
        "64x64.png": 64,
        "128x128.png": 128,
        "128x128@2x.png": 256,
        "icon.png": 512,
        "source.png": 1024,
        "Square30x30Logo.png": 30,
        "Square44x44Logo.png": 44,
        "Square71x71Logo.png": 71,
        "Square89x89Logo.png": 89,
        "Square107x107Logo.png": 107,
        "Square142x142Logo.png": 142,
        "Square150x150Logo.png": 150,
        "Square284x284Logo.png": 284,
        "Square310x310Logo.png": 310,
        "StoreLogo.png": 50,
    }.items():
        tile(size).save(ICONS / name, optimize=True)

    # Windows: each size drawn on its own, so 16-32 px get the small tile.
    ico_sizes = [16, 24, 32, 48, 64, 256]
    frames = [tile(s) for s in ico_sizes]
    frames[-1].save(ICONS / "icon.ico", format="ICO", sizes=[(s, s) for s in ico_sizes], append_images=frames[:-1])

    FULL.save(ICONS / "icon.icns", format="ICNS")

    # The page's logo (boot screen, shell, companion, phone tab icon): same name and size as before.
    FULL.resize((264, 264), Image.LANCZOS).save(PUBLIC / "haulnav.png", optimize=True)
    # Phone home screen: iOS rounds its corners itself (full bleed, no transparency); Android's maskable keeps the
    # cab inside the safe circle.
    SQUARE.resize((180, 180), Image.LANCZOS).save(PUBLIC / "apple-touch-icon.png", optimize=True)
    MASKABLE.resize((512, 512), Image.LANCZOS).save(PUBLIC / "icon-maskable-512.png", optimize=True)
    # The web manifest's icons (ui/public/manifest.webmanifest): Chrome wants a 192 and a 512 to install the page as an
    # app. The full tile, as the tab and the desktop show it; the maskable one above is for Android's own shapes.
    for size in (192, 512):
        FULL.resize((size, size), Image.LANCZOS).save(PUBLIC / f"icon-{size}.png", optimize=True)


if __name__ == "__main__":
    main()
