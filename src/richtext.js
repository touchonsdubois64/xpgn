// ==================================================
// TEXTE ENRICHI XPgn
// ==================================================
//
// Un bloc de texte est un fragment de HTML « sûr », enveloppé dans une balise <section> qui porte les réglages du bloc :
//
//   <section data-cols="2" data-space="3"><p>Texte avec <b>gras</b> et <span style="color:#d33a3a">couleur</span></p></section>
//
//   data-cols   1 (défaut) ou 2 colonnes
//   data-inline 1 = bloc collé au coup précédent (même ligne) ; absent = bloc détaché (nouvelle ligne)
//   data-space  0 serré, 1 normal (défaut), 2 aéré, 3 très aéré (interligne et espace entre paragraphes)
//
// Ce texte est écrit dans le PGN, dans le commentaire du coup, avec la balise  [%xrich <html encodé en %XX>]  ;
// le texte brut équivalent précède la balise pour que les autres logiciels de PGN affichent au moins le texte.
//
// Comme ce HTML peut venir d'un fichier extérieur, il est TOUJOURS reconstruit à partir d'une liste blanche de balises,
// d'attributs et de propriétés de style (sanitizeRich) avant d'être affiché ou réécrit : jamais de script, de lien ni d'image.
// ==================================================

const ALLOWED = new Set([
  'p', 'div', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del', 'mark', 'span', 'sub', 'sup',
  'h1', 'h2', 'h3', 'h4', 'blockquote', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'hr', 'img',
]);
// balises supprimées avec tout leur contenu (les autres balises inconnues sont simplement « dépliées »)
const DROPPED = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'link', 'meta', 'svg', 'math', 'form', 'input', 'button',
  'textarea', 'select', 'template', 'noscript', 'audio', 'video', 'canvas', 'head', 'title',
]);
const BLOCK = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'blockquote', 'ul', 'ol', 'li', 'table', 'tr', 'hr']);

const COLOR = /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.]+%?\s*(,\s*[\d.]+%?\s*){2,3}\)|[a-z]{3,20})$/i;
const LENGTH = /^-?\d+(\.\d+)?(px|pt|em|rem|%)$/;
const STYLE_RULES = {
  'border-top': (value) => /^\d(\.\d+)?px (solid|dashed|dotted|double) (#[0-9a-f]{6}|rgb\([\d, ]+\))$/i.test(value),
  color: (value) => COLOR.test(value),
  'background-color': (value) => COLOR.test(value),
  'font-family': (value) => /^[\w\s,'"-]{1,120}$/.test(value),
  'font-size': (value) => LENGTH.test(value) || /^(xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large)$/.test(value),
  'font-weight': (value) => /^(normal|bold|[1-9]00)$/.test(value),
  'font-style': (value) => /^(normal|italic)$/.test(value),
  'text-decoration': (value) => /^(none|underline|line-through|underline line-through|line-through underline)$/.test(value),
  'text-decoration-line': (value) => /^(none|underline|line-through|underline line-through|line-through underline)$/.test(value),
  width: (value) => /^\d+(\.\d+)?(px|%)$/.test(value),
  'max-width': (value) => /^\d+(\.\d+)?(px|%)$/.test(value),
  'text-align': (value) => /^(left|right|center|justify)$/.test(value),
  'margin-left': (value) => LENGTH.test(value),
  'text-indent': (value) => LENGTH.test(value),
  'line-height': (value) => LENGTH.test(value) || /^\d+(\.\d+)?$/.test(value),
};

function cleanStyle(text) {
  const kept = [];
  for (const declaration of String(text || '').split(';')) {
    const colon = declaration.indexOf(':');
    if (colon < 0) continue;
    const property = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration.slice(colon + 1).trim();
    const rule = STYLE_RULES[property];
    if (rule && value.length <= 120 && !/url\s*\(|expression|javascript|\\|\/\*/i.test(value) && rule(value)) kept.push(property + ': ' + value);
  }
  return kept.join('; ');
}

// Images : uniquement des données intégrées au texte (PNG, JPEG, WebP, GIF ou SVG), jamais une adresse extérieure.
// Un SVG n'est accepté que dans une balise <img> (le navigateur n'y exécute aucun script).
const IMAGE_SRC = /^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/;
const MAX_IMAGE_SRC = 800000;

function cleanChildren(source, target, doc) {
  for (const child of source.childNodes) {
    if (child.nodeType === 3) {
      target.appendChild(doc.createTextNode(child.nodeValue));
      continue;
    }
    if (child.nodeType !== 1) continue;
    const tag = child.tagName.toLowerCase();
    if (DROPPED.has(tag)) continue;

    if (tag === 'img') {
      const src = (child.getAttribute('src') || '').trim();
      if (src.length > MAX_IMAGE_SRC || !IMAGE_SRC.test(src)) continue;
      const image = doc.createElement('img');
      image.setAttribute('src', src);
      image.setAttribute('alt', (child.getAttribute('alt') || '').replace(/[<>"&]/g, ' ').slice(0, 200));
      const style = cleanStyle(child.getAttribute('style'));
      if (style) image.setAttribute('style', style);
      target.appendChild(image);
      continue;
    }
    if (tag === 'font') {
      // anciennes balises <font> (certains navigateurs) : converties en <span style="…">
      const span = doc.createElement('span');
      const style = [];
      if (child.getAttribute('color')) style.push('color: ' + child.getAttribute('color'));
      if (child.getAttribute('face')) style.push('font-family: ' + child.getAttribute('face'));
      const clean = cleanStyle(style.join('; ') + ';' + (child.getAttribute('style') || ''));
      if (clean) span.setAttribute('style', clean);
      cleanChildren(child, span, doc);
      target.appendChild(span);
      continue;
    }
    if (!ALLOWED.has(tag)) {
      cleanChildren(child, target, doc); // balise inconnue : on garde son contenu
      continue;
    }
    const element = doc.createElement(tag);
    const style = cleanStyle(child.getAttribute('style'));
    if (style) element.setAttribute('style', style);
    if (tag === 'td' || tag === 'th') {
      for (const name of ['colspan', 'rowspan']) {
        const value = parseInt(child.getAttribute(name), 10);
        if (value > 1 && value <= 20) element.setAttribute(name, String(value));
      }
    }
    cleanChildren(child, element, doc);
    target.appendChild(element);
  }
}

const hasContent = (section) => section.textContent.trim() !== '' || section.querySelector('table, hr, img') !== null;

/** Réglage d'affichage des coups (« size=14;align=justify ») : seulement des clés connues et des valeurs simples. */
function cleanMoveStyle(text) {
  const keep = [];
  for (const item of String(text || '').split(';')) {
    const match = /^(size|var|piece|indent|align)=(justify|left|\d{1,2}(?:\.\d)?)$/.exec(item.trim());
    if (match) keep.push(match[1] + '=' + match[2]);
  }
  return keep.join(';');
}

/** Reconstruit un fragment de texte enrichi à partir d'une liste blanche ; renvoie '' s'il est vide. */
export function sanitizeRich(html) {
  if (!html) return '';
  const source = new DOMParser().parseFromString('<body>' + String(html), 'text/html'); // document inerte : rien ne s'exécute
  let holder = source.body;
  let cols = 1;
  let space = 1;
  let inline = false;
  let sectionBreak = false;
  let moveStyleText = '';
  let newPage = false;
  const first = source.body.firstElementChild;
  if (first && first.tagName === 'SECTION' && source.body.children.length === 1) {
    holder = first;
    cols = first.getAttribute('data-cols') === '2' ? 2 : 1;
    const value = parseInt(first.getAttribute('data-space'), 10);
    space = value >= 0 && value <= 3 ? value : 1;
    inline = first.getAttribute('data-inline') === '1';
    sectionBreak = first.getAttribute('data-break') === '1';
    newPage = first.getAttribute('data-newpage') === '1';
    moveStyleText = cleanMoveStyle(first.getAttribute('data-mstyle'));
  }
  const doc = document.implementation.createHTMLDocument('');
  const section = doc.createElement('section');
  if (cols === 2) section.setAttribute('data-cols', '2');
  if (space !== 1) section.setAttribute('data-space', String(space));
  if (inline) section.setAttribute('data-inline', '1');
  if (sectionBreak) section.setAttribute('data-break', '1'); // saut de section : data-cols = colonnes de la section qui commence ici
  if (sectionBreak && moveStyleText) section.setAttribute('data-mstyle', moveStyleText); // affichage des coups de cette section (taille, retrait, justification…)
  if (newPage) section.setAttribute('data-newpage', '1'); // saut de page avant ce bloc
  cleanChildren(holder, section, doc);
  return hasContent(section) || sectionBreak || newPage ? section.outerHTML : '';
}

/** Remplit l'élément éditable d'un bloc (et ses réglages colonnes / espacement) avec un texte enrichi. */
export function fillBlock(block, rich) {
  const clean = sanitizeRich(rich) || emptyRich();
  const section = new DOMParser().parseFromString('<body>' + clean, 'text/html').body.firstElementChild;
  block.dataset.cols = section.getAttribute('data-cols') === '2' ? '2' : '1';
  block.dataset.space = section.getAttribute('data-space') || '1';
  if (section.getAttribute('data-inline') === '1') block.dataset.inline = '1';
  else delete block.dataset.inline;
  if (section.getAttribute('data-break') === '1') block.dataset.break = '1';
  else delete block.dataset.break;
  if (section.getAttribute('data-newpage') === '1') block.dataset.newpage = '1';
  else delete block.dataset.newpage;
  const mstyle = section.getAttribute('data-mstyle');
  if (mstyle) block.dataset.mstyle = mstyle;
  else delete block.dataset.mstyle;
  block.innerHTML = section.innerHTML;
}

/** Texte enrichi (nettoyé) d'un bloc ; '' si le bloc est vide. */
export function blockToRich(block) {
  const cols = block.dataset.cols === '2' ? '2' : '1';
  const space = /^[0-3]$/.test(block.dataset.space || '') ? block.dataset.space : '1';
  const inline = (block.dataset.inline === '1' ? ' data-inline="1"' : '') + (block.dataset.break === '1' ? ' data-break="1"' + (block.dataset.mstyle ? ' data-mstyle="' + block.dataset.mstyle + '"' : '') : '');
  const page = block.dataset.newpage === '1' ? ' data-newpage="1"' : '';
  return sanitizeRich('<section data-cols="' + cols + '" data-space="' + space + '"' + page + inline + '>' + block.innerHTML + '</section>');
}

export const emptyRich = () => '<section><p><br></p></section>';

export function isEmptyRich(rich) {
  return !sanitizeRich(rich);
}

/** Texte brut d'un texte enrichi (paragraphes séparés par des sauts de ligne), pour les logiciels qui ne lisent que le PGN simple. */
export function richToPlain(rich) {
  const section = new DOMParser().parseFromString('<body>' + (rich || ''), 'text/html').body;
  let text = '';
  const walk = (node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) text += child.nodeValue;
      else if (child.nodeType === 1) {
        const tag = child.tagName.toLowerCase();
        if (tag === 'br') text += '\n';
        else if (tag === 'td' || tag === 'th') {
          walk(child);
          text += ' ';
        } else {
          const block = BLOCK.has(tag) || tag === 'section';
          if (block) text += '\n';
          walk(child);
          if (block) text += '\n';
        }
      }
    }
  };
  walk(section);
  return text.replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

const escapeHtml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Texte brut (commentaire PGN ordinaire) converti en texte enrichi : un paragraphe par ligne vide. */
export function plainToRich(text) {
  const paragraphs = String(text || '')
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => '<p>' + escapeHtml(part).replace(/\n/g, '<br>') + '</p>');
  return paragraphs.length ? '<section>' + paragraphs.join('') + '</section>' : emptyRich();
}
