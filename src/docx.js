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
import { expandFields } from './headerfooter.js';

const FIGURINE_FONT = 'XPgn Figurines';
const FIGURINES = { K: ['♔', '♚'], Q: ['♕', '♛'], R: ['♖', '♜'], B: ['♗', '♝'], N: ['♘', '♞'], P: ['♙', '♟'] };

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

export async function buildDocx(root, { cols = 1, headerFooter = null } = {}) {
  const media = []; // { name, data }
  const mediaBySource = new Map();
  let imageCount = 0;

  async function imagePng(image) {
    const rect = image.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width || image.naturalWidth || 200));
    const height = Math.max(1, Math.round(rect.height || image.naturalHeight || 200));
    if (!mediaBySource.has(image.src)) {
      if (!image.complete) await new Promise((resolve) => { image.onload = resolve; image.onerror = resolve; });
      const scale = Math.min(2, 1600 / Math.max(width, height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext('2d');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) return null;
      imageCount++;
      const entry = { id: 'rImg' + imageCount, name: 'image' + imageCount + '.png', data: new Uint8Array(await blob.arrayBuffer()) };
      media.push(entry);
      mediaBySource.set(image.src, entry);
    }
    return { entry: mediaBySource.get(image.src), width, height };
  }

  function drawingXml(entry, width, height, index) {
    const cx = Math.round(width * 9525);
    const cy = Math.round(height * 9525);
    return (
      `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>` +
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
  let paragraph = { align: 'left', left: 0, hanging: 0, spaceBefore: 0, spaceAfter: 0 };
  let pending = false; // le paragraphe contient-il quelque chose (même vide, après un <br>) ?

  const resetParagraph = (settings = {}) => {
    paragraph = { align: 'left', left: 0, hanging: 0, spaceBefore: 0, spaceAfter: 0, ...settings };
  };
  function flush(force = false) {
    if (runs.length === 0 && !force) return;
    const properties =
      `<w:pPr>${paragraph.align !== 'left' ? `<w:jc w:val="${paragraph.align === 'justify' ? 'both' : paragraph.align}"/>` : ''}` +
      `<w:spacing w:before="${paragraph.spaceBefore}" w:after="${paragraph.spaceAfter}"/>` +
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
    if (cls.contains('page-spacer') || cls.contains('var-btn') || cls.contains('var-toggle') || cls.contains('thinking') || cls.contains('preview-back')) return true;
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
        resetParagraph({ align: alignOf(style), left: 360 * depth + 360, hanging: 360, spaceBefore: 40, spaceAfter: 40 });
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
        resetParagraph({ spaceBefore: 20, spaceAfter: 20 });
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
      runs.push('<w:r><w:br/></w:r>');
      pending = true;
      return;
    }
    if (tag === 'IMG') {
      if (node.classList.contains('notation-piece')) {
        // figurine : on retrouve la pièce par le nom du fichier (wN.svg → ♘)
        const found = /\/([wb])([KQRBNP])\.svg/.exec(node.getAttribute('src') || '');
        if (found) {
          const props = runProperties(getComputedStyle(node.parentElement), inherited, 'IMG');
          props.size = Math.round(props.size * 1.1); // le dessin de la police remplit toute la hauteur d'em
          runs.push(runXml(FIGURINES[found[2]][found[1] === 'w' ? 0 : 1], props, { font: FIGURINE_FONT }));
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
      output().push('<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="999999"/></w:pBdr></w:pPr></w:p>');
      return;
    }

    const props = runProperties(style, inherited, tag);
    props.decoration = [...new Set([...(inherited.decoration || []), ...props.decoration])];
    const isBlockTag = ['P', 'H1', 'H2', 'H3', 'H4', 'BLOCKQUOTE'].includes(tag);
    const isXblock = node.classList.contains('xblock');
    const inlineBlock = isXblock && node.dataset.inline === '1' && !node.querySelector('img, table, ul, ol, h1, h2, h3, h4, hr');

    if (isXblock && !inlineBlock) props.background = hex(style.backgroundColor); // un bloc de texte n'hérite pas du surlignage de la variante (comme à l'écran)
    if (isBlockTag || (isXblock && !inlineBlock)) {
      flush();
      resetParagraph({
        align: alignOf(style),
        left: tag === 'BLOCKQUOTE' ? 720 : 0,
        spaceBefore: Math.round(parseFloat(style.marginTop) * TWIP_PER_PX * 0.5) || 0,
        spaceAfter: Math.round(parseFloat(style.marginBottom) * TWIP_PER_PX * 0.5) || 0,
      });
      await walkChildren(node, props);
      flush();
      resetParagraph();
      return;
    }
    await walkChildren(node, props);
  }

  // ---- parcours : sections (<div class="xsection">) ou liste à plat ----
  const base = { decoration: [], background: null, script: null };
  const rootStyle = getComputedStyle(root);
  const rootProps = { ...runProperties(rootStyle, base, 'DIV'), background: null };
  const containers = [...root.children].some((child) => child.classList && child.classList.contains('xsection')) ? [...root.children] : null;
  if (containers) {
    let first = true;
    for (const child of containers) {
      if (child.classList.contains('xsection')) {
        if (!first) {
          flush();
          sections.push({ cols: child.dataset.cols === '2' ? 2 : 1, xml: [] });
        } else sections[0].cols = child.dataset.cols === '2' ? 2 : 1;
        first = false;
        await walkChildren(child, rootProps);
      } else await walk(child, rootProps);
    }
  } else await walkChildren(root, rootProps);
  flush();

  // ---- document.xml : chaque section se termine par ses propriétés (le saut est porté par le dernier paragraphe) ----
  const hasHF = headerFooter && ['header', 'footer'].some((part) => ['left', 'center', 'right'].some((zone) => headerFooter[part][zone].trim() !== ''));
  const sectPr = (section, index) =>
    '<w:sectPr>' +
    (hasHF ? '<w:headerReference w:type="default" r:id="rIdHeader"/><w:footerReference w:type="default" r:id="rIdFooter"/>' : '') +
    (index > 0 ? '<w:type w:val="continuous"/>' : '') +
    `<w:pgSz w:w="${PAGE.width}" w:h="${PAGE.height}"/>` +
    `<w:pgMar w:top="${PAGE.margin}" w:right="${PAGE.margin}" w:bottom="${PAGE.margin}" w:left="${PAGE.margin}" w:header="708" w:footer="708" w:gutter="0"/>` +
    `<w:cols w:num="${section.cols}" w:space="567"/></w:sectPr>`;
  let body = '';
  sections.forEach((section, index) => {
    body += section.xml.join('');
    if (index < sections.length - 1) body += `<w:p><w:pPr>${sectPr(section, index)}</w:pPr></w:p>`;
  });
  body += sectPr(sections[sections.length - 1], sections.length - 1);

  const NS =
    'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
  // en-tête / pied de page : trois zones (gauche, centre, droite) séparées par des tabulations
  const hfRun = (value) => `<w:r><w:rPr><w:sz w:val="18"/><w:color w:val="444444"/></w:rPr><w:t xml:space="preserve">${esc(value)}</w:t></w:r>`;
  const hfField = (code) => `<w:r><w:rPr><w:sz w:val="18"/><w:color w:val="444444"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${code} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${hfRun('1')}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;
  const hfZone = (raw) => {
    let xml = '';
    for (const piece of expandFields(raw, { title: headerFooter.title }).split(/(\{pages?\})/i)) {
      if (!piece) continue;
      if (/^\{page\}$/i.test(piece)) xml += hfField('PAGE');
      else if (/^\{pages\}$/i.test(piece)) xml += hfField('NUMPAGES');
      else xml += hfRun(piece);
    }
    return xml;
  };
  const hfPart = (tag, part) => {
    const zones = headerFooter[part];
    const tab = (type, pos) => `<w:tab w:val="${type}" w:pos="${pos}"/>`;
    return `<w:${tag} xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:tabs>${tab('center', TEXT_WIDTH / 2)}${tab('right', TEXT_WIDTH)}</w:tabs></w:pPr>` +
      `${hfZone(zones.left)}<w:r><w:tab/></w:r>${hfZone(zones.center)}<w:r><w:tab/></w:r>${hfZone(zones.right)}</w:p></w:${tag}>`;
  };
  const usesFigurines = body.includes(`w:ascii="${FIGURINE_FONT}"`);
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
    ...(hasHF ? [{ name: 'word/header1.xml', data: text(hfPart('hdr', 'header')) }, { name: 'word/footer1.xml', data: text(hfPart('ftr', 'footer')) }] : []),
    ...media.map((m) => ({ name: 'word/media/' + m.name, data: m.data })),
  ];
  const blob = zipStore(files);
  return new Blob([blob], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}
