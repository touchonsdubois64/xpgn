// ==================================================
// EXPORT WORD (.docx) de la liste des coups et des commentaires
// ==================================================
//
// Le document est construit à partir de ce que le navigateur affiche : on parcourt le DOM de la liste des coups et on lit
// les styles réellement calculés (gras, italique, souligné, barré, couleur, surlignage, exposant, indice, taille, police,
// alignement). Chaque élément « bloc » devient un paragraphe Word, un tableau devient un tableau Word, une image est
// intégrée en PNG, une section (1 ou 2 colonnes) devient une section Word.
//
// Un .docx est une archive zip de fichiers XML : l'archive est écrite ici sans compression (méthode « stockée »).
//
//   buildDocx(root, { cols })  →  Promise<Blob>
//     root   élément qui contient la liste des coups (#moves)
//     cols   colonnes de la première section (1 ou 2) quand la liste n'est pas découpée en sections
// ==================================================

const TWIP_PER_PX = 15; // 1 px = 15 twips (1/1440 pouce) à 96 dpi
const PAGE = { width: 11906, height: 16838, margin: 1134 }; // A4, marges 2 cm
const TEXT_WIDTH = PAGE.width - 2 * PAGE.margin;
import { zoneRuns, FIGURINE_FONT as HF_FIGURINE_FONT, ZONES } from './headerfooter.js';

const FIGURINE_FONT = HF_FIGURINE_FONT;
// lettres de la police « XPgn Figurines » : R D T F C P = Roi Dame Tour Fou Cavalier Pion, majuscules = blancs, minuscules = noirs
const FIGURINE_LETTERS = { K: ['R', 'r'], Q: ['D', 'd'], R: ['T', 't'], B: ['F', 'f'], N: ['C', 'c'], P: ['P', 'p'] };
const PIECE_EM = 1.25; // taille des figurines des coups, en fraction de la taille du texte (sauf choix contraire dans le menu « Coups »)

/** « rgb(12, 34, 56) » → « 0C2238 » (null si la couleur est transparente). */
function cssColorToHex(color) {
  const match = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(color || '');
  if (!match) return null;
  return [match[1], match[2], match[3]].map((v) => Number(v).toString(16).padStart(2, '0')).join('').toUpperCase();
}

const esc = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ---------- archive zip (sans compression) ----------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** files : [{ name, data: Uint8Array }] → Blob zip */
export function zipStore(files) {
  const encoder = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const crc = crc32(file.data);
    const header = new DataView(new ArrayBuffer(30));
    header.setUint32(0, 0x04034b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(6, 0x0800, true); // noms en UTF-8
    header.setUint16(8, 0, true); // stocké
    header.setUint16(10, 0, true);
    header.setUint16(12, 0x21, true); // 1980-01-01
    header.setUint32(14, crc, true);
    header.setUint32(18, file.data.length, true);
    header.setUint32(22, file.data.length, true);
    header.setUint16(26, name.length, true);
    header.setUint16(28, 0, true);
    parts.push(header.buffer, name, file.data);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(8, 0x0800, true);
    entry.setUint16(10, 0, true);
    entry.setUint16(12, 0, true);
    entry.setUint16(14, 0x21, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, file.data.length, true);
    entry.setUint32(24, file.data.length, true);
    entry.setUint16(28, name.length, true);
    entry.setUint32(42, offset, true);
    central.push(entry.buffer, name);
    offset += 30 + name.length + file.data.length;
  }
  const centralSize = central.reduce((sum, part) => sum + (part.byteLength ?? part.length), 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}

// ---------- styles calculés → propriétés Word ----------

function hex(color) {
  const match = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(color || '');
  if (!match) return null;
  if (match[4] !== undefined && parseFloat(match[4]) === 0) return null;
  return [match[1], match[2], match[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('').toUpperCase();
}

function runProperties(style, inherited, tag) {
  const decoration = new Set([...(inherited.decoration || []), ...(style.textDecorationLine || '').split(' ')]);
  const background = hex(style.backgroundColor) || inherited.background || null;
  const align = style.verticalAlign;
  const script = tag === 'SUP' || align === 'super' ? 'superscript' : tag === 'SUB' || align === 'sub' ? 'subscript' : inherited.script || null;
  return {
    bold: parseInt(style.fontWeight, 10) >= 600,
    italic: style.fontStyle === 'italic',
    decoration: [...decoration],
    color: hex(style.color),
    background,
    script,
    size: Math.max(8, Math.round(parseFloat(style.fontSize) * 1.5)), // px → demi-points
    font: (style.fontFamily || '').split(',')[0].replace(/["']/g, '').trim(),
  };
}

function runXml(text, props, extra = {}) {
  if (text === '') return '';
  let xml = '<w:r><w:rPr>';
  const font = extra.font || props.font;
  if (font) xml += `<w:rFonts w:ascii="${esc(font)}" w:hAnsi="${esc(font)}" w:cs="${esc(font)}"/>`;
  if (props.bold) xml += '<w:b/>';
  if (props.italic) xml += '<w:i/>';
  if (props.decoration.includes('line-through')) xml += '<w:strike/>';
  if (props.color) xml += `<w:color w:val="${props.color}"/>`;
  xml += `<w:sz w:val="${props.size}"/>`;
  if (props.decoration.includes('underline')) xml += '<w:u w:val="single"/>';
  if (props.background) xml += `<w:shd w:val="clear" w:color="auto" w:fill="${props.background}"/>`;
  if (props.script) xml += `<w:vertAlign w:val="${props.script}"/>`;
  xml += `</w:rPr><w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
  return xml;
}


// ---------- police de figurines embarquée (obfusquée comme l'exige Word) ----------

const hexToBytes = (text) => Uint8Array.from(text.match(/../g).map((pair) => parseInt(pair, 16)));

function newGuid() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const h = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  return `{${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}}`;
}

/** Word attend les 32 premiers octets de la police combinés (XOR) avec la clé GUID lue à l'envers. */
function obfuscateFont(data, guid) {
  const key = hexToBytes(guid.replace(/[{}-]/g, '')).reverse();
  const out = new Uint8Array(data);
  for (let i = 0; i < 32 && i < out.length; i++) out[i] ^= key[i % 16];
  return out;
}

async function loadFigurineFont() {
  try {
    const response = await fetch(new URL('fonts/XPgnFigurines.ttf', document.baseURI).href);
    if (!response.ok) return null;
    return new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    return null; // sans la police embarquée, Word remplace par une police d'échecs de son choix
  }
}

// ---------- construction du document ----------

export async function buildDocx(root, { cols = 1, headerFooter = null, figurines = 'font' } = {}) {
  const media = []; // { name, data }
  const mediaBySource = new Map();
  let imageCount = 0;

  async function imagePng(image, { transparent = false, zoom = 2 } = {}) {
    const rect = image.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width || image.naturalWidth || 200));
    const height = Math.max(1, Math.round(rect.height || image.naturalHeight || 200));
    const cacheKey = image.src + (transparent ? '|t' : '');
    if (!mediaBySource.has(cacheKey)) {
      if (!image.complete) await new Promise((resolve) => { image.onload = resolve; image.onerror = resolve; });
      // qualité : au moins la définition de l'image d'origine (PNG haute qualité du diagramme) ; un dessin vectoriel est tramé en grand
      const vector = /^data:image\/svg|\.svg(\?|$)/i.test(image.src);
      const natural = !vector && image.naturalWidth ? image.naturalWidth / width : 1;
      const scale = Math.min(Math.max(zoom, natural, vector ? 5 : 0), 2600 / Math.max(width, height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext('2d');
      if (!transparent) {
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, canvas.width, canvas.height);
      }
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) return null;
      imageCount++;
      const entry = { id: 'rImg' + imageCount, name: 'image' + imageCount + '.png', data: new Uint8Array(await blob.arrayBuffer()) };
      media.push(entry);
      mediaBySource.set(cacheKey, entry);
    }
    return { entry: mediaBySource.get(cacheKey), width, height };
  }

  function drawingXml(entry, width, height, index, lower = 0) {
    const cx = Math.round(width * 9525);
    const cy = Math.round(height * 9525);
    return (
      `<w:r>${lower ? `<w:rPr><w:position w:val="-${lower}"/></w:rPr>` : ''}<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>` +
      `<wp:docPr id="${index}" name="Image ${index}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
      '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>' +
      `<pic:nvPicPr><pic:cNvPr id="${index}" name="${esc(entry.name)}"/><pic:cNvPicPr/></pic:nvPicPr>` +
      `<pic:blipFill><a:blip r:embed="${entry.id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
      `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
      '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>'
    );
  }

  // Sections : [{ cols, xml: [ ... ] }]
  const sections = [{ cols, xml: [] }];
  const output = () => sections[sections.length - 1].xml;

  // paragraphe en cours de construction
  let runs = [];
  let baseAlign = 'left'; // alignement des coups (justifié si choisi dans l'éditeur)
  let lead = 0; // espacement d'un bloc de texte à ajouter devant son premier paragraphe
  let baseLine = 276; // interligne des coups, en 240e de ligne (Word : 240 = simple)
  const FONT_LINE = 1.15; // hauteur de ligne « simple » de Word, en fraction de la taille de police
  /** Hauteur d'une ligne d'un élément, mesurée sur l'écran (px) : hauteur de l'élément / nombre de lignes ; 0 si la mesure est impossible. */
  const linePitch = (element) => {
    try {
      const range = document.createRange();
      range.selectNodeContents(element);
      const lines = [];
      for (const rect of range.getClientRects()) {
        if (rect.height < 1 || rect.width < 1) continue;
        const line = lines.find((l) => Math.min(l.bottom, rect.bottom) - Math.max(l.top, rect.top) > 0.5 * Math.min(l.bottom - l.top, rect.height));
        if (line) {
          line.top = Math.min(line.top, rect.top);
          line.bottom = Math.max(line.bottom, rect.bottom);
        } else lines.push({ top: rect.top, bottom: rect.bottom });
      }
      const height = element.getBoundingClientRect().height;
      return lines.length && height > 0 ? height / lines.length : 0;
    } catch (error) {
      return 0;
    }
  };

  /** Pas réel des lignes de coups (px) dans un conteneur : médiane des écarts entre lignes consécutives de boutons de coups. */
  const movePitch = (container) => {
    const tops = [];
    for (const move of container.querySelectorAll('.move-text')) {
      if (move.closest('.xblock')) continue;
      const rect = move.getBoundingClientRect();
      if (rect.height < 1) continue;
      const centre = rect.top + rect.height / 2;
      if (!tops.length || Math.abs(centre - tops[tops.length - 1]) > 8) tops.push(centre);
    }
    const gaps = [];
    for (let i = 1; i < tops.length; i++) {
      const gap = tops[i] - tops[i - 1];
      if (gap > 8 && gap < 60) gaps.push(gap);
    }
    gaps.sort((a, b) => a - b);
    return gaps.length ? gaps[Math.floor(gaps.length / 2)] : 0;
  };

  /** Interligne CSS (ex. 1,55 × la taille) converti pour Word, pour que l'espacement soit celui de l'écran et du PDF. */
  const lineOf = (style) => {
    const lineHeight = parseFloat(style.lineHeight);
    const fontSize = parseFloat(style.fontSize);
    if (!(lineHeight > 0) || !(fontSize > 0)) return baseLine;
    return Math.max(200, Math.min(600, Math.round((lineHeight / fontSize / FONT_LINE) * 240)));
  };
  let baseRule = 'auto'; // « atLeast » quand l'interligne vient d'une mesure faite à l'écran
  let paragraph = { align: 'left', left: 0, hanging: 0, spaceBefore: 0, spaceAfter: 0, line: 276, rule: 'auto' };
  let pending = false; // le paragraphe contient-il quelque chose (même vide, après un <br>) ?

  let baseLeft = 0; // retrait de la variante en cours (conservé à travers les blocs de texte et diagrammes)
  let carry = 0; // espace sous un bloc de texte, à placer avant le paragraphe suivant
  const resetParagraph = (settings = {}) => {
    paragraph = { align: baseAlign, left: baseLeft, hanging: 0, spaceBefore: 0, spaceAfter: 0, line: baseLine, rule: baseRule, ...settings };
  };
  function flush(force = false) {
    if (runs.length === 0 && !force) return;
    paragraph.spaceBefore += carry;
    carry = 0;
    const properties =
      `<w:pPr>${paragraph.align !== 'left' ? `<w:jc w:val="${paragraph.align === 'justify' ? 'both' : paragraph.align}"/>` : ''}` +
      `<w:spacing w:before="${paragraph.spaceBefore}" w:after="${paragraph.spaceAfter}" w:line="${paragraph.line}" w:lineRule="${paragraph.rule || 'auto'}"/>` +
      (paragraph.left || paragraph.hanging ? `<w:ind w:left="${paragraph.left}"${paragraph.hanging ? ` w:hanging="${paragraph.hanging}"` : ''}/>` : '') +
      '</w:pPr>';
    output().push('<w:p>' + properties + runs.join('') + '</w:p>');
    runs = [];
    pending = false;
  }

  const alignOf = (style) => {
    const value = style.textAlign;
    return value === 'center' || value === 'right' || value === 'justify' ? value : 'left';
  };

  const isHidden = (element) => {
    if (element.hidden) return true;
    const cls = element.classList;
    if (cls.contains('page-spacer') || cls.contains('page-hf') || cls.contains('var-btn') || cls.contains('var-toggle') || cls.contains('thinking') || cls.contains('preview-back')) return true;
    if (element.tagName === 'svg' || element.tagName === 'SCRIPT' || element.tagName === 'STYLE') return true;
    // boutons d'interface (annotations liées au coup…) : seuls les coups sont du texte
    if (element.tagName === 'BUTTON' && !cls.contains('move-text')) return true;
    return getComputedStyle(element).display === 'none';
  };

  async function walkChildren(element, inherited) {
    for (const child of [...element.childNodes]) await walk(child, inherited);
  }

  async function listItems(element, inherited, ordered, depth) {
    let counter = 0;
    for (const item of [...element.children]) {
      if (item.tagName === 'LI') {
        counter++;
        flush();
        const style = getComputedStyle(item);
        resetParagraph({ align: alignOf(style), line: lineOf(style), left: baseLeft + 360 * depth + 360, hanging: 360, spaceBefore: 40, spaceAfter: 40 });
        const props = runProperties(style, inherited, 'LI');
        runs.push(runXml(ordered ? counter + '.\u00a0' : '•\u00a0', props));
        await walkChildren(item, props);
        flush();
        resetParagraph();
      } else if (item.tagName === 'UL' || item.tagName === 'OL') await listItems(item, inherited, item.tagName === 'OL', depth + 1);
    }
  }

  async function table(element, inherited) {
    flush();
    const rows = [...element.querySelectorAll('tr')];
    const count = Math.max(1, ...rows.map((row) => row.cells.length));
    const width = Math.floor(TEXT_WIDTH / count);
    let xml = '<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>';
    for (const side of ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']) xml += `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="999999"/>`;
    xml += '</w:tblBorders></w:tblPr><w:tblGrid>' + `<w:gridCol w:w="${width}"/>`.repeat(count) + '</w:tblGrid>';
    const saved = { runs, paragraph, out: output().length };
    for (const row of rows) {
      xml += '<w:tr>';
      for (const cell of row.cells) {
        const cellStart = output().length;
        runs = [];
        resetParagraph({ left: 0, spaceBefore: 20, spaceAfter: 20 });
        const style = getComputedStyle(cell);
        const props = runProperties(style, inherited, cell.tagName);
        if (cell.tagName === 'TH') props.bold = true;
        await walkChildren(cell, props);
        flush(true);
        const content = output().splice(cellStart).join('');
        xml += `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>${content}</w:tc>`;
      }
      xml += '</w:tr>';
    }
    xml += '</w:tbl>';
    runs = saved.runs;
    output().push(xml);
    output().push('<w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr></w:p>'); // Word exige un paragraphe après un tableau
    resetParagraph();
  }

  async function walk(node, inherited) {
    if (node.nodeType === 3) {
      const text = node.nodeValue.replace(/[\n\r\t]+/g, ' ');
      if (text.trim() === '' && runs.length === 0) return; // espaces en début de paragraphe
      const style = getComputedStyle(node.parentElement);
      const props = runProperties(style, { ...inherited, decoration: inherited.decoration }, node.parentElement.tagName);
      props.decoration = [...new Set([...(inherited.decoration || []), ...props.decoration])];
      runs.push(runXml(text, props));
      pending = true;
      return;
    }
    if (node.nodeType !== 1 || isHidden(node)) return;
    const tag = node.tagName;
    const style = getComputedStyle(node);

    if (tag === 'BR') {
      const following = node.nextElementSibling;
      if (following && following.classList.contains('variation') && getComputedStyle(following).display === 'block') return; // la variante en retrait commence déjà une ligne
      runs.push('<w:r><w:br/></w:r>');
      pending = true;
      return;
    }
    if (tag === 'IMG') {
      if (node.classList.contains('notation-piece')) {
        const found = /\/([wb])([KQRBNP])\.svg/.exec(node.getAttribute('src') || node.src || '');
        const sizeHolder = node.closest('.xsub[data-piece-size], .xsection[data-piece-size]');
        const wanted = Number((sizeHolder || root).dataset.pieceSize) || Number(root.dataset.pieceSize) || PIECE_EM;
        const textSize = parseFloat(getComputedStyle(node).fontSize) || 16;
        if (figurines === 'font' && found) {
          // texte modifiable : une lettre de la police « XPgn Figurines » (police embarquée dans le fichier)
          const parentProps = runProperties(getComputedStyle(node.parentElement), { ...inherited, decoration: inherited.decoration }, node.parentElement.tagName);
          parentProps.decoration = [...new Set([...(inherited.decoration || []), ...parentProps.decoration])];
          const letterProps = { ...parentProps, bold: false, size: Math.round(parentProps.size * wanted) }; // figurine toujours en style normal, même dans une variante en gras
          runs.push(runXml(FIGURINE_LETTERS[found[2]][found[1] === 'w' ? 0 : 1], letterProps, { font: FIGURINE_FONT }));
          pending = true;
          return;
        }
        // image PNG transparente du SVG Alpha2 (s'affiche dans tous les Word, même sans la police)
        const picture = await imagePng(node, { transparent: true, zoom: 5 });
        if (picture) {
          const side = Math.round(textSize * wanted * 10) / 10;
          const lowered = Math.round(textSize * 0.14 * 1.5); // vertical-align: -.14em, en demi-points
          runs.push(drawingXml(picture.entry, side, side, imageCount + media.length, lowered));
          pending = true;
        }
        return;
      }
      const image = await imagePng(node);
      if (image) {
        runs.push(drawingXml(image.entry, image.width, image.height, imageCount + media.length));
        pending = true;
      }
      return;
    }
    if (tag === 'TABLE') return table(node, inherited);
    if (tag === 'UL' || tag === 'OL') {
      flush();
      return listItems(node, inherited, tag === 'OL', 0);
    }
    if (tag === 'HR') {
      flush();
      const kind = { dashed: 'dashed', dotted: 'dotted', double: 'double' }[style.borderTopStyle] || 'single';
      const size = Math.max(2, Math.round((parseFloat(style.borderTopWidth) || 1) * 6));
      output().push(`<w:p><w:pPr><w:pBdr><w:bottom w:val="${kind}" w:sz="${size}" w:space="1" w:color="${hex(style.borderTopColor) || '999999'}"/></w:pBdr></w:pPr></w:p>`);
      return;
    }

    const props = runProperties(style, inherited, tag);
    props.decoration = [...new Set([...(inherited.decoration || []), ...props.decoration])];
    // saut de colonne là où l'écran passe dans la colonne de droite
    const section = node.closest('.xsection[data-cols="2"]');
    if (section && !section.dataset.docxBroken && (tag === 'P' || node.classList.contains('move-number') || node.classList.contains('move-text'))) {
      const box = section.getBoundingClientRect();
      const first = node.getClientRects()[0];
      if (first && first.left > box.left + box.width / 2) {
        section.dataset.docxBroken = '1';
        flush();
        runs.push('<w:r><w:br w:type="column"/></w:r>');
      }
    }
    if (node.classList.contains('nag-pos')) runs.push(runXml('\u00a0', props)); // marge CSS = espace dans Word
    // marges des boutons de coups : rendues par une espace fine
    if (node.classList.contains('move-text')) {
      const gap = ['paddingLeft', 'paddingRight', 'marginLeft', 'marginRight'].reduce((sum, key) => sum + (parseFloat(style[key]) || 0), 0);
      await walkChildren(node, props);
      if (gap >= 3) runs.push(runXml('\u2009', props));
      return;
    }
    if (node.classList.contains('variation') && style.display === 'block') {
      // variante en retrait (réglage « Retrait des variantes ») : un paragraphe Word décalé à gauche
      flush();
      const outerLeft = baseLeft;
      baseLeft += Math.max(0, Math.round(parseFloat(style.marginLeft) * TWIP_PER_PX) || 0);
      resetParagraph();
      await walkChildren(node, props);
      flush();
      baseLeft = outerLeft;
      resetParagraph();
      return;
    }
    const isBlockTag = ['P', 'H1', 'H2', 'H3', 'H4', 'BLOCKQUOTE'].includes(tag);
    const isXblock = node.classList.contains('xblock');
    const inlineBlock = isXblock && node.dataset.inline === '1' && !node.querySelector('img, table, ul, ol, h1, h2, h3, h4, hr');

    if (isXblock && !inlineBlock) props.background = hex(style.backgroundColor); // un bloc de texte n'hérite pas du surlignage de la variante (comme à l'écran)
    if (isBlockTag || (isXblock && !inlineBlock)) {
      flush();
      const fullTwips = (value) => Math.round(parseFloat(value) * TWIP_PER_PX) || 0;
      // espacement extérieur d'un bloc de texte (marge + marge intérieure) : reporté sur son premier et son dernier paragraphe,
      // sinon il disparaîtrait (le bloc lui-même ne produit aucun paragraphe) et le Word serait plus compact que l'écran
      const outerBefore = isXblock ? fullTwips(style.marginTop) + fullTwips(style.paddingTop) : 0;
      const outerAfter = isXblock ? fullTwips(style.marginBottom) + fullTwips(style.paddingBottom) : 0;
      let spaceBefore = (isXblock ? 0 : Math.round(parseFloat(style.marginTop) * TWIP_PER_PX * 0.5) || 0) + lead;
      let spaceAfter = isXblock ? 0 : Math.round(parseFloat(style.marginBottom) * TWIP_PER_PX * 0.5) || 0;
      lead = isXblock ? outerBefore : 0;
      let line = lineOf(style);
      let rule = 'auto';
      const measured = tag === 'P' ? linePitch(node) : 0;
      if (measured > 0) {
        line = Math.round(measured * TWIP_PER_PX); // hauteur de ligne réellement affichée
        rule = 'atLeast';
      }
      // paragraphe d'une grande image (diagramme) : interligne simple (Word agrandirait l'image) et le surplus de hauteur
      // de la ligne à l'écran (image alignée au milieu du texte) est rendu en espacement
      const pictures = tag === 'P' ? [...node.querySelectorAll('img:not(.notation-piece)')] : [];
      if (pictures.length === 1 && node.textContent.trim() === '') {
        const extra = Math.max(0, node.getBoundingClientRect().height - pictures[0].getBoundingClientRect().height);
        line = 240;
        rule = 'auto';
        spaceBefore += Math.round((extra / 2) * TWIP_PER_PX);
        spaceAfter += Math.round((extra / 2) * TWIP_PER_PX);
      }
      resetParagraph({
        align: alignOf(style),
        line,
        rule,
        left: baseLeft + (tag === 'BLOCKQUOTE' ? 720 : 0),
        spaceBefore: isXblock ? 0 : spaceBefore,
        spaceAfter,
      });
      if (!isXblock) lead = 0;
      const before = output().length;
      await walkChildren(node, props);
      lead = 0;
      const onlyBreak = tag === 'P' && runs.length === 1 && runs[0] === '<w:r><w:br/></w:r>';
      if (onlyBreak) runs = [];
      flush(onlyBreak);
      // paragraphe vide : visible à l'écran, il doit l'être aussi dans Word
      if (tag === 'P' && output().length === before && node.getBoundingClientRect().height > 4) flush(true);
      resetParagraph();
      if (isXblock) carry += outerAfter;
      return;
    }
    await walkChildren(node, props);
  }

  // ---- parcours : sections (<div class="xsection">) ou liste à plat ----
  const base = { decoration: [], background: null, script: null };
  const rootStyle = getComputedStyle(root);
  baseAlign = alignOf(rootStyle);
  baseLine = lineOf(rootStyle);
  const rootPitch = movePitch(root);
  if (rootPitch > 0) {
    baseLine = Math.round(rootPitch * TWIP_PER_PX); // pas de ligne mesuré à l'écran (figurines comprises)
    baseRule = 'atLeast';
  }
  resetParagraph();
  const rootProps = { ...runProperties(rootStyle, base, 'DIV'), background: null };
  const containers = [...root.children].some((child) => child.classList && child.classList.contains('xsection')) ? [...root.children] : null;
  if (containers) {
    let first = true;
    for (const child of containers) {
      if (child.classList.contains('xsection')) {
        if (!first) {
          flush();
          sections.push({ cols: child.dataset.cols === '2' ? 2 : 1, xml: [] });
          // saut de page porté par un paragraphe minuscule : la section reste « continue », donc Word équilibre les colonnes qui précèdent
          if (child.dataset.newpage === '1') output().push('<w:p><w:pPr><w:pageBreakBefore/><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr></w:p>');
        } else sections[0].cols = child.dataset.cols === '2' ? 2 : 1;
        first = false;
        const sectionStyle = getComputedStyle(child);
        baseAlign = alignOf(sectionStyle); // justification propre à la section
        baseLine = lineOf(sectionStyle);
        baseRule = 'auto';
        const sectionPitch = movePitch(child) || rootPitch;
        if (sectionPitch > 0) {
          baseLine = Math.round(sectionPitch * TWIP_PER_PX);
          baseRule = 'atLeast';
        }
        resetParagraph();
        await walkChildren(child, rootProps);
      } else await walk(child, rootProps);
    }
  } else await walkChildren(root, rootProps);
  flush();
  root.querySelectorAll('[data-docx-broken]').forEach((section) => delete section.dataset.docxBroken);

  // ---- document.xml : chaque section se termine par ses propriétés (le saut est porté par le dernier paragraphe) ----
  const hasHF = Boolean(headerFooter) && ['header', 'footer'].some((part) => ZONES.some((zone) => headerFooter[part][zone]));
  const sectPr = (section, index) =>
    '<w:sectPr>' +
    (hasHF ? '<w:headerReference w:type="default" r:id="rIdHeader"/><w:footerReference w:type="default" r:id="rIdFooter"/>' : '') +
    (index > 0 ? '<w:type w:val="continuous"/>' : '') +
    `<w:pgSz w:w="${PAGE.width}" w:h="${PAGE.height}"/>` +
    `<w:pgMar w:top="${PAGE.margin}" w:right="${PAGE.margin}" w:bottom="${PAGE.margin}" w:left="${PAGE.margin}" w:header="708" w:footer="708" w:gutter="0"/>` +
    `<w:cols w:num="${section.cols}" w:space="567"${section.cols === 2 ? ' w:sep="1"' : ''}/></w:sectPr>`;
  let body = '';
  const tinyBreak = (section, index) => `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/>${sectPr(section, index)}</w:pPr></w:p>`;
  sections.forEach((section, index) => {
    body += section.xml.join('');
    if (index < sections.length - 1) body += tinyBreak(section, index);
  });
  const last = sections[sections.length - 1];
  if (last.cols === 2) {
    // fin de section continue après la dernière section à 2 colonnes : Word équilibre alors les colonnes, comme le PDF
    body += tinyBreak(last, sections.length - 1);
    body += '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr></w:p>';
    body += sectPr({ cols: 1 }, Math.max(1, sections.length));
  } else body += sectPr(last, sections.length - 1);

  const NS =
    'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
  // en-tête / pied de page : trois zones (gauche, centre, droite) séparées par des tabulations
  // en-tête / pied de page : trois zones (gauche, centre, droite) séparées par des tabulations ; chaque morceau de texte garde son style
  const hfRunProps = (run) =>
    `<w:rPr><w:rFonts w:ascii="${esc(run.font)}" w:hAnsi="${esc(run.font)}" w:cs="${esc(run.font)}"/>${run.bold ? '<w:b/>' : ''}${run.italic ? '<w:i/>' : ''}${run.strike ? '<w:strike/>' : ''}` +
    `<w:color w:val="${cssColorToHex(run.color) || '000000'}"/><w:sz w:val="${Math.max(2, Math.round(run.size * 1.5))}"/>${run.underline ? '<w:u w:val="single"/>' : ''}</w:rPr>`;
  const hfText = (run, value) => `<w:r>${hfRunProps(run)}<w:t xml:space="preserve">${esc(value)}</w:t></w:r>`;
  const hfField = (run, code) =>
    `<w:r>${hfRunProps(run)}<w:fldChar w:fldCharType="begin"/></w:r><w:r>${hfRunProps(run)}<w:instrText xml:space="preserve"> ${code} </w:instrText></w:r><w:r>${hfRunProps(run)}<w:fldChar w:fldCharType="separate"/></w:r>${hfText(run, '1')}<w:r>${hfRunProps(run)}<w:fldChar w:fldCharType="end"/></w:r>`;
  const hfZone = (rich) =>
    zoneRuns(rich, headerFooter.title)
      .map((run) => {
        if (run.kind === 'page') return hfField(run, 'PAGE');
        if (run.kind === 'pages') return hfField(run, 'NUMPAGES');
        return hfText(run, run.text);
      })
      .join('');
  const hfPart = (tag, part) => {
    const zones = headerFooter[part];
    const tab = (type, pos) => `<w:tab w:val="${type}" w:pos="${pos}"/>`;
    return `<w:${tag} xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:tabs>${tab('center', TEXT_WIDTH / 2)}${tab('right', TEXT_WIDTH)}</w:tabs></w:pPr>` +
      `${hfZone(zones.left)}<w:r><w:tab/></w:r>${hfZone(zones.center)}<w:r><w:tab/></w:r>${hfZone(zones.right)}</w:p></w:${tag}>`;
  };
  const headerXml = hasHF ? hfPart('hdr', 'header') : '';
  const footerXml = hasHF ? hfPart('ftr', 'footer') : '';
  const usesFigurines = (body + headerXml + footerXml).includes(`w:ascii="${FIGURINE_FONT}"`);
  const fontData = usesFigurines ? await loadFigurineFont() : null;
  const fontGuid = fontData ? newGuid() : null;
  const encoder = new TextEncoder();
  const text = (xml) => encoder.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + xml);

  const files = [
    {
      name: '[Content_Types].xml',
      data: text(
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Default Extension="png" ContentType="image/png"/>' +
          (fontData ? '<Default Extension="odttf" ContentType="application/vnd.openxmlformats-officedocument.obfuscatedFont"/><Override PartName="/word/fontTable.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>' : '') +
          '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
          '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
          (hasHF ? '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>' : '') +
          '</Types>',
      ),
    },
    {
      name: '_rels/.rels',
      data: text(
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
          '</Relationships>',
      ),
    },
    {
      name: 'word/_rels/document.xml.rels',
      data: text(
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
          (fontData ? '<Relationship Id="rIdFontTable" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/fontTable" Target="fontTable.xml"/><Relationship Id="rIdSettings" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>' : '') +
          (hasHF ? '<Relationship Id="rIdHeader" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/><Relationship Id="rIdFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>' : '') +
          media.map((m) => `<Relationship Id="${m.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.name}"/>`).join('') +
          '</Relationships>',
      ),
    },
    {
      name: 'word/styles.xml',
      data: text(
        `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="22"/><w:lang w:val="fr-FR"/></w:rPr></w:rPrDefault>` +
          '<w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
          '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>',
      ),
    },
    { name: 'word/document.xml', data: text(`<w:document ${NS}><w:body>${body}</w:body></w:document>`) },
    ...(fontData
      ? [
          { name: 'word/fontTable.xml', data: text(`<w:fonts xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:font w:name="${FIGURINE_FONT}"><w:charset w:val="00"/><w:family w:val="auto"/><w:pitch w:val="variable"/><w:embedRegular r:id="rIdFont1" w:fontKey="${fontGuid}"/></w:font></w:fonts>`) },
          { name: 'word/_rels/fontTable.xml.rels', data: text('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdFont1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/font" Target="fonts/font1.odttf"/></Relationships>') },
          { name: 'word/settings.xml', data: text('<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:embedTrueTypeFonts/><w:saveSubsetFonts/></w:settings>') },
          { name: 'word/fonts/font1.odttf', data: obfuscateFont(fontData, fontGuid) },
        ]
      : []),
    ...(hasHF ? [{ name: 'word/header1.xml', data: text(headerXml) }, { name: 'word/footer1.xml', data: text(footerXml) }] : []),
    ...media.map((m) => ({ name: 'word/media/' + m.name, data: m.data })),
  ];
  const blob = zipStore(files);
  return new Blob([blob], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}
