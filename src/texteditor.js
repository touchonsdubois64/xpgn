// ==================================================
// ÉDITEUR DE TEXTE XPgn : bandeau d'outils + blocs de texte éditables entre les coups
// ==================================================
//
// Chaque coup (ou l'introduction de la partie) peut porter un bloc de texte enrichi, affiché juste après lui ;
// le texte « avant » un coup est le bloc du coup précédent. Les blocs sont de simples zones éditables (contenteditable) :
// le bandeau agit sur celui où se trouve le curseur, avec document.execCommand (ancien mais universel).
//
// Ce module ne connaît pas l'arbre des coups : app.js lui passe des fonctions (onInsert, onToggleNag, getState).
// ==================================================

import { blockToRich, fillBlock } from './richtext.js';

const TEXT_COLORS = ['#000000', '#555555', '#999999', '#d33a3a', '#e69138', '#c98a00', '#2e9e4f', '#2f6fd6', '#674ea7', '#a64d79', '#8b5a2b'];
const HIGHLIGHTS = ['#fff2a8', '#ffd6d6', '#d6f5dd', '#d6e6ff', '#e9ddff', '#ffe0b3', '#dddddd', 'transparent'];
const FONTS = [
  ['Police par défaut', 'inherit'],
  ['Arial', 'Arial, Helvetica, sans-serif'],
  ['Georgia', 'Georgia, serif'],
  ['Times New Roman', "'Times New Roman', Times, serif"],
  ['Palatino', "'Palatino Linotype', Palatino, serif"],
  ['Verdana', 'Verdana, sans-serif'],
  ['Trebuchet MS', "'Trebuchet MS', sans-serif"],
  ['Courier New', "'Courier New', monospace"],
  ['Figurines (R D T F C P · r d t f c p)', "'XPgn Figurines'"],
];

// clavier de la police « XPgn Figurines » : majuscules = pièces blanches, minuscules = pièces noires (Roi Dame Tour Fou Cavalier Pion)
const FIGURINE_CHARS = ['R', 'D', 'T', 'F', 'C', 'P', 'r', 'd', 't', 'f', 'c', 'p'];
const FIGURINE_NAMES = { R: 'Roi', D: 'Dame', T: 'Tour', F: 'Fou', C: 'Cavalier', P: 'Pion' };
const PAGE_FIELDS = [['{page}', 'Numéro de la page'], ['{pages}', 'Nombre de pages'], ['{titre}', 'Titre du document'], ['{date}', 'Date du jour']];
const MOVE_SIZES = [12, 13, 14, 15, 16, 18, 20, 24];
const MOVE_MENU = [
  ['Taille des coups (px)', 'size', [['Par défaut', ''], ...MOVE_SIZES.map((size) => [String(size), String(size)])]],
  ['Taille des variantes (px)', 'varSize', [['Comme les coups', ''], ...MOVE_SIZES.map((size) => [String(size), String(size)])]],
  ['Taille des figurines des coups', 'piece', [['Par défaut', ''], ['Petites', '1.2'], ['Moyennes', '1.5'], ['Grandes', '1.8'], ['Très grandes', '2.1']]],
  ['Retrait des variantes', 'indent', [['Aucun', '0'], ['Petit', '1.5'], ['Moyen', '3'], ['Grand', '5']]],
  ['Alignement des coups', 'align', [['À gauche', 'left'], ['Justifié', 'justify']]],
];
const SIZES = [8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 24, 28, 32, 40];
const PARAGRAPH_STYLES = [
  ['Paragraphe', 'p'],
  ['Titre 1', 'h1'],
  ['Titre 2', 'h2'],
  ['Titre 3', 'h3'],
];
const SPACINGS = [
  ['Serré', 0],
  ['Normal', 1],
  ['Aéré', 2],
  ['Très aéré', 3],
];

// Annotations standard (NAG) qu'on peut poser sur le coup affiché : [code, symbole, signification]
const MOVE_NAGS = [
  [1, '!', 'Bon coup'], [2, '?', 'Faute'], [3, '!!', 'Excellent coup'], [4, '??', 'Grave erreur'],
  [5, '!?', 'Coup intéressant'], [6, '?!', 'Coup douteux'], [7, '□', 'Coup unique'],
];
const POSITION_NAGS = [
  [10, '=', 'Égalité'], [13, '∞', 'Position peu claire'], [14, '+=', 'Léger avantage aux Blancs'], [15, '=+', 'Léger avantage aux Noirs'],
  [16, '±', 'Avantage aux Blancs'], [17, '∓', 'Avantage aux Noirs'], [18, '+−', 'Gain pour les Blancs'], [19, '−+', 'Gain pour les Noirs'],
  [22, '⊙', 'Zugzwang'], [36, '↑', 'Initiative'], [40, '→', 'Attaque'], [44, '=∞', 'Compensation'],
  [132, '⇆', 'Contre-jeu'], [138, '⊕', 'Zeitnot'], [140, '∆', 'Avec l’idée'], [141, '∇', 'Dirigé contre'], [146, 'N', 'Nouveauté'],
];
// Symboles qu'on peut aussi insérer dans le texte
const TEXT_SYMBOLS = ['!', '?', '!!', '??', '!?', '?!', '□', '=', '∞', '⩲', '⩱', '±', '∓', '+−', '−+', '⊙', '↑', '→', '⇆', '⊕', '∆', '∇', 'N', '½', '½–½', '1–0', '0–1', '✓', '✗', '★', '…', '–', '«', '»'];

let activeBlock = null; // dernier bloc où se trouvait le curseur
let savedRange = null;

const blockOf = (node) => {
  const element = node && node.nodeType === 1 ? node : node && node.parentElement;
  return element && element.closest ? element.closest('.xblock, .xhf-zone') : null;
};

// texte tapé après avoir activé l'exposant sans sélection : la balise <sup> apparaît à la frappe, on la réduit alors
document.addEventListener('input', (event) => {
  const block = blockOf(event.target);
  if (block && block.isContentEditable && shrinkScripts(block)) block.dispatchEvent(new Event('input', { bubbles: true }));
});

document.addEventListener('selectionchange', () => {
  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0) return;
  const block = blockOf(selection.anchorNode);
  if (block && block.isContentEditable) {
    activeBlock = block;
    savedRange = selection.getRangeAt(0).cloneRange();
  }
});

// ---------- blocs éditables ----------

/** Bloc de texte d'un coup. onChange(rich) est appelé à chaque modification (rich = '' si le bloc est vide). */
export function createBlock(rich, { editable, onChange }) {
  const block = document.createElement('div');
  block.className = 'xblock';
  fillBlock(block, rich);
  if (editable) {
    block.contentEditable = 'true';
    block.spellcheck = true;
    block.addEventListener('input', () => onChange(blockToRich(block)));
    // retour à la ligne : un vrai paragraphe (et non un <div>)
    block.addEventListener('focus', () => document.execCommand('defaultParagraphSeparator', false, 'p'));
    block.addEventListener('keydown', (event) => {
      if (event.key === 'Tab') tabInTable(event, block);
    });
  }
  return block;
}

export function focusEnd(block) {
  block.focus();
  activeBlock = block;
  const range = document.createRange();
  range.selectNodeContents(block);
  range.collapse(false);
  const selection = document.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

// ---------- commandes appliquées au bloc actif ----------

/** Exécute fn(bloc) sur le bloc actif, sélection rétablie, puis enregistre le résultat. */
function run(fn) {
  const block = activeBlock && document.contains(activeBlock) ? activeBlock : null;
  if (!block) return false;
  if (document.activeElement !== block) {
    block.focus();
    if (savedRange) {
      const selection = document.getSelection();
      selection.removeAllRanges();
      selection.addRange(savedRange);
    }
  }
  document.execCommand('styleWithCSS', false, true);
  fn(block);
  block.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}

const command = (name, value = null) => run(() => document.execCommand(name, false, value));

function applyFontSize(px) {
  run((block) => {
    document.execCommand('fontSize', false, '7'); // taille « maximale » repérée puis remplacée par la taille voulue
    block.querySelectorAll('font[size="7"], [style*="xxx-large"]').forEach((element) => {
      if (element.tagName === 'FONT') {
        const span = document.createElement('span');
        span.innerHTML = element.innerHTML;
        element.replaceWith(span);
        span.style.fontSize = px + 'px';
      } else element.style.fontSize = px + 'px';
    });
  });
}

// ---------- état courant (pour cocher police, taille, style dans les menus) ----------

function selectionElement() {
  const live = activeBlock && document.contains(activeBlock) ? activeBlock : null;
  if (!live) return null;
  const selection = document.getSelection();
  let node = selection && selection.rangeCount && live.contains(selection.anchorNode) ? selection.anchorNode : savedRange && savedRange.startContainer;
  if (!node || !live.contains(node)) return live;
  return node.nodeType === 1 ? node : node.parentElement;
}

const firstFamily = (family) => String(family || '').split(',')[0].replace(/["']/g, '').trim().toLowerCase();

function currentFont() {
  const element = selectionElement();
  return element ? firstFamily(getComputedStyle(element).fontFamily) : '';
}

function currentSize() {
  const element = selectionElement();
  return element ? Math.round(parseFloat(getComputedStyle(element).fontSize)) : 0;
}

function currentParagraphTag() {
  const element = selectionElement();
  const heading = element && element.closest ? element.closest('h1, h2, h3, h4') : null;
  return heading ? heading.tagName.toLowerCase() : 'p';
}

/** Taille de la liste située deux crans plus bas (exposant / indice). */
function reducedSize(base) {
  let nearest = 0;
  SIZES.forEach((size, index) => {
    if (Math.abs(size - base) < Math.abs(SIZES[nearest] - base)) nearest = index;
  });
  return SIZES[Math.max(0, nearest - 2)];
}

/** Réduit les exposants / indices qui n'ont pas encore de taille : deux tailles de la liste sous celle du texte qui les entoure. */
function shrinkScripts(block) {
  let changed = false;
  block.querySelectorAll('sup, sub').forEach((element) => {
    if (!element.textContent || /font-size/i.test(element.getAttribute('style') || '')) return;
    const parent = element.parentElement ? parseFloat(getComputedStyle(element.parentElement).fontSize) : 16;
    element.style.fontSize = reducedSize(Math.round(parent) || 16) + 'px';
    changed = true;
  });
  return changed;
}

/** Exposant / indice : la police est réduite de deux tailles de la liste (le retrait de l'exposant rend la taille d'origine). */
function scriptCommand(name) {
  run((block) => {
    document.execCommand('styleWithCSS', false, false); // vraies balises <sup> / <sub>
    document.execCommand(name, false, null);
    document.execCommand('styleWithCSS', false, true);
    shrinkScripts(block);
  });
}

// ---------- tableaux ----------
// ---------- tableaux ----------

function currentCell() {
  const selection = document.getSelection();
  const node = selection && selection.anchorNode;
  const element = node && node.nodeType === 1 ? node : node && node.parentElement;
  const cell = element && element.closest ? element.closest('td, th') : null;
  return cell && cell.closest('.xblock') === activeBlock ? cell : null;
}

function placeCaretIn(cell) {
  const range = document.createRange();
  range.selectNodeContents(cell);
  range.collapse(true);
  const selection = document.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

function insertTable() {
  const row = '<tr>' + '<td><br></td>'.repeat(3) + '</tr>';
  run((block) => {
    document.execCommand('insertHTML', false, '<table data-new="1"><tbody>' + row.repeat(3) + '</tbody></table><p><br></p>');
    const table = block.querySelector('table[data-new]');
    if (table) {
      table.removeAttribute('data-new');
      placeCaretIn(table.rows[0].cells[0]); // on peut taper tout de suite dans la première cellule
    }
  });
}

/** Tab / Maj+Tab dans un tableau : cellule suivante / précédente (une ligne est ajoutée après la dernière cellule). */
function tabInTable(event, block) {
  const selection = document.getSelection();
  const node = selection && selection.anchorNode;
  const element = node && node.nodeType === 1 ? node : node && node.parentElement;
  const cell = element && element.closest ? element.closest('td, th') : null;
  if (!cell || !block.contains(cell)) return;
  event.preventDefault();
  const cells = [...cell.closest('table').querySelectorAll('td, th')];
  let index = cells.indexOf(cell) + (event.shiftKey ? -1 : 1);
  if (index < 0) return;
  if (index >= cells.length) {
    const row = cell.closest('tr');
    const copy = document.createElement('tr');
    for (let i = 0; i < row.cells.length; i++) {
      const td = document.createElement('td');
      td.innerHTML = '<br>';
      copy.appendChild(td);
    }
    row.after(copy);
    cells.push(...copy.cells);
    block.dispatchEvent(new Event('input', { bubbles: true }));
  }
  placeCaretIn(cells[index]);
}

function tableCommand(action) {
  run(() => {
    const cell = currentCell();
    if (!cell) return;
    const row = cell.parentElement;
    const table = cell.closest('table');
    const index = cell.cellIndex;
    const newCell = () => {
      const td = document.createElement('td');
      td.innerHTML = '<br>';
      return td;
    };
    if (action === 'row+') {
      const copy = document.createElement('tr');
      for (let i = 0; i < row.cells.length; i++) copy.appendChild(newCell());
      row.after(copy);
    } else if (action === 'col+') {
      for (const each of table.rows) each.cells[Math.min(index, each.cells.length - 1)].after(newCell());
    } else if (action === 'row-') {
      if (table.rows.length > 1) row.remove();
      else table.remove();
    } else if (action === 'col-') {
      if (row.cells.length > 1) for (const each of table.rows) each.cells[Math.min(index, each.cells.length - 1)].remove();
      else table.remove();
    } else if (action === 'table-') table.remove();
  });
}

// ---------- images ----------

const IMAGE_TYPES = /^image\/(png|jpeg|webp|gif|svg\+xml)$/;
const MAX_IMAGE_SIDE = 900; // côté maximal conservé (pixels) : le fichier PGN reste raisonnable
const MAX_IMAGE_CHARS = 600000; // taille maximale du texte base64 d'une image

/** Lit un fichier image, le réduit si besoin et le renvoie sous forme d'adresse « data: » (l'image vit dans le fichier PGN). */
/** SVG : lu comme texte, nettoyé (pas de script, pas de gestionnaire d'évènement) et conservé vectoriel. */
async function svgFileToData(file) {
  const text = await file.text();
  const xml = new DOMParser().parseFromString(text, 'image/svg+xml');
  const svg = xml.documentElement;
  if (!svg || svg.localName !== 'svg' || xml.querySelector('parsererror')) throw new Error('Ce fichier SVG est illisible.');
  xml.querySelectorAll('script, foreignObject').forEach((node) => node.remove());
  xml.querySelectorAll('*').forEach((node) => {
    for (const attribute of [...node.attributes]) {
      if (/^on/i.test(attribute.name) || /^\s*javascript:/i.test(attribute.value)) node.removeAttribute(attribute.name);
    }
  });
  const box = (svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  const width = parseFloat(svg.getAttribute('width')) || (box.length === 4 && box[2] > 0 ? box[2] : 480);
  if (!svg.getAttribute('xmlns')) svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const bytes = new TextEncoder().encode(new XMLSerializer().serializeToString(svg));
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  const src = 'data:image/svg+xml;base64,' + btoa(binary);
  if (src.length > MAX_IMAGE_CHARS) throw new Error('Ce fichier SVG est trop lourd pour être intégré au fichier.');
  return { src, width: Math.max(1, Math.round(width)), height: 0 };
}

export async function imageFileToData(file) {
  if (file && (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name || ''))) return svgFileToData(file);
  if (!file || !IMAGE_TYPES.test(file.type)) throw new Error('Format d’image non pris en charge (PNG, JPEG, WebP, GIF ou SVG).');
  const url = URL.createObjectURL(file);
  let image;
  try {
    image = await new Promise((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('Cette image est illisible.'));
      element.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0, width, height);
  let src = canvas.toDataURL(file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.85);
  if (src.length > 350000) {
    // photo ou capture lourde : on repasse en JPEG (fond blanc à la place de la transparence)
    context.globalCompositeOperation = 'destination-over';
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    src = canvas.toDataURL('image/jpeg', 0.8);
  }
  if (src.length > MAX_IMAGE_CHARS) throw new Error('Cette image est trop lourde pour être intégrée au fichier.');
  return { src, width, height };
}

// ---------- bandeau d'outils ----------

const PIECE = (code) => './pieces/alpha/' + code + '.svg';
const ICON = (paths) => '<svg viewBox="0 0 16 16" aria-hidden="true">' + paths + '</svg>';

export function setupTextEditor({ toolbar, getMoveStyle, onMoveStyle, onUndo, onRedo, onInsert, onToggleNag, getState, onReader, onPage, onSave, onDiagram, notify, getDocCols, onDocCols, onLayoutChange }) {
  const popups = [];
  const stateButtons = []; // { element, query } : B I U S enfoncés selon la sélection
  const nagButtons = []; // { element, nag }
  let insertBefore = null;
  let moveScope = 'document'; // portée du menu « Coups » : tout le document ou la section du coup affiché
  let insertAfter = null;
  let insertZone = null;
  let linkButton = null;
  let breakButton = null;
  let readerButton = null;
  let pageButton = null;

  const closeAll = () => popups.forEach((popup) => (popup.hidden = true));
  document.addEventListener('mousedown', (event) => {
    if (!event.target.closest || !event.target.closest('.xt-drop')) closeAll();
  });

  // les boutons ne prennent pas le focus : le curseur reste dans le texte
  const keepFocus = (element) => element.addEventListener('mousedown', (event) => event.preventDefault());

  function button(parent, label, title, onClick, className = '') {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = 'xt-btn ' + className;
    element.innerHTML = label;
    element.title = title;
    element.setAttribute('aria-label', title);
    keepFocus(element);
    element.addEventListener('click', onClick);
    parent.appendChild(element);
    return element;
  }

  function dropdown(parent, label, title, fill, className = '', onOpen = null) {
    const wrap = document.createElement('span');
    wrap.className = 'xt-drop';
    const popup = document.createElement('div');
    popup.className = 'xt-pop ' + className;
    popup.hidden = true;
    keepFocus(popup);
    popups.push(popup);
    const opener = button(wrap, label, title, () => {
      const open = popup.hidden;
      closeAll();
      popup.hidden = !open;
      if (open && onOpen) onOpen(popup);
    }, className.includes('xt-icon-drop') ? 'xt-icon' : '');
    fill(popup, () => (popup.hidden = true));
    wrap.appendChild(popup);
    parent.appendChild(wrap);
    return opener;
  }

  /** Coche (classe « on » + ✓) l'entrée du menu dont la valeur est « current ». */
  function tick(popup, matches) {
    for (const item of popup.querySelectorAll('.xt-item')) item.classList.toggle('on', matches(item.dataset.value));
  }

  const zone = (name) => {
    const element = document.createElement('div');
    element.className = 'xt-zone ' + name;
    toolbar.appendChild(element);
    return element;
  };
  const row = (parent) => {
    const element = document.createElement('div');
    element.className = 'xt-row';
    parent.appendChild(element);
    return element;
  };

  function listPopup(popup, items, onPick, close, style) {
    for (const [label, value, disabled] of items) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'xt-item';
      item.textContent = label;
      item.dataset.value = String(value);
      item.disabled = Boolean(disabled);
      if (style) style(item, value);
      keepFocus(item);
      item.addEventListener('click', () => {
        onPick(value);
        close();
      });
      popup.appendChild(item);
    }
  }

  function swatches(popup, colors, onPick, close, withDefault) {
    const grid = document.createElement('div');
    grid.className = 'xt-swatches';
    for (const color of colors) {
      const swatch = document.createElement('button');
      swatch.type = 'button';
      swatch.className = 'xt-swatch' + (color === 'transparent' ? ' none' : '');
      swatch.style.background = color === 'transparent' ? '' : color;
      swatch.title = color === 'transparent' ? 'Aucun' : color;
      keepFocus(swatch);
      swatch.addEventListener('click', () => {
        onPick(color);
        close();
      });
      grid.appendChild(swatch);
    }
    popup.appendChild(grid);
    if (withDefault) {
      const reset = document.createElement('button');
      reset.type = 'button';
      reset.className = 'xt-item';
      reset.textContent = 'Couleur automatique';
      keepFocus(reset);
      reset.addEventListener('click', () => {
        onPick('inherit');
        close();
      });
      popup.appendChild(reset);
    }
  }

  /** Bloc où agir : le bloc actif, ou — à défaut — un bloc créé après le coup affiché. */
  function ensureBlock() {
    if (!(activeBlock && document.contains(activeBlock) && activeBlock.isContentEditable)) onInsert('after');
    return Boolean(activeBlock && document.contains(activeBlock) && activeBlock.isContentEditable);
  }

  async function insertImageFile(file, alt) {
    try {
      const { src, width } = await imageFileToData(file);
      if (!ensureBlock()) {
        notify('Affichez d’abord un coup (ou la position de départ) : l’image se place dans le texte de ce coup.');
        return;
      }
      insertImageData(src, Math.min(width, 480), alt || file.name.replace(/\.[^.]+$/, ''));
    } catch (error) {
      notify(error && error.message ? error.message : 'Cette image ne peut pas être insérée.');
    }
  }

  /** Cases à cocher du menu du diagramme : elles restent affichées tant qu'on n'a pas choisi la qualité d'insertion. */
  function diagramOptionsMenu(popup) {
    const heading = document.createElement('p');
    heading.className = 'xt-title';
    heading.textContent = 'Options du diagramme';
    popup.appendChild(heading);
    for (const [key, label] of [['turn', 'Afficher le trait (disque blanc ou noir à droite)'], ['above', 'Ajouter une légende au-dessus'], ['below', 'Ajouter une légende au-dessous']]) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'xt-item xt-check';
      item.textContent = label;
      item.dataset.option = key;
      item.addEventListener('mousedown', (event) => event.preventDefault());
      item.addEventListener('click', () => {
        diagramOptions[key] = !diagramOptions[key];
        item.classList.toggle('on', diagramOptions[key]);
      });
      popup.appendChild(item);
    }
    const sep = document.createElement('p');
    sep.className = 'xt-title';
    sep.textContent = 'Insérer';
    popup.appendChild(sep);
  }

  /** Options d'insertion d'un diagramme (menu du diagramme) : disque du trait, légende au-dessus, légende au-dessous. */
  const diagramOptions = { turn: false, above: false, below: false };

  /** Insère un diagramme : seul, ou avec des paragraphes de légende (centrés) au-dessus et / ou au-dessous. */
  function insertDiagramData(src) {
    const image = '<img src="' + src + '" alt="Diagramme" style="width: 360px">';
    if (!diagramOptions.above && !diagramOptions.below) {
      insertImageData(src, 360, 'Diagramme');
      return;
    }
    const caption = (text) => '<p style="text-align: center">' + text + '</p>';
    run(() => document.execCommand('insertHTML', false, (diagramOptions.above ? caption('Légende au-dessus du diagramme') : '') + '<p style="text-align: center">' + image + '</p>' + (diagramOptions.below ? caption('Légende au-dessous du diagramme') : '')));
  }

  /** Insère une image (adresse « data: ») à la position du curseur dans le bloc actif. */
  function insertImageData(src, width, alt) {
    const safeAlt = String(alt || '').replace(/[<>"&]/g, ' ').slice(0, 120);
    run(() => document.execCommand('insertHTML', false, '<img src="' + src + '" alt="' + safeAlt + '" style="width: ' + Math.round(width) + 'px">'));
  }

  // ---- réglage de la taille d'une image : un clic sur l'image fait apparaître une petite barre ----
  const imageBar = document.createElement('div');
  imageBar.className = 'xt-imgbar';
  imageBar.hidden = true;
  imageBar.addEventListener('mousedown', (event) => {
    if (event.target.tagName !== 'INPUT') event.preventDefault();
  });
  let barImage = null;
  const hideImageBar = () => {
    imageBar.hidden = true;
    if (barImage) barImage.classList.remove('xt-selected');
    barImage = null;
  };
  const changed = () => {
    const block = barImage && barImage.closest('.xblock');
    if (block) block.dispatchEvent(new Event('input', { bubbles: true }));
    onLayoutChange();
  };
  for (const [label, title, value] of [['S', 'Petite (160 px)', '160px'], ['M', 'Moyenne (280 px)', '280px'], ['L', 'Grande (420 px)', '420px'], ['↔', 'Pleine largeur', '100%'], ['✕', 'Supprimer l’image', null]]) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'xt-btn';
    item.textContent = label;
    item.title = title;
    item.addEventListener('click', () => {
      if (!barImage) return;
      if (value === null) {
        const block = barImage.closest('.xblock');
        barImage.remove();
        if (block) block.dispatchEvent(new Event('input', { bubbles: true }));
        hideImageBar();
        return;
      }
      barImage.style.width = value;
      changed();
      placeImageBar();
    });
    imageBar.appendChild(item);
  }
  // taille manuelle en pixels
  const sizeInput = document.createElement('input');
  sizeInput.type = 'number';
  sizeInput.min = '20';
  sizeInput.max = '1600';
  sizeInput.step = '10';
  sizeInput.className = 'xt-imgsize';
  sizeInput.title = 'Largeur en pixels (Entrée pour valider)';
  sizeInput.setAttribute('aria-label', 'Largeur de l’image en pixels');
  const applyManualSize = () => {
    const value = Math.round(Number(sizeInput.value));
    if (!barImage || !(value >= 20 && value <= 1600)) return;
    barImage.style.width = value + 'px';
    changed();
    placeImageBar();
  };
  sizeInput.addEventListener('change', applyManualSize);
  sizeInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      applyManualSize();
    }
  });
  const sizeUnit = document.createElement('span');
  sizeUnit.className = 'xt-imgunit';
  sizeUnit.textContent = 'px';
  imageBar.insertBefore(sizeUnit, imageBar.children[4]);
  imageBar.insertBefore(sizeInput, sizeUnit);

  function placeImageBar() {
    if (!barImage) return;
    const rect = barImage.getBoundingClientRect();
    imageBar.style.left = Math.max(4, Math.min(window.innerWidth - 270, rect.left)) + 'px';
    imageBar.style.top = Math.max(4, rect.top - 38) + 'px';
  }
  document.body.appendChild(imageBar);
  document.addEventListener('click', (event) => {
    const image = event.target.closest && event.target.closest('.xblock img');
    const block = image && image.closest('.xblock');
    if (image && block.isContentEditable) {
      if (barImage && barImage !== image) barImage.classList.remove('xt-selected');
      barImage = image;
      sizeInput.value = String(Math.round(image.getBoundingClientRect().width));
      image.classList.add('xt-selected');
      imageBar.hidden = false;
      placeImageBar();
    } else if (!event.target.closest || !event.target.closest('.xt-imgbar')) hideImageBar();
  });
  window.addEventListener('scroll', placeImageBar, true); // la barre suit l'image quand on fait défiler

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml,.svg';
  fileInput.hidden = true;
  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (file) insertImageFile(file);
  });
  toolbar.appendChild(fileInput);

  // ================= zone de gauche : mise en forme =================
  const left = zone('xt-left');

  const fontRow = row(left);
  dropdown(fontRow, 'Style <span class="xt-caret">▾</span>', 'Style de paragraphe', (popup, close) =>
    listPopup(popup, PARAGRAPH_STYLES, (tag) => command('formatBlock', '<' + tag + '>'), close, (item, tag) => item.classList.add('xt-style-' + tag)),
  '',
  (popup) => tick(popup, (value) => value === currentParagraphTag()));
  dropdown(fontRow, 'Police <span class="xt-caret">▾</span>', 'Police de caractères', (popup, close) =>
    listPopup(popup, FONTS, (family) => command('fontName', family), close, (item, family) => (item.style.fontFamily = family)),
  '',
  (popup) => {
    const now = currentFont();
    tick(popup, (value) => value !== 'inherit' && firstFamily(value) === now);
  });
  dropdown(fontRow, 'Taille <span class="xt-caret">▾</span>', 'Taille du texte (en pixels)', (popup, close) =>
    listPopup(popup, SIZES.map((size) => [String(size), size]), applyFontSize, close),
  '',
  (popup) => tick(popup, (value) => Number(value) === currentSize()));

  dropdown(
    fontRow,
    'Coups <span class=\"xt-caret\">▾</span>',
    'Affichage des coups et des variantes : tailles, figurines, retrait, justification (pour tout le document)',
    (popup, close) => {
      popup.classList.add('xt-moves');
      const scopeTitle = document.createElement('p');
      scopeTitle.className = 'xt-title';
      scopeTitle.textContent = 'Appliquer à';
      popup.appendChild(scopeTitle);
      for (const [label, value] of [['Tout le document', 'document'], ['La section du coup affiché', 'section']]) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'xt-item';
        item.textContent = label;
        item.dataset.scope = value;
        keepFocus(item);
        item.addEventListener('click', () => {
          moveScope = value;
          for (const other of popup.querySelectorAll('[data-scope]')) other.classList.toggle('on', other.dataset.scope === moveScope);
          for (const other of popup.querySelectorAll('[data-key]')) other.classList.toggle('on', getMoveStyle(moveScope)[other.dataset.key] === other.dataset.value);
        });
        popup.appendChild(item);
      }
      for (const [title, key, items] of MOVE_MENU) {
        const heading = document.createElement('p');
        heading.className = 'xt-title';
        heading.textContent = title;
        popup.appendChild(heading);
        for (const [label, value] of items) {
          const item = document.createElement('button');
          item.type = 'button';
          item.className = 'xt-item';
          item.textContent = label;
          item.dataset.key = key;
          item.dataset.value = value;
          keepFocus(item);
          item.addEventListener('click', () => {
            onMoveStyle(key, value, moveScope);
            close();
          });
          popup.appendChild(item);
        }
      }
    },
    '',
    (popup) => {
      const current = getMoveStyle(moveScope);
      for (const item of popup.querySelectorAll('[data-key]')) item.classList.toggle('on', current[item.dataset.key] === item.dataset.value);
      for (const item of popup.querySelectorAll('[data-scope]')) item.classList.toggle('on', item.dataset.scope === moveScope);
    },
  );

  const styleRow = row(left);
  for (const [label, title, name, query] of [
    ['<b>G</b>', 'Gras', 'bold', 'bold'],
    ['<i>I</i>', 'Italique', 'italic', 'italic'],
    ['<u>S</u>', 'Souligné', 'underline', 'underline'],
    ['<s>B</s>', 'Barré', 'strikeThrough', 'strikeThrough'],
  ]) {
    stateButtons.push({ element: button(styleRow, label, title, () => command(name)), query });
  }
  dropdown(styleRow, '<span class="xt-a">A</span> <span class="xt-caret">▾</span>', 'Couleur du texte', (popup, close) => swatches(popup, TEXT_COLORS, (color) => command('foreColor', color), close, true));
  dropdown(styleRow, '<span class="xt-hl">ab</span> <span class="xt-caret">▾</span>', 'Surlignage', (popup, close) => swatches(popup, HIGHLIGHTS, (color) => command('hiliteColor', color), close, false));
  stateButtons.push({ element: button(styleRow, '<span class="xt-x">X</span><span class="xt-sup">2</span>', 'Exposant (position haute)', () => scriptCommand('superscript'), 'xt-script'), query: 'superscript' });
  stateButtons.push({ element: button(styleRow, '<span class="xt-x">X</span><span class="xt-sub">2</span>', 'Indice (position basse)', () => scriptCommand('subscript'), 'xt-script'), query: 'subscript' });
  // insertion d'image : en bout de ligne, à droite
  button(
    styleRow,
    '<img class="xt-glyph" src="./images/image-insert.svg" alt="">',
    'Insérer une image (photo, coupure de presse, diagramme déjà enregistré, SVG…)',
    () => fileInput.click(),
    'xt-icon xt-mid xt-end',
  );

  const layoutRow = row(left);
  for (const [label, title, name] of [
    [ICON('<path d="M2 3h12M2 6h8M2 9h12M2 12h8"/>'), 'Aligner à gauche', 'justifyLeft'],
    [ICON('<path d="M2 3h12M4 6h8M2 9h12M4 12h8"/>'), 'Centrer', 'justifyCenter'],
    [ICON('<path d="M2 3h12M6 6h8M2 9h12M6 12h8"/>'), 'Aligner à droite', 'justifyRight'],
    [ICON('<path d="M2 3h12M2 6h12M2 9h12M2 12h12"/>'), 'Justifier', 'justifyFull'],
    [ICON('<path d="M2 3h12M7 6h7M7 9h7M2 12h12M2 6l3 1.5L2 9z"/>'), 'Augmenter le retrait', 'indent'],
    [ICON('<path d="M2 3h12M7 6h7M7 9h7M2 12h12M5 6 2 7.5 5 9z"/>'), 'Diminuer le retrait', 'outdent'],
    [ICON('<path d="M6 4h8M6 8h8M6 12h8"/><circle cx="3" cy="4" r=".9"/><circle cx="3" cy="8" r=".9"/><circle cx="3" cy="12" r=".9"/>'), 'Liste à puces', 'insertUnorderedList'],
    [ICON('<path d="M6 4h8M6 8h8M6 12h8"/><text x="1" y="5.6" font-size="5">1</text><text x="1" y="9.6" font-size="5">2</text><text x="1" y="13.6" font-size="5">3</text>'), 'Liste numérotée', 'insertOrderedList'],
  ]) {
    button(layoutRow, label, title, () => command(name), 'xt-icon');
  }
  dropdown(
    layoutRow,
    ICON('<path d="M3.5 2v12M1.5 4l2-2 2 2M1.5 12l2 2 2-2M8 3.5h6M8 8h6M8 12.5h6"/>'),
    'Espacement : interligne et espace entre paragraphes (pour tout le bloc)',
    (popup, close) => listPopup(popup, SPACINGS, (value) => run((block) => (block.dataset.space = String(value))), close),
    'xt-icon-drop',
  );
  // colonnes et sections : le réglage vaut pour la SECTION où se trouve le curseur (le début du document est la première section)
  const allBlocks = () => [...document.querySelectorAll('#moves .xblock')];
  const governingBreak = (block) => {
    const list = allBlocks();
    for (let i = list.indexOf(block); i >= 0; i--) if (list[i].dataset.break === '1') return list[i];
    return null;
  };
  const colsOf = (block) => {
    const start = governingBreak(block);
    return start ? (start.dataset.cols === '2' ? 2 : 1) : getDocCols();
  };
  const needBlock = () => {
    if (ensureBlock() && activeBlock.classList.contains('xhf-zone')) {
      notify('Ce réglage ne s’applique pas à l’en-tête ni au pied de page.');
      return false;
    }
    if (ensureBlock()) return true;
    notify('Affichez d’abord un coup (ou la position de départ) : le réglage se place dans le texte de ce coup.');
    return false;
  };
  function setSectionCols(count) {
    if (!needBlock()) return;
    const start = governingBreak(activeBlock);
    if (start) {
      start.dataset.cols = String(count);
      start.dispatchEvent(new Event('input', { bubbles: true }));
    } else onDocCols(count);
    onLayoutChange();
  }
  function toggleSectionBreak() {
    if (!needBlock()) return;
    const block = activeBlock;
    if (block.dataset.break === '1') delete block.dataset.break;
    else {
      const current = colsOf(block); // la nouvelle section reprend d'abord les colonnes de la précédente
      block.dataset.break = '1';
      block.dataset.cols = String(current);
    }
    block.dispatchEvent(new Event('input', { bubbles: true }));
    onLayoutChange();
    refreshPressed();
  }
  function togglePageBreak() {
    if (!needBlock()) return;
    if (activeBlock.dataset.newpage === '1') delete activeBlock.dataset.newpage;
    else activeBlock.dataset.newpage = '1';
    activeBlock.dispatchEvent(new Event('input', { bubbles: true }));
    onLayoutChange();
  }
  dropdown(
    layoutRow,
    ICON('<path d="M3 1v4h10V1M3 15v-4h10v4"/><path d="M1 8h14" stroke-dasharray="2 1.6"/>'),
    'Saut de page (visible en affichage A4, repris en PDF et Word)',
    (popup, close) => listPopup(popup, [['Saut de page avant ce bloc (poser / retirer)', 'toggle'], ['Saut de page après le coup affiché', 'page']], (action) => (action === 'toggle' ? togglePageBreak() : onInsert('page')), close),
    'xt-icon-drop',
  );
  dropdown(
    layoutRow,
    ICON('<path d="M2 3h5M2 6h5M2 9h5M2 12h5M9 3h5M9 6h5M9 9h5M9 12h5"/>'),
    'Colonnes de la section (1 ou 2) : le réglage vaut pour la section où se trouve le curseur',
    (popup, close) => listPopup(popup, [['Section : 1 colonne', 1], ['Section : 2 colonnes', 2]], setSectionCols, close),
    'xt-icon-drop',
  );
  breakButton = dropdown(
    layoutRow,
    ICON('<path d="M2 4h12M2 12h12" /><path d="M2 8h2.5M6.7 8h2.6M11.5 8H14" stroke-dasharray="1.2 1.4"/><path d="m6 6 2 2 2-2" />'),
    'Saut de section',
    (popup, close) => listPopup(popup, [['Nouvelle section en tête (introduction, sommaire…)', 'section-top'], ['Nouvelle section avant ce bloc', 'section-before'], ['Saut + nouvelle position (éditeur)', 'position'], ['Nouveau saut après ce coup', 'new'], ['Saut avant ce bloc (poser / retirer)', 'toggle']], (action) => (action === 'toggle' ? toggleSectionBreak() : onInsert(action === 'new' ? 'break' : action, activeBlock && document.contains(activeBlock) && !activeBlock.classList.contains('xhf-zone') ? activeBlock : null)), close),
    'xt-icon-drop',
  );
  let selectedLine = null;
  document.addEventListener('click', (event) => {
    if (event.target.closest('#moves .xblock')) selectedLine = event.target.closest('hr');
  });
  dropdown(
    layoutRow,
    ICON('<path d="M2 8h12" stroke-width="2.5"/>'),
    'Ligne : insérer, ou cliquer une ligne puis la modifier',
    (popup, close) => {
      const field = (tag, options) => {
        const element = document.createElement(tag);
        for (const [label, value] of options || []) element.add(new Option(label, value));
        popup.appendChild(element);
        return element;
      };
      const width = field('select', [['1 px', 1], ['2 px', 2], ['3 px', 3], ['5 px', 5]]);
      const kind = field('select', [['Continue', 'solid'], ['Tirets', 'dashed'], ['Pointillés', 'dotted'], ['Double', 'double']]);
      const color = field('input');
      color.type = 'color';
      color.value = '#888888';
      const css = () => 'border-top: ' + width.value + 'px ' + kind.value + ' ' + color.value;
      const changed = (block) => {
        block.dispatchEvent(new Event('input', { bubbles: true }));
        onLayoutChange();
        close();
      };
      const action = (label, run_) => {
        const element = field('button');
        element.type = 'button';
        element.textContent = label;
        element.addEventListener('click', run_);
      };
      action('Insérer', () => {
        if (!needBlock()) return;
        const block = activeBlock;
        run(() => document.execCommand('insertHTML', false, '<hr style="' + css() + '"><p><br></p>'));
        changed(block);
      });
      for (const [label, edit] of [['Appliquer à la ligne choisie', (line) => line.setAttribute('style', css())], ['Supprimer la ligne choisie', (line) => line.remove()]]) {
        action(label, () => {
          if (!selectedLine || !selectedLine.isConnected) return notify('Cliquez d’abord sur une ligne.');
          const block = selectedLine.closest('.xblock');
          edit(selectedLine);
          changed(block);
        });
      }
    },
    'xt-icon-drop',
  );
  const tableButton = dropdown(
    layoutRow,
    '<img class="xt-glyph" src="./images/table-insert.svg" alt="">',
    'Tableau',
    (popup, close) =>
      listPopup(
        popup,
        [
          ['Insérer un tableau 3 × 3', 'insert'], ['Ajouter une ligne', 'row+'], ['Ajouter une colonne', 'col+'],
          ['Supprimer la ligne', 'row-'], ['Supprimer la colonne', 'col-'], ['Supprimer le tableau', 'table-'],
        ],
        (action) => (action === 'insert' ? insertTable() : tableCommand(action)),
        close,
      ),
    'xt-icon-drop xt-mid',
  );
  tableButton.parentElement.classList.add('xt-end');

  // ================= zone du centre : texte et coups =================
  const center = zone('xt-center');
  const insertRow = row(center);
  const knight = '<img class="xt-piece" src="' + PIECE('bN') + '" alt="">';
  insertBefore = button(insertRow, '<b class="xt-T">T</b><span class="xt-arrow">‹</span>' + knight, 'Texte AVANT le coup affiché : ajoute (ou rejoint) le texte placé juste avant lui', () => onInsert('before'), 'xt-wide');
  insertAfter = button(insertRow, knight + '<span class="xt-arrow">‹</span><b class="xt-T">T</b>', 'Texte APRÈS le coup affiché : ajoute (ou rejoint) le texte placé juste après lui', () => onInsert('after'), 'xt-wide');
  linkButton = button(
    insertRow,
    knight + '<span class="xt-bar">║</span><b class="xt-T">T</b>',
    'Liaison : texte collé au coup (même ligne) ou détaché (nouvelle ligne)',
    () => run((block) => (block.dataset.inline === '1' ? delete block.dataset.inline : (block.dataset.inline = '1'))),
    'xt-wide',
  );

  insertZone = button(
    insertRow,
    '<span class=\"xt-box\"><b class=\"xt-T\">T</b></span>',
    'Zone de texte indépendante : introduction, sommaire, commentaire général… un nouveau bloc de texte est inséré après le coup affiché (ou en tout début, avant les coups, si la position de départ est affichée)',
    () => onInsert('zone'),
    'xt-wide',
  );

  const symbolRow = row(center);
  dropdown(symbolRow, '± !? <span class="xt-caret">▾</span>', 'Symboles : annotations du coup affiché et symboles à insérer dans le texte', (popup, close) => {
    popup.classList.add('xt-symbols');
    const section = (title, hint) => {
      const heading = document.createElement('p');
      heading.className = 'xt-title';
      heading.textContent = title;
      if (hint) heading.title = hint;
      popup.appendChild(heading);
      const grid = document.createElement('div');
      grid.className = 'xt-grid';
      popup.appendChild(grid);
      return grid;
    };
    const nagSection = (title, list) => {
      const grid = section(title, 'Un clic pose ou retire le symbole sur le coup affiché (il s’affiche à côté du coup, dans la liste)');
      for (const [nag, symbol, meaning] of list) {
        const element = button(grid, symbol, meaning, () => {
          onToggleNag(nag);
          close();
        }, 'xt-sym');
        nagButtons.push({ element, nag });
      }
    };
    nagSection('Sur le coup affiché — jugement', MOVE_NAGS);
    nagSection('Sur le coup affiché — évaluation', POSITION_NAGS);
    const figures = section('Figurines (R D T F C P = blancs, r d t f c p = noirs)', 'Insère la figurine à la position du curseur, dans la police « XPgn Figurines » (qu’on peut aussi choisir dans le menu Police, puis taper les lettres)');
    for (const symbol of FIGURINE_CHARS) {
      const white = symbol === symbol.toUpperCase();
      const element = button(figures, symbol, (white ? 'Blanc : ' : 'Noir : ') + FIGURINE_NAMES[symbol.toUpperCase()], () => {
        run(() => document.execCommand('insertHTML', false, '<span style=\"font-family: \'XPgn Figurines\'\">' + symbol + '</span>'));
        close();
      }, 'xt-sym');
      element.style.fontFamily = "'XPgn Figurines'";
    }
    const fields = section('Champs d’en-tête et de pied de page', 'À insérer dans une zone d’en-tête ou de pied de page (mode page)');
    for (const [token, meaning] of PAGE_FIELDS) {
      button(fields, token, meaning, () => {
        if (activeBlock && activeBlock.classList.contains('xhf-zone')) command('insertText', token);
        else notify('Cliquez d’abord dans l’en-tête ou le pied de page (affichage « page »).');
        close();
      }, 'xt-sym');
    }
    const grid = section('Dans le texte', 'Insère le symbole à la position du curseur');
    for (const symbol of TEXT_SYMBOLS) {
      button(grid, symbol, 'Insérer « ' + symbol + ' »', () => {
        command('insertText', symbol);
        close();
      }, 'xt-sym');
    }
  });
  dropdown(
    symbolRow,
    '<img class="xt-glyph" src="./images/create-position.svg" alt="">',
    'Insérer un diagramme dans le texte',
    (popup, close) => {
      diagramOptionsMenu(popup);
      listPopup(
        popup,
        [
          ['Position actuelle : PNG qualité standard (520 px)', 'current:520'],
          ['Position actuelle : PNG haute qualité (1040 px)', 'current:1040'],
          ['Position actuelle : PNG très haute qualité (2080 px)', 'current:2080'],
          ['Position actuelle : SVG vectoriel (qualité maximale)', 'current-svg'],
          ['Image déjà enregistrée…', 'file'],
          ['Diagramme indépendant (second éditeur) — bientôt', 'free', true],
        ],
        (choice) => {
          if (choice === 'file') fileInput.click();
          else if (choice === 'current' || choice === 'current-svg' || /^current:\d+$/.test(choice)) {
            Promise.resolve(onDiagram(choice, { turn: diagramOptions.turn })).then((data) => {
              if (!data) return;
              if (!ensureBlock()) notify('Affichez d’abord un coup (ou la position de départ) : le diagramme se place dans le texte de ce coup.');
              else insertDiagramData(data.src);
            });
          } else onDiagram(choice);
        },
        close,
      );
    },
    'xt-icon-drop xt-diagram-drop',
    (popup) => {
      for (const item of popup.querySelectorAll('[data-option]')) item.classList.toggle('on', diagramOptions[item.dataset.option]);
    },
  );

  // annuler / rétablir / effacer : au centre, en bas
  const miscRow = row(center);
  miscRow.classList.add('xt-misc');
  button(miscRow, ICON('<path d="M5 3 2 6l3 3M2 6h8a4 4 0 0 1 0 8H7"/>'), 'Annuler (Ctrl+Z)', () => (activeBlock && activeBlock.classList.contains('xhf-zone') ? command('undo') : onUndo()), 'xt-icon');
  button(miscRow, ICON('<path d="m11 3 3 3-3 3M14 6H6a4 4 0 0 0 0 8h3"/>'), 'Rétablir (Ctrl+Y)', () => (activeBlock && activeBlock.classList.contains('xhf-zone') ? command('redo') : onRedo()), 'xt-icon');
  button(miscRow, 'Tx', 'Effacer la mise en forme de la sélection', () => command('removeFormat'), 'xt-icon');
  // colonnes, saut de section, saut de page, ligne : à gauche de cette rangée, sous les symboles et le diagramme
  const layoutTools = ['Colonnes de la section', 'Saut de section', 'Saut de page', 'Ligne :'].map(
    (start) => layoutRow.querySelector('[title^="' + start + '"]').parentElement,
  );
  layoutTools.forEach((element) => element.classList.add('xt-moved'));
  layoutTools[layoutTools.length - 1].classList.add('xt-moved-last');
  miscRow.prepend(...layoutTools);

  // ================= zone de droite : page (en haut), œil, enregistrer (en bas) =================
  const right = zone('xt-right');
  pageButton = button(
    right,
    ICON('<path d="M3.5 1.5h6l3 3v10h-9z"/><path d="M9.5 1.5v3h3M5.5 8h5M5.5 10.5h5"/>'),
    'Affichage : page (format A4 avec marges) ou plein champ',
    () => onPage(),
    'xt-icon xt-big',
  );
  readerButton = button(
    right,
    ICON('<path d="M1 8s2.6-4.8 7-4.8S15 8 15 8s-2.6 4.8-7 4.8S1 8 1 8z"/><circle cx="8" cy="8" r="2.1"/>'),
    'Aperçu : affiche le rendu des coups et des commentaires, sans les repères d’édition (flèche en haut à droite pour revenir)',
    () => onReader(),
    'xt-icon xt-big',
  );
  dropdown(
    right,
    ICON('<path d="M2.5 2.5h9l2 2v9h-11z"/><path d="M5 2.5v3.5h5V2.5M4.5 13.5V9h7v4.5"/>'),
    'Enregistrer',
    (popup, close) =>
      listPopup(
        popup,
        [
          ['Enregistrer en (X)PGN', 'pgn'],
          ['Enregistrer le diagramme…', 'diagram'],
          ['Enregistrer la page en Word (.docx)', 'docx'],
          ['Enregistrer la page en PDF', 'pdf'],
        ],
        (choice) => onSave(choice),
        close,
      ),
    'xt-icon-drop xt-big xt-save-drop',
  );

  // ---------- état ----------
  const refreshPressed = () => {
    const live = activeBlock && document.contains(activeBlock) && activeBlock.isContentEditable;
    for (const { element, query } of stateButtons) {
      let on = false;
      try {
        on = Boolean(live) && document.queryCommandState(query);
      } catch (error) {
        on = false;
      }
      element.classList.toggle('on', on);
    }
    linkButton.classList.toggle('on', Boolean(live) && activeBlock.dataset.inline === '1');
    breakButton.classList.toggle('on', Boolean(live) && activeBlock.dataset.break === '1');
  };
  document.addEventListener('selectionchange', refreshPressed);
  toolbar.addEventListener('click', () => setTimeout(refreshPressed, 0));

  return {
    /** À rappeler quand le coup affiché ou ses annotations changent. */
    refresh() {
      const state = getState();
      insertBefore.disabled = !state.canBefore;
      insertAfter.disabled = !state.canAfter;
      insertZone.disabled = !state.canZone;
      for (const { element, nag } of nagButtons) {
        element.disabled = !state.canNag;
        element.classList.toggle('on', state.nags.has(nag));
      }
      refreshPressed();
    },
    /** Boutons « œil » (aperçu) et « page » enfoncés ou non. */
    setModes({ reader, page }) {
      readerButton.classList.toggle('on', Boolean(reader));
      readerButton.setAttribute('aria-pressed', reader ? 'true' : 'false');
      pageButton.classList.toggle('on', Boolean(page));
      pageButton.setAttribute('aria-pressed', page ? 'true' : 'false');
    },
  };
}
