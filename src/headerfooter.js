// ==================================================
// EN-TÊTE ET PIED DE PAGE : réglages, enregistrement dans le PGN et préparation pour les exports
// ==================================================
//
// L'en-tête et le pied de page se modifient directement dans la page (mode « A4 », clic dans la marge haute ou basse) :
// trois zones indépendantes (gauche, centre, droite), chacune avec le texte enrichi de l'éditeur (polices, styles, figurines).
// Champs : {page} numéro de la page, {pages} nombre de pages, {titre} titre du document, {date} date du jour.
//
// Enregistrement : dans les en-têtes du PGN, [XHeader "…"] et [XFooter "…"] (JSON des trois zones, encodé en %XX).
// PDF  : boîtes de marge CSS de l'impression (Chrome, Edge) : une zone prend le style de son premier texte ; les figurines
//        deviennent de petites images ; le numéro de page est géré par le navigateur.
// Word : vrais en-tête et pied de page, avec le style de chaque morceau de texte et les champs PAGE / NUMPAGES.
// ==================================================

import { blockToRich, fillBlock, sanitizeRich } from './richtext.js';

export const ZONES = ['left', 'center', 'right'];
export const FIGURINE_FONT = 'XPgn Figurines';
const FIGURINE_CODES = { R: 'wK', D: 'wQ', T: 'wR', F: 'wB', C: 'wN', P: 'wP', r: 'bK', d: 'bQ', t: 'bR', f: 'bB', c: 'bN', p: 'bP' };
const TOKEN = /(\{(?:page|pages|titre|date)\})/i;

export const emptyHF = () => ({
  header: { left: '', center: '', right: '' },
  footer: { left: '', center: '', right: '' },
});

export const isEmptyHF = (hf) => ['header', 'footer'].every((part) => ZONES.every((zone) => !hf[part][zone]));

export function encodeHF(hf, part) {
  const zones = hf[part];
  return ZONES.every((zone) => !zones[zone]) ? '' : encodeURIComponent(JSON.stringify(zones));
}

export function decodeHF(hf, part, text) {
  try {
    const data = JSON.parse(decodeURIComponent(String(text || '')));
    for (const zone of ZONES) hf[part][zone] = typeof data[zone] === 'string' ? sanitizeRich(data[zone]) : '';
  } catch (error) {
    /* réglage illisible : zones laissées vides */
  }
}

const today = () => new Date().toLocaleDateString('fr-FR');

/** Remplace les champs dans les textes d'un élément : {page}, {pages}, {titre}, {date}. */
export function substituteFields(root, { page, pages, title }) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node);
  for (const node of nodes) {
    node.nodeValue = node.nodeValue
      .replace(/\{pages\}/gi, String(pages))
      .replace(/\{page\}/gi, String(page))
      .replace(/\{titre\}/gi, title || '')
      .replace(/\{date\}/gi, today());
  }
}

export { fillBlock, blockToRich };

// ---------- morceaux de texte d'une zone (pour PDF et Word) ----------

const firstFamily = (family) => String(family || '').split(',')[0].replace(/["']/g, '').trim();

/** [{ kind: 'text'|'page'|'pages', text, font, size (px), bold, italic, underline, strike, color }] */
export function zoneRuns(rich, title) {
  if (!rich) return [];
  const holder = document.createElement('div');
  holder.style.cssText = 'position:absolute;left:-9999px;top:0;width:600px;visibility:hidden;pointer-events:none';
  fillBlock(holder, rich);
  document.body.appendChild(holder);
  const runs = [];
  try {
    const walker = document.createTreeWalker(holder, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!parent || !node.nodeValue) continue;
      const cs = getComputedStyle(parent);
      const decoration = cs.textDecorationLine || cs.textDecoration || '';
      const style = {
        font: firstFamily(cs.fontFamily),
        size: parseFloat(cs.fontSize) || 12,
        bold: parseInt(cs.fontWeight, 10) >= 600 || cs.fontWeight === 'bold',
        italic: cs.fontStyle === 'italic',
        underline: decoration.includes('underline'),
        strike: decoration.includes('line-through'),
        color: cs.color,
      };
      for (const piece of node.nodeValue.split(TOKEN)) {
        if (!piece) continue;
        const token = /^\{(page|pages|titre|date)\}$/i.exec(piece);
        if (token && /^pages?$/i.test(token[1])) runs.push({ ...style, kind: token[1].toLowerCase(), text: '' });
        else if (token) runs.push({ ...style, kind: 'text', text: token[1].toLowerCase() === 'titre' ? title || '' : today() });
        else runs.push({ ...style, kind: 'text', text: piece.replace(/\s+/g, ' ') });
      }
    }
  } finally {
    holder.remove();
  }
  return runs;
}

// ---------- PDF : boîtes de marge ----------

const cssString = (text) => '"' + text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ') + '"';

async function pieceImage(code, px) {
  try {
    const response = await fetch(new URL('pieces/alpha/' + code + '.svg', document.baseURI).href);
    let svg = await response.text();
    svg = svg.replace(/<svg\b([^>]*)>/, (all, attributes) => '<svg' + attributes.replace(/\s(width|height)="[^"]*"/g, '') + ` width="${px}" height="${px}">`);
    return 'url("data:image/svg+xml;utf8,' + encodeURIComponent(svg) + '")';
  } catch (error) {
    return null;
  }
}

async function marginContent(rich, title) {
  const runs = zoneRuns(rich, title);
  if (!runs.length) return null;
  const lead = runs.find((run) => run.font !== FIGURINE_FONT && run.text.trim() !== '') || runs[0];
  const parts = [];
  for (const run of runs) {
    if (run.kind === 'page') parts.push('counter(page)');
    else if (run.kind === 'pages') parts.push('counter(pages)');
    else if (run.font === FIGURINE_FONT) {
      for (const char of run.text) {
        const code = FIGURINE_CODES[char];
        const image = code ? await pieceImage(code, Math.round(run.size * 1.15)) : null;
        parts.push(image || cssString(char));
      }
    } else parts.push(cssString(run.text));
  }
  const font = `${lead.italic ? 'italic ' : ''}${lead.bold ? 'bold ' : ''}${(lead.size * 0.75).toFixed(1)}pt "${lead.font}", Arial, sans-serif`;
  return { content: parts.join(' '), font, color: lead.color };
}

/** Règles @page de l'impression : marges de 2 cm et six boîtes de marge (en-tête et pied de page). */
export async function pdfPageCss(hf, title) {
  const boxes = {
    header: { left: 'top-left', center: 'top-center', right: 'top-right' },
    footer: { left: 'bottom-left', center: 'bottom-center', right: 'bottom-right' },
  };
  let css = '@page { size: A4; margin: 2cm;';
  for (const part of ['header', 'footer']) {
    for (const zone of ZONES) {
      const box = await marginContent(hf[part][zone], title);
      if (box) css += ` @${boxes[part][zone]} { content: ${box.content}; font: ${box.font}; color: ${box.color}; }`;
      else css += ` @${boxes[part][zone]} { content: ""; }`; // boîte vide déclarée : le navigateur n'ajoute pas son propre titre ni sa pagination
    }
  }
  return css + ' }';
}
