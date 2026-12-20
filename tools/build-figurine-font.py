#!/usr/bin/env python3
"""Construit public/fonts/XPgnFigurines.ttf à partir des SVG de public/pieces/alpha/.

Chaque pièce devient le caractère Unicode d'échecs correspondant (♔ ♕ ♖ ♗ ♘ ♙ pour les blancs, ♚ ♛ ♜ ♝ ♞ ♟ pour les
noirs). Une police est monochrome : on garde le contour foncé (#101010) de chaque SVG.

Pour remplacer le dessin des figurines (version personnelle, autre jeu libre de droits…), remplacer les SVG puis relancer :
    pip install fonttools
    python3 tools/build-figurine-font.py
"""
import re, sys, pathlib
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.svgLib.path import parse_path

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / 'public' / 'pieces' / 'alpha'
OUT = ROOT / 'public' / 'fonts' / 'XPgnFigurines.ttf'
UPM = 2048
ORDER = 'KQRBNP'
CODES = {('w', p): 0x2654 + i for i, p in enumerate(ORDER)}
CODES.update({('b', p): 0x265A + i for i, p in enumerate(ORDER)})

def dark_paths(svg):
    return [d for fill, d in re.findall(r'<path[^>]*fill="(#[0-9a-fA-F]+)"[^>]*d="([^"]+)"', svg) if fill.lower() == '#101010']

glyphs, cmap, metrics = {'.notdef': TTGlyphPen(None).glyph()}, {}, {'.notdef': (UPM // 2, 0)}
for (color, piece), code in CODES.items():
    svg = (SRC / f'{color}{piece}.svg').read_text(encoding='utf-8')
    pen = TTGlyphPen(None)
    # SVG : y vers le bas, boîte 2048 ; police : y vers le haut, ligne de base à ~ 15 % de la hauteur
    transform = TransformPen(Cu2QuPen(pen, 1.0, reverse_direction=True), (1, 0, 0, -1, 0, UPM * 0.86))
    for d in dark_paths(svg):
        parse_path(d, transform)
    name = f'{color}{piece}'
    glyphs[name] = pen.glyph()
    cmap[code] = name
    metrics[name] = (UPM, 0)

fb = FontBuilder(UPM, isTTF=True)
fb.setupGlyphOrder(list(glyphs))
fb.setupCharacterMap(cmap)
fb.setupGlyf(glyphs)
fb.setupHorizontalMetrics(metrics)
fb.setupHorizontalHeader(ascent=int(UPM * 0.86), descent=-int(UPM * 0.14))
fb.setupNameTable({'familyName': 'XPgn Figurines', 'styleName': 'Regular'})
fb.setupOS2(sTypoAscender=int(UPM * 0.86), sTypoDescender=-int(UPM * 0.14), usWinAscent=int(UPM * 0.86), usWinDescent=int(UPM * 0.14), fsType=0)
fb.setupPost()
OUT.parent.mkdir(parents=True, exist_ok=True)
fb.save(str(OUT))
print('écrit', OUT, OUT.stat().st_size, 'octets')
