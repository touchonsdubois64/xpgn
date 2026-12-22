#!/usr/bin/env python3
"""Construit public/fonts/XPgnFigurines.ttf à partir des SVG de public/pieces/alpha/.

Correspondances clavier (police « XPgn Figurines ») :
    R D T F C P  (majuscules) = Roi Dame Tour Fou Cavalier Pion BLANCS
    r d t f c p  (minuscules) = Roi Dame Tour Fou Cavalier Pion NOIRS
Les caractères Unicode d'échecs (♔…♙ ♚…♟) donnent les mêmes dessins.

Chaque pièce est une glyphe COULEUR (table COLR/CPAL, comme les emoji) : remplissage clair #f9f9f9 puis contour foncé
#101010, c'est-à-dire exactement le SVG. Les logiciels qui ne gèrent pas les glyphes couleur affichent le contour foncé seul.

Pour changer de dessin (version personnelle) : remplacer les SVG de public/pieces/alpha/ puis relancer
    pip install fonttools
    python3 tools/build-figurine-font.py
"""
import re, pathlib
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.svgLib.path import parse_path
from fontTools.colorLib.builder import buildCOLR, buildCPAL
from fontTools.ttLib import newTable

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / 'public' / 'pieces' / 'alpha'
OUT = ROOT / 'public' / 'fonts' / 'XPgnFigurines.ttf'
UPM = 2048
ASC, DESC = int(UPM * 0.86), int(UPM * 0.14)
PIECES = 'KQRBNP'            # codes anglais des SVG
FRENCH = 'RDTFCP'            # Roi Dame Tour Fou Cavalier Pion

def paths_of(svg):
    out = {}
    for fill, d in re.findall(r'<path[^>]*fill="(#[0-9a-fA-F]+)"[^>]*d="([^"]+)"', svg):
        out.setdefault(fill.lower(), []).append(d)
    return out

SIDE = 120  # marge laissée de chaque côté du dessin, en unités (sur 2048) : la figurine touche presque la coordonnée qui suit

def ink_bounds(ds):
    """Zone réellement dessinée (xMin, yMin, xMax, yMax) par l'ensemble des tracés d'une pièce, dans le repère de la police."""
    pen = BoundsPen(None)
    transform = TransformPen(pen, (1, 0, 0, -1, 0, ASC))
    for d in ds:
        parse_path(d, transform)
    return pen.bounds

def draw(ds, shift=0):
    pen = TTGlyphPen(None)
    transform = TransformPen(Cu2QuPen(pen, 1.0, reverse_direction=True), (1, 0, 0, -1, shift, ASC))
    for d in ds:
        parse_path(d, transform)
    return pen.glyph()

glyphs = {'.notdef': TTGlyphPen(None).glyph(), 'space': TTGlyphPen(None).glyph()}
metrics = {'.notdef': (UPM // 2, 0), 'space': (UPM // 3, 0)}
cmap = {0x20: 'space', 0xA0: 'space'}
colr = {}
for color in 'wb':
    for i, piece in enumerate(PIECES):
        svg = (SRC / f'{color}{piece}.svg').read_text(encoding='utf-8')
        found = paths_of(svg)
        name = f'{color}{piece}'
        everything = found.get('#101010', []) + found.get('#f9f9f9', [])
        x_min, _, x_max, _ = ink_bounds(everything)
        shift = SIDE - x_min                                    # le dessin commence à SIDE
        advance = int(round(x_max - x_min + 2 * SIDE))          # chasse = largeur du dessin : plus de blanc à droite
        glyphs[name] = draw(found.get('#101010', []), shift)    # repli monochrome : le contour foncé
        glyphs[name + '.light'] = draw(found.get('#f9f9f9', []), shift)
        glyphs[name + '.dark'] = glyphs[name]
        for g in (name, name + '.light', name + '.dark'):
            metrics[g] = (advance, SIDE)
        colr[name] = [(name + '.light', 0), (name + '.dark', 1)]
        letter = FRENCH[i] if color == 'w' else FRENCH[i].lower()
        cmap[ord(letter)] = name
        cmap[(0x2654 if color == 'w' else 0x265A) + i] = name

def build(out, color):
    fb = FontBuilder(UPM, isTTF=True)
    fb.setupGlyphOrder(list(glyphs) if color else [g for g in glyphs if not g.endswith(('.light', '.dark'))])
    fb.setupCharacterMap(cmap)
    fb.setupGlyf(glyphs if color else {g: v for g, v in glyphs.items() if not g.endswith(('.light', '.dark'))})
    # la marge gauche déclarée (lsb) doit être égale au bord gauche réel de CHAQUE glyphe, couches claires comprises ;
    # sinon les logiciels décalent la couche (défaut : fond blanc qui déborde à gauche des pièces noires)
    table = fb.font['glyf']
    exact = {}
    for glyph_name, (advance_width, _) in (metrics if color else {g: v for g, v in metrics.items() if not g.endswith(('.light', '.dark'))}).items():
        glyph = table[glyph_name]
        glyph.recalcBounds(table)
        exact[glyph_name] = (advance_width, getattr(glyph, 'xMin', 0) if glyph.numberOfContours else 0)
    fb.setupHorizontalMetrics(exact)
    fb.setupHorizontalHeader(ascent=ASC, descent=-DESC, lineGap=0)
    fb.setupNameTable({
        'familyName': 'XPgn Figurines', 'styleName': 'Regular', 'uniqueFontIdentifier': 'XPgn Figurines Regular 1.0' + ('' if color else ' Mono'),
        'fullName': 'XPgn Figurines', 'psName': 'XPgnFigurines-Regular', 'version': 'Version 1.0',
    })
    # déclarations lues par Windows / Word : jeux de caractères pris en charge (Latin 1), plages Unicode, type de police
    fb.setupOS2(sTypoAscender=ASC, sTypoDescender=-DESC, sTypoLineGap=0, usWinAscent=ASC, usWinDescent=DESC,
                usWeightClass=400, usWidthClass=5, fsType=0, fsSelection=0x40, achVendID='XPGN',
                ulCodePageRange1=0x00000001, ulCodePageRange2=0, sxHeight=int(UPM * 0.5), sCapHeight=int(UPM * 0.7),
                usFirstCharIndex=0x20, usLastCharIndex=0x265F)
    fb.font['OS/2'].ulUnicodeRange1 = 0x00000003      # Latin de base + Latin 1
    fb.font['OS/2'].ulUnicodeRange2 = 1 << (46 - 32)  # symboles divers (pièces d'échecs)
    fb.font['OS/2'].panose.bFamilyType = 5            # symboles
    fb.setupPost()
    fb.font['head'].flags |= 0b11                     # ligne de base à y = 0, bord gauche à x = 0
    fb.font['gasp'] = newTable('gasp')
    fb.font['gasp'].version = 1
    fb.font['gasp'].gaspRange = {0xFFFF: 0x000F}
    if color:
        fb.font['COLR'] = buildCOLR(colr, version=0)
        fb.font['CPAL'] = buildCPAL([[(0xf9 / 255, 0xf9 / 255, 0xf9 / 255, 1.0), (0x10 / 255, 0x10 / 255, 0x10 / 255, 1.0)]])
    out.parent.mkdir(parents=True, exist_ok=True)
    fb.save(str(out))
    print('écrit', out, out.stat().st_size, 'octets')

build(OUT, True)
# variante sans couleur (contour seul) : même nom de famille, à installer À LA PLACE de la précédente si Word ne gère pas les glyphes couleur
build(OUT.with_name('XPgnFigurines-Mono.ttf'), False)
