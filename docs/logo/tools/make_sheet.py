import os, re, sys
sys.path.insert(0, os.path.dirname(__file__))
import make_logo as L

INFO = {
    "a-deck": ("A", "Deck", "#1b2332",
        "A hand of three cards fanned from one point: two tilted grey cards behind and an upright front card carrying "
        "an S-bend route that ends in a destination dot. The cards are the app's screens (home, maps, music), the route "
        "says sat-nav, and the fan reads as a deck of cards, not as the two-square copy icon. At 16 px it is a light "
        "block with a blue S and a grey wing either side; the route stroke is 1.25 px and each wing is about 2 px wide. "
        "Weakest point: the gaps between the cards are under 1 px at 16 px, so the wings can merge into the front card, "
        "and the S route is small; the 16 px .ico frame may want a heavier route or no wings."),
    "b-cab": ("B", "Cab", "#1c4fa1",
        "A European cab-over truck seen head-on, reduced to a body, two tall mirrors and two wheels, where the wide "
        "windscreen is the screen. It says truck and screen in one look, with no lettering. At 16 px the cab is an 8 px "
        "white block with a dark 6 px window and mirror tabs either side, a silhouette that survives blur. Weakest point: "
        "it reads as a bus as easily as a truck, and front-view vehicles are stock icon-set shapes, so it is the least "
        "ownable of the four; the mirror arms (1 px at 16 px) fade there."),
    "c-monogram": ("C", "Monogram", "#1b2332",
        "The two initials nested: a solid D, and inside it a C drawn as a route that ends in a destination dot. "
        "It is the only concept that spells the name, and the D echoes a screen bezel. At 16 px it is a bold D-shaped "
        "block with a blue ring (1.4 px stroke, 2 px dot) inside, which still reads as a letter. Weakest point: "
        "a ring inside a D can read as a power or record button at a glance, and it says little about trucks on its own."),
    "d-horizon": ("D", "Horizon", "#1b2332",
        "The view from the cab: the arch of the windscreen or steering-wheel rim over the two edges of a road running to "
        "the horizon, in the map's night route blue. It is the calmest, most HUD-like of the four. At 16 px it is three "
        "strokes, each 1.4 to 1.5 px, so nothing turns to mush. Weakest point: it is abstract; out of context it can "
        "read as a letter A under an arch, or a signal icon, and it does not say screen or deck. (An earlier try with a solid yellow road "
        "was dropped: it read as a warning sign.)"),
}


def body(svg):
    return re.sub(r"^<svg[^>]*>|</svg>\s*$", "", svg.strip())


def sized(svg, w, h=None, extra=""):
    h = h or w
    return svg.replace("<svg ", f'<svg width="{w}" height="{h}" {extra}', 1)


def lum(hex_):
    r, g, b = (int(hex_[i:i + 2], 16) / 255 for i in (1, 3, 5))
    f = lambda c: c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)


def contrast(a, b):
    la, lb = sorted((lum(a), lum(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


PAIRS = {
    "a-deck": [("front card / tile", L.OFF, L.NAVY), ("route / front card", L.ROUTE, L.OFF),
               ("light tile: card / tile", L.NAVY, "#f3f5f8"), ("light tile: route / card", L.NIGHT_ROUTE, L.NAVY)],
    "b-cab": [("cab / tile", "#ffffff", L.BLUE), ("windscreen / cab", L.DEEP, "#ffffff")],
    "c-monogram": [("D / tile", L.OFF, L.NAVY), ("C route / D", L.ROUTE, L.OFF)],
    "d-horizon": [("arch / tile", L.OFF, L.NAVY), ("road / tile", L.NIGHT_ROUTE, L.NAVY)],
}

CSS = """
:root{--page:#0c1015;--panel:#151b22;--line:#26303b;--fg:#e6ebf1;--muted:#97a3b2}
*{box-sizing:border-box}
body{margin:0;background:var(--page);color:var(--fg);font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;padding:24px}
h1{font-size:22px;margin:0 0 4px}
.lede{color:var(--muted);margin:0 0 20px;max-width:980px}
.c{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:18px 20px;margin-bottom:18px;
   display:grid;grid-template-columns:auto 1fr;gap:18px 26px}
.c h2{grid-column:1/-1;margin:0;font-size:18px}
.c h2 span{color:var(--muted);font-weight:500;font-size:13px;margin-left:10px}
.sizes{display:flex;align-items:flex-end;gap:14px}
.sizes figure{margin:0;text-align:center;color:var(--muted);font-size:11px}
.sizes svg{display:block;margin:0 auto 4px}
.right{display:flex;flex-direction:column;gap:12px;min-width:0}
.row{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.sw{width:96px;height:96px;border-radius:14px;display:grid;place-items:center}
.sw.dark{background:#1b2332;color:#ffffff}
.sw.white{background:#ffffff;color:#141a22}
.lock{background:#06080b;border-radius:14px;padding:16px 20px}
.bar{height:48px;width:300px;display:flex;align-items:center;justify-content:center;gap:10px;border-radius:8px}
.bar.d{background:#202020}.bar.l{background:#eeeeee}
.bar i{width:24px;height:24px;border-radius:5px;background:#5a5a5a;display:block}
.bar.l i{background:#b8b8b8}
.bar .on{position:relative;display:grid;place-items:center;width:40px;height:40px;border-radius:5px;background:rgba(255,255,255,.08)}
.bar.l .on{background:rgba(0,0,0,.06)}
.bar .on::after{content:"";position:absolute;bottom:2px;width:16px;height:3px;border-radius:2px;background:#60cdff}
.mask{width:96px;height:96px;overflow:hidden;display:grid;place-items:center;position:relative}
.mask svg{width:96px;height:96px}
.mask.circ{border-radius:50%}.mask.sq{border-radius:22px}
.mask.safe::after{content:"";position:absolute;inset:9.6px;border:1.5px dashed #ff5f8f;border-radius:50%}
.phone{background:#2b3442;border-radius:18px;padding:12px;display:flex;gap:14px}
.phone figure{margin:0;text-align:center;font-size:11px;color:#c2ccdb}
p.why{margin:0;color:#c9d2dd;max-width:780px}
.ct{color:var(--muted);font-size:12px}
"""


def maskable(slug, svg, color):
    # Maskable icons are full-bleed squares: drop the tile's rounded corners, keep the mark.
    sq = svg.replace('rx="112"', 'rx="0"', 1)
    out = []
    for cls, label in (("circ", "circle mask"), ("sq", "rounded mask"), ("sq safe", "80% safe zone")):
        out.append(f'<figure><div class="mask {cls}" style="background:{color}">{sq}</div>{label}</figure>')
    return '<div class="phone">' + "".join(out) + "</div>"


def section(slug):
    letter, word, color, text = INFO[slug]
    files = L.CONCEPTS[slug]
    tile, glyph, lock = files["tile.svg"], files["glyph.svg"], files["lockup.svg"]
    # unique mask ids per inline copy are not needed: copies are identical.
    sizes = "".join(f'<figure>{sized(tile, s)}{s}px</figure>' for s in (256, 64, 32, 16))
    light = ""
    if "tile-light.svg" in files:
        light = (f'<div class="sw white" style="background:#f3f5f8">{sized(files["tile-light.svg"], 72)}</div>'
                 '<span class="ct">tile-light.svg on a light surface</span>')
    cts = " · ".join(f"{n} {contrast(a, b):.1f}:1" for n, a, b in PAIRS[slug])
    bar = lambda cls: (f'<div class="bar {cls}"><i></i><i></i><span class="on">{sized(tile, 24)}</span><i></i><i></i></div>')
    return f"""
<section class="c">
  <h2>{letter} · {word}<span>docs/logo/{slug}/</span></h2>
  <div class="sizes">{sizes}</div>
  <div class="right">
    <div class="row">
      <div class="sw dark">{sized(glyph, 64)}</div>
      <div class="sw white">{sized(glyph, 64)}</div>
      {light}
      <div class="lock">{sized(lock, 398, 90)}</div>
    </div>
    <div class="row">{bar("d")}{bar("l")}{maskable(slug, tile, color)}</div>
    <p class="why">{text}</p>
    <div class="ct">Contrast: {cts}</div>
  </div>
</section>"""


html = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Cab Deck logo concepts</title><style>{CSS}</style></head><body>
<h1>Cab Deck: four logo concepts</h1>
<p class="lede">Each concept: the app tile at 256, 64, 32 and 16 px; the one-colour glyph in white on navy and dark on white;
the boot-screen lockup on dark; the tile in a 48 px Windows taskbar (dark and light); and the phone home-screen icon under a
circle mask, a rounded mask and with the 80% maskable safe zone drawn in pink. Colours come from the app: night navy #1b2332,
route blue #2563eb, night route blue #4f8dff, accent #1c4fa1, text #e6ebf1.</p>
{''.join(section(s) for s in L.CONCEPTS)}
</body></html>
"""

with open(os.path.join(L.OUT, "concepts.html"), "w", encoding="utf-8", newline="\n") as f:
    f.write(html)
for s in L.CONCEPTS:
    print(s, [(n, round(contrast(a, b), 2)) for n, a, b in PAIRS[s]])
