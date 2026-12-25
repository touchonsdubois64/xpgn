// ==================================================
// WINNING ZONE — application
// ==================================================
//
// Reprend de cc2 : Chessground + chess.js, arbre de coups avec variantes,
// Stockfish (force maximale), tables de finales Lichess, notation
// (français / figurines / international), export PGN.
//
// Nouveautés : édition de la position (FEN ou glisser-déposer), translation,
// boutons Play / Start, panneau d'évaluation avec coups des tables et
// « Winning Zone » (cases vertes / jaunes / roses).
// ==================================================

import { Chessground } from '@lichess-org/chessground';
import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.brown.css';
import { Chess } from 'chess.js';
import { fillLabel, plainLabel, setupLibrary, splitTitle } from './library.js';
import { blockToRich, emptyRich, fillBlock, plainToRich, richToPlain, sanitizeRich } from './richtext.js';
import { createBlock, focusEnd, setupTextEditor } from './texteditor.js';
import { NAG_SUFFIXES, NAG_SYMBOLS, isMoveNag, parsePgn, writeMoveText, xmarksTag } from './pgn.js';
import { setupDiagramExport } from './diagram-ui.js';
import { setupInfo } from './info.js';
import { buildDiagram, sizeSvg } from './diagram.js';
import { buildDocx } from './docx.js';
import { ZONES as HF_ZONES, blockToRich as zoneToRich, decodeHF, emptyHF, encodeHF, fillBlock as fillZone, pdfPageCss, substituteFields } from './headerfooter.js';
import { askFileName, pickSaveTarget, writeToTarget } from './savefile.js';
import { setupMarks } from './marks-ui.js';
import { setupSettings } from './settings.js';

import './style.css';
import {
  EMPTY_PLACEMENT,
  buildFen,
  canShift,
  gridToPlacement,
  parseFen,
  placementToGrid,
  sanitizeCastling,
  shiftGrid,
  validateStructure,
} from './fen.js';
import { Engine, depthFromInfo, evaluationFromInfo, formatScore, parseInfo, scoreValue } from './engine.js';
import { annotateMoves, getMainlineMate, getTablebase, isCovered, mateText, uciOf } from './tablebase.js';

// ==================================================
// OUTILS
// ==================================================

const $ = (selector) => document.querySelector(selector);
const asset = (path) => new URL(path, document.baseURI).href;
const escapeHtml = (text) =>
  String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const boardElement = $('#board');
const fenInput = $('#fen');
const messageElement = $('#message');
const pgnInput = $('#pgn');
const pgnMessage = $('#pgn-message');
const statusElement = $('#status');
const movesElement = $('#moves');

// suivi du défilement automatique de la liste des coups (voir centerCurrentMove)
let lastCenteredNode = null;
let clickedInMoves = false;
movesElement.addEventListener(
  'pointerdown',
  () => {
    clickedInMoves = true;
    setTimeout(() => (clickedInMoves = false), 400);
  },
  true,
);
const evalHead = $('#eval-head');
const evalMoves = $('#eval-moves');
const evalPill = $('#eval-pill');
const zoneButton = $('#zone');
const zoneSameButton = $('#zone-same');
const zoneLayer = $('#zone-layer');
const startButtons = { w: $('#start-white'), b: $('#start-black') };

const ROLE_LETTER = { pawn: 'P', knight: 'N', bishop: 'B', rook: 'R', queen: 'Q', king: 'K' };

// Les images des pièces sont injectées ici afin que leurs chemins restent
// valides quel que soit l'endroit où le site est hébergé.
(function injectPieceImages() {
  const rules = [];
  for (const color of ['white', 'black']) {
    for (const [role, letter] of Object.entries(ROLE_LETTER)) {
      const url = asset('pieces/alpha/' + color[0] + letter + '.svg');
      rules.push(`#board piece.${color}.${role} { background-image: url('${url}') !important; }`);
    }
  }
  rules.push('#board piece { background-size: contain !important; background-repeat: no-repeat !important; background-position: center !important; }');
  const style = document.createElement('style');
  style.textContent = rules.join('\n');
  document.head.appendChild(style);
})();

// ==================================================
// ÉTAT
// ==================================================

const game = new Chess();

let locked = false; // false : position éditable — true : partie en cours
let playerSide = 'analysis'; // 'white' | 'black' | 'analysis' : le Roi bicolore est choisi tant que l'utilisateur n'a pas indiqué son camp
let suspended = null; // édition reprise en cours de partie : { placement } (les coups restent affichés)
let positionTitle = null; // titre de la position choisie dans la bibliothèque
let textEditor = null; // éditeur de texte (bandeau d'outils), créé en fin de fichier
let pendingFocus = null; // bloc de texte qu'on vient de créer : { node, block }, pour y placer le curseur

let editMeta = { turn: 'w', castling: '-', half: 0, full: 1 };

let currentStartFen = '';
let rootNode = null;
// historique « annuler / rétablir » du texte enrichi (voir la section TEXTE ENRICHI) : instantanés de tous les blocs
const richHistory = { stack: [], index: -1, lastAt: 0 };
let pageHF = emptyHF(); // en-tête et pied de page : trois zones chacun, texte enrichi (voir headerfooter.js)
const defaultMoveStyle = () => ({ size: '', varSize: '', piece: '', indent: '0', align: 'left' }); // réglages d'affichage des coups
let moveStyle = defaultMoveStyle();
let docCols = 1; // colonnes de la première section du document (1 ou 2) ; enregistré dans l'en-tête [XCols]
let currentNode = null;

let thinking = false;
let pendingPromotion = null;
let moveToken = 0; // invalide les calculs de Stockfish devenus obsolètes
let evalId = 0; // invalide les évaluations devenues obsolètes

let evalOn = false;
let zoneOn = false;
let zoneSig = '';
let zoneSame = false; // bouton rond : évaluer avec le trait conservé
let tbList = null; // dernière liste de coups des tables, pour réaffichage

const engine = new Engine(asset('stockfish/stockfish-18-lite-single.js'));

// ==================================================
// ÉCHIQUIER
// ==================================================

const ground = Chessground(boardElement, {
  fen: EMPTY_PLACEMENT,
  orientation: 'white',
  coordinates: false,
  animation: { duration: 150 },
  highlight: { lastMove: false, check: false },
  premovable: { enabled: false },
  // Mode édition : pièces librement déplaçables, suppression hors de l'échiquier
  movable: { free: true, color: 'both', showDests: false, events: { after: onAfterMove } },
  draggable: { enabled: true, deleteOnDropOff: true },
  selectable: { enabled: false },
  events: { change: onBoardChange },
});

/** Disposition paysage / ordinateur (deux cadres) ou portrait (une colonne), choisie automatiquement. */
// (mêmes conditions que dans style.css : grande fenêtre d'ordinateur, ou téléphone tenu en paysage)
const landscapeQuery = window.matchMedia(
  '(orientation: landscape) and (min-width: 1260px) and (min-height: 520px), ' +
    '(orientation: landscape) and (pointer: coarse) and (min-width: 600px) and (max-height: 520px)',
);

/** Grande fenêtre d'ordinateur : disposition en trois colonnes (outils, échiquier, texte). Le téléphone en paysage garde l'ancienne. */
const desktopQuery = window.matchMedia('(orientation: landscape) and (min-width: 1260px) and (min-height: 520px)');

/** Liste des coups, annotations et notation : dans le cadre de droite en paysage, sous l'échiquier en portrait. */
function placeBlocks() {
  const notation = $('.notation-control');
  const panel = $('#marks-panel');
  const moves = $('#moves');
  const title = $('#library-title');
  const toolbar = $('#xtoolbar');
  if (desktopQuery.matches) {
    // ordinateur : annotations ouvertes au centre, au-dessus de l'échiquier ; texte (bandeau + page) à droite
    $('#frame-right').append(notation, toolbar, moves);
    $('.left').prepend(title);
    $('.left').prepend(panel);
  } else if (landscapeQuery.matches) {
    $('#frame-right').append(notation, panel, toolbar, moves);
    $('.left').prepend(title); // titre de la position : au-dessus de l'échiquier
  } else {
    $('.left').append(panel, toolbar, moves, notation);
    $('.cell-library').append(title);
  }
  document.body.classList.toggle('desktop-layout', desktopQuery.matches);
  // indice (i) et solution (ampoule) : avec les boutons de navigation sur ordinateur, sinon avec les commandes
  const hint = $('#hint-btn');
  const solution = $('#solution-btn');
  if (desktopQuery.matches) {
    $('.navigation').append(hint, solution);
  } else {
    $('.cell-hints .button-group').insertBefore(hint, $('.cell-hints .button-group > .portrait-only'));
    $('.cell-hints .button-group').insertBefore(solution, $('.cell-hints .button-group > .portrait-only'));
  }
  $('#pgn').placeholder = desktopQuery.matches ? '...' : '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6';
  $('#fen').placeholder = desktopQuery.matches ? '...' : '8/8/8/8/8/8/8/8 w - - 0 1';
}
placeBlocks();
desktopQuery.addEventListener('change', () => {
  placeBlocks();
  refreshGeometry();
});
landscapeQuery.addEventListener('change', () => {
  placeBlocks();
  refreshGeometry();
});

/** Rectangle réel de l'échiquier : Chessground arrondit sa taille à un multiple de 8 pixels. */
function boardRect() {
  const board = boardElement.querySelector('cg-board');
  return (board || boardElement).getBoundingClientRect();
}

/** Les calques (zones, annotations) prennent exactement la taille de l'échiquier dessiné. */
function syncLayers() {
  const rect = boardRect();
  for (const layer of [zoneLayer, $('#marks-layer')]) {
    layer.style.width = rect.width + 'px';
    layer.style.height = rect.height + 'px';
  }
}

/**
 * Figurines d'édition : elles occupent la place entre le bord gauche de l'échiquier et les
 * 4 boutons de translation (de la même hauteur que les deux rangées de figurines), dont le bord droit
 * est aligné sur le milieu de la colonne h.
 */
function fitPalette() {
  const cell = $('.cell-palette');
  const shift = $('#shift');
  if (!cell || !shift) return;
  cell.style.removeProperty('--pal'); // on repart de la taille par défaut
  if (desktopQuery.matches) return; // ordinateur : taille fixée par la feuille de style
  const style = getComputedStyle(cell);
  const cellRect = cell.getBoundingClientRect();
  const board = boardRect();
  const left = cellRect.left + (parseFloat(style.paddingLeft) || 0);
  // portrait : jusqu'au milieu de la colonne h ; paysage : toute la largeur de la colonne de commandes
  const right = landscapeQuery.matches ? cellRect.right : Math.min(board.right - board.width / 16, cellRect.right);
  const gap = parseFloat(style.columnGap) || 0;
  // largeur occupée = 6 figurines + le bloc des 4 flèches (3 cases de .7 figurine, voir .shift dans style.css)
  const size = Math.floor(((right - left - gap) / (6 + 3 * 0.7)) * 10) / 10;
  if (size >= 14) cell.style.setProperty('--pal', Math.min(size, 66) + 'px');
}

const refreshGeometry = () => {
  ground.redrawAll();
  syncLayers();
  fitPalette();
};
new ResizeObserver(refreshGeometry).observe(boardElement);
new ResizeObserver(fitPalette).observe($('.app'));
if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitPalette);
window.addEventListener('resize', refreshGeometry);
window.addEventListener('load', refreshGeometry);

function onAfterMove(orig, dest) {
  if (!locked) {
    onBoardChange();
    return;
  }
  playerMove(orig, dest);
}

function onBoardChange() {
  if (locked) return;
  setPositionTitle(null);
  discardSuspendedIfModified();
  syncEditorFen();
  updateShiftButtons();
}

function setPositionTitle(title) {
  positionTitle = title ? plainLabel(title) : null; // texte brut, utilisé dans le PGN
  const label = $('#library-title');
  label.textContent = '';
  label.removeAttribute('aria-label');
  label.title = positionTitle || '';
  if (!title) return;
  // trois parties : numéro TdB (gras), joueurs ou auteur, référence (italique) ; chacune sur sa ligne au-dessus de l'échiquier
  const parts = splitTitle(title);
  [['lt-num', parts.number], ['lt-players', parts.players], ['lt-ref', parts.reference]].forEach(([className, text]) => {
    if (!text) return;
    if (label.childNodes.length) label.appendChild(document.createTextNode(' ')); // espace entre les parties quand elles se suivent sur une ligne
    const line = document.createElement('span');
    line.className = className;
    fillLabel(line, text);
    label.appendChild(line);
  });
  label.setAttribute('aria-label', positionTitle);
}

/** Les coups affichés ne sont effacés qu'une fois la position réellement modifiée. */
function discardSuspendedIfModified() {
  if (!suspended || ground.getFen() === suspended.placement) return;
  suspended = null;
  rootNode = null;
  docCols = 1;
  resetRichHistory();
  currentNode = null;
  currentStartFen = '';
  updateMoves();
  updateNavigation();
}

// ==================================================
// ANNOTATIONS (crayon)
// ==================================================

// Position choisie dans la bibliothèque : donne accès à ses champs facultatifs « url » (solution) et « marks » (indice)
let currentLibraryPosition = null;

const marks = setupMarks({
  layer: $('#marks-layer'),
  panel: $('#marks-panel'),
  buttons: [...document.querySelectorAll('.marks-opener')],
  isWhite: () => ground.state.orientation === 'white',
  // position à laquelle se rapportent les annotations téléchargées (bouton « Enregistrer »)
  getExportInfo: () =>
    currentLibraryPosition
      ? { title: currentLibraryPosition.title, fen: currentLibraryPosition.fen }
      : { title: positionTitle || '', fen: (locked && currentStartFen) || fenInput.value.trim() },
  // annotations liées au coup affiché (XPgn) : voir « ANNOTATIONS LIÉES À UN COUP » plus bas
  link: {
    state: () => {
      if (!locked || !currentNode) return { available: false };
      const own = currentNode.xmarks || null;
      return {
        available: true,
        own: own ? { code: own.code, keep: own.keep, empty: !own.code } : null,
        inherited: !own && Boolean(attachedMarksFor(currentNode)),
      };
    },
    attach: (code, keep) => setNodeMarks(currentNode, { code, keep }),
    detach: () => setNodeMarks(currentNode, null),
    setKeep: (keep) => {
      if (currentNode && currentNode.xmarks && currentNode.xmarks.code) setNodeMarks(currentNode, { code: currentNode.xmarks.code, keep });
    },
    hideHere: () => setNodeMarks(currentNode, { code: '', keep: false }),
  },
  onActiveChange: (active) => {
    if (active) disarm();
    // pendant l'annotation, un clic ne sélectionne plus de pièce (le glisser-déposer reste possible)
    if (locked) ground.set({ selectable: { enabled: !active } });
  },
});

// Sur ordinateur le panneau d'annotations est ouvert par défaut ; toucher un de ses outils arme le tracé sur l'échiquier.
// Le chevron (en haut à droite) le replie : seule la palette de couleurs reste visible, et le tracé est désarmé
// (les clics sur l'échiquier jouent de nouveau les coups).
const marksFold = document.createElement('button');
marksFold.type = 'button';
marksFold.className = 'marks-fold';
marksFold.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m4 13 6-6 6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
function setMarksFolded(folded) {
  $('#marks-panel').classList.toggle('folded', folded);
  marksFold.setAttribute('aria-expanded', folded ? 'false' : 'true');
  const label = folded ? 'Déplier le panneau d’annotations' : 'Replier le panneau d’annotations';
  marksFold.title = label;
  marksFold.setAttribute('aria-label', label);
  if (folded && marks.isActive()) marks.setActive(false);
}
marksFold.addEventListener('click', () => setMarksFolded(!$('#marks-panel').classList.contains('folded')));
$('#marks-panel').appendChild(marksFold);
setMarksFolded(false);
$('#marks-panel').addEventListener('pointerdown', (event) => {
  if (desktopQuery.matches && !marks.isActive() && !event.target.closest('.marks-fold')) marks.setActive(true);
});

// ==================================================
// ANNOTATIONS LIÉES À UN COUP (XPgn)
// ==================================================
//
// Un coup (ou la position de départ) peut porter des annotations graphiques : node.xmarks = { code, keep }.
//   code : code texte de marks.js ; vide = « masquer ici » (retire les annotations conservées d'un coup précédent)
//   keep : false = affichées seulement quand ce coup est affiché ; true = aussi sur les coups suivants,
//          jusqu'au prochain coup qui porte lui-même des annotations.
// Elles sont écrites dans le PGN (balise [%xmarks …] du commentaire, voir pgn.js) ; une petite icône après le coup
// les signale dans l'éditeur (classe « editor-only » : invisible en mode lecteur).
// ==================================================

/** Code des annotations à montrer pour ce coup : les siennes, ou celles « conservées » du coup précédent qui en porte. */
function attachedMarksFor(node) {
  for (let current = node; current; current = current.parent) {
    if (current.xmarks) return (current === node || current.xmarks.keep) && current.xmarks.code ? current.xmarks.code : null;
  }
  return null;
}

function setNodeMarks(node, value) {
  if (!node) return;
  node.xmarks = value;
  updateMoves(); // met à jour la liste (icône) et, par elle, l'échiquier
}

/** Affiche sur l'échiquier les annotations liées au coup affiché (aucune hors partie). */
function syncMarks() {
  marks.setAttached(locked && currentNode ? attachedMarksFor(currentNode) : null);
  marks.refreshLink();
}

/** Petite icône (éditeur seulement) après un coup qui porte des annotations : un clic affiche le coup et ouvre la barre. */
function createMarksIcon(node) {
  const icon = document.createElement('button');
  icon.type = 'button';
  const hidden = !node.xmarks.code;
  icon.className = 'mark-link editor-only' + (hidden ? ' mark-link-off' : '');
  icon.title = hidden
    ? 'Les annotations conservées sont masquées à partir d’ici (clic : modifier)'
    : 'Annotations liées à ce coup' + (node.xmarks.keep ? ' (conservées sur les coups suivants)' : '') + ' — clic : les modifier';
  icon.setAttribute('aria-label', icon.title);
  // repère rouge (classe « editor-only » : ni imprimé ni exporté) ; cercle pointillé si « masqué ici »
  icon.innerHTML =
    '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5" fill="none" stroke="#d62828" stroke-width="2.4"' +
    (hidden ? ' stroke-dasharray="3 2"' : '') + '/></svg>';
  icon.addEventListener('click', () => {
    showNode(node);
    marks.setActive(true);
  });
  return icon;
}

// ==================================================
// INDICE : annotations enregistrées avec la position (champ « marks » de positions.js)
// ==================================================
//
// Le bouton « i » affiche, puis masque, les annotations de la position choisie dans la bibliothèque.
// Le code s'obtient avec le bouton « Enregistrer » de la barre Annotations (voir marks.js pour le format).
// L'indice disparaît dès qu'on charge une autre position.
// ==================================================

const hintButton = $('#hint-btn');

function refreshHintButton() {
  const shown = marks.isHintShown();
  hintButton.classList.toggle('active', shown);
  hintButton.setAttribute('aria-pressed', shown ? 'true' : 'false');
}

/** Nouvelle position : on efface les annotations tracées et on masque l'indice. */
function resetMarks() {
  marks.clear();
  marks.hideHint();
  refreshHintButton();
}

function toggleHint() {
  if (marks.isHintShown()) {
    marks.hideHint();
    refreshHintButton();
    return;
  }
  const position = currentLibraryPosition;
  if (!position) {
    showMessage('Choisissez d’abord une position dans la bibliothèque.', 'info');
    return;
  }
  if (!position.marks) {
    showMessage('Aucun indice enregistré pour cette position.', 'info');
    return;
  }
  const result = marks.showHint(position.marks);
  refreshHintButton();
  if (result.count === 0) {
    showMessage('Le code d’annotations de cette position est illisible : ' + (result.errors[0] || 'vide') + '.', 'error');
  } else if (result.errors.length > 0) {
    showMessage(result.errors.length + ' élément(s) du code d’annotations ignoré(s) : ' + result.errors[0] + '.', 'error');
  } else {
    hideMessage();
  }
}

hintButton.addEventListener('click', toggleHint);

// ==================================================
// SOLUTION : chapitre d'étude Lichess (champ « url » de positions.js)
// ==================================================
//
// L'url d'un chapitre (https://lichess.org/study/XXXXXXXX/YYYYYYYY) sert à télécharger
// son PGN via l'API de Lichess, puis à l'afficher comme n'importe quel PGN (loadPgn).
// L'étude doit être publique (ou non répertoriée) ; le PGN téléchargé est gardé en mémoire.
// ==================================================

const solutionCache = new Map();
let solutionBusy = false;

function parseStudyUrl(url) {
  const match = /lichess\.org\/study\/([A-Za-z0-9]{8})\/([A-Za-z0-9]{8})/.exec(String(url || ''));
  return match ? { studyId: match[1], chapterId: match[2] } : null;
}

async function showSolution() {
  const position = currentLibraryPosition;
  if (!position) {
    showMessage('Choisissez d’abord une position dans la bibliothèque.', 'info');
    return;
  }
  if (!position.url) {
    showMessage('Aucune solution enregistrée pour cette position.', 'info');
    return;
  }
  const ids = parseStudyUrl(position.url);
  if (!ids) {
    showMessage('L’adresse du chapitre Lichess n’est pas reconnue : ' + position.url, 'error');
    return;
  }
  if (solutionBusy) return;

  let pgn = solutionCache.get(position.url);
  if (!pgn) {
    solutionBusy = true;
    showMessage('Chargement de la solution…', 'info');
    try {
      const response = await fetch(
        'https://lichess.org/api/study/' + ids.studyId + '/' + ids.chapterId + '.pgn?comments=true&variations=true&clocks=false',
      );
      if (!response.ok) {
        throw new Error(response.status === 404 ? 'chapitre introuvable ou étude privée' : 'erreur ' + response.status);
      }
      pgn = await response.text();
      solutionCache.set(position.url, pgn);
    } catch (error) {
      showMessage('Solution inaccessible (' + (error.message || 'connexion impossible') + ').', 'error');
      return;
    } finally {
      solutionBusy = false;
    }
  }

  pgnInput.value = pgn.replace(/\s+/g, ' ').trim();
  lastPgn = pgnInput.value;
  if (loadPgn(pgn, { fromSolution: true })) setPositionTitle(position.title); // on garde le titre de la bibliothèque
}

$('#solution-btn').addEventListener('click', showSolution);

// ==================================================
// MESSAGES
// ==================================================

let messageTimer = null;

function showMessage(text, kind = 'error', target = messageElement) {
  hideMessage();
  target.textContent = text;
  target.className = 'message' + (kind === 'info' ? ' info' : '');
  clearTimeout(messageTimer);
  messageTimer = setTimeout(hideMessage, 7000);
}

function hideMessage() {
  messageElement.textContent = '';
  pgnMessage.textContent = '';
}

function setStatus(text) {
  statusElement.textContent = text;
}

// ==================================================
// COORDONNÉES ET INDICATEURS DU TRAIT
// ==================================================

function updateCoordinates() {
  const white = ground.state.orientation === 'white';
  const ranks = white ? '87654321' : '12345678';
  const files = white ? 'abcdefgh' : 'hgfedcba';
  $('.rank-labels').innerHTML = [...ranks].map((c) => `<span>${c}</span>`).join('');
  $('.file-labels').innerHTML = [...files].map((c) => `<span>${c}</span>`).join('');
}

// ==================================================
// ÉDITION : PALETTE DE FIGURINES
// ==================================================

const PALETTE = ['white', 'black'].flatMap((color) =>
  ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn'].map((role) => ({ color, role })),
);

const ROLE_NAME = { king: 'Roi', queen: 'Dame', rook: 'Tour', bishop: 'Fou', knight: 'Cavalier', pawn: 'Pion' };

function buildPalette() {
  const palette = $('#palette');
  for (const entry of PALETTE) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'piece';
    const image = document.createElement('img');
    image.src = asset('pieces/alpha/' + entry.color[0] + ROLE_LETTER[entry.role] + '.svg');
    image.alt = '';
    image.draggable = false;
    button.appendChild(image);
    button.title = ROLE_NAME[entry.role] + (entry.color === 'white' ? ' blanc' : ' noir') + ' — glisser sur l’échiquier';
    button.setAttribute('aria-label', button.title);

    const piece = { color: entry.color, role: entry.role };
    button.addEventListener('pointerdown', (event) => {
      palettePress = { button, piece, x: event.clientX, y: event.clientY };
    });
    button.addEventListener('mousedown', (event) => {
      if (locked || event.button !== 0) return;
      event.preventDefault();
      ground.dragNewPiece(piece, event, true);
    });
    button.addEventListener(
      'touchstart',
      (event) => {
        if (locked) return;
        event.preventDefault();
        ground.dragNewPiece(piece, event, true);
      },
      { passive: false },
    );
    palette.appendChild(button);
  }
}

// ==================================================
// ÉDITION : CLICS (sélection d'une figurine, cycle blanc → noir → vide)
// ==================================================
//
// • Clic sur une figurine de la palette, puis clic sur une case : dépôt.
// • Ensuite, chaque clic sur la case fait passer la pièce de blanche à noire,
//   puis à « rien », puis de nouveau à blanche, etc. (même type de pièce).
// Un simple clic se distingue d'un glisser-déposer par la distance parcourue.
// ==================================================

let pressed = null; // appui en cours sur l'échiquier
let palettePress = null; // appui en cours sur la palette
let armed = null; // figurine sélectionnée dans la palette : { button, piece }
let cycleMemory = null; // dernière case du cycle : { key, role }

function keyAtPoint(x, y) {
  const rect = boardRect();
  if (x < rect.left || x >= rect.right || y < rect.top || y >= rect.bottom) return null;
  let file = Math.floor((8 * (x - rect.left)) / rect.width);
  let rank = 7 - Math.floor((8 * (y - rect.top)) / rect.height);
  if (ground.state.orientation === 'black') {
    file = 7 - file;
    rank = 7 - rank;
  }
  return 'abcdefgh'[file] + (rank + 1);
}

function disarm() {
  if (armed) armed.button.classList.remove('armed');
  armed = null;
  document.body.classList.remove('armed');
}

function arm(button, piece) {
  const same = armed && armed.button === button;
  disarm();
  marks.setActive(false); // une seule sélection à la fois : figurine ou annotation
  if (same) return; // un second clic sur la même figurine l'abandonne
  armed = { button, piece };
  button.classList.add('armed');
  document.body.classList.add('armed');
}

boardElement.addEventListener(
  'pointerdown',
  (event) => {
    pressed = null;
    const marking = marks.isActive();
    if ((locked && !marking) || event.button > 0) return;
    const key = keyAtPoint(event.clientX, event.clientY);
    if (!key) return;
    const piece = ground.state.pieces.get(key);
    pressed = { key, piece: piece ? { color: piece.color, role: piece.role } : null, x: event.clientX, y: event.clientY, marking };
  },
  true,
);

document.addEventListener('pointerup', (event) => {
  const board = pressed;
  const palette = palettePress;
  pressed = null;
  palettePress = null;

  // outil Annotations : un simple clic sur une case pose ou retire l'annotation choisie
  if (board && board.marking) {
    if (Math.hypot(event.clientX - board.x, event.clientY - board.y) > 6) return;
    if (keyAtPoint(event.clientX, event.clientY) !== board.key) return;
    setTimeout(() => marks.click(board.key), 0);
    return;
  }
  if (locked) return;

  if (palette) {
    const there = document.elementFromPoint(event.clientX, event.clientY);
    const moved = Math.hypot(event.clientX - palette.x, event.clientY - palette.y) > 6;
    if (!moved && there && palette.button.contains(there)) arm(palette.button, palette.piece);
    return;
  }

  if (!board) return;
  if (Math.hypot(event.clientX - board.x, event.clientY - board.y) > 6) return;
  if (keyAtPoint(event.clientX, event.clientY) !== board.key) return;
  // on laisse Chessground terminer son propre traitement du clic
  setTimeout(() => boardClick(board), 0);
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') disarm();
});

// Un clic ailleurs que sur l'échiquier ou la palette abandonne la figurine sélectionnée.
document.addEventListener(
  'pointerdown',
  (event) => {
    if (!armed || !event.target.closest) return;
    if (event.target.closest('#board') || event.target.closest('#palette')) return;
    disarm();
  },
  true,
);

function boardClick({ key, piece }) {
  const current = ground.state.pieces.get(key);

  if (armed) {
    // La figurine reste sélectionnée : un clic sur une case libre en pose une nouvelle. Mais un clic sur
    // la case qu'on vient de modifier, ou sur une pièce du même type, continue le cycle ci-dessous
    // (blanche → noire → vide → blanche).
    const sameSquare = cycleMemory && cycleMemory.key === key;
    const sameRole = current && current.role === armed.piece.role;
    if (!sameSquare && !sameRole) {
      const { color, role } = armed.piece;
      ground.setPieces(new Map([[key, { color, role }]]));
      cycleMemory = { key, role };
      onBoardChange();
      return;
    }
  }

  if (current) {
    // la pièce a-t-elle été déplacée entre l'appui et le relâchement ?
    if (!piece || current.color !== piece.color || current.role !== piece.role) return;
    cycleMemory = { key, role: current.role };
    ground.setPieces(
      new Map([[key, current.color === 'white' ? { color: 'black', role: current.role } : undefined]]),
    );
    onBoardChange();
    return;
  }

  // case vide : si elle vient d'être vidée par le cycle, on y remet la pièce blanche
  if (!piece && cycleMemory && cycleMemory.key === key) {
    ground.setPieces(new Map([[key, { color: 'white', role: cycleMemory.role }]]));
    onBoardChange();
  }
}

// ==================================================
// ÉDITION : TRANSLATION DE LA POSITION
// ==================================================

const SHIFT_VECTORS = {
  // (dx, dy) en cases : dy > 0 = vers la rangée 8. Les flèches suivent l'écran,
  // donc le sens s'inverse quand l'échiquier est retourné.
  up: (o) => [0, o],
  down: (o) => [0, -o],
  left: (o) => [-o, 0],
  right: (o) => [o, 0],
};

function shiftVector(direction) {
  const orientation = ground.state.orientation === 'white' ? 1 : -1;
  return SHIFT_VECTORS[direction](orientation);
}

function updateShiftButtons() {
  const grid = placementToGrid(ground.getFen());
  document.querySelectorAll('.shift-btn').forEach((button) => {
    const [dx, dy] = shiftVector(button.dataset.dir);
    button.disabled = locked || !grid || !canShift(grid, dx, dy);
  });
}

function shiftPosition(direction) {
  if (locked) return;
  const grid = placementToGrid(ground.getFen());
  const [dx, dy] = shiftVector(direction);
  const shifted = grid && shiftGrid(grid, dx, dy);
  if (!shifted) return;
  ground.set({ fen: gridToPlacement(shifted) });
  cycleMemory = null;
  onBoardChange();
}

// ==================================================
// ÉDITION : CHAMP FEN
// ==================================================

function syncEditorFen() {
  const placement = ground.getFen();
  const grid = placementToGrid(placement);
  const castling = grid ? sanitizeCastling(grid, editMeta.castling) : '-';
  fenInput.value = buildFen(placement, editMeta.turn, castling, editMeta.half, editMeta.full);
  lastFenText = fenInput.value; // texte écrit par l'application : ne doit pas être relu comme une saisie
  fenInput.classList.remove('invalid');
}

let lastFenText = '';

function applyFenField(options = {}) {
  const text = fenInput.value.trim();
  if (!options.force && text === lastFenText) return false; // simple écho de ce que l'application a écrit
  if (!text) {
    fenInput.classList.remove('invalid');
    return false;
  }
  if (locked && text === game.fen()) return false; // rien n'a changé : on reste en partie

  const parsed = parseFen(text);
  if (!parsed) {
    fenInput.classList.add('invalid');
    showMessage('Ce code FEN n’est pas reconnu.');
    return false;
  }

  hideMessage();
  if (locked) leaveGame();
  currentLibraryPosition = options.libraryPosition || null; // un FEN saisi à la main n'a ni solution ni indice

  const grid = placementToGrid(parsed.placement);
  editMeta = {
    turn: parsed.turn,
    castling: sanitizeCastling(grid, parsed.castling),
    half: parsed.half,
    full: parsed.full,
  };

  ground.set({ fen: parsed.placement });
  cycleMemory = null;
  resetMarks();
  discardSuspendedIfModified();
  syncEditorFen();
  updateShiftButtons();
  setPositionTitle(options.title);

  // le FEN indique le trait : la partie démarre aussitôt (cliquer sur le bouton Trait
  // sélectionné ramène à l'édition, l'autre bouton change le trait)
  if (parsed.hasTurn) {
    if (!playerSide) setPlayerSide('analysis');
    onStartClick(parsed.turn);
  }
  return true;
}

fenInput.addEventListener('change', () => applyFenField());
fenInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') applyFenField();
});
fenInput.addEventListener('paste', () => setTimeout(() => applyFenField(), 0));

setupSettings({
  button: $('#settings-btn'),
  menu: $('#settings-menu'),
  notation: $('#notation'),
  pieceUrl: (code) => asset('pieces/alpha/' + code + '.svg'),
});

setupLibrary({
  button: $('#library-btn'),
  menu: $('#library-menu'),
  onSelect: (position) => {
    // chaque position chargée repart en mode « analyse » (Roi bicolore), même si l'on jouait un camp contre Stockfish
    setPlayerSide('analysis');
    fenInput.value = position.fen;
    applyFenField({ title: position.title, force: true, libraryPosition: position });
  },
});

// ==================================================
// CHAMP PGN : afficher une partie ou une position
// ==================================================
//
// Le texte est lu avec ses variantes ; il s'ouvre en mode analyse.
// Avec un en-tête [FEN] on affiche la position de départ, sinon la fin de la partie.
// ==================================================

let lastPgn = '';

// Cours à plusieurs positions : toutes affichées à la suite, chacune dans ses propres sections.
let chapters = [];
let chapter = 0;
let editingNew = false; // une nouvelle position est en cours de composition sur l'échiquier
const added = []; // positions ajoutées à la main, pour « Annuler »

const splitGames = (text) => {
  const starts = [...text.matchAll(/^[^\S\n]*\[\s*Event\s+"/gm)].map((match) => match.index);
  return starts.length > 1 ? starts.map((start, i) => text.slice(i ? start : 0, starts[i + 1]).trim()) : [text];
};

const isCourse = () => editingNew || (chapters.length > 1 && chapters[chapter].root === rootNode);

function chapterFrom(text, result) {
  const headers = result.headers || {};
  const known = (value) => value && value !== '?';
  const title = known(headers.White) && known(headers.Black)
    ? headers.White + ' – ' + headers.Black + (known(headers.Event) ? ', ' + headers.Event : '')
    : result.title;
  return { text, root: result.root, startFen: result.startFen, cols: headers.XCols === '2' ? 2 : 1, title, intact: Boolean(result.root) && !result.error, error: result.error };
}

/** Rend une position active (sans redessiner). */
function activateChapter(index) {
  if (editingNew || !isCourse() || index === chapter || !chapters[index].root) return;
  chapters[chapter].cols = docCols;
  chapter = index;
  const c = chapters[index];
  rootNode = currentNode = c.root;
  currentStartFen = c.startFen;
  docCols = c.cols;
  richHistory.stack = [];
  richHistory.index = -1;
  rebuildGameToNode(c.root);
  setPositionTitle(c.title);
}

async function diagramImage(fen) {
  const [placement, turn] = fen.split(' ');
  const pieces = [];
  placement.split('/').forEach((row, r) => {
    let file = 0;
    for (const c of row) {
      if (/\d/.test(c)) file += Number(c);
      else pieces.push(['abcdefgh'[file++] + (8 - r), (c === c.toUpperCase() ? 'w' : 'b') + c.toUpperCase()]);
    }
  });
  const extra = { pieces, turn, marksInner: '' };
  let image = await diagramExport.toDataUrl(520, 'svg', extra);
  if (image.src.length > 790000) image = await diagramExport.toDataUrl(360, 'png', extra);
  return '<img src="' + image.src + '" alt="Diagramme" style="width: 260px">';
}

const paragraph = (text) => '<p>' + escapeHtml(text).replace(/\n/g, '<br>') + '</p>';

/** Les commentaires simples deviennent des blocs modifiables ; en cours, titre et diagramme sont ajoutés à l'introduction. */
async function materialize(list) {
  const convert = (node) => {
    if (node.parent && node.note && !node.rich) node.rich = '<section data-inline="1">' + paragraph(node.note) + '</section>';
    node.children.forEach(convert);
  };
  for (const [index, c] of list.entries()) {
    if (!c.root) continue;
    convert(c.root);
    if (c.root.rich) continue;
    let html = '';
    if (list.length > 1 || c.manual) {
      html = '<p style="text-align: center"><b>' + escapeHtml((index + 1) + '. ' + (c.title || 'Position')) + '</b></p>' +
        '<p style="text-align: center">' + (await diagramImage(c.startFen)) + '</p>';
    }
    if (c.root.note) html += paragraph(c.root.note);
    if (html) c.root.rich = '<section' + (index ? ' data-break="1"' : '') + '>' + html + '</section>';
  }
}

function renderCourse() {
  chapters[chapter].cols = docCols;
  const saved = { rootNode, currentStartFen, docCols };
  chapters.forEach((c, index) => {
    rootNode = c.root;
    currentStartFen = c.startFen;
    docCols = c.cols;
    const holder = document.createElement('div');
    const line = (content) => {
      const p = document.createElement('p');
      p.textContent = content;
      holder.appendChild(p);
    };
    if (c.root) renderGame(holder);
    if (c.error) line('⚠ ' + c.error);
    applySections(holder, c.cols);
    if (!holder.querySelector(':scope > .xsection')) {
      const section = document.createElement('div');
      section.className = 'xsection';
      section.dataset.cols = String(c.cols);
      section.append(...holder.childNodes);
      holder.appendChild(section);
    }
    for (const section of holder.children) section.dataset.chapter = String(index);
    movesElement.append(...holder.childNodes);
  });
  ({ rootNode, currentStartFen, docCols } = saved);
  [...movesElement.children].forEach((section, i) => { section.dataset.sid = String(i); });
  applyMoveStyle();
}

// un clic ou une saisie dans une position la rend active avant tout traitement
for (const type of ['click', 'focusin']) {
  movesElement.addEventListener(type, (event) => {
    const section = event.target.closest('.xsection[data-chapter]');
    if (section) activateChapter(Number(section.dataset.chapter));
    const image = type === 'click' && event.target.closest('.xblock img:not(.notation-piece)');
    if (image) refreshBoard(image.closest('.xblock').xnode);
  }, true);
}

/** Affiche la position d'un coup sans redessiner la liste (l'image cliquée reste sélectionnée). */
function refreshBoard(node) {
  if (!locked || !node || !rebuildGameToNode(node)) return;
  currentNode = node;
  invalidate();
  syncBoard();
  syncShapes();
  updateNavigation();
  updateStartButtons();
  clearZone();
  fenInput.value = game.fen();
  lastFenText = fenInput.value;
  movesElement.querySelectorAll('.current-move').forEach((move) => move.classList.remove('current-move'));
}

/** Rend une position du document active et la joue sur l'échiquier. */
function enterChapter(index) {
  const c = chapters[index];
  chapter = index;
  rootNode = currentNode = c.root;
  currentStartFen = c.startFen;
  docCols = c.cols;
  richHistory.stack = [];
  richHistory.index = -1;
  setPlayerSide('analysis');
  rebuildGameToNode(rootNode);
  locked = true;
  document.body.classList.add('locked');
  disarm();
  applyLockedBoardConfig();
  setPositionTitle(c.title);
  afterPosition();
}

// Composition d'une nouvelle position : l'éditeur de l'échiquier s'ouvre, le document reste affiché.
const newBar = document.createElement('div');
newBar.style.display = 'none';
newBar.style.cssText = 'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:50;display:none;gap:8px;padding:8px 12px;background:#fff;color:#222;border:1px solid #8d7e66;border-radius:8px;box-shadow:0 4px 14px #0004;white-space:nowrap';
const barButton = (label, onClick) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.addEventListener('click', onClick);
  newBar.append(button);
  return button;
};
const confirmNew = barButton('✓ Insérer cette position', insertNewPosition);
barButton('✕ Annuler', () => {
  editingNew = false;
  newBar.style.display = 'none';
  if (chapters[chapter] && chapters[chapter].root) enterChapter(chapter);
  else updateMoves();
});
document.body.append(newBar);

function startNewPosition() {
  if (editingNew) return;
  if (locked && rootNode && !chapters.some((c) => c.root === rootNode)) {
    chapters = [chapterFrom(buildGame(), { root: rootNode, startFen: currentStartFen, title: positionTitle, headers: {} })];
    chapter = 0;
  }
  editingNew = chapters.length > 0;
  newBar.style.display = 'flex';
  if (locked) leaveGame();
  else updateMoves();
}

async function insertNewPosition() {
  let parts = fenInput.value.trim().split(/\s+/);
  if (parts.length < 6) parts = [parts[0], parts[1] || 'w', '-', '-', '0', '1'];
  const fen = parts.join(' ');
  const text = '[Event "Position"]\n[FEN "' + fen + '"]\n[SetUp "1"]\n\n*';
  const result = parsePgn(text, Chess);
  if (!result.root) return showMessage(result.error || 'Position invalide.', 'error', pgnMessage);
  confirmNew.disabled = true; // un seul ajout, même après un double clic
  try {
    const c = { ...chapterFrom(text, result), manual: true };
    const list = chapters.concat(c);
    await materialize(list);
    chapters = list;
    added.push(c);
    editingNew = false;
    newBar.style.display = 'none';
    enterChapter(chapters.length - 1);
  } finally {
    confirmNew.disabled = false;
  }
}

// bouton dossier « + » : importer un fichier, ou composer une position
const openMenu = document.createElement('div');
openMenu.hidden = true;
openMenu.style.cssText = 'position:fixed;z-index:60;display:flex;flex-direction:column;gap:4px;padding:6px;background:#fff;color:#222;border:1px solid #8d7e66;border-radius:6px;box-shadow:0 4px 14px #0004';
const showMenu = (visible) => {
  openMenu.hidden = !visible;
  openMenu.style.display = visible ? 'flex' : 'none';
};
for (const [label, run] of [['Importer un fichier…', () => pgnFileInput.click()], ['Nouvelle position…', startNewPosition]]) {
  const item = document.createElement('button');
  item.type = 'button';
  item.textContent = label;
  item.addEventListener('click', () => {
    showMenu(false);
    run();
  });
  openMenu.append(item);
}
showMenu(false);
document.body.append(openMenu);
const folder = $('#pgn-open');
folder.title = 'Importer un fichier ou créer une nouvelle position';
document.addEventListener('click', (event) => {
  if (!folder.contains(event.target)) showMenu(false);
});

function loadPgn(raw, options = {}) {
  const text = String(raw || '').trim();
  if (!text) {
    pgnInput.classList.remove('invalid');
    return false;
  }

  const games = splitGames(text);
  const result = parsePgn(games[0], Chess);
  if (!result.root) {
    pgnInput.classList.add('invalid');
    showMessage(result.error || 'PGN illisible.', 'error', pgnMessage);
    return false;
  }
  pgnInput.classList.remove('invalid');
  if (!options.fromSolution) currentLibraryPosition = null; // un PGN collé n'est plus la position de la bibliothèque

  cancelPromotion();
  invalidate();
  setPlayerSide('analysis'); // consulter une partie : les deux camps, sans Stockfish

  resetMarks();
  currentStartFen = result.startFen;
  rootNode = result.root;
  docCols = result.headers && result.headers.XCols === '2' ? 2 : 1;
  resetRichHistory();
  if (result.headers) {
    if (result.headers.XHeader) decodeHF(pageHF, 'header', result.headers.XHeader);
    if (result.headers.XFooter) decodeHF(pageHF, 'footer', result.headers.XFooter);
    if (result.headers.XMoves) {
      moveStyle = parseMoveStyle(result.headers.XMoves);
      applyMoveStyle();
    }
  }
  collapseSecondaryVariations(rootNode);
  chapter = 0;
  added.length = 0;
  editingNew = false;
  chapters = games.map((game, i) => chapterFrom(game, i ? parsePgn(game, Chess) : result));
  for (const c of chapters.slice(1)) if (c.root) collapseSecondaryVariations(c.root);
  suspended = null;
  const target = result.hasFen || games.length > 1 ? result.root : result.endNode;
  if (!rebuildGameToNode(target)) {
    showMessage('Impossible d’afficher cette position.', 'error', pgnMessage);
    return false;
  }
  currentNode = target;

  locked = true;
  document.body.classList.add('locked');
  disarm();
  cycleMemory = null;
  applyLockedBoardConfig();
  fenInput.classList.remove('invalid');
  setPositionTitle(chapters.length > 1 ? chapters[0].title : result.title);
  materialize(chapters).then(() => updateMoves());
  afterPosition();

  if (result.error) showMessage(result.error + ' Les coups précédents sont affichés.', 'error', pgnMessage);
  else showMessage(result.moveCount + (result.moveCount > 1 ? ' coups lus' : ' coup lu') + (result.hasFen ? ' (position de départ affichée)' : ' (fin de partie affichée)') + (result.repaired ? ' — ancien fichier réparé : enregistrez-le de nouveau pour le corriger définitivement' : ''), 'info', pgnMessage);
  return true;
}

pgnInput.addEventListener('paste', (event) => {
  const raw = event.clipboardData ? event.clipboardData.getData('text') : '';
  if (!raw) return;
  event.preventDefault(); // un champ d'une ligne perdrait les retours à la ligne du PGN
  pgnInput.value = raw.replace(/\s+/g, ' ').trim();
  lastPgn = pgnInput.value;
  loadPgn(raw);
});
pgnInput.addEventListener('change', () => {
  if (pgnInput.value.trim() === lastPgn) return;
  lastPgn = pgnInput.value.trim();
  loadPgn(pgnInput.value);
});
pgnInput.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  lastPgn = pgnInput.value.trim();
  loadPgn(pgnInput.value);
});

// ==================================================
// OUVERTURE D'UN FICHIER PGN (clic sur « PGN : »)
// ==================================================
//
// Une fenêtre de l'ordinateur permet de choisir un fichier .pgn, ouvert comme un PGN collé dans le champ.
// Chaque partie du fichier devient une position du cours ; le fichier peut être en UTF-8 ou en Windows-1252 (anciens PGN).
// ==================================================

const pgnFileInput = $('#pgn-file');
$('#pgn-open').addEventListener('click', () => {
  const box = $('#pgn-open').getBoundingClientRect();
  openMenu.style.left = box.left + 'px';
  openMenu.style.top = box.bottom + 4 + 'px';
  showMenu(openMenu.hidden);
});

async function readTextFile(file) {
  const buffer = await file.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/^\uFEFF/, '');
  } catch (error) {
    return new TextDecoder('windows-1252').decode(buffer);
  }
}

pgnFileInput.addEventListener('change', async () => {
  const file = pgnFileInput.files && pgnFileInput.files[0];
  pgnFileInput.value = ''; // permet de rouvrir plus tard le même fichier
  if (!file) return;
  let text;
  try {
    text = await readTextFile(file);
  } catch (error) {
    showMessage('Ce fichier ne peut pas être lu.', 'error', pgnMessage);
    return;
  }
  pgnInput.value = text.replace(/\s+/g, ' ').trim();
  lastPgn = pgnInput.value;
  if (!loadPgn(text)) return;
  if (chapters.length > 1) showMessage(chapters.length + ' positions lues, affichées à la suite.', 'info', pgnMessage);
});

// ==================================================
// BOUTONS « POSITION DE DÉPART » ET « ÉCHIQUIER VIDE » (à côté du champ FEN)
// ==================================================

const START_POSITION_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
$('#fen-start').addEventListener('click', () => {
  fenInput.value = START_POSITION_FEN;
  applyFenField({ force: true });
});
$('#fen-empty').addEventListener('click', () => {
  fenInput.value = '8/8/8/8/8/8/8/8'; // sans le trait : on reste en édition, prêt à poser des pièces
  applyFenField({ force: true });
});

// ==================================================
// START : FIGER LA POSITION / REVENIR À L'ÉDITION
// ==================================================

/** Contrôle de légalité : le camp qui n'a pas le trait ne doit pas être en échec. */
function legalityError(placement, turn) {
  const other = turn === 'w' ? 'b' : 'w';
  const probe = new Chess();
  if (!probe.load(buildFen(placement, other))) return 'Cette position n’est pas valide.';
  if (probe.in_check()) {
    return 'Position illégale : le camp qui n’a pas le trait est en échec.';
  }
  return null;
}

/**
 * Disques du trait (disposition paysage) : un disque blanc et un disque noir, toujours affichés à droite de l'échiquier,
 * chacun dans le prolongement de la rangée de son camp. Le cerclage bleu marque le camp au trait ; un clic sur un disque
 * agit comme sur la pendule (figer la position avec ce camp au trait, changer le trait, ou revenir à l'édition).
 */
function updateTurnDisc() {
  const flipped = ground.state.orientation === 'black';
  const toMove = locked ? game.turn() : editMeta.turn;
  for (const turn of ['w', 'b']) {
    const disc = $(turn === 'w' ? '#disc-white' : '#disc-black');
    if (!disc) continue;
    const atTop = turn === 'w' ? flipped : !flipped;
    disc.className = 'turn-disc ' + (turn === 'w' ? 'white' : 'black') + (atTop ? ' at-top' : ' at-bottom') + (toMove === turn ? ' to-move' : '');
    disc.setAttribute('aria-pressed', toMove === turn ? 'true' : 'false');
    disc.title = startButtons[turn].title;
  }
}

function updateStartButtons() {
  $('.clock').dataset.turn = locked ? game.turn() : editMeta.turn; // le bouton du camp au trait est relevé
  for (const turn of ['w', 'b']) {
    const active = locked && game.turn() === turn;
    const name = turn === 'w' ? 'Les Blancs' : 'Les Noirs';
    startButtons[turn].classList.toggle('active', active);
    startButtons[turn].setAttribute('aria-pressed', active ? 'true' : 'false');
    startButtons[turn].title = !locked
      ? name + ' ont le trait : figer la position et commencer'
      : active
        ? 'Revenir à l’édition de la position'
        : name + ' ont le trait : l’autre camp passe (coup « -- » dans une variante entre crochets)';
  }
  updateTurnDisc(); // après les titres des boutons, que les disques reprennent
}

/**
 * Change le trait depuis la position affichée : le camp qui devait jouer « passe »
 * (coup nul « -- ») et l'historique est conservé dans une sous-variante entre crochets.
 */
function changeTrait(turn) {
  if (turn === game.turn()) return;
  cancelPromotion();

  const parts = game.fen().split(' ');
  const passing = game.turn();
  const error = legalityError(parts[0], turn);
  if (error) {
    showMessage(error);
    return;
  }

  const half = (parseInt(parts[4] || '0', 10) || 0) + 1;
  const full = (parseInt(parts[5] || '1', 10) || 1) + (passing === 'b' ? 1 : 0);
  const nullFen = buildFen(parts[0], turn, parts[2], half, full);
  if (!game.load(nullFen)) {
    showMessage('Cette position n’est pas valide.');
    syncBoard();
    return;
  }
  hideMessage();

  const nullMove = { color: passing, from: null, to: null, san: '--', promotion: null, nullMove: true };
  let child = findChild(currentNode, nullMove);
  if (!child) {
    child = { parent: currentNode, move: nullMove, source: 'trait', children: [], fen: game.fen(), selectedChild: null, comment: null };
    currentNode.children.push(child);
  }
  currentNode.selectedChild = child;
  currentNode = child;
  child.fen = game.fen();
  afterPosition();
}

function requireMode() {
  showMessage('Choisissez d’abord un mode de jeu (Blancs, Noirs ou analyse) avec les boutons « Jeu ».');
  const group = $('.cell-play .button-group');
  group.classList.remove('attention');
  void group.offsetWidth; // relance l'animation
  group.classList.add('attention');
}

function onStartClick(turn) {
  if (locked) {
    // bouton du camp au trait : retour à l'édition ; autre bouton : changement de trait
    if (game.turn() === turn) leaveGame();
    else changeTrait(turn);
    return;
  }

  if (!playerSide) {
    requireMode();
    return;
  }

  // position inchangée depuis la sortie de la partie : on la reprend, coups conservés
  if (suspended && rootNode) {
    resumeGame(turn);
    return;
  }

  const placement = ground.getFen();
  const grid = placementToGrid(placement);
  const error = (grid && validateStructure(grid)) || legalityError(placement, turn);
  if (error) {
    showMessage(error);
    return;
  }

  hideMessage();
  const castling = sanitizeCastling(grid, editMeta.castling);
  const fen = buildFen(placement, turn, castling, editMeta.half, editMeta.full);
  if (!game.load(fen)) {
    showMessage('Cette position n’est pas valide.');
    return;
  }

  enterGame(game.fen());
}

/** Réglages de l'échiquier en mode partie. */
function applyLockedBoardConfig() {
  ground.set({
    highlight: { lastMove: true, check: true },
    draggable: { enabled: true, deleteOnDropOff: false },
    selectable: { enabled: !marks.isActive() },
    movable: { free: false, showDests: true },
  });
}

/** Passe en mode partie à partir d'un FEN (nouvelle racine, variantes effacées). */
function enterGame(fen) {
  game.load(fen);
  currentStartFen = game.fen();
  rootNode = createRoot();
  currentNode = rootNode;
  suspended = null;
  locked = true;
  document.body.classList.add('locked');
  disarm();
  cycleMemory = null;

  applyLockedBoardConfig();
  fenInput.classList.remove('invalid');
  afterPosition();
}

/** Reprend la partie là où on l'avait laissée (les coups n'ont pas été effacés). */
function resumeGame(turn) {
  if (!rebuildGameToNode(currentNode)) {
    showMessage('Impossible de reprendre la partie.');
    return;
  }
  suspended = null;
  locked = true;
  document.body.classList.add('locked');
  disarm();
  cycleMemory = null;

  applyLockedBoardConfig();
  fenInput.classList.remove('invalid');
  hideMessage();
  if (turn !== game.turn()) changeTrait(turn);
  else afterPosition();
}

/** Retour au mode édition, sur la position EN COURS (les coups restent affichés). */
function leaveGame() {
  invalidate();
  const parts = game.fen().split(' ');
  const grid = placementToGrid(parts[0]);
  editMeta = {
    turn: parts[1],
    castling: sanitizeCastling(grid, parts[2]),
    half: parseInt(parts[4] || '0', 10) || 0,
    full: parseInt(parts[5] || '1', 10) || 1,
  };
  suspended = { placement: parts[0] };

  locked = false;
  document.body.classList.remove('locked');
  pendingPromotion = null;
  hidePromotion();

  ground.set({
    fen: parts[0],
    lastMove: null,
    check: false,
    turnColor: 'white',
    highlight: { lastMove: false, check: false },
    draggable: { enabled: true, deleteOnDropOff: true },
    selectable: { enabled: false },
    movable: { free: true, color: 'both', showDests: false, dests: new Map() },
  });
  ground.cancelMove();
  ground.setAutoShapes([]);
  cycleMemory = null;

  updateStartButtons();
  updateMoves();
  updateNavigation();
  updateZoneAvailability();
  clearZone();
  clearEvaluation();
  syncEditorFen();
  updateShiftButtons();
  setStatus('Position éditable');
}

// ==================================================
// ARBRE DES COUPS (repris de cc2)
// ==================================================

function createRoot() {
  return { parent: null, move: null, source: 'root', children: [], fen: game.fen(), selectedChild: null, comment: null };
}

function createNode(parent, move, source) {
  return {
    parent,
    move: { color: move.color, from: move.from, to: move.to, san: move.san, promotion: move.promotion || null, nullMove: false },
    source,
    children: [],
    fen: game.fen(),
    selectedChild: null,
    comment: null,
  };
}

function findChild(node, move) {
  return node.children.find(
    (child) =>
      child.move.from === move.from && child.move.to === move.to && (child.move.promotion || null) === (move.promotion || null),
  );
}

function getPath(node) {
  const path = [];
  for (let current = node; current && current.parent; current = current.parent) path.unshift(current);
  return path;
}

function getMainChild(node) {
  return node && node.children.length > 0 ? node.children[0] : null;
}

function rebuildGameToNode(node) {
  if (!game.load(currentStartFen)) return false;
  for (const child of getPath(node)) {
    if (child.move.nullMove) {
      if (!game.load(child.fen)) return false;
      continue;
    }
    const move = game.move({ from: child.move.from, to: child.move.to, promotion: child.move.promotion || 'q' });
    if (!move) return false;
  }
  return true;
}

function getLastMoveSquares() {
  return currentNode && currentNode.move && !currentNode.move.nullMove ? [currentNode.move.from, currentNode.move.to] : [];
}

function terminationComment() {
  if (game.in_checkmate()) return 'Mat';
  if (game.in_stalemate()) return 'Pat';
  if (game.insufficient_material()) return 'Nulle - Matériel';
  if (game.in_threefold_repetition()) return 'Nulle - Répétition';
  if (parseInt(game.fen().split(' ')[4] || '0', 10) >= 100) return 'Nulle - 50 coups';
  return 'Partie terminée';
}

function commitMove(move, source) {
  let child = findChild(currentNode, move);
  if (!child) {
    child = createNode(currentNode, move, source);
    currentNode.children.push(child);
  }
  currentNode.selectedChild = child;
  currentNode = child;
  child.fen = game.fen();
  if (game.game_over()) child.comment = terminationComment();
  afterPosition();
}

function showNode(node) {
  if (!locked) return;
  cancelPromotion();
  if (!rebuildGameToNode(node)) return;
  currentNode = node;
  afterPosition();
}

// ==================================================
// RÈGLES DE JEU
// ==================================================

const isAnalysisMode = () => playerSide === 'analysis';
const playerColor = () => (isAnalysisMode() ? 'both' : playerSide);

function isPlayerTurn() {
  if (isAnalysisMode()) return true;
  return playerSide === 'white' ? game.turn() === 'w' : game.turn() === 'b';
}

function canUserMove() {
  return locked && !thinking && !pendingPromotion && !game.game_over() && isPlayerTurn();
}

function getDests() {
  const dests = new Map();
  for (const move of game.moves({ verbose: true })) {
    if (!dests.has(move.from)) dests.set(move.from, []);
    dests.get(move.from).push(move.to);
  }
  return dests;
}

/** Annule tout calcul en cours : à appeler à chaque changement de position. */
function invalidate() {
  moveToken++;
  evalId++;
  thinking = false;
  engine.cancel();
  resetAnalysis();
}

/** Cercles et flèches fournis par le PGN pour la position affichée. */
function syncShapes() {
  const shapes = locked && currentNode && currentNode.shapes ? currentNode.shapes : [];
  ground.setAutoShapes(shapes.map((shape) => ({ orig: shape.orig, dest: shape.dest, brush: shape.brush })));
}

/** Aligne l'échiquier sur la position de chess.js. */
function syncBoard() {
  const turn = game.turn() === 'w' ? 'white' : 'black';
  ground.set({
    fen: game.fen(),
    turnColor: turn,
    lastMove: getLastMoveSquares(),
    check: game.in_check() ? turn : false,
    movable: { free: false, color: playerColor(), showDests: true, dests: canUserMove() ? getDests() : new Map() },
  });
}

/** Tout ce qui doit être rafraîchi après un changement de position. */
function afterPosition() {
  invalidate();
  for (let node = currentNode; node; node = node.parent) node.collapsed = false; // la position affichée reste visible
  syncBoard();
  syncShapes();
  updateMoves();
  updateNavigation();
  updateStartButtons();
  updateZoneAvailability();
  clearZone();
  fenInput.value = game.fen();
  lastFenText = fenInput.value;
  fenInput.classList.remove('invalid');

  const engineToMove = !game.game_over() && !isAnalysisMode() && !isPlayerTurn();

  if (game.game_over()) {
    setStatus((currentNode && currentNode.comment) || terminationComment());
  } else if (isAnalysisMode()) {
    setStatus('Mode analyse');
  } else {
    setStatus(engineToMove ? 'Stockfish va jouer' : 'À vous de jouer');
  }

  requestEvaluation({ tablebaseOnly: engineToMove });
  if (engineToMove) askStockfish();
}

// ==================================================
// COUP DU JOUEUR ET PROMOTION
// ==================================================

function isPromotionMove(from, to) {
  const piece = game.get(from);
  return Boolean(piece && piece.type === 'p' && (to[1] === '8' || to[1] === '1'));
}

function playerMove(orig, dest) {
  if (thinking || pendingPromotion || !isPlayerTurn()) {
    syncBoard();
    return;
  }
  if (isPromotionMove(orig, dest)) {
    showPromotionChoice(orig, dest);
    return;
  }
  const move = game.move({ from: orig, to: dest });
  if (!move) {
    syncBoard();
    return;
  }
  commitMove(move, isAnalysisMode() ? 'analysis' : 'player');
}

function showPromotionChoice(from, to) {
  pendingPromotion = { from, to, color: game.turn() };
  ground.set({ movable: { dests: new Map() } });

  const choices = $('#promotion-choices');
  choices.innerHTML = '';
  for (const [type, title] of [['q', 'Dame'], ['r', 'Tour'], ['b', 'Fou'], ['n', 'Cavalier']]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'promotion-piece';
    button.title = title;
    button.setAttribute('aria-label', title);
    const image = document.createElement('img');
    image.src = asset('pieces/alpha/' + pendingPromotion.color + type.toUpperCase() + '.svg');
    image.alt = title;
    button.appendChild(image);
    button.addEventListener('click', () => completePromotion(type));
    choices.appendChild(button);
  }
  const modal = $('#promotion-modal');
  modal.hidden = false;
  modal.setAttribute('aria-hidden', 'false');
}

function hidePromotion() {
  const modal = $('#promotion-modal');
  modal.hidden = true;
  modal.setAttribute('aria-hidden', 'true');
  $('#promotion-choices').innerHTML = '';
}

function cancelPromotion() {
  pendingPromotion = null;
  hidePromotion();
}

function completePromotion(promotion) {
  if (!pendingPromotion) return;
  const { from, to } = pendingPromotion;
  cancelPromotion();
  const move = game.move({ from, to, promotion });
  if (!move) {
    syncBoard();
    return;
  }
  commitMove(move, isAnalysisMode() ? 'analysis' : 'player');
}

$('#promotion-cancel').addEventListener('click', () => {
  cancelPromotion();
  if (locked) syncBoard();
});

// ==================================================
// STOCKFISH JOUE (tables de finales en premier, comme dans cc2)
// ==================================================

function findImmediateCheckmate() {
  for (const candidate of game.moves({ verbose: true })) {
    const replay = new Chess();
    replay.load(game.fen());
    const move = replay.move({ from: candidate.from, to: candidate.to, promotion: candidate.promotion });
    if (move && replay.in_checkmate()) return candidate.from + candidate.to + (candidate.promotion || '');
  }
  return null;
}

async function bestTablebaseMove(fen) {
  if (!isCovered(fen)) return null;
  try {
    const data = await getTablebase(fen);
    const first = data.moves.find((move) => move && move.uci);
    return first ? first.uci : null;
  } catch (error) {
    return null; // hors ligne ou position non couverte : Stockfish prend le relais
  }
}

async function askStockfish() {
  if (isAnalysisMode() || game.game_over()) return;

  thinking = true;
  const token = ++moveToken;
  const fen = game.fen();
  const sideToMove = game.turn();
  updateMoves();
  syncBoard();
  setStatus('Stockfish réfléchit…');

  const mate = findImmediateCheckmate();
  if (mate) {
    playEngineMove(mate, token);
    return;
  }

  const tablebaseMove = await bestTablebaseMove(fen);
  if (token !== moveToken) return;
  if (tablebaseMove) {
    playEngineMove(tablebaseMove, token);
    return;
  }

  engine.search({
    fen,
    depth: 20,
    movetime: 20000,
    onInfo: (line) => showEngineEvaluation(line, sideToMove, token),
    onBest: (uci) => playEngineMove(uci, token),
  });
}

function playEngineMove(uci, token) {
  if (token !== moveToken || !thinking || isAnalysisMode()) return;
  const move = game.move({
    from: uci.slice(0, 2),
    to: uci.slice(2, 4),
    promotion: uci.length > 4 ? uci.slice(4, 5) : undefined,
  });
  thinking = false;
  if (!move) {
    syncBoard();
    updateMoves();
    return;
  }
  commitMove(move, 'stockfish');
}

// ==================================================
// ÉVALUATION (gélule) : Stockfish + tables de finales
// ==================================================

function setHead(text, sub) {
  evalHead.innerHTML = text ? escapeHtml(text) + (sub ? `<span class="sub">${escapeHtml(sub)}</span>` : '') : '';
}

function clearEvaluation() {
  evalId++;
  tbList = null;
  panelWanted = null;
  updateAnalysis();
  evalHead.innerHTML = '';
  evalMoves.innerHTML = '';
}

function showEngineEvaluation(line, sideToMove, token) {
  if (!evalOn || token !== moveToken) return;
  const text = evaluationFromInfo(line, sideToMove);
  if (!text) return;
  const depth = depthFromInfo(line);
  setHead(text, 'Stockfish' + (depth ? ' · profondeur ' + depth : ''));
}

function describeTablebase(tb, fen) {
  const side = fen.split(' ')[1] === 'w' ? 'white' : 'black';
  const other = side === 'white' ? 'black' : 'white';

  if (tb.checkmate) return { text: side === 'white' ? '0-1' : '1-0', sub: 'Mat' };
  if (tb.stalemate) return { text: '0.00', sub: 'Pat · Nulle' };

  switch (tb.category) {
    case 'draw':
      return { text: '0.00', sub: 'Nulle · tablebases' };
    case 'cursed-win':
    case 'blessed-loss':
      return { text: '0.00', sub: 'Nulle · règle des 50 coups' };
    case 'win':
    case 'loss': {
      const winner = tb.category === 'win' ? side : other;
      const label = winner === 'white' ? 'Blancs gagnent' : 'Noirs gagnent';
      if (Number.isFinite(tb.dtm) && tb.dtm !== 0) {
        return { text: mateText(winner, tb.dtm), sub: label + ' · tablebases' };
      }
      return { text: label, sub: 'Tablebases', winner, label };
    }
    default:
      return null; // résultat inconnu : Stockfish reste l'évaluation de secours
  }
}

async function requestEvaluation({ tablebaseOnly = false } = {}) {
  const id = ++evalId;
  tbList = null;
  panelWanted = null;
  evalHead.innerHTML = '';
  evalMoves.innerHTML = '';

  if (!evalOn || !locked) {
    updateAnalysis();
    return;
  }

  const fen = game.fen();
  const sideToMove = game.turn();

  if (game.game_over()) {
    if (game.in_checkmate()) setHead(sideToMove === 'w' ? '0-1' : '1-0', 'Mat');
    else setHead('0.00', 'Nulle');
    return;
  }

  let tb = null;
  if (isCovered(fen)) {
    try {
      tb = await getTablebase(fen);
    } catch (error) {
      tb = null;
    }
    if (id !== evalId) return;
  }

  const described = tb && describeTablebase(tb, fen);

  if (described) {
    setHead(described.text, described.sub);
    tbList = annotateMoves(game, tb);
    renderTablebaseMoves();

    if (described.winner) {
      // pas de DTM dans les tables : on suit la ligne principale jusqu'au mat
      const mate = await getMainlineMate(fen, described.winner);
      if (id === evalId && mate) setHead(mate, described.label + ' · tablebases');
    }
    return;
  }

  if (tb) {
    tbList = annotateMoves(game, tb);
    renderTablebaseMoves();
  }

  if (!tablebaseOnly) {
    // Stockfish évalue chaque coup légal (MultiPV) : en-tête et liste viennent de la même recherche
    panelWanted = { key: 'panel|' + fen, fen, ucis: legalUcis(), restrict: false, depth: PANEL_DEPTH, movetime: PANEL_MOVETIME };
    renderAnalysis();
    updateAnalysis();
  }
}

function verdictText(move) {
  if (move.outcome === null) return '<small>inconnu</small>';
  if (move.outcome === 'draw') return move.fifty ? 'Nulle <small>(50 coups)</small>' : 'Nulle';

  // « Blancs gagnent » / « Blancs perdent » : le sujet est le camp qui joue le coup
  const side = move.color === 'w' ? 'Blancs' : 'Noirs';
  let text = side + (move.outcome === 'win' ? ' gagnent' : ' perdent');
  if (move.dtm !== null && move.dtm !== 0) {
    // dtm : demi-coups mesurés après le coup, du point de vue de l'adversaire
    text += ` <small>#${Math.ceil((Math.abs(move.dtm) + 1) / 2)}</small>`;
  }
  return text;
}

function renderTablebaseMoves() {
  if (!tbList || tbList.length === 0) {
    evalMoves.innerHTML = '';
    return;
  }

  const playable = canUserMove();
  const table = document.createElement('table');
  table.className = 'tb-list';

  for (const move of tbList) {
    const row = document.createElement('tr');
    row.className = 'tb-row ' + (move.outcome || 'unknown') + (playable ? ' playable' : '');
    row.title = 'Résultat théorique après ce coup (tablebases)';

    const sanCell = document.createElement('td');
    const converted = convertSan(move.san, move.color === 'w' ? 'white' : 'black');
    if (notationMode() === 'figurines') sanCell.innerHTML = converted;
    else sanCell.textContent = converted;

    const verdictCell = document.createElement('td');
    verdictCell.className = 'verdict';
    verdictCell.innerHTML = verdictText(move);

    row.append(sanCell, verdictCell);
    if (playable) {
      row.addEventListener('click', () => {
        if (!canUserMove()) return;
        const played = game.move({ from: move.from, to: move.to, promotion: move.promotion || undefined });
        if (played) commitMove(played, isAnalysisMode() ? 'analysis' : 'player');
      });
    }
    table.appendChild(row);
  }

  evalMoves.innerHTML = '';
  evalMoves.appendChild(table);
}

evalPill.addEventListener('click', () => {
  evalOn = !evalOn;
  evalPill.classList.toggle('active', evalOn);
  evalPill.setAttribute('aria-expanded', evalOn ? 'true' : 'false');
  evalPill.title = evalOn ? 'Masquer l’évaluation' : 'Afficher l’évaluation';

  if (!evalOn) {
    if (!thinking) engine.cancel();
    clearEvaluation();
    return;
  }
  if (!locked) {
    showMessage('Choisissez le camp au trait (boutons Trait) pour évaluer la position.', 'info');
    return;
  }
  // pendant que Stockfish joue, son calcul alimente déjà l'évaluation
  requestEvaluation({ tablebaseOnly: thinking });
});

// ==================================================
// WINNING ZONE
// ==================================================

function zoneAvailable() {
  // en analyse : toujours ; en partie contre Stockfish : quand c'est à vous de jouer
  return locked && !game.game_over() && (isAnalysisMode() || isPlayerTurn());
}

function updateZoneAvailability() {
  for (const [button, same] of [[zoneButton, false], [zoneSameButton, true]]) {
    const on = zoneOn && zoneSame === same;
    button.classList.toggle('active', on);
    button.setAttribute('aria-pressed', on ? 'true' : 'false');
    button.classList.toggle('unavailable', !zoneAvailable());
  }
}

function clearZone() {
  zoneSig = '';
  if (sameEngine) sameEngine.cancel();
  zoneCells.clear();
  zoneLayer.innerHTML = '';
  if (zoneWanted) {
    zoneWanted = null;
    updateAnalysis();
  }
}

/**
 * Cases que la pièce choisie pourrait occuper « si on pouvait la poser » :
 * toutes les cases de l'échiquier, sauf pour le Fou (cases de sa couleur)
 * et le Pion (sa colonne, rangées 2 à 7).
 */
function candidateSquares(selected, piece) {
  const squares = [];
  const selFile = selected.charCodeAt(0) - 97;
  const selRank = parseInt(selected[1], 10) - 1;
  for (let file = 0; file < 8; file++) {
    for (let rank = 0; rank < 8; rank++) {
      if (file === selFile && rank === selRank) continue;
      if (piece.type === 'b' && (file + rank) % 2 !== (selFile + selRank) % 2) continue;
      if (piece.type === 'p' && (file !== selFile || rank === 0 || rank === 7)) continue;
      squares.push('abcdefgh'[file] + (rank + 1));
    }
  }
  return squares;
}

/**
 * Position obtenue en posant la pièce sur `target`, trait à l'adversaire.
 * Renvoie null si cette position est impossible (case occupée par une pièce
 * du même camp ou par le Roi adverse, Roi du joueur en échec, etc.).
 */
function hypotheticalFen(selected, target) {
  const mover = game.turn();
  const opponent = mover === 'w' ? 'b' : 'w';
  const grid = placementToGrid(game.fen().split(' ')[0]);
  const at = (square) => [8 - parseInt(square[1], 10), square.charCodeAt(0) - 97];

  const [sr, sf] = at(selected);
  const letter = grid[sr][sf];
  grid[sr][sf] = '';

  const [tr, tf] = at(target);
  const occupant = grid[tr][tf];
  if (occupant) {
    const occupantIsWhite = occupant === occupant.toUpperCase();
    if (occupantIsWhite === (mover === 'w')) return null; // pièce du même camp
    if (occupant.toLowerCase() === 'k') return null; // Roi adverse
  }
  grid[tr][tf] = letter;

  const placement = gridToPlacement(grid);
  // le joueur ne doit pas être en échec une fois la pièce posée
  const probe = new Chess();
  if (!probe.load(buildFen(placement, mover)) || probe.in_check()) return null;

  return buildFen(placement, opponent);
}

/** Résultat pour le joueur : 'win' | 'draw' | 'loss' | null. */
async function hypotheticalOutcome(fen) {
  const probe = new Chess();
  if (!probe.load(fen)) return null;
  if (probe.in_checkmate()) return 'win';
  if (probe.in_stalemate() || probe.insufficient_material()) return 'draw';

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const data = await getTablebase(fen);
      return moveOutcomeOf(data); // la catégorie de la position vaut pour l'adversaire
    } catch (error) {
      await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
    }
  }
  return null;
}

const zoneCells = new Map(); // case → élément coloré

function setZoneCell(square, outcome) {
  const known = zoneCells.get(square);
  if (known) {
    known.className = 'zone-cell ' + outcome;
    return;
  }
  addZoneCell(square, outcome);
}

function addZoneCell(square, outcome) {
  const white = ground.state.orientation === 'white';
  const file = square.charCodeAt(0) - 97;
  const rank = parseInt(square[1], 10) - 1;
  const cell = document.createElement('div');
  cell.className = 'zone-cell ' + outcome;
  cell.dataset.square = square;
  cell.style.left = (white ? file : 7 - file) * 12.5 + '%';
  cell.style.top = (white ? 7 - rank : rank) * 12.5 + '%';
  zoneLayer.appendChild(cell);
  zoneCells.set(square, cell);
}

const ZONE_CONCURRENCY = 4;
// ==================================================
// ANALYSE STOCKFISH PAR COUP (MultiPV) : panneau et zones
// ==================================================
//
// Une seule recherche donne l'évaluation de chaque coup légal (ou de ceux de
// la pièce choisie, avec « searchmoves »). Le panneau d'évaluation et les
// couleurs de la zone lisent les mêmes valeurs : ils sont donc cohérents.
// ==================================================

const PANEL_DEPTH = 18; // tous les coups légaux
const PANEL_MOVETIME = 15000;
const ZONE_DEPTH = 22; // coups de la pièce choisie : moins de lignes, donc plus profond
const ZONE_MOVETIME = 15000;
const MAX_LINES = 40;

let analysisEngine = null; // second Stockfish, réservé à l'analyse (créé à la demande)
const analysisCache = new Map(); // fen → Map(coup UCI → { score, depth }), score du point de vue du joueur
let analysisRunning = null; // clé de la recherche en cours
const analysisFinished = new Set();
let panelWanted = null;
let zoneWanted = null;
let renderTimer = null;

function getAnalysisEngine() {
  if (!analysisEngine) analysisEngine = new Engine(asset('stockfish/stockfish-18-lite-single.js'));
  return analysisEngine;
}

const legalUcis = () => game.moves({ verbose: true }).map(uciOf);

function resetAnalysis() {
  if (analysisEngine) analysisEngine.cancel();
  analysisRunning = null;
  analysisFinished.clear();
  panelWanted = null;
  zoneWanted = null;
}

/** Classe un score (point de vue du joueur) selon le code couleur de la zone. */
function classifyScore(score) {
  if (score.mate !== undefined) return score.mate > 0 ? 'win' : 'loss';
  const cp = score.cp;
  if (cp === 0) return 'draw'; // jaune : 0.00
  if (cp >= 100) return 'win'; // vert : +1.00 ou plus
  if (cp > 0) return 'plus'; // bleu : entre 0.00 et +1.00
  if (cp <= -100) return 'loss'; // rose : -1.00 ou moins
  return 'minus'; // orange : entre -1.00 et 0.00
}

function recordInfo(fen, info) {
  if (!analysisCache.has(fen)) analysisCache.set(fen, new Map());
  const entries = analysisCache.get(fen);
  const known = entries.get(info.move);
  if (known && known.depth > info.depth) return false;
  entries.set(info.move, { score: info.score, depth: info.depth });
  return true;
}

/** Choisit la recherche à mener : la zone d'abord, sinon le panneau. */
function updateAnalysis() {
  const job = [zoneWanted, panelWanted].find((candidate) => candidate && !analysisFinished.has(candidate.key));

  if (!job) {
    if (analysisRunning && analysisEngine) analysisEngine.cancel();
    analysisRunning = null;
    return;
  }
  if (job.key === analysisRunning) return;

  analysisRunning = job.key;
  getAnalysisEngine().search({
    fen: job.fen,
    multipv: Math.min(job.ucis.length, MAX_LINES),
    searchmoves: job.restrict ? job.ucis : undefined,
    depth: job.depth,
    movetime: job.movetime,
    onInfo: (line) => {
      const info = parseInfo(line);
      if (info && recordInfo(job.fen, info)) scheduleRender();
    },
    onBest: () => {
      if (analysisRunning !== job.key) return;
      analysisRunning = null;
      analysisFinished.add(job.key);
      renderAnalysis();
      updateAnalysis(); // reprend la recherche du panneau si la zone l'avait interrompue
    },
  });
}

function scheduleRender() {
  if (renderTimer) return;
  renderTimer = setTimeout(() => {
    renderTimer = null;
    renderAnalysis();
  }, 120);
}

/** Met à jour le panneau et la zone à partir des valeurs mémorisées. */
function renderAnalysis() {
  const fen = game.fen();
  const entries = analysisCache.get(fen);
  if (!entries) return;
  if (zoneWanted && zoneWanted.fen === fen) paintEngineZone(entries);
  if (panelWanted && panelWanted.fen === fen && evalOn) renderEngineMoves(entries);
}

function renderEngineMoves(entries) {
  const turn = game.turn();
  const legal = new Map(game.moves({ verbose: true }).map((move) => [uciOf(move), move]));
  const rows = [...entries]
    .filter(([uci]) => legal.has(uci))
    .map(([uci, entry]) => ({ move: legal.get(uci), score: entry.score, depth: entry.depth }))
    .sort((a, b) => scoreValue(b.score) - scoreValue(a.score));
  if (rows.length === 0) return;

  // en-tête : meilleur coup (même recherche que la liste)
  const depth = Math.max(...rows.map((row) => row.depth));
  setHead(formatScore(rows[0].score, turn), 'Stockfish · profondeur ' + depth);

  const playable = canUserMove();
  const table = document.createElement('table');
  table.className = 'tb-list';
  for (const { move, score, depth: rowDepth } of rows) {
    const row = document.createElement('tr');
    row.className = 'tb-row ' + classifyScore(score) + (playable ? ' playable' : '');
    row.title = 'Évaluation de Stockfish après ce coup (point de vue des Blancs), profondeur ' + rowDepth;

    const sanCell = document.createElement('td');
    const converted = convertSan(move.san, move.color === 'w' ? 'white' : 'black');
    if (notationMode() === 'figurines') sanCell.innerHTML = converted;
    else sanCell.textContent = converted;

    const valueCell = document.createElement('td');
    valueCell.className = 'verdict';
    valueCell.textContent = formatScore(score, turn);

    row.append(sanCell, valueCell);
    if (playable) {
      row.addEventListener('click', () => {
        if (!canUserMove()) return;
        const played = game.move({ from: move.from, to: move.to, promotion: move.promotion || undefined });
        if (played) commitMove(played, isAnalysisMode() ? 'analysis' : 'player');
      });
    }
    table.appendChild(row);
  }
  evalMoves.innerHTML = '';
  evalMoves.appendChild(table);
}

/** Zone Stockfish : meilleure évaluation parmi les coups menant à chaque case. */
function paintEngineZone(entries) {
  const best = new Map();
  for (const [uci, entry] of entries) {
    if (!zoneWanted.ucis.includes(uci)) continue;
    const square = uci.slice(2, 4);
    const known = best.get(square);
    if (!known || scoreValue(entry.score) > scoreValue(known)) best.set(square, entry.score);
  }
  for (const [square, score] of best) setZoneCell(square, classifyScore(score));
}

/** Avec tablebases : cases accessibles d'abord (une seule requête), puis toutes les autres. */
async function tablebaseZone(selected, piece, signature, tb) {
  const painted = new Set();

  // 1. Cases directement accessibles : résultats déjà fournis par la position courante.
  const direct = new Map();
  for (const move of tb.moves) {
    if (move.uci.slice(0, 2) !== selected) continue;
    const outcome = moveOutcomeOf(move);
    if (!outcome) continue;
    const square = move.uci.slice(2, 4);
    const known = direct.get(square);
    if (!known || OUTCOME_PRIORITY[outcome] > OUTCOME_PRIORITY[known]) direct.set(square, outcome);
  }
  for (const [square, outcome] of direct) {
    addZoneCell(square, outcome);
    painted.add(square);
  }

  // 2. Cases que la pièce ne peut pas atteindre : une requête par position hypothétique.
  const jobs = candidateSquares(selected, piece)
    .filter((square) => !painted.has(square))
    .map((square) => ({ square, fen: hypotheticalFen(selected, square) }))
    .filter((job) => job.fen);

  let failures = 0;
  let next = 0;
  async function worker() {
    while (zoneSig === signature && next < jobs.length) {
      const job = jobs[next++];
      const outcome = await hypotheticalOutcome(job.fen);
      if (zoneSig !== signature) return;
      if (outcome) addZoneCell(job.square, outcome);
      else failures++;
    }
  }
  await Promise.all(Array.from({ length: ZONE_CONCURRENCY }, worker));

  if (zoneSig === signature && failures > 0) {
    showMessage('Tablebases : ' + failures + ' case(s) non évaluée(s) (service indisponible ou saturé).');
  }
}

const OUTCOME_PRIORITY = { win: 3, draw: 2, loss: 1 };

async function refreshZone() {
  const selected = ground.state.selected;
  if (!zoneOn || !zoneAvailable() || !selected) {
    clearZone();
    return;
  }
  const piece = game.get(selected);
  if (!piece || piece.color !== game.turn()) {
    clearZone();
    return;
  }

  const fen = game.fen();
  const signature = selected + '|' + fen + '|' + ground.state.orientation + '|' + zoneSame;
  if (signature === zoneSig) return;
  clearZone();
  zoneSig = signature;

  if (zoneSame) {
    await sameSideZone(selected, piece, signature);
    return;
  }

  if (isCovered(fen)) {
    let tb = null;
    try {
      tb = await getTablebase(fen);
    } catch (error) {
      tb = null; // service indisponible : on se rabat sur Stockfish
    }
    if (zoneSig !== signature) return;
    if (tb) {
      await tablebaseZone(selected, piece, signature, tb);
      return;
    }
  }

  // Hors tablebases : Stockfish évalue les coups de la pièce choisie
  // (les valeurs déjà connues s'affichent immédiatement)
  const ucis = game.moves({ square: selected, verbose: true }).map(uciOf);
  if (ucis.length === 0) return; // pièce bloquée : rien à évaluer
  zoneWanted = { key: 'zone|' + fen + '|' + selected, fen, ucis, restrict: true, depth: ZONE_DEPTH, movetime: ZONE_MOVETIME };
  renderAnalysis();
  updateAnalysis();
}

function moveOutcomeOf(entry) {
  // la catégorie est donnée du point de vue du camp qui a le trait après le coup
  switch (entry.category) {
    case 'loss':
      return 'win'; // l'adversaire est perdant : zone de gain (vert)
    case 'draw':
    case 'cursed-win':
    case 'blessed-loss':
      return 'draw'; // nulle (jaune)
    case 'win':
      return 'loss'; // l'adversaire gagne : zone de défaite (rose)
    default:
      return null;
  }
}

// ---------- zone « trait conservé » (bouton rond) ----------

let sameEngine = null; // Stockfish dédié : ses recherches ne coupent pas celles du panneau
const sameCache = new Map(); // fen → 'win' | 'plus' | 'draw' | 'minus' | 'loss'

/** Position après avoir posé la pièce sur `target`, le même camp gardant le trait ; null si elle est impossible. */
function sameSideFen(selected, target) {
  const mover = game.turn();
  const opponent = mover === 'w' ? 'b' : 'w';
  const probe = new Chess(game.fen());
  let placement;
  // coup légal : joué réellement (roque, prise en passant, promotion en Dame)
  if (probe.move({ from: selected, to: target, promotion: 'q' })) {
    placement = probe.fen().split(' ')[0];
  } else {
    const grid = placementToGrid(game.fen().split(' ')[0]);
    const at = (square) => [8 - parseInt(square[1], 10), square.charCodeAt(0) - 97];
    const [sr, sf] = at(selected);
    const [tr, tf] = at(target);
    const occupant = grid[tr][tf];
    if (occupant && ((occupant === occupant.toUpperCase()) === (mover === 'w') || occupant.toLowerCase() === 'k')) return null;
    grid[tr][tf] = grid[sr][sf];
    grid[sr][sf] = '';
    placement = gridToPlacement(grid);
  }
  // le Roi adverse ne peut pas être en échec quand ce n'est pas à lui de jouer
  const check = new Chess();
  if (!check.load(buildFen(placement, opponent)) || check.in_check()) return null;
  return buildFen(placement, mover);
}

async function sameSideOutcome(fen) {
  const probe = new Chess();
  if (!probe.load(fen)) return null;
  if (probe.in_checkmate()) return 'loss';
  if (probe.in_stalemate() || probe.insufficient_material()) return 'draw';
  if (sameCache.has(fen)) return sameCache.get(fen);
  if (isCovered(fen)) {
    try {
      const { category } = await getTablebase(fen); // point de vue du camp au trait, ici le joueur
      const outcome = { win: 'win', loss: 'loss', draw: 'draw', 'cursed-win': 'draw', 'blessed-loss': 'draw' }[category];
      if (outcome) return outcome;
    } catch (error) {
      // service indisponible : on se rabat sur Stockfish
    }
  }
  if (!sameEngine) sameEngine = new Engine(asset('stockfish/stockfish-18-lite-single.js'));
  return new Promise((resolve) => {
    let score = null;
    sameEngine.search({
      fen,
      depth: 18,
      movetime: 700,
      onInfo: (line) => {
        const info = parseInfo(line);
        if (info) score = info.score;
      },
      onBest: () => {
        const outcome = score ? classifyScore(score) : null;
        if (outcome) sameCache.set(fen, outcome);
        resolve(outcome);
      },
    });
  });
}

/** Mêmes cases que le carré : toutes les cases candidates avec les tablebases, sinon les cases accessibles. */
async function sameSideZone(selected, piece, signature) {
  const squares = isCovered(game.fen())
    ? candidateSquares(selected, piece)
    : [...new Set(game.moves({ square: selected, verbose: true }).map((move) => move.to))];
  for (const square of squares) {
    const fen = sameSideFen(selected, square);
    if (!fen) continue;
    const outcome = await sameSideOutcome(fen);
    if (zoneSig !== signature) return;
    if (outcome) addZoneCell(square, outcome);
  }
}

function toggleZone(same) {
  zoneOn = !(zoneOn && zoneSame === same); // un seul des deux boutons actif à la fois
  zoneSame = same;
  updateZoneAvailability();
  clearZone();
  if (zoneOn && !zoneAvailable()) {
    showMessage('Winning Zone : figez la position avec un bouton Trait (mode analyse, ou à vous de jouer en mode Jeu).', 'info');
  }
  refreshZone();
}
zoneButton.addEventListener('click', () => toggleZone(false));
zoneSameButton.addEventListener('click', () => toggleZone(true));

// La sélection d'une pièce se fait au clavier/souris/doigt : on la relit après chaque geste.
boardElement.addEventListener('pointerdown', () => setTimeout(refreshZone, 0));
document.addEventListener('pointerup', () => setTimeout(refreshZone, 0));

// ==================================================
// NOTATION (français / figurines / international)
// ==================================================

const notationMode = () => $('#notation').value;

function convertSan(san, color) {
  const mode = notationMode();
  if (mode === 'international') return san;

  if (mode === 'french') {
    const conversion = { K: 'R', Q: 'D', R: 'T', B: 'F', N: 'C' };
    let result = san;
    if (conversion[result.charAt(0)]) result = conversion[result.charAt(0)] + result.substring(1);
    return result.replace(/=([QRBN])/g, (match, piece) => '=' + conversion[piece]);
  }

  // figurines : mêmes SVG « alpha » que l'échiquier
  const prefix = color === 'white' ? 'w' : 'b';
  const makePiece = (piece) =>
    `<img class="notation-piece" src="${asset('pieces/alpha/' + prefix + piece + '.svg')}" alt="${piece}">`;
  let result = String(san);
  if (/^[KQRBN]/.test(result)) result = makePiece(result.charAt(0)) + result.substring(1);
  return result.replace(/=([QRBN])/g, (match, piece) => '=' + makePiece(piece));
}

// ==================================================
// LISTE DES COUPS (repris de cc2)
// ==================================================

function getStartMoveInfo() {
  const parts = currentStartFen.trim().split(/\s+/);
  return { turn: parts[1] || 'w', fullmove: parseInt(parts[5] || '1', 10) || 1 };
}

function getMoveNumber(node) {
  const index = getPath(node).length - 1;
  const start = getStartMoveInfo();
  return start.turn === 'w' ? start.fullmove + Math.floor(index / 2) : start.fullmove + Math.floor((index + 1) / 2);
}

function createMoveButton(node, mainLine) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'move-text ' + (mainLine ? 'main-move' : 'variation-move');
  if (node === currentNode) button.classList.add('current-move');

  const converted = convertSan(node.move.san, node.move.color === 'w' ? 'white' : 'black');
  if (notationMode() === 'figurines') {
    button.classList.add('figurine-notation');
    button.innerHTML = converted;
  } else {
    button.textContent = converted;
  }
  appendNags(button, node);
  button.addEventListener('click', () => showNode(node));
  return button;
}

/**
 * Annotations standard du coup (! ? !? +− = ±…), lues dans le PGN : celles qui jugent le coup sont collées à lui,
 * celles qui évaluent la position viennent après un petit espace. Un même signe n'est affiché qu'une fois.
 */
function appendNags(button, node) {
  const shown = new Set();
  const nags = [...(node.nags || [])].sort((a, b) => Number(isMoveNag(b)) - Number(isMoveNag(a)) || a - b);
  for (const nag of nags) {
    const symbol = NAG_SYMBOLS[nag];
    if (!symbol || shown.has(symbol)) continue;
    shown.add(symbol);
    const span = document.createElement('span');
    span.className = 'nag ' + (isMoveNag(nag) ? 'nag-move' : 'nag-pos') + ' nag-' + nag;
    span.textContent = symbol;
    button.appendChild(span);
  }
}

function addSpace(container) {
  container.appendChild(document.createTextNode(' '));
}

function appendMoveNumber(container, node, forceBlackNumber) {
  const number = getMoveNumber(node);
  if (node.move.color === 'w' || forceBlackNumber) {
    const span = document.createElement('span');
    span.className = 'move-number';
    span.textContent = number + (node.move.color === 'w' ? '. ' : '... ');
    container.appendChild(span);
  }
}

const variationDepthClass = (depth) => 'variation-depth-' + (((depth - 1) % 5) + 1);

/**
 * Au chargement d'un PGN, toutes les variantes secondaires (à tous les niveaux) sont repliées : on ne voit que leur
 * premier coup, avec les boutons ∧ (déployer), flèche verte (remonter) et × (supprimer). Un clic sur le chevron
 * déploie une variante ; ses propres sous-variantes restent repliées.
 */
function collapseSecondaryVariations(node) {
  node.children.forEach((child, index) => {
    if (index > 0) child.collapsed = true;
    collapseSecondaryVariations(child);
  });
}

function promoteVariation(node) {
  if (!node || !node.parent) return;
  const siblings = node.parent.children;
  const index = siblings.indexOf(node);
  if (index <= 0) return;
  [siblings[index - 1], siblings[index]] = [siblings[index], siblings[index - 1]];
  updateMoves();
}

/** Supprime une variante (et ses sous-variantes), après confirmation. */
function deleteVariation(node) {
  if (!node || !node.parent) return;
  if (!window.confirm('Supprimer cette variante et ses sous-variantes ?')) return;

  const parent = node.parent;
  const index = parent.children.indexOf(node);
  if (index < 0) return;

  let inside = false; // la position affichée se trouve-t-elle dans la variante supprimée ?
  for (let n = currentNode; n; n = n.parent) if (n === node) inside = true;

  parent.children.splice(index, 1);
  if (parent.selectedChild === node) parent.selectedChild = parent.children[0] || null;
  if (inside) showNode(parent);
  else updateMoves();
}

function toggleVariation(node) {
  node.collapsed = !node.collapsed;
  updateMoves();
}

const UP_ARROW_ICON =
  '<svg viewBox="0 0 12 12" width="13" height="13" aria-hidden="true"><path d="M6 10.6V2M2.3 5.6 6 1.9l3.7 3.7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function varButton(className, text, title, onClick, html = null) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'var-btn ' + className;
  button.title = title;
  button.setAttribute('aria-label', title);
  if (html) button.innerHTML = html;
  else if (text) button.textContent = text;
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    onClick();
  });
  return button;
}

/**
 * Début d'une sous-variante : chevron bleu (vers le haut = réduire à son premier coup, vers le bas = déployer),
 * flèche verte montante (remonter la variante d'un rang) et « × » rouge (la supprimer). Les trois boutons restent
 * disponibles quand la variante est repliée.
 */
function appendVariationControls(container, node, { canPromote = true } = {}) {
  const collapsed = Boolean(node.collapsed);
  const toggle = varButton(
    'var-toggle ' + (collapsed ? 'collapsed' : 'expanded'),
    '',
    collapsed ? 'Déployer la variante' : 'Réduire la variante à son premier coup',
    () => toggleVariation(node),
  );
  toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
  container.appendChild(toggle);

  if (canPromote) {
    container.appendChild(varButton('var-plus editor-only', '', 'Remonter cette variante d’un rang', () => promoteVariation(node), UP_ARROW_ICON));
  }
  container.appendChild(varButton('var-delete editor-only', '×', 'Supprimer cette variante', () => deleteVariation(node)));
}

/** Variante réduite : seulement son premier coup, suivi de « … » s'il y a une suite. */
function renderCollapsedVariation(node, container) {
  appendMoveNumber(container, node, node.move.color === 'b');
  container.appendChild(createMoveButton(node, false));
  if (node.children.length > 0) {
    const more = document.createElement('span');
    more.className = 'var-more';
    more.textContent = ' …';
    container.appendChild(more);
  }
}

/**
 * Surlignage d'une variante : les coups et les signes qui les entourent sont regroupés dans des « .var-run » qui portent la couleur ;
 * les blocs de texte et les diagrammes insérés dans la variante restent hors de ces groupes, donc sans fond coloré,
 * même quand la variante est mise en retrait (affichage en bloc).
 */
function wrapVariationRuns(variation) {
  let run = null;
  for (const child of [...variation.childNodes]) {
    if (child.nodeType === 1 && child.classList.contains('xblock')) {
      run = null;
      continue;
    }
    if (!run) {
      run = document.createElement('span');
      run.className = 'var-run';
      variation.insertBefore(run, child);
    }
    run.appendChild(child);
  }
}

function renderAlternativeGroup(mainNode, container, depth) {
  if (!mainNode || !mainNode.parent) return false;
  const alternatives = mainNode.parent.children.filter((child) => child !== mainNode);
  if (alternatives.length === 0) return false;

  if (depth === 1) container.appendChild(document.createElement('br'));

  const variation = document.createElement('span');
  variation.classList.add('variation', variationDepthClass(depth));
  alternatives.forEach((alternative, index) => {
    if (index > 0) variation.appendChild(document.createTextNode('; '));
    const square = alternative.move.nullMove; // changement de trait : crochets
    variation.appendChild(document.createTextNode(square ? '[ ' : '( '));
    appendVariationControls(variation, alternative);
    if (alternative.collapsed) renderCollapsedVariation(alternative, variation);
    else renderSequence(alternative, variation, { mainLine: false, variationDepth: depth, suppressAlternativesOnFirst: true });
    variation.appendChild(document.createTextNode(square ? ']' : ')'));
  });
  wrapVariationRuns(variation);
  applyIndent(variation, alternatives[0]);
  container.appendChild(variation);

  if (depth === 1 && !alternatives[0].xindent) container.appendChild(document.createElement('br'));
  else addSpace(container);
  return true;
}

function renderSequence(startNode, container, options = {}) {
  const mainLine = options.mainLine === true;
  const variationDepth = options.variationDepth || 0;
  const suppressFirst = options.suppressAlternativesOnFirst === true;

  let node = startNode;
  let firstNode = true;
  let forceBlackNumber = false;

  while (node) {
    appendMoveNumber(container, node, node.move.color === 'b' && (firstNode || forceBlackNumber));
    container.appendChild(createMoveButton(node, mainLine));
    if (node.xmarks) container.appendChild(createMarksIcon(node));

    if (appendRich(node, container)) {
      // texte enrichi : affiché en bloc, à la place du commentaire simple
    } else if (node.note) {
      const note = document.createElement('span');
      note.className = 'pgn-note';
      note.textContent = ' ' + node.note;
      container.appendChild(note);
    }

    if (node.comment) {
      const comment = document.createElement('span');
      comment.className = 'game-comment';
      comment.textContent = ' (' + node.comment + ')';
      container.appendChild(comment);
    }
    addSpace(container);

    let alternativesDisplayed = false;
    if (!(firstNode && suppressFirst)) {
      alternativesDisplayed = renderAlternativeGroup(node, container, variationDepth + 1);
    }

    const next = getMainChild(node);
    if (!next) break;

    if (next.move.nullMove) {
      // changement de trait : la suite s'ouvre dans une sous-variante entre crochets
      const bracket = document.createElement('span');
      bracket.classList.add('variation', variationDepthClass(variationDepth + 1));
      bracket.appendChild(document.createTextNode('[ '));
      appendVariationControls(bracket, next, { canPromote: false });
      if (next.collapsed) renderCollapsedVariation(next, bracket);
      else renderSequence(next, bracket, { mainLine: false, variationDepth: variationDepth + 1, suppressAlternativesOnFirst: true });
      bracket.appendChild(document.createTextNode(']'));
      wrapVariationRuns(bracket);
      applyIndent(bracket, next);
      container.appendChild(bracket);
      addSpace(container);
      renderAlternativeGroup(next, container, variationDepth + 1); // autres suites éventuelles
      break;
    }

    const commented = Boolean(node.rich || node.note || node.comment || (node.zones && node.zones.length));
    forceBlackNumber = (alternativesDisplayed || commented) && next.move.color === 'b';
    node = next;
    firstNode = false;
  }
}

// ==================================================
// DÉFILEMENT AUTOMATIQUE DE LA LISTE DES COUPS (paysage)
// ==================================================
//
// Quand on parcourt la partie avec les boutons de navigation (ou le clavier), le cadre de droite défile
// pour amener le coup affiché au milieu. Le défilement n'a lieu qu'au changement de position : il ne
// reprend donc pas la main si l'on fait défiler le cadre à la main, et il est ignoré quand on clique
// soi-même sur un coup de la liste (la liste ne doit pas bouger sous le doigt).
// ==================================================

function centerCurrentMove() {
  if (currentNode === lastCenteredNode) return; // pas de changement de position : on ne touche à rien
  lastCenteredNode = currentNode;
  if (!landscapeQuery.matches || clickedInMoves) return;
  const frame = $('#frame-right');
  const current = movesElement.querySelector('.current-move');
  if (!frame || !current || frame.scrollHeight <= frame.clientHeight) return;
  const frameRect = frame.getBoundingClientRect();
  const rect = current.getBoundingClientRect();
  const delta = rect.top + rect.height / 2 - (frameRect.top + frame.clientHeight / 2);
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  frame.scrollTo({ top: frame.scrollTop + delta, behavior: reduced ? 'auto' : 'smooth' });
}

/**
 * Sections : un bloc de texte marqué « saut de section » commence une nouvelle section (1 ou 2 colonnes) ; la première
 * section (début du document) prend le réglage du document. Les éléments de la liste des coups sont regroupés dans des
 * <div class="xsection"> ; rien n'est recréé, les éléments sont seulement déplacés.
 */
function applySections(root = movesElement, cols = docCols) {
  for (const wrapper of [...root.querySelectorAll(':scope > .xsection')]) {
    for (const part of wrapper.querySelectorAll(':scope > .xsub')) part.replaceWith(...part.childNodes);
    wrapper.replaceWith(...wrapper.childNodes);
  }
  if (cols === 1 && !root.querySelector('.xblock[data-break="1"], .xblock[data-newpage="1"]')) {
    applyMoveStyle();
    return;
  }
  const focused = document.activeElement && root.contains(document.activeElement) ? document.activeElement : null;
  const fragment = document.createDocumentFragment();
  let current = null;
  let sectionCols = cols;
  let sectionBreak = null; // bloc qui porte le saut de la section en cours
  const start = (count) => {
    if (current && !current.childElementCount) current.remove(); // pas de section vide (saut sur le tout premier bloc)
    current = document.createElement('div');
    current.className = 'xsection';
    current.dataset.cols = String(count);
    current.dataset.sid = String(fragment.childNodes.length);
    fragment.appendChild(current);
  };
  const find = (child, selector) => (child.nodeType !== 1 ? null : child.matches(selector) ? child : child.querySelector(selector));
  start(cols);
  for (const child of [...root.childNodes]) {
    const marker = find(child, '.xblock[data-break="1"]');
    const newPage = find(child, '.xblock[data-newpage="1"]');
    if (marker || newPage) {
      const next = marker ? (marker.dataset.cols === '2' ? 2 : 1) : sectionCols;
      if (marker) sectionBreak = marker;
      let target;
      if (!newPage && next === 2 && sectionCols === 2 && current.childElementCount) {
        // deux sections à 2 colonnes qui se suivent partagent le même flux : la seconde enchaîne à la suite de la
        // première (pas de rééquilibrage entre elles). Chacune garde un sous-groupe pour ses propres réglages.
        if (!current.querySelector(':scope > .xsub')) {
          const first = document.createElement('div');
          first.className = 'xsub';
          first.dataset.sid = current.dataset.sid;
          if (current.dataset.mstyle) first.dataset.mstyle = current.dataset.mstyle;
          first.sbreak = current.sbreak;
          delete current.dataset.mstyle;
          first.append(...current.childNodes);
          current.appendChild(first);
        }
        target = document.createElement('div');
        target.className = 'xsub';
        target.dataset.sid = current.dataset.sid + '-' + current.children.length;
        current.appendChild(target);
      } else {
        start(next);
        target = current;
        if (newPage) current.dataset.newpage = '1';
      }
      sectionCols = next;
      target.sbreak = sectionBreak;
      if (sectionBreak && sectionBreak.dataset.mstyle) target.dataset.mstyle = sectionBreak.dataset.mstyle;
    }
    (current.querySelector(':scope > .xsub:last-child') || current).appendChild(child);
  }
  root.appendChild(fragment);
  applyMoveStyle();
  if (focused) {
    focused.focus();
    const range = document.createRange();
    range.selectNodeContents(focused);
    range.collapse(false);
    const selection = document.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }
}

function renderGame(container) {
  if (rootNode && appendRich(rootNode, container)) {
    // introduction en texte enrichi
  } else if (rootNode && rootNode.note) {
    const intro = document.createElement('span');
    intro.className = 'pgn-note';
    intro.textContent = rootNode.note + ' ';
    container.appendChild(intro);
  }
  if (rootNode && rootNode.xmarks) container.appendChild(createMarksIcon(rootNode));
  if (rootNode && rootNode.children.length > 0) {
    renderSequence(getMainChild(rootNode), container, { mainLine: true, variationDepth: 0 });
  }
}

function updateMoves() {
  movesElement.innerHTML = '';
  movesElement.classList.toggle('suspended', !locked && !editingNew && Boolean(rootNode));
  if (isCourse()) renderCourse();
  else renderGame(movesElement);
  if (thinking) {
    const note = document.createElement('span');
    note.className = 'thinking';
    note.textContent = ' Stockfish réfléchit…';
    movesElement.appendChild(note);
  }
  if (!isCourse()) applySections();
  schedulePaginate();
  syncMarks();
  if (textEditor) textEditor.refresh();
  centerCurrentMove();
}

function updateNavigation() {
  const atRoot = !currentNode || currentNode === rootNode;
  const atEnd = !currentNode || currentNode.children.length === 0;
  $('#first').disabled = !locked || atRoot;
  $('#previous').disabled = !locked || atRoot;
  $('#next').disabled = !locked || atEnd;
  $('#last').disabled = !locked || atEnd;
  $('#restart').disabled = !locked;
}

$('#first').addEventListener('click', () => rootNode && showNode(rootNode));
$('#previous').addEventListener('click', () => currentNode && currentNode.parent && showNode(currentNode.parent));
$('#next').addEventListener('click', () => {
  const child = getMainChild(currentNode);
  if (child) showNode(child);
});
$('#last').addEventListener('click', () => {
  let node = currentNode;
  while (node && getMainChild(node)) node = getMainChild(node);
  if (node) showNode(node);
});
$('#restart').addEventListener('click', () => {
  if (locked) enterGame(currentStartFen);
});
$('#flip').addEventListener('click', () => {
  ground.toggleOrientation();
  marks.render();
  updateTurnDisc();
  updateCoordinates();
  updateShiftButtons();
  clearZone();
  refreshZone();
});

// ==================================================
// PGN (repris de cc2)
// ==================================================

const escapePgnValue = (value) => String(value || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');

function getPgnMoveText(node, ply) {
  const start = getStartMoveInfo();
  const number = start.fullmove + Math.floor((ply + (start.turn === 'w' ? 0 : 1)) / 2);
  if (node.move.color === 'w') return number + '. ' + node.move.san;
  return ply === 0 ? number + '... ' + node.move.san : node.move.san;
}

const BRUSH_LETTER = { red: 'R', green: 'G', blue: 'B', yellow: 'Y' };

/** Commentaire { … } d'une position : texte + [%csl …] (cercles) + [%cal …] (flèches). */
function pgnComment(node) {
  const parts = [];
  if (node.note) parts.push(node.note.replace(/[{}]/g, ' ').replace(/\[%/g, '[ %')); // texte brut (lisible par tout logiciel de PGN)
  const rich = node.rich ? sanitizeRich(node.rich) : '';
  if (rich) parts.push('[%xrich ' + encodeURIComponent(rich.toWellFormed ? rich.toWellFormed() : rich) + ']'); // texte enrichi XPgn
  for (const zone of node.zones || []) {
    const clean = sanitizeRich(zone);
    if (clean) parts.push('[%xzone ' + encodeURIComponent(clean.toWellFormed ? clean.toWellFormed() : clean) + ']'); // zones de texte indépendantes
  }
  const shapes = node.shapes || [];
  const circles = shapes.filter((shape) => !shape.dest).map((shape) => (BRUSH_LETTER[shape.brush] || 'G') + shape.orig);
  const arrows = shapes.filter((shape) => shape.dest).map((shape) => (BRUSH_LETTER[shape.brush] || 'G') + shape.orig + shape.dest);
  if (circles.length) parts.push('[%csl ' + circles.join(',') + ']');
  if (arrows.length) parts.push('[%cal ' + arrows.join(',') + ']');
  if (node.xmarks) parts.push(xmarksTag(node.xmarks)); // annotations XPgn liées au coup
  if (node.xindent) parts.push('[%xindent ' + node.xindent + ']');
  return parts.length ? ' {' + parts.join(' ') + '}' : '';
}

/** Annotations du coup, comme Lichess les écrit : ! ? !! ?? !? ?! collés au coup, les autres en $n. */
function pgnNagText(node) {
  const nags = [...(node.nags || [])].sort((a, b) => a - b);
  const quality = nags.find((nag) => NAG_SUFFIXES[nag]);
  return (quality ? NAG_SUFFIXES[quality] : '') + nags.filter((nag) => nag !== quality).map((nag) => ' $' + nag).join('');
}

/** Fichier complet : toutes les positions à la suite. */
function buildPgn() {
  if (!isCourse()) return buildGame();
  chapters[chapter].cols = docCols;
  const saved = { rootNode, currentStartFen, docCols, positionTitle };
  const games = chapters.map((c) => {
    if (!c.intact) return c.text; // lecture partielle : texte d'origine conservé
    rootNode = c.root;
    currentStartFen = c.startFen;
    docCols = c.cols;
    positionTitle = c.title;
    return buildGame().trim();
  });
  ({ rootNode, currentStartFen, docCols, positionTitle } = saved);
  return games.join('\n\n') + '\n';
}

function buildGame() {
  let pgn = '[Event "' + escapePgnValue(positionTitle || 'Winning Zone') + '"]\n[Site "Winning Zone"]\n';
  if (currentStartFen) pgn += '[FEN "' + escapePgnValue(currentStartFen) + '"]\n[SetUp "1"]\n';
  if (docCols === 2) pgn += '[XCols "2"]\n';
  if (encodeHF(pageHF, 'header')) pgn += '[XHeader "' + encodeHF(pageHF, 'header') + '"]\n';
  if (encodeHF(pageHF, 'footer')) pgn += '[XFooter "' + encodeHF(pageHF, 'footer') + '"]\n';
  if (serializeMoveStyle()) pgn += '[XMoves "' + serializeMoveStyle() + '"]\n';
  pgn += '[Result "*"]\n\n';
  if (rootNode && pgnComment(rootNode)) pgn += pgnComment(rootNode).trim() + ' ';
  if (rootNode && rootNode.children.length > 0) {
    pgn += writeMoveText(getMainChild(rootNode), 0, { start: getStartMoveInfo(), commentOf: pgnComment, nagOf: pgnNagText }) + ' ';
  }
  return pgn + '*\n';
}

function downloadPgn() {
  return saveWithDialog({
    extension: '.pgn',
    description: 'Fichier XPgn',
    mime: 'application/x-chess-pgn',
    build: async () => new Blob([buildPgn()], { type: 'application/x-chess-pgn;charset=utf-8' }),
    doneText: 'Fichier enregistré',
  });
}

// ==================================================
// TEXTE ENRICHI : blocs de texte entre les coups (voir richtext.js et texteditor.js)
// ==================================================
//
// node.rich = texte enrichi (HTML restreint) placé juste après le coup ; node.note en garde la version texte brut.
// Le texte « avant » un coup est celui du coup précédent (ou l'introduction de la partie, portée par la position de départ).
// ==================================================

// ---------- annuler / rétablir ----------
// Chaque instantané garde le texte enrichi de tous les coups et le nombre de colonnes du document. Les frappes rapprochées
// (moins de 0,8 s) ne forment qu'une étape. Les touches Ctrl+Z / Ctrl+Y agissent dans les blocs de texte.

function resetRichHistory() {
  richHistory.stack = [];
  richHistory.index = -1;
  pageHF = emptyHF();
  moveStyle = defaultMoveStyle();
  applyMoveStyle();
}

// ---------- affichage des coups : taille, figurines, retrait des variantes, justification ----------
// Réglages valables pour tout le document (enregistrés dans l'en-tête PGN [XMoves]). Une feuille de style dédiée les applique ;
// l'export PDF la reprend avec le reste des styles, et l'export Word lit les styles calculés : même rendu partout.

const MOVE_STYLE_KEYS = { size: 'size', varSize: 'var', piece: 'piece', indent: 'indent', align: 'align' };

function serializeMoveStyle() {
  const base = defaultMoveStyle();
  return Object.entries(MOVE_STYLE_KEYS)
    .filter(([key]) => moveStyle[key] !== base[key])
    .map(([key, name]) => name + '=' + moveStyle[key])
    .join(';');
}

function parseMoveStyle(text) {
  const result = defaultMoveStyle();
  for (const item of String(text || '').split(';')) {
    const [name, value = ''] = item.split('=');
    const key = Object.keys(MOVE_STYLE_KEYS).find((k) => MOVE_STYLE_KEYS[k] === name);
    if (!key) continue;
    if (key === 'align') result.align = value === 'justify' ? 'justify' : 'left';
    else if (/^\d+(\.\d+)?$/.test(value) && Number(value) <= 80) result[key] = value;
  }
  return result;
}

/** Règles CSS d'affichage des coups pour un conteneur : tout le document (#moves) ou une section. */
function moveStyleRules(scope, m, isSection) {
  const px = (value) => (Number(value) > 0 ? Number(value) + 'px' : '');
  let css = '';
  if (px(m.size)) css += `${scope} .move-text, ${scope} .move-number { font-size: ${px(m.size)}; }`;
  const variationSize = px(m.varSize) || px(m.size);
  if (variationSize) css += `${scope} .variation .move-text, ${scope} .variation .move-number, ${scope} .variation .var-more { font-size: ${variationSize}; }`;
  if (Number(m.piece) > 0) css += `${scope} .notation-piece { width: ${m.piece}em !important; height: ${m.piece}em !important; }`;
  if (Number(m.indent) > 0) css += `${scope} .variation-depth-1 { display: block; margin: .15em 0 .15em ${m.indent}em; } ${scope} .variation-depth-1 + br { display: none; }`;
  else if (isSection) css += `${scope} .variation-depth-1 { display: inline; margin: 0; }`;
  if (m.align === 'justify') css += `${scope} { text-align: justify; } ${scope} .xblock, ${scope} .xhf-zone { text-align: left; }`;
  else if (isSection) css += `${scope} { text-align: left; }`;
  return css;
}

function applyMoveStyle() {
  let element = document.getElementById('xpgn-move-style');
  if (!element) {
    element = document.createElement('style');
    element.id = 'xpgn-move-style';
    document.head.appendChild(element);
  }
  let css = moveStyleRules('#moves', moveStyle, false);
  try {
    movesElement.dataset.pieceSize = Number(moveStyle.piece) > 0 ? String(moveStyle.piece) : '';
    // sections ayant leurs propres réglages (portés par leur saut de section) : ils complètent ceux du document
    movesElement.querySelectorAll(':scope > .xsection[data-mstyle], :scope > .xsection > .xsub[data-mstyle]').forEach((wrapper) => {
      const own = parseMoveStyle(wrapper.dataset.mstyle);
      const merged = { ...moveStyle };
      for (const key of Object.keys(MOVE_STYLE_KEYS)) {
        const owned = new RegExp('(^|;)' + MOVE_STYLE_KEYS[key] + '=').test(wrapper.dataset.mstyle);
        if (owned) merged[key] = own[key];
      }
      css += moveStyleRules(`#moves [data-sid="${wrapper.dataset.sid}"]`, merged, true);
      wrapper.dataset.pieceSize = Number(merged.piece) > 0 ? String(merged.piece) : '';
    });
  } catch (error) {
    /* éléments pas encore prêts */
  }
  element.textContent = css;
}

/** Réglage d'affichage des coups pour la section du coup affiché : renvoie le bloc « saut de section » qui la porte, ou null (début du document). */
function currentSectionBreak() {
  const current = movesElement.querySelector('.current-move');
  const wrapper = current ? current.closest('.xsub, .xsection') : null;
  return (wrapper && wrapper.sbreak) || null;
}

function sectionMoveStyle() {
  const marker = currentSectionBreak();
  const merged = { ...moveStyle };
  if (marker && marker.dataset.mstyle) {
    const own = parseMoveStyle(marker.dataset.mstyle);
    for (const key of Object.keys(MOVE_STYLE_KEYS)) if (new RegExp('(^|;)' + MOVE_STYLE_KEYS[key] + '=').test(marker.dataset.mstyle)) merged[key] = own[key];
  }
  return merged;
}

function setSectionMoveStyle(key, value) {
  const marker = currentSectionBreak();
  if (!marker) return false; // pas de section délimitée : le réglage vaut pour tout le document
  const entries = new Map(String(marker.dataset.mstyle || '').split(';').filter(Boolean).map((item) => item.split('=')));
  const name = MOVE_STYLE_KEYS[key];
  if (value === '' || value === undefined) entries.delete(name);
  else entries.set(name, String(value));
  if (entries.size) marker.dataset.mstyle = [...entries].map(([k, v]) => k + '=' + v).join(';');
  else delete marker.dataset.mstyle;
  marker.dispatchEvent(new Event('input', { bubbles: true })); // enregistre dans le texte du coup qui porte le saut de section
  return true;
}

function allNodes() {
  const list = [];
  if (!rootNode) return list;
  const todo = [rootNode];
  while (todo.length) {
    const node = todo.pop();
    list.push(node);
    for (const child of node.children || []) todo.push(child);
  }
  return list;
}

function richSnapshot() {
  const map = new Map();
  for (const node of allNodes()) if (node.rich || (node.zones && node.zones.length)) map.set(node, { rich: node.rich || '', zones: (node.zones || []).slice() });
  return { map, cols: docCols };
}

function sameSnapshot(a, b) {
  if (a.cols !== b.cols || a.map.size !== b.map.size) return false;
  for (const [node, entry] of a.map) {
    const other = b.map.get(node);
    if (!other || other.rich !== entry.rich || other.zones.join('\u0001') !== entry.zones.join('\u0001')) return false;
  }
  return true;
}

function recordHistory(coalesce = false) {
  const snapshot = richSnapshot();
  const top = richHistory.stack[richHistory.index];
  if (top && sameSnapshot(top, snapshot)) return;
  const now = Date.now();
  if (coalesce && richHistory.index > 0 && richHistory.index === richHistory.stack.length - 1 && now - richHistory.lastAt < 800) {
    richHistory.stack[richHistory.index] = snapshot;
  } else {
    richHistory.stack.length = richHistory.index + 1;
    richHistory.stack.push(snapshot);
    if (richHistory.stack.length > 200) richHistory.stack.shift();
    richHistory.index = richHistory.stack.length - 1;
  }
  richHistory.lastAt = now;
}

/** « Annuler » sans texte à défaire : retire la dernière position ajoutée à la main. */
function removeAdded() {
  const c = added.pop();
  const index = chapters.indexOf(c);
  if (index < 0) return;
  chapters = chapters.filter((other) => other !== c);
  if (chapters.length) enterChapter(Math.max(0, index - 1));
  else {
    rootNode = currentNode = null;
    leaveGame();
  }
  textEditor.refresh();
}

function stepHistory(direction) {
  if (!rootNode) return;
  recordHistory(); // l'état actuel devient une étape, pour pouvoir y revenir
  const target = richHistory.index + direction;
  if (target < 0 && added.length) return removeAdded();
  if (target < 0 || target >= richHistory.stack.length) return;
  richHistory.index = target;
  const snapshot = richHistory.stack[target];
  for (const node of allNodes()) {
    const entry = snapshot.map.get(node);
    node.rich = entry && entry.rich ? entry.rich : null;
    node.zones = entry && entry.zones.length ? entry.zones.slice() : null;
    if (node.rich) node.note = richToPlain(node.rich) || null;
  }
  docCols = snapshot.cols;
  richHistory.lastAt = 0;
  updateMoves();
  textEditor.refresh();
}

document.addEventListener('keydown', (event) => {
  if (!(event.ctrlKey || event.metaKey) || !event.target.closest || !event.target.closest('.xblock')) return;
  const key = event.key.toLowerCase();
  if (key === 'z' && !event.shiftKey) stepHistoryEvent(event, -1);
  else if (key === 'y' || (key === 'z' && event.shiftKey)) stepHistoryEvent(event, 1);
});

function stepHistoryEvent(event, direction) {
  event.preventDefault();
  stepHistory(direction);
}

/** Crée un bloc de texte éditable ; un bloc illisible ne doit jamais interrompre l'affichage de la suite des coups. */
function makeRichBlock(rich, onChange) {
  try {
    const block = createBlock(rich, { editable: !document.body.classList.contains('reader'), onChange });
    block.addEventListener('focusin', () => recordHistory()); // état de départ, avant la première modification
    return block;
  } catch (error) {
    console.error('Bloc de texte illisible', error);
    return null;
  }
}

/**
 * Ajoute à `container` le texte enrichi du coup (son commentaire, puis ses zones de texte indépendantes).
 * Renvoie true si le commentaire enrichi est affiché (il remplace alors le commentaire simple). Un bloc vidé disparaît à la mise à jour suivante.
 */
function appendRich(node, container) {
  let shown = false;
  if (node.rich) {
    const justCreated = Boolean(pendingFocus && pendingFocus.node === node && pendingFocus.zone === undefined);
    if (!justCreated && !sanitizeRich(node.rich)) node.rich = null;
    else {
      const block = makeRichBlock(node.rich, (rich) => {
        node.rich = rich || emptyRich();
        node.note = richToPlain(node.rich) || null;
        recordHistory(true);
        schedulePaginate();
      });
      if (block) {
        block.xnode = node;
        if (justCreated) pendingFocus.block = block;
        container.appendChild(block);
        shown = true;
      }
    }
  }
  if (node.zones && node.zones.length) {
    const kept = [];
    let focusIndex = -1;
    node.zones.forEach((zone, index) => {
      const isNew = Boolean(pendingFocus && pendingFocus.node === node && pendingFocus.zone === index);
      if (!isNew && !sanitizeRich(zone)) return;
      if (isNew) focusIndex = kept.length;
      kept.push(zone);
    });
    node.zones = kept.length ? kept : null;
    kept.forEach((zone, index) => {
      const block = makeRichBlock(zone, (rich) => {
        if (node.zones) node.zones[index] = rich || emptyRich();
        recordHistory(true);
        schedulePaginate();
      });
      if (!block) return;
      block.classList.add('xzone');
      block.xnode = node;
      if (index === focusIndex) pendingFocus.block = block;
      container.appendChild(block);
    });
  }
  return shown;
}

/** « Texte avant / après » le coup affiché : crée le bloc (ou rejoint celui qui existe) et y place le curseur. */
function insertText(where, block) {
  if (where === 'section-before' || where === 'section-top') return insertSection(where === 'section-top', block);
  if (where === 'position') return startNewPosition();
  if (!locked || !currentNode) return;
  const node = where === 'after' || where === 'zone' || where === 'break' || where === 'page' ? currentNode : currentNode.parent;
  if (!node) return;
  recordHistory();
  if (where === 'zone' || where === 'break' || where === 'page') {
    // zone de texte indépendante : toujours un NOUVEAU bloc, détaché, placé après le coup affiché (et ses autres textes)
    node.zones = (node.zones || []).concat([where === 'break' ? '<section data-break="1"><p><br></p></section>' : where === 'page' ? '<section data-newpage="1"><p><br></p></section>' : emptyRich()]);
    pendingFocus = { node, zone: node.zones.length - 1, block: null };
    updateMoves();
    if (pendingFocus.block) {
      focusEnd(pendingFocus.block);
      pendingFocus.block.scrollIntoView({ block: 'nearest' });
    }
    pendingFocus = null;
    return;
  }
  if (!node.rich || !sanitizeRich(node.rich)) node.rich = node.note ? plainToRich(node.note) : emptyRich(); // un commentaire simple devient un bloc éditable
  pendingFocus = { node, block: null };
  updateMoves();
  if (pendingFocus.block) {
    focusEnd(pendingFocus.block);
    pendingFocus.block.scrollIntoView({ block: 'nearest' });
  }
  pendingFocus = null;
}

/**
 * Nouvelle section (1 colonne) AVANT un bloc existant, ou en tête du document. Le bloc qui suit reçoit son propre saut
 * de section (avec ses colonnes et réglages actuels) pour rester distinct. Aucun nouveau format : l'ordre est celui du
 * texte du coup puis de ses zones.
 */
function insertSection(top, block) {
  if (!locked) return;
  if (top) {
    if (isCourse()) activateChapter(0);
  } else if (!block || !block.xnode) {
    showMessage('Cliquez d’abord dans le bloc de texte devant lequel insérer la section.', 'info', pgnMessage);
    return;
  }
  const node = top ? rootNode : block.xnode;
  const hasRich = Boolean(node.rich && sanitizeRich(node.rich));
  const zones = [...(node.zones || [])];
  // rang du bloc visé : -1 = texte du coup, sinon numéro de zone
  let at = hasRich ? -1 : 0;
  if (!top && block.classList.contains('xzone')) {
    at = [...movesElement.querySelectorAll('.xzone')].filter((other) => other.xnode === node).indexOf(block);
  } else if (!top) at = -1;
  const blocks = [...movesElement.querySelectorAll('.xblock')];
  const target = top ? blocks.find((other) => other.xnode === node) : block;
  const owner = target && blocks.slice(0, blocks.indexOf(target) + 1).reverse().find((other) => other.dataset.break === '1');
  const cols = owner ? (owner.dataset.cols === '2' ? 2 : 1) : docCols;
  const withBreak = (rich) => {
    const holder = document.createElement('div');
    fillBlock(holder, rich);
    if (holder.dataset.break !== '1') {
      holder.dataset.break = '1';
      holder.dataset.cols = String(cols);
      if (owner && owner.dataset.mstyle) holder.dataset.mstyle = owner.dataset.mstyle;
    }
    return blockToRich(holder);
  };
  const added = '<section data-break="1"><p><br></p></section>';
  recordHistory();
  const inText = at === -1 || !zones.length; // le nouveau bloc devient le texte du coup (sinon une zone)
  if (at === -1) {
    zones.unshift(withBreak(node.rich));
    node.rich = added;
    node.note = null;
  } else if (zones.length) {
    zones[at] = withBreak(zones[at]);
    zones.splice(at, 0, added);
  } else {
    node.rich = added;
    zones.push(withBreak(emptyRich())); // sépare l'introduction des coups
  }
  node.zones = zones;
  updateMoves();
  const mine = [...movesElement.querySelectorAll('.xblock')].filter((other) => other.xnode === node);
  const created = inText ? mine.find((other) => !other.classList.contains('xzone')) : mine.filter((other) => other.classList.contains('xzone'))[at];
  if (created) {
    focusEnd(created);
    created.scrollIntoView({ block: 'nearest' });
  }
  recordHistory(true);
}

/** Pose ou retire une annotation standard (NAG) sur le coup affiché ; au sein d'une famille (jugement, évaluation), un seul signe. */
function toggleNag(nag) {
  const node = currentNode;
  if (!locked || !node || node === rootNode) return;
  const family = (code) => (isMoveNag(code) ? 'move' : code >= 10 && code <= 21 ? 'eval' : String(code));
  const nags = node.nags || [];
  node.nags = nags.includes(nag) ? nags.filter((code) => code !== nag) : [...nags.filter((code) => family(code) !== family(nag)), nag];
  updateMoves();
}

textEditor = setupTextEditor({
  toolbar: $('#xtoolbar'),
  onInsert: insertText,
  getMoveStyle: (scope) => (scope === 'section' ? sectionMoveStyle() : { ...moveStyle }),
  onMoveStyle: (key, value, scope) => {
    if (scope === 'section' && !setSectionMoveStyle(key, value)) {
      showMessage('Aucune section n’est délimitée avant ce coup : le réglage est appliqué à tout le document. Insérez un « saut de section » (outil Sections) pour régler un bloc de coups séparément.', 'info', pgnMessage);
      moveStyle[key] = String(value);
    } else if (scope !== 'section') moveStyle[key] = String(value);
    if (isCourse()) updateMoves();
    else applySections();
    applyMoveStyle();
    if (typeof paginate === 'function') paginate();
  },
  onUndo: () => stepHistory(-1),
  onRedo: () => stepHistory(1),
  onToggleNag: toggleNag,
  onReader: () => setReader(!document.body.classList.contains('reader')),
  onPage: () => setPageMode(!$('#frame-right').classList.contains('page-mode')),
  onSave: (choice) => {
    if (choice === 'pgn') downloadPgn();
    else if (choice === 'docx') exportDocx();
    else if (choice === 'pdf') exportPdf();
    else if (diagramExport) diagramExport.open();
  },
  onDiagram: async (choice, options = {}) => {
    if (choice === 'free') {
      showMessage('Le diagramme indépendant (second éditeur de position) sera ajouté dans une prochaine version.', 'info', pgnMessage);
      return null;
    }
    try {
      // « current:1040 » = PNG de 1040 px de large (affiché à 360 px dans le texte) ; « current-svg » = dessin vectoriel
      const pixels = Number((/^current:(\d+)$/.exec(choice) || [])[1]) || 520;
      const turn = options.turn ? (locked ? game.turn() : editMeta.turn) : null; // disque du trait à droite de l'échiquier
      return await diagramExport.toDataUrl(pixels, choice === 'current-svg' ? 'svg' : 'png', { turn });
    } catch (error) {
      showMessage('Le diagramme ne peut pas être préparé : ' + (error && error.message ? error.message : 'erreur inconnue') + '.', 'error', pgnMessage);
      return null;
    }
  },
  notify: (text) => showMessage(text, 'error', pgnMessage),
  getDocCols: () => docCols,
  onDocCols: (count) => {
    docCols = count;
  },
  onLayoutChange: () => {
    recordHistory();
    if (isCourse()) updateMoves();
    else applySections();
    if (typeof paginate === 'function') paginate();
  },
  getState: () => ({
    canAfter: locked && Boolean(currentNode),
    canZone: locked && Boolean(currentNode),
    canBefore: locked && Boolean(currentNode) && Boolean(currentNode.parent),
    canNag: locked && Boolean(currentNode) && currentNode !== rootNode,
    nags: new Set((currentNode && currentNode.nags) || []),
  }),
});
textEditor.refresh();

// ==================================================
// MODE LECTEUR : masque ce qui ne sert qu'à l'édition (classe « editor-only »), comme le fera le lecteur XPgn
// ==================================================

/** Aperçu (bouton « œil ») : masque les repères d'édition ; les blocs de texte ne sont plus éditables. */
function setReader(on) {
  document.body.classList.toggle('reader', on);
  updateMoves();
  syncModeButtons();
}

/** Affichage « page » (feuille A4 avec marges) ou « plein champ » du cadre de droite. */
$('#preview-back').addEventListener('click', () => setReader(false));

function setPageMode(on) {
  $('#frame-right').classList.toggle('page-mode', on);
  syncModeButtons();
  paginate();
}

// ==================================================
// MODE « PAGE » : feuille A4 (794 × 1123 px à 96 dpi), marges de 2 cm, aucun texte à cheval sur deux pages
// ==================================================
//
// La liste des coups est un flux continu. En mode page, on mesure chaque « atome » (un coup, un numéro, un bloc de texte, une
// image…) et, quand l'un d'eux franchirait le bas de la zone de texte d'une page, on glisse devant lui un espaceur pour
// le repousser en haut de la page suivante. Un bloc de texte plus haut qu'une page est découpé paragraphe par paragraphe.
// Une section à 2 colonnes est traitée comme un seul atome. Les espaceurs sont retirés en quittant le mode page et ne
// sont jamais enregistrés ni exportés.
// ==================================================

const PAGE_W = 794;
const PAGE_H = 1123;
const PAGE_MARGIN = 76; // ≈ 2 cm
const PAGE_GAP = 28; // bande de bureau entre deux feuilles
const PAGE_BODY = PAGE_H - 2 * PAGE_MARGIN;
const PAGE_PITCH = PAGE_H + PAGE_GAP;
let paginateTimer = null;

const isPageMode = () => $('#frame-right').classList.contains('page-mode');

function clearPagination() {
  movesElement.querySelectorAll('.page-hf').forEach((bar) => bar.remove());
  movesElement.querySelectorAll('.page-spacer').forEach((spacer) => spacer.remove());
  movesElement.querySelectorAll('[data-pg]').forEach((element) => {
    element.style.removeProperty('margin-top');
    element.removeAttribute('data-pg');
  });
  movesElement.style.removeProperty('min-height');
}

function schedulePaginate() {
  if (!isPageMode()) return;
  clearTimeout(paginateTimer);
  paginateTimer = setTimeout(paginate, 120);
}

function collectPageAtoms(container, atoms) {
  for (const element of container.children) {
    const cls = element.classList;
    if (cls.contains('page-spacer') || cls.contains('page-hf') || element.tagName === 'BR') continue;
    if (cls.contains('xsection')) {
      if (element.dataset.newpage === '1') atoms.push({ element, forced: true });
      if (element.dataset.cols === '2') atoms.push({ element });
      else collectPageAtoms(element, atoms);
    } else if (cls.contains('xblock')) {
      if (element.getBoundingClientRect().height <= PAGE_BODY) atoms.push({ element });
      else for (const child of element.children) atoms.push({ element: child, inner: true });
    } else if (cls.contains('variation')) collectPageAtoms(element, atoms);
    else if (element.tagName !== 'BUTTON' || cls.contains('move-text')) atoms.push({ element });
  }
}

function paginate() {
  clearTimeout(paginateTimer);
  clearPagination();
  if (!isPageMode()) return;
  const atoms = [];
  collectPageAtoms(movesElement, atoms);
  const base = movesElement.getBoundingClientRect().top;
  const tops = [];
  let guard = 0;
  for (let i = 0; i < atoms.length && guard < 6000; i++) {
    const { element, inner } = atoms[i];
    const rect = element.getBoundingClientRect();
    if (atoms[i].forced) {
      // saut de page demandé : la section commence en haut de la feuille suivante
      tops[i] = null;
      const y = rect.top - base;
      const sheet = Math.max(0, Math.floor((y - PAGE_MARGIN + 1) / PAGE_PITCH));
      if (y > sheet * PAGE_PITCH + PAGE_MARGIN + 1) {
        const spacer = document.createElement('div');
        spacer.className = 'page-spacer';
        spacer.style.height = (sheet + 1) * PAGE_PITCH + PAGE_MARGIN - y + 'px';
        element.parentNode.insertBefore(spacer, element);
      }
      continue;
    }
    if (rect.width === 0 && rect.height === 0) {
      tops[i] = null;
      continue;
    }
    const top = rect.top - base;
    tops[i] = top;
    const page = Math.max(0, Math.floor((top - PAGE_MARGIN + 1) / PAGE_PITCH));
    const limit = page * PAGE_PITCH + PAGE_MARGIN + PAGE_BODY;
    if (rect.bottom - base <= limit + 0.5 || rect.height > PAGE_BODY) continue;
    // franchit le bas de la page : on repousse la ligne entière (tous les atomes qui partagent sa hauteur)
    let first = i;
    while (first > 0 && !atoms[first - 1].inner && tops[first - 1] !== null && Math.abs(tops[first - 1] - top) < 4) first--;
    const extra = (page + 1) * PAGE_PITCH + PAGE_MARGIN - top;
    const target = atoms[first];
    if (target.inner) {
      const current = parseFloat(getComputedStyle(target.element).marginTop) || 0;
      target.element.style.marginTop = current + extra + 'px';
      target.element.dataset.pg = '1';
    } else {
      const spacer = document.createElement('div');
      spacer.className = 'page-spacer';
      spacer.style.height = extra + 'px';
      target.element.parentNode.insertBefore(spacer, target.element);
    }
    guard++;
    i = first - 1; // on reprend à cet atome, désormais plus bas
  }
  // la dernière feuille est complète : hauteur = nombre entier de feuilles
  const height = movesElement.getBoundingClientRect().height;
  const pages = Math.max(1, Math.ceil((height + PAGE_GAP) / PAGE_PITCH));
  movesElement.style.minHeight = pages * PAGE_PITCH - PAGE_GAP + 'px';
  renderPageDecor(pages);
}

// ---------- en-tête et pied de page : trois zones par feuille, modifiables en cliquant dans la marge ----------
// pageHF contient le texte enrichi « source » de chaque zone (avec les champs {page}, {pages}, {titre}, {date}). Chaque feuille
// affiche ces zones avec les champs remplacés ; au clic dans une zone, ses champs réapparaissent pour être modifiés.

const HF_ZONE_NAMES = { left: 'gauche', center: 'centre', right: 'droite' };
const HF_HEIGHT = 40;
const HF_FIELD = /\{(?:page|pages|titre|date)\}/i;

function fillHfZone(zone, page, pages, raw = false) {
  const rich = pageHF[zone.dataset.part][zone.dataset.zone];
  if (!rich) {
    zone.innerHTML = '';
    return;
  }
  fillZone(zone, rich);
  if (!raw) substituteFields(zone, { page, pages, title: positionTitle || '' });
}

function refreshHfZones(except = null) {
  const zones = [...movesElement.querySelectorAll('.xhf-zone')];
  const pages = Math.max(1, Math.round((movesElement.getBoundingClientRect().height + PAGE_GAP) / PAGE_PITCH));
  for (const zone of zones) {
    if (zone === except) continue;
    fillHfZone(zone, Number(zone.dataset.page), pages);
  }
}

function renderPageDecor(pages) {
  movesElement.querySelectorAll('.page-hf').forEach((bar) => bar.remove());
  if (!isPageMode()) return;
  const editable = !document.body.classList.contains('reader');
  for (let page = 0; page < pages; page++) {
    for (const part of ['header', 'footer']) {
      const bar = document.createElement('div');
      bar.className = 'page-hf page-' + part;
      bar.style.top = page * PAGE_PITCH + (part === 'header' ? 20 : PAGE_H - 20 - HF_HEIGHT) + 'px';
      for (const name of HF_ZONES) {
        const zone = document.createElement('div');
        zone.className = 'xhf-zone xhf-' + name;
        zone.dataset.part = part;
        zone.dataset.zone = name;
        zone.dataset.page = String(page + 1);
        zone.dataset.ph = (part === 'header' ? 'En-tête ' : 'Pied de page ') + HF_ZONE_NAMES[name];
        zone.contentEditable = editable ? 'true' : 'false';
        zone.spellcheck = false;
        fillHfZone(zone, page + 1, pages);
        if (editable) {
          zone.addEventListener('focus', () => {
            if (HF_FIELD.test(pageHF[part][name] || '')) {
              fillHfZone(zone, page + 1, pages, true); // champs visibles pour les modifier
              focusEnd(zone);
            }
          });
          zone.addEventListener('input', () => {
            pageHF[part][name] = zoneToRich(zone);
            refreshHfZones(zone);
          });
          zone.addEventListener('blur', () => {
            pageHF[part][name] = zoneToRich(zone);
            refreshHfZones();
          });
          zone.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') event.preventDefault(); // une seule ligne
          });
        }
        bar.appendChild(zone);
      }
      if (editable) bar.appendChild(createHfTools());
      movesElement.appendChild(bar);
    }
  }
}

/** Boutons d'insertion des champs (numéro de page, nombre de pages, titre, date) : visibles quand une zone est en cours de modification. */
function createHfTools() {
  const tools = document.createElement('div');
  tools.className = 'hf-tools';
  for (const [label, token, hint] of [['N° de page', '{page}', 'Insère le numéro de la page'], ['Nombre de pages', '{pages}', 'Insère le nombre total de pages'], ['Titre', '{titre}', 'Insère le titre du document'], ['Date', '{date}', 'Insère la date du jour']]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.title = hint;
    button.addEventListener('mousedown', (event) => event.preventDefault()); // la zone garde le curseur
    button.addEventListener('click', () => document.execCommand('insertText', false, token));
    tools.appendChild(button);
  }
  return tools;
}

// une image qui finit de se charger, ou la fin du chargement des polices, change les hauteurs
movesElement.addEventListener('load', schedulePaginate, true);
if (document.fonts && document.fonts.ready) document.fonts.ready.then(schedulePaginate);

// ==================================================
// ENREGISTRER LA PAGE : WORD (.docx) ET PDF
// ==================================================

/** Nom de fichier proposé : le titre de la position, sans caractères interdits. */
function suggestedBaseName() {
  const clean = String(positionTitle || '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  return clean || 'winning-zone';
}

/** Une fenêtre « Enregistrer sous » s'ouvre (nom et emplacement au choix) avant la fabrication du fichier. */
async function saveWithDialog({ extension, description, mime, build, doneText }) {
  const target = await pickSaveTarget({ suggestedName: suggestedBaseName() + extension, description, mime });
  if (!target) return;
  try {
    showMessage('Préparation du fichier…', 'info', pgnMessage);
    const blob = await build();
    await writeToTarget(target, blob);
    showMessage(doneText + ' (' + target.name + ').', 'info', pgnMessage);
  } catch (error) {
    console.error(error);
    showMessage('Le fichier ne peut pas être enregistré : ' + (error && error.message ? error.message : 'erreur inconnue') + '.', 'error', pgnMessage);
  }
}

const FIGURINE_CHOICE_KEY = 'winning-zone.docxFigurines';

/** Choix des figurines dans le Word : police (texte modifiable) ou images (s'affichent partout). */
function askDocxFigurines() {
  return new Promise((resolve) => {
    let saved = 'font';
    try {
      saved = localStorage.getItem(FIGURINE_CHOICE_KEY) === 'image' ? 'image' : 'font';
    } catch (error) {
      /* stockage indisponible */
    }
    const dialog = document.createElement('dialog');
    dialog.className = 'diagram-dialog';
    dialog.innerHTML =
      '<form method="dialog" class="diagram-form"><h2 class="diagram-title">Export Word : figurines des coups</h2>' +
      '<label class="diagram-row"><input type="radio" name="fig" value="font"> <span><b>Police « XPgn Figurines »</b> : du vrai texte, modifiable dans Word. La police est embarquée dans le fichier ; ' +
      'si Word affiche des lettres (R D T F C P) à la place, installez la police ou cliquez sur « Activer la modification ».</span></label>' +
      '<label class="diagram-row"><input type="radio" name="fig" value="image"> <span><b>Images</b> : s’affichent dans tous les Word, mais ne se modifient pas comme du texte.</span></label>' +
      '<div class="diagram-actions"><button type="button" data-cancel>Annuler</button><button type="submit" class="diagram-save">Continuer</button></div></form>';
    document.body.append(dialog);
    dialog.querySelector(`input[value="${saved}"]`).checked = true;
    let choice = null;
    dialog.querySelector('[data-cancel]').addEventListener('click', () => dialog.close());
    dialog.querySelector('form').addEventListener('submit', () => {
      choice = dialog.querySelector('input[name="fig"]:checked').value;
      try {
        localStorage.setItem(FIGURINE_CHOICE_KEY, choice);
      } catch (error) {
        /* tant pis : le choix vaut pour cet export */
      }
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(choice);
    });
    dialog.showModal();
  });
}

async function exportDocx() {
  const figurines = await askDocxFigurines();
  if (!figurines) return;
  return saveWithDialog({
    extension: '.docx',
    description: 'Document Word',
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    build: () => buildDocx(movesElement, { cols: docCols, figurines, headerFooter: { ...pageHF, title: positionTitle || '' } }),
    doneText: 'Document Word enregistré',
  });
}

/**
 * PDF : la page est imprimée par le navigateur (vrai texte vectoriel, pagination A4 native) ; il suffit de choisir
 * « Enregistrer au format PDF » comme imprimante. Le document imprimé est une copie propre, sans repères d'édition.
 * Le nom proposé dans la fenêtre d'impression est celui choisi ici (le titre du document imprimé).
 */
/** Redessine une image (PNG ou SVG) en haute définition : le navigateur imprime sinon les motifs fins (zébrures des cases) à basse résolution. */
async function rasterizeForPrint(img, scale = 4) {
  try {
    const rect = img.getBoundingClientRect();
    const width = Math.round(rect.width);
    const height = Math.round(rect.height);
    if (width < 60 || height < 60) return null;
    const source = new Image();
    source.src = img.currentSrc || img.src;
    await source.decode();
    const factor = Math.min(scale, 2800 / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * factor);
    canvas.height = Math.round(height * factor);
    const context = canvas.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } catch (error) {
    return null; // on garde l'image d'origine
  }
}

async function exportPdf() {
  const fileName = await askFileName(suggestedBaseName() + '.pdf', 'Exporter en PDF');
  if (!fileName) return;
  const copy = movesElement.cloneNode(true);
  // diagrammes : redessinés en haute définition (les listes d'images de l'original et de la copie ont le même ordre)
  const liveImages = [...movesElement.querySelectorAll('img')];
  const copiedImages = [...copy.querySelectorAll('img')];
  await Promise.all(
    liveImages.map(async (img, index) => {
      if (img.classList.contains('notation-piece')) return;
      const sharp = await rasterizeForPrint(img);
      if (sharp && copiedImages[index]) copiedImages[index].src = sharp;
    }),
  );
  copy.querySelectorAll('.page-spacer, .page-hf, .var-btn, .var-toggle, .editor-only, svg').forEach((node) => node.remove());
  copy.querySelectorAll('[data-pg]').forEach((node) => {
    node.style.removeProperty('margin-top');
    node.removeAttribute('data-pg');
  });
  copy.querySelectorAll('[contenteditable]').forEach((node) => node.removeAttribute('contenteditable'));
  copy.removeAttribute('style');
  let css = '';
  for (const sheet of document.styleSheets) {
    try {
      for (const rule of sheet.cssRules) css += rule.cssText + '\n';
    } catch (error) {
      /* feuille externe (polices) : sans importance ici */
    }
  }
  const fontUrl = new URL('fonts/XPgnFigurines.ttf', document.baseURI).href;
  const printCss =
    (await pdfPageCss(pageHF, positionTitle || '')) +
    `@font-face { font-family: 'XPgn Figurines'; src: url('${fontUrl}') format('truetype'); }` +
    // sans ceci le navigateur supprime les couleurs de fond à l'impression (surlignage des variantes)
    '* { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }' +
    // figurines un peu plus petites sur papier (sauf si la taille a été choisie dans l'éditeur)
    '.notation-piece { width: 1.2em; height: 1.2em; vertical-align: -.14em; }' +
    'html, body { height: auto !important; overflow: visible !important; background: #fff !important; }' +
    '#moves { width: auto !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; border: 0 !important; box-shadow: none !important; background: #fff !important; overflow: visible !important; }' +
    '.xblock { break-inside: avoid-page; } .xblock p, .xblock li, .xblock tr, .xblock img { break-inside: avoid; } .xsection { display: block; } .xsection[data-newpage="1"] { break-before: page; } .xblock[data-newpage="1"]::before { display: none !important; }' +
    '.xblock[data-break="1"]::before { display: none !important; } button { border: 0 !important; background: transparent !important; box-shadow: none !important; }';
  const iframe = document.createElement('iframe');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:794px;height:1123px;border:0;opacity:0;pointer-events:none';
  const safeTitle = fileName.replace(/\.pdf$/i, '').replace(/[<>&"]/g, ' ');
  iframe.srcdoc =
    '<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>' + safeTitle + '</title><base href="' + document.baseURI + '"><style>' +
    css + printCss + '</style></head><body class="reader">' + '<div id="moves">' + copy.innerHTML + '</div></body></html>';
  iframe.addEventListener('load', () => {
    const frameWindow = iframe.contentWindow;
    frameWindow.addEventListener('afterprint', () => setTimeout(() => iframe.remove(), 300));
    setTimeout(() => {
      frameWindow.focus();
      frameWindow.print();
    }, 500); // le temps de charger les figurines et les images
  });
  document.body.appendChild(iframe);
  showMessage('Dans la fenêtre d’impression, choisissez « Enregistrer au format PDF » : le nom « ' + safeTitle + ' » est proposé.', 'info', pgnMessage);
}

function syncModeButtons() {
  if (textEditor) textEditor.setModes({ reader: document.body.classList.contains('reader'), page: $('#frame-right').classList.contains('page-mode') });
}

// ==================================================
// BOUTON « ENREGISTRER LE DIAGRAMME » (image ou PDF de l'échiquier affiché, avec ses annotations)
// ==================================================

const PIECE_LETTERS = { king: 'K', queen: 'Q', rook: 'R', bishop: 'B', knight: 'N', pawn: 'P' };

/** État à dessiner : pièces, orientation, aspect de l'échiquier (couleurs ou « Diag. »), coordonnées et annotations. */
function collectDiagramState() {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const pieces = [];
  for (const [key, piece] of ground.state.pieces) pieces.push([key, piece.color[0] + PIECE_LETTERS[piece.role]]);
  return {
    pieces,
    orientation: ground.state.orientation,
    diag: root.getAttribute('data-board') === 'diag',
    light: style.getPropertyValue('--board-light').trim() || undefined,
    dark: style.getPropertyValue('--board-dark').trim() || undefined,
    coordScale: parseFloat(style.getPropertyValue('--coord-scale')) || 1,
    marksInner: marks.snapshotInner(),
  };
}

const DIAGRAM_ICON =
  '<svg class="export-diagram-icon" viewBox="0 0 24 24" aria-hidden="true"><g fill="#8d7e66"><rect x="4.5" y="4.5" width="3.75" height="3.75"/><rect x="12" y="4.5" width="3.75" height="3.75"/><rect x="8.25" y="8.25" width="3.75" height="3.75"/><rect x="15.75" y="8.25" width="3.75" height="3.75"/><rect x="4.5" y="12" width="3.75" height="3.75"/><rect x="12" y="12" width="3.75" height="3.75"/><rect x="8.25" y="15.75" width="3.75" height="3.75"/><rect x="15.75" y="15.75" width="3.75" height="3.75"/></g><rect x="4.5" y="4.5" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>';

let diagramExport = null;

function setupDiagramButton() {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'export-pgn-button export-diagram-button';
  button.title = 'Enregistrer le diagramme (image PNG, JPEG, WebP, PDF ou SVG)';
  button.setAttribute('aria-label', 'Enregistrer le diagramme');
  const icon = document.createElement('img');
  icon.src = asset('images/download-pgn.png');
  icon.alt = '';
  icon.className = 'export-pgn-icon';
  button.appendChild(icon);
  button.insertAdjacentHTML('beforeend', DIAGRAM_ICON);
  button.hidden = true; // l'enregistrement se fait par la disquette du bandeau de texte
  $('.notation-control').prepend(button);
  diagramExport = setupDiagramExport({
    button,
    collect: collectDiagramState,
    pieceUrl: (code) => asset('pieces/alpha/' + code + '.svg'),
  });
}

$('#notation').addEventListener('change', () => {
  updateMoves();
  renderTablebaseMoves();
});

// ==================================================
// BOUTONS PLAY (camp du joueur) ET START
// ==================================================

function setPlayerSide(mode) {
  playerSide = mode;
  document.querySelectorAll('.mode-btn').forEach((button) => {
    const selected = playerSide === button.dataset.mode;
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-pressed', selected ? 'true' : 'false');
  });
  updateZoneAvailability();
  clearZone();
}

document.querySelectorAll('.mode-btn').forEach((button) => {
  button.addEventListener('click', () => {
    if (playerSide === button.dataset.mode) return; // un mode reste toujours choisi
    setPlayerSide(button.dataset.mode);
    // en partie : Stockfish reprend la main si c'est à lui de jouer
    if (locked) afterPosition();
  });
});

startButtons.w.addEventListener('click', () => onStartClick('w'));
startButtons.b.addEventListener('click', () => onStartClick('b'));
$('#disc-white').addEventListener('click', () => onStartClick('w'));
$('#disc-black').addEventListener('click', () => onStartClick('b'));

document.querySelectorAll('.shift-btn').forEach((button) => {
  button.addEventListener('click', () => shiftPosition(button.dataset.dir));
});

// ==================================================
// ÉVALUATION (paysage) : HAUT DU BLOC ALIGNÉ SUR LE HAUT DE L'ÉCHIQUIER, BAS DU CHAMP AU NIVEAU DES BOUTONS DE NAVIGATION
// ==================================================
//
// Au-dessus de l'échiquier se trouve le titre de la position, dont la hauteur varie (une ou plusieurs lignes) :
// on mesure donc l'écart réel et on abaisse d'autant le bloc d'évaluation (gélule + Winning Zone).
// En portrait, les deux sont déjà alignés par la grille : on n'y touche pas.
// ==================================================

function alignEvalWithBoard() {
  const right = $('.right');
  const left = $('.left');
  const panel = $('#eval-panel');
  if (!right || !left || !panel) return;
  right.style.removeProperty('margin-top');
  panel.style.removeProperty('max-height');
  if (!landscapeQuery.matches || desktopQuery.matches) return;
  const offset = Math.round(boardRect().top - left.getBoundingClientRect().top);
  if (offset > 0) right.style.marginTop = offset + 'px';
  // Le champ d'évaluation grandit avec son contenu jusqu'au niveau des boutons de navigation (bas de la colonne de
  // l'échiquier) ; au-delà seulement, il défile dans son cadre.
  const space = Math.floor($('.navigation').getBoundingClientRect().bottom - panel.getBoundingClientRect().top);
  if (space > 60) panel.style.maxHeight = space + 'px';
}

new ResizeObserver(alignEvalWithBoard).observe($('.left'));
window.addEventListener('resize', alignEvalWithBoard);
landscapeQuery.addEventListener('change', alignEvalWithBoard);
requestAnimationFrame(alignEvalWithBoard);
if (document.fonts && document.fonts.ready) document.fonts.ready.then(alignEvalWithBoard);

// ==================================================
// INITIALISATION
// ==================================================

buildPalette();
setupDiagramButton();
setupIndentButtons();
setupInfo({ button: $('#info-btn') });
syncModeButtons();
updateCoordinates();
updateNavigation();
updateShiftButtons();
updateStartButtons();
updateZoneAvailability();
setStatus('Position éditable');

// ---------- décalage d'un bloc de sous-variantes ----------

function applyIndent(element, node) {
  if (!node.xindent) return;
  element.style.display = 'block';
  element.style.marginLeft = node.xindent * 1.5 + 'em';
}

/** Décale (+1) ou ramène (-1) la sous-variante qui contient le coup affiché. */
function shiftVariation(step) {
  let head = currentNode;
  while (head && head.parent && !(getMainChild(head.parent) !== head || (head.move && head.move.nullMove))) head = head.parent;
  if (!locked || !head || !head.parent) {
    return showMessage('Cliquez d’abord un coup situé dans une sous-variante.', 'info', pgnMessage);
  }
  const main = getMainChild(head.parent);
  const target = head === main ? head : head.parent.children.find((child) => child !== main); // début du bloc affiché
  target.xindent = Math.max(0, Math.min(6, (target.xindent || 0) + step));
  updateMoves();
}

function setupIndentButtons() {
  const neighbour = document.querySelector('button[title="Insérer un diagramme dans le texte"]');
  if (!neighbour) return;
  let last = neighbour.parentElement; // le bouton du diagramme avec son menu
  for (const [step, title, path] of [
    [-1, 'Ramener la sous-variante vers la gauche', 'M7 8H1m0 0 3-3M1 8l3 3'],
    [1, 'Décaler la sous-variante vers la droite', 'M1 8h6m0 0L4 5m3 3-3 3'],
  ]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'xt-btn xt-icon xt-mid';
    button.title = title;
    button.setAttribute('aria-label', title);
    button.innerHTML =
      '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5">' +
      '<path d="' + path + '"/><path d="M9 3h6M9 8h6M9 13h6"/></svg>';
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', () => shiftVariation(step));
    last.after(button);
    last = button;
  }
}
