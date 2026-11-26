"""Writes the Cab Deck logo concepts into docs/logo/. Every SVG is plain hand-set geometry on a 512 grid."""
import os

OUT = r"E:\REPOS\GAMES\Haulnav\docs\logo"
NAVY, INK, OFF, ROUTE, NIGHT_ROUTE, BLUE, DEEP, SIGN = (
    "#1b2332", "#141a22", "#e6ebf1", "#2563eb", "#4f8dff", "#1c4fa1", "#16336b", "#f5c431")
HEAD = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">'


def tile_bg(color):
    return f'<rect width="512" height="512" rx="112" fill="{color}"/>'


# ---- A: Deck ---------------------------------------------------------------
# A fanned hand of three cards (screens) pivoting on a point below the deck; the front card carries the route.
A_CARD = 'x="160" y="128" width="192" height="232" rx="28"'
A_SIDES = ('<rect {a} transform="rotate(-20 256 440)" fill="{c}"/>'
           '<rect {a} transform="rotate(20 256 440)" fill="{c}"/>')
A_GAP = ('<rect {a} fill="{c}" stroke="{c}" stroke-width="56" stroke-linejoin="round"/>'
         '<rect x="64" y="330" width="384" height="120" fill="{c}"/>')
A_FRONT = '<rect {a} fill="{c}"/>'
A_ROUTE = ('<path d="M206 324V304A44 44 0 0 1 250 260H262A44 44 0 0 0 306 216V212" fill="none" stroke="{c}" stroke-width="40" '
           'stroke-linecap="round"/><circle cx="306" cy="200" r="32" fill="{c}"/>')


def a_mark(ground, sides, front, route):
    return (A_SIDES.format(a=A_CARD, c=sides) + A_GAP.format(a=A_CARD, c=ground)
            + A_FRONT.format(a=A_CARD, c=front) + A_ROUTE.format(c=route))


A_TILE = HEAD + tile_bg(NAVY) + a_mark(NAVY, "#7d8ba3", OFF, ROUTE) + "</svg>"
A_TILE_LIGHT = HEAD + tile_bg("#f3f5f8") + a_mark("#f3f5f8", "#8a96a8", NAVY, NIGHT_ROUTE) + "</svg>"
A_GLYPH = (HEAD + '<mask id="cdA" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">'
           + a_mark("#000", "#fff", "#fff", "#000") + "</mask>"
           '<rect width="512" height="512" fill="currentColor" mask="url(#cdA)"/></svg>')


# ---- B: Cab (chosen) -------------------------------------------------------
# A cab-over truck head-on. Main drawing for 48 px and up: square cab, wide windscreen, grille slot, a separate
# bumper wider than the cab, wheels set wide under it, mirror heads 48 wide on 48-tall arms (1.5 px at 16 px).
B_BODY = ('<rect x="64" y="120" width="48" height="112" rx="20"/><rect x="400" y="120" width="48" height="112" rx="20"/>'
          '<rect x="96" y="136" width="40" height="48"/><rect x="376" y="136" width="40" height="48"/>'
          '<rect x="120" y="100" width="272" height="212" rx="40"/>'
          '<rect x="104" y="336" width="304" height="40" rx="16"/>'
          '<rect x="136" y="360" width="72" height="52" rx="16"/><rect x="304" y="360" width="72" height="52" rx="16"/>')
B_SCREEN = '<rect x="148" y="128" width="216" height="104" rx="22" fill="{c}"/>'
B_GRILLE = '<rect x="192" y="256" width="128" height="32" rx="16" fill="{c}"/>'
B_TILE = (HEAD + tile_bg(BLUE) + f'<g fill="#ffffff">{B_BODY}</g>'
          + B_SCREEN.format(c=DEEP) + B_GRILLE.format(c=BLUE) + "</svg>")
B_GLYPH = (HEAD + '<mask id="cdB" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">'
           f'<g fill="#fff">{B_BODY}</g>' + B_SCREEN.format(c="#000")
           + B_GRILLE.format(c="#000") + "</mask>"
           '<rect width="512" height="512" fill="currentColor" mask="url(#cdB)"/></svg>')

# Small variant for the 16-32 px frames: every edge on the 32-unit grid (one pixel at 16 px), no grille or bumper
# gap, mirrors as 2 px ears on 2 px arms, wheels 2 px wide and 4 px apart.
B_SMALL_BODY = ('<rect x="32" y="128" width="64" height="128" rx="16"/><rect x="416" y="128" width="64" height="128" rx="16"/>'
                '<rect x="80" y="128" width="64" height="64"/><rect x="368" y="128" width="64" height="64"/>'
                '<rect x="128" y="96" width="256" height="256" rx="32"/>'
                '<rect x="128" y="320" width="64" height="96" rx="16"/><rect x="320" y="320" width="64" height="96" rx="16"/>')
B_SMALL_SCREEN = '<rect x="160" y="128" width="192" height="96" rx="16" fill="{c}"/>'
B_TILE_SMALL = (HEAD + '<rect width="512" height="512" rx="96" fill="' + BLUE + '"/>'
                + f'<g fill="#ffffff">{B_SMALL_BODY}</g>' + B_SMALL_SCREEN.format(c=DEEP) + "</svg>")


def b_square(scale):
    """Full-bleed square (no rounded corners) with the mark scaled about the centre: maskable / apple-touch."""
    inner = B_TILE[len(HEAD):-len("</svg>")].replace('rx="112"', 'rx="0"', 1)
    bg, mark = inner.split("/>", 1)
    return (HEAD + bg + "/>" + f'<g transform="translate(256 256) scale({scale}) translate(-256 -256)">'
            + mark + "</g></svg>")


# ---- C: Monogram -----------------------------------------------------------
C_D = '<path d="M136 128H248A128 128 0 0 1 248 384H136Z" fill="{c}"/>'
C_C = ('<path d="M301.25 210.75A64 64 0 1 0 301.25 301.25" fill="none" stroke="{c}" stroke-width="44" '
       'stroke-linecap="round"/><circle cx="301.25" cy="210.75" r="32" fill="{c}"/>')
C_TILE = HEAD + tile_bg(NAVY) + C_D.format(c=OFF) + C_C.format(c=ROUTE) + "</svg>"
C_GLYPH = (HEAD + '<mask id="cdC" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">'
           + C_D.format(c="#fff") + C_C.format(c="#000") + "</mask>"
           '<rect width="512" height="512" fill="currentColor" mask="url(#cdC)"/></svg>')


# ---- D: Horizon ------------------------------------------------------------
D_ARCH = ('<path d="M120 276A136 136 0 0 1 392 276" fill="none" stroke="{c}" stroke-width="48" '
          'stroke-linecap="round"/>')
# The two edges of a straight road converging on the horizon.
D_ROAD = ('<path d="M180 384L240 216M332 384L272 216" fill="none" stroke="{c}" stroke-width="44" '
          'stroke-linecap="round"/>')
D_TILE = HEAD + tile_bg(NAVY) + D_ARCH.format(c=OFF) + D_ROAD.format(c=NIGHT_ROUTE) + "</svg>"
D_GLYPH = (HEAD + '<mask id="cdD" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">'
           + D_ARCH.format(c="#fff") + D_ROAD.format(c="#fff") + "</mask>"
           '<rect width="512" height="512" fill="currentColor" mask="url(#cdD)"/></svg>')


# ---- Wordmark "Cab Deck", geometric monoline, cap height 100 -----------------
WORD = ('<g fill="none" stroke="{c}" stroke-width="16" stroke-linecap="round" stroke-linejoin="round">'
        '<path d="M77 17.8A42 42 0 1 0 77 82.2"/>'                                   # C
        '<g transform="translate(101 0)"><circle cx="34" cy="66" r="26"/><path d="M60 40V92"/></g>'  # a
        '<g transform="translate(185 0)"><path d="M8 8V92"/><circle cx="34" cy="66" r="26"/></g>'   # b
        '<g transform="translate(297 0)"><path d="M8 8V92H40A42 42 0 0 0 40 8Z"/></g>'              # D
        '<g transform="translate(403 0)"><path d="M8 66H60A26 26 0 1 0 52.4 84.4"/></g>'            # e
        '<g transform="translate(487 0)"><path d="M52.4 47.6A26 26 0 1 0 52.4 84.4"/></g>'          # c
        '<g transform="translate(564 0)"><path d="M8 8V92M54 40L10 76M28 61L56 92"/></g>'           # k
        '</g>')


def lockup(tile_svg):
    inner = tile_svg[len(HEAD):-len("</svg>")]
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 884 200">'
            f'<svg x="0" y="0" width="200" height="200" viewBox="0 0 512 512">{inner}</svg>'
            f'<g transform="translate(256 50)">{WORD.format(c=OFF)}</g></svg>')


CONCEPTS = {
    "a-deck": {"tile.svg": A_TILE, "tile-light.svg": A_TILE_LIGHT, "glyph.svg": A_GLYPH, "lockup.svg": lockup(A_TILE)},
    "b-cab": {"tile.svg": B_TILE, "tile-small.svg": B_TILE_SMALL, "tile-maskable.svg": b_square(0.82),
              "glyph.svg": B_GLYPH, "lockup.svg": lockup(B_TILE)},
    "c-monogram": {"tile.svg": C_TILE, "glyph.svg": C_GLYPH, "lockup.svg": lockup(C_TILE)},
    "d-horizon": {"tile.svg": D_TILE, "glyph.svg": D_GLYPH, "lockup.svg": lockup(D_TILE)},
}

if __name__ == "__main__":
    for slug, files in CONCEPTS.items():
        os.makedirs(os.path.join(OUT, slug), exist_ok=True)
        for name, svg in files.items():
            with open(os.path.join(OUT, slug, name), "w", encoding="utf-8", newline="\n") as f:
                f.write(svg + "\n")
    print("written")
