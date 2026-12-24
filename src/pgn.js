// ==================================================
// LECTURE D'UN PGN (sans dépendance au navigateur : testable sous Node)
// ==================================================
//
// Gère : en-têtes [Tag "valeur"], [FEN], commentaires { } et ; , annotations
// $n et !?, variantes ( ), coups nuls (-- ou Z0), roques écrits avec des zéros.
// Les ; et % ne sont des commentaires de ligne qu'en dehors des { }.
// Seule la première partie du texte est lue.
// ==================================================

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const RESULTS = new Set(['1-0', '0-1', '1/2-1/2', '*']);

// --------------------------------------------------
// ANNOTATIONS STANDARD DES COUPS (NAG)
// --------------------------------------------------
//
// Dans un PGN, une annotation s'écrit soit en suffixe du coup (Kg1!  Nf5!?  h2??), soit sous la forme $n
// (Kg1 $1 $18). Chaque coup garde la liste de ses codes dans node.nags (nombres, sans doublon).
// NAG_SYMBOLS donne le signe à afficher : 1 à 8 = qualité du coup, 10 à 21 = évaluation de la position,
// puis quelques observations. Les autres codes sont conservés (et réécrits à l'export) mais pas affichés.
// --------------------------------------------------

export const NAG_SYMBOLS = {
  1: '!', 2: '?', 3: '!!', 4: '??', 5: '!?', 6: '?!', 7: '□', 8: '□',
  10: '=', 11: '=', 12: '=', 13: '∞', 14: '+=', 15: '=+', 16: '±', 17: '∓', 18: '+−', 19: '−+', 20: '+−−', 21: '−−+',
  22: '⊙', 23: '⊙', 36: '↑', 37: '↑', 40: '→', 41: '→', 44: '=∞', 45: '=∞',
  132: '⇆', 133: '⇆', 138: '⊕', 139: '⊕', 140: '∆', 141: '∇', 146: 'N',
};

/** Les codes 1 à 9 jugent le coup lui-même ; les suivants décrivent la position ou le jeu qui en découle. */
export const isMoveNag = (nag) => nag >= 1 && nag <= 9;

const SUFFIX_NAGS = { '!': 1, '?': 2, '!!': 3, '??': 4, '!?': 5, '?!': 6 };
export const NAG_SUFFIXES = { 1: '!', 2: '?', 3: '!!', 4: '??', 5: '!?', 6: '?!' };

function addNag(node, nag) {
  if (!node || !Number.isInteger(nag) || nag < 1 || nag > 255) return;
  node.nags = node.nags || [];
  if (!node.nags.includes(nag)) node.nags.push(nag);
}

const HEADER = /\[\s*(\w+)\s+"((?:[^"\\]|\\.)*)"\s*\]/g;

/**
 * Sépare les en-têtes et le texte des coups de la première partie.
 * Fonctionne aussi quand tout le PGN tient sur une seule ligne (texte collé dans un champ).
 */
function splitGame(text) {
  let source = String(text).replace(/\r\n?/g, '\n');

  // seconde partie : un deuxième en-tête [Event "..."] coupe le texte
  const events = [...source.matchAll(/\[\s*Event\s+"/g)];
  if (events.length > 1) source = source.slice(0, events[1].index);

  const headers = {};
  const body = source.replace(HEADER, (all, tag, value) => {
    if (!(tag in headers)) headers[tag] = value.replace(/\\(.)/g, '$1');
    return ' ';
  });

  // les sauts de ligne à l'intérieur des commentaires { } sont conservés ; ailleurs ils deviennent des espaces
  return { headers, movetext: stripLineComments(body) };
}

/**
 * Retire les commentaires « jusqu'à la fin de la ligne » (; ...) et les lignes d'échappement (% ...), mais seulement
 * en dehors des commentaires { }. Un point-virgule ou un % à l'intérieur d'un commentaire { } appartient au texte
 * du commentaire (très fréquent dans les chapitres d'étude Lichess) : le traiter comme un début de commentaire de
 * ligne faisait disparaître l'accolade fermante et avalait les coups suivants.
 */
function stripLineComments(text) {
  let out = '';
  let inBrace = false;
  let lineStart = true;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inBrace) {
      out += c;
      if (c === '}') inBrace = false;
      lineStart = c === '\n';
      continue;
    }
    if (c === '{') {
      inBrace = true;
      out += c;
      lineStart = false;
    } else if (c === ';' || (c === '%' && lineStart)) {
      while (i + 1 < text.length && text[i + 1] !== '\n') i++; // jusqu'à la fin de la ligne
      lineStart = false;
    } else {
      out += c === '\n' ? ' ' : c; // hors commentaire { } : un saut de ligne n'est qu'un séparateur
      lineStart = c === '\n';
    }
  }
  return out;
}

const BRUSH = { R: 'red', G: 'green', B: 'blue', Y: 'yellow' };

/**
 * Annotations graphiques liées à un coup (extension XPgn), écrites dans le commentaire du coup :
 *   [%xmarks once <code>]   affichées seulement quand ce coup est affiché
 *   [%xmarks keep <code>]   affichées aussi sur les coups suivants, jusqu'à un coup qui en porte d'autres
 *   [%xmarks none]          masque ici les annotations conservées d'un coup précédent
 * <code> est le code texte de marks.js (sans « ] » ni « } » : les caractères spéciaux y sont en %XX).
 */
export function xmarksTag(xmarks) {
  if (!xmarks) return '';
  return xmarks.code ? '[%xmarks ' + (xmarks.keep ? 'keep' : 'once') + ' ' + xmarks.code + ']' : '[%xmarks none]';
}

export function parseXmarks(body) {
  const match = /^(once|keep|none)(?:\s+([\s\S]*))?$/.exec(String(body).trim());
  if (!match) return null;
  const code = (match[2] || '').trim();
  if (match[1] === 'none' || !code) return { code: '', keep: false };
  return { code, keep: match[1] === 'keep' };
}

/**
 * Contenu d'un commentaire { … } : texte à afficher + symboles dessinés.
 * Reconnaît [%cal Ga1h3,Rb2b5] (flèches) et [%csl Yd5,Re4] (cercles) ;
 * les autres commandes ([%eval], [%clk]…) sont ignorées.
 */
function parseComment(inner) {
  const shapes = [];
  let xmarks = null;
  let xindent = 0; // retrait de la sous-variante, en crans
  let rich = null;
  const zones = [];
  const note = inner
    .replace(/\[%xrich\s+([^\]]*)\]/g, (all, body) => {
      try {
        rich = decodeURIComponent(body.trim());
      } catch (error) {
        rich = null; // texte enrichi illisible : on garde seulement le texte brut
      }
      return ' ';
    })
    .replace(/\[%xzone\s+([^\]]*)\]/g, (all, body) => {
      try {
        zones.push(decodeURIComponent(body.trim())); // zone de texte indépendante (plusieurs possibles après un même coup)
      } catch (error) {
        /* zone illisible : ignorée */
      }
      return ' ';
    })
    .replace(/\[%xindent\s+(\d)\]/g, (all, level) => {
      xindent = Number(level);
      return '';
    })
    .replace(/\[%xmarks\s+([^\]]*)\]/g, (all, body) => {
      xmarks = parseXmarks(body);
      return ' ';
    })
    .replace(/\[%(cal|csl)\s+([^\]]*)\]/g, (all, kind, list) => {
      for (const item of list.split(/[\s,]+/).filter(Boolean)) {
        const match = kind === 'cal' ? /^([RGBY])([a-h][1-8])([a-h][1-8])$/.exec(item) : /^([RGBY])([a-h][1-8])$/.exec(item);
        if (!match) continue;
        const brush = BRUSH[match[1]];
        if (kind === 'cal' && match[2] !== match[3]) shapes.push({ orig: match[2], dest: match[3], brush });
        else shapes.push({ orig: match[2], brush }); // cercle
      }
      return ' ';
    })
    .replace(/\[%[^\]]*\]/g, ' ')
    .replace(/[^\S\n]+/g, ' ') // espaces et tabulations seulement : les sauts de ligne sont conservés
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n') // au plus une ligne vide entre deux paragraphes
    .trim();
  return { note, shapes, xmarks, rich, zones, xindent };
}

function tokenize(movetext) {
  return (
    movetext.replace(/\{[^}]*\}|…/g, (m) => (m === '…' ? '...' : m)).match(/\{[^}]*\}|\(|\)|\$\d+|\d+\s*\.(?:\s*\.\.)?|1-0|0-1|1\/2-1\/2|\*|[^\s(){}$]+/g) || []
  );
}

// Évaluations collées au coup (Rxa3+-, Qe4±, Kf2=) : retirées du coup et converties en annotations $n
const GLUED = { '+-': 18, '-+': 19, '+/-': 16, '-/+': 17, '+=': 14, '=+': 15, '+/=': 14, '=/+': 15, '+--': 20, '--+': 21,
  '±': 16, '∓': 17, '⩲': 14, '⩱': 15, '∞': 13, '=': 10, '!': 1, '?': 2, '!!': 3, '??': 4, '!?': 5, '?!': 6, '□': 7, N: 146 };
const GLUED_END = /(\+\/-|-\/\+|\+\/=|=\/\+|\+--|--\+|\+-|-\+|\+=|=\+|!!|\?\?|!\?|\?!|[±∓⩲⩱∞=!?□])$/;

function splitEvaluation(token) {
  let san = token.replace(/[−–—]/g, '-').replace(/e\.p\.?/, '');
  const nags = [];
  let found;
  while (!isNullMove(san) && (found = GLUED_END.exec(san))) {
    nags.unshift(GLUED[found[1]]);
    san = san.slice(0, -found[1].length);
  }
  return { san, nags };
}

function normalizeSan(token) {
  if (/^0-0-0[+#]?[?!]*$/.test(token)) return token.replace(/^0-0-0/, 'O-O-O');
  if (/^0-0[+#]?[?!]*$/.test(token)) return token.replace(/^0-0/, 'O-O');
  return token;
}

/**
 * Réparation des anciens exports : « N (variantes de M) M suite » devient « N M (variantes de M) suite ».
 * Appliquée seulement quand la lecture normale a échoué (une variante dont le premier coup est de la couleur du
 * coup suivant ne peut jamais être légale comme alternative au coup précédent).
 */
function reorderLegacyVariations(tokens) {
  let index = 0;
  const readItems = () => {
    const items = [];
    while (index < tokens.length) {
      const token = tokens[index++];
      if (token === ')') break;
      if (token === '(') items.push({ group: readItems() });
      else items.push(token);
    }
    return items;
  };
  const isNumber = (t) => /^\d+\s*\./.test(t);
  const isMove = (t) => !t.startsWith('{') && t !== '(' && t !== ')' && !/^\$\d+$/.test(t) && !isNumber(t) && !RESULTS.has(t);

  const arrange = (items) => {
    const out = [];
    let pending = [];
    let afterMove = false; // on vient d'écrire le coup qui précédait les variantes : ses $n et commentaires suivent
    const flush = () => {
      for (const group of pending) out.push('(', ...arrange(group.group), ')');
      pending = [];
      afterMove = false;
    };
    for (const item of items) {
      if (typeof item !== 'string') {
        if (afterMove) flush(); // ces variantes-ci appartiennent au coup suivant : on termine d'abord le lot précédent
        pending.push(item);
        continue;
      }
      if (pending.length === 0) {
        out.push(item);
        continue;
      }
      if (afterMove && (item.startsWith('{') || /^\$\d+$/.test(item))) {
        out.push(item); // annotations et commentaire du coup, avant ses variantes
        continue;
      }
      if (!afterMove && (isNumber(item) || isMove(item))) {
        out.push(item);
        if (isMove(item)) afterMove = true;
        continue;
      }
      flush();
      out.push(item);
    }
    flush();
    return out;
  };
  return arrange(readItems());
}

const isNullMove = (token) => /^(--|Z0|0000|@@@@)$/.test(token);

/**
 * Lit un PGN. Renvoie :
 *   { root, startFen, hasFen, endNode, moveCount, headers, title, error }
 * root est null si le texte est inutilisable ; error peut accompagner un
 * résultat partiel (les coups lus avant l'erreur sont conservés).
 */
export function parsePgn(text, Chess) {
  const strict = parseOnce(text, Chess, false);
  // Anciens fichiers enregistrés par l'éditeur : variantes écrites AVANT le coup qu'elles remplacent (voir writeMoveText).
  // La lecture normale s'arrête alors sur un coup « illégal » ; on réessaie en les remettant à leur place.
  if (strict.error && strict.root && text.includes('(')) {
    const repaired = parseOnce(text, Chess, true);
    if (repaired.root && repaired.moveCount > strict.moveCount) {
      repaired.repaired = true;
      return repaired;
    }
  }
  return strict;
}

function parseOnce(text, Chess, legacyOrder) {
  const { headers, movetext } = splitGame(text);

  const hasFen = typeof headers.FEN === 'string' && headers.FEN.trim() !== '';
  const startFen = hasFen ? headers.FEN.trim() : START_FEN;

  const game = new Chess();
  if (!game.load(startFen)) {
    return { root: null, error: 'FEN de l’en-tête invalide : ' + startFen, headers };
  }

  const makeNode = (parent, move) => ({
    parent,
    move,
    source: 'pgn',
    children: [],
    fen: game.fen(),
    selectedChild: null,
    comment: null,
  });

  const root = makeNode(null, null);
  let current = root; // dernière position atteinte
  let previous = null; // position précédant `current` (pour ouvrir une variante)
  const stack = [];
  let justPlayed = null; // coup que les annotations $n suivantes viennent qualifier
  let moveCount = 0;
  let error = null;

  let errorFen = null;
  const tokens = legacyOrder ? reorderLegacyVariations(tokenize(movetext)) : tokenize(movetext);

  for (const raw of tokens) {
    if (raw.startsWith('{')) {
      // commentaire : il se rattache au dernier coup joué (ou à la position de départ)
      const { note, shapes, xmarks, rich, zones, xindent } = parseComment(raw.slice(1, -1));
      if (zones.length) current.zones = (current.zones || []).concat(zones);
      if (xmarks) current.xmarks = xmarks;
      if (xindent) current.xindent = xindent;
      if (rich) current.rich = rich; // texte enrichi XPgn (nettoyé par richtext.js avant tout affichage)
      if (note) current.note = current.note ? current.note + '\n' + note : note;
      if (shapes.length > 0) current.shapes = (current.shapes || []).concat(shapes);
      continue;
    }
    if (/^\$\d+$/.test(raw)) {
      addNag(justPlayed, parseInt(raw.slice(1), 10));
      continue;
    }
    if (/^\d+\s*\./.test(raw) || RESULTS.has(raw)) continue;

    if (raw === '(') {
      if (!previous) {
        error = 'Variante placée avant le premier coup : ignorée.';
        continue;
      }
      stack.push({ current, previous, justPlayed });
      current = previous;
      previous = current.parent;
      justPlayed = null;
      continue;
    }
    if (raw === ')') {
      const saved = stack.pop();
      if (saved) {
        current = saved.current;
        previous = saved.previous;
        justPlayed = saved.justPlayed;
      }
      continue;
    }

    const { san, nags } = splitEvaluation(raw);
    if (!/[A-Za-z0-9@-]/.test(san) || san === 'N') {
      // signe isolé (« +- », « = », « N ») : il qualifie le coup précédent ; « ... » est ignoré
      for (const nag of san === 'N' ? [146, ...nags] : nags) addNag(justPlayed, nag);
      continue;
    }

    game.load(current.fen);
    let node = null;

    if (isNullMove(san)) {
      const parts = current.fen.split(' ');
      const passing = parts[1];
      const turn = passing === 'w' ? 'b' : 'w';
      const fen = [parts[0], turn, parts[2], '-', (parseInt(parts[4], 10) || 0) + 1, (parseInt(parts[5], 10) || 1) + (passing === 'b' ? 1 : 0)].join(' ');
      if (!game.load(fen)) {
        error = 'Coup nul impossible à la position ' + current.fen;
        break;
      }
      const move = { color: passing, from: null, to: null, san: '--', promotion: null, nullMove: true };
      node = current.children.find((child) => child.move.nullMove);
      if (!node) {
        node = makeNode(current, move);
        current.children.push(node);
      }
    } else {
      const played = game.move(normalizeSan(san), { sloppy: true });
      if (!played) {
        error = 'Coup illisible ou illégal : « ' + raw + ' » (' + (moveCount + 1) + 'ᵉ coup lu), ' + describeContext(current, root) + '.';
        errorFen = current.fen;
        break;
      }
      const wanted = { from: played.from, to: played.to, promotion: played.promotion || null };
      node = current.children.find(
        (child) =>
          !child.move.nullMove &&
          child.move.from === wanted.from &&
          child.move.to === wanted.to &&
          (child.move.promotion || null) === wanted.promotion,
      );
      if (!node) {
        node = makeNode(current, {
          color: played.color,
          from: played.from,
          to: played.to,
          san: played.san,
          promotion: played.promotion || null,
          nullMove: false,
        });
        current.children.push(node);
        if (game.game_over()) {
          node.comment = game.in_checkmate()
            ? 'Mat'
            : game.in_stalemate()
              ? 'Pat'
              : game.insufficient_material()
                ? 'Nulle - Matériel'
                : game.in_threefold_repetition()
                  ? 'Nulle - Répétition'
                  : 'Nulle - 50 coups';
        }
      }
    }

    for (const nag of nags) addNag(node, nag); // Kg1!  h2??  Rxa3+-
    justPlayed = node;
    moveCount++;
    previous = current;
    current = node;
  }

  if (moveCount === 0 && !hasFen) {
    return { root: null, error: error || 'Aucun coup reconnu dans ce PGN.', headers };
  }

  // fin de la ligne principale
  let endNode = root;
  while (endNode.children.length > 0) endNode = endNode.children[0];

  const meaningful = (value) => value && value !== '?' && value !== 'Winning Zone';
  let title = meaningful(headers.Event) ? headers.Event : null;
  if (!title && meaningful(headers.White) && meaningful(headers.Black)) title = headers.White + ' – ' + headers.Black;

  return { root, startFen: root.fen, hasFen, endNode, moveCount, headers, title, error, errorFen };
}

/** « après 1. Kg7 Kg3 2. Kf6 » : les derniers coups de la ligne (ou de la variante) où le coup fautif est tombé. */
function describeContext(node, root) {
  const path = [];
  for (let n = node; n && n.move; n = n.parent) path.unshift(n.move);
  if (path.length === 0) return 'dès la position de départ';
  const [, turn, , , , fullmove] = root.fen.split(' ');
  let number = parseInt(fullmove, 10) || 1;
  let white = turn !== 'b';
  const parts = path.map((move, index) => {
    const label = white ? number + '. ' : index === 0 ? number + '... ' : '';
    if (!white) number++;
    white = !white;
    return label + move.san;
  });
  const shown = parts.slice(-6);
  return 'après « ' + (parts.length > shown.length ? '… ' : '') + shown.join(' ') + ' »';
}

// --------------------------------------------------
// ÉCRITURE DES COUPS (export PGN)
// --------------------------------------------------
//
// En PGN, une variante écrite juste après un coup est une ALTERNATIVE À CE COUP (même position de départ) :
//     1. Ke3 Kf7 (1... Kf6) 2. Kd4      ← (1... Kf6) remplace Kf7
// Les variantes d'un coup se placent donc APRÈS ce coup (et son commentaire), jamais avant : une variante écrite
// avant le coup principal serait relue comme alternative au coup précédent, serait illégale, et la lecture du
// fichier s'arrêterait là.
//
//   first    premier nœud à écrire (le coup principal, ou le premier coup d'une variante)
//   ply      nombre de demi-coups déjà joués depuis la position de départ (pour les numéros de coups)
//   options  { start: { turn, fullmove }, commentOf(node), nagOf(node) }
// --------------------------------------------------

export function writeMoveText(first, ply, options) {
  const { start, commentOf, nagOf } = options;
  const numberAt = (p) => start.fullmove + Math.floor((p + (start.turn === 'w' ? 0 : 1)) / 2);

  const writeLine = (startNode, startPly, forceNumber) => {
    const parts = [];
    let node = startNode;
    let p = startPly;
    let force = forceNumber;
    while (node) {
      const san = node.move.san;
      const label = node.move.color === 'w' ? numberAt(p) + '. ' : force || p === 0 ? numberAt(p) + '... ' : '';
      parts.push(label + san + (nagOf ? nagOf(node) : '') + (commentOf ? commentOf(node) : ''));
      force = false;
      // alternatives à ce coup : les autres enfants de son parent, écrits après lui (une seule fois, depuis le coup principal)
      const parent = node.parent;
      if (parent && parent.children[0] === node) {
        const alternatives = parent.children.slice(1);
        for (const alternative of alternatives) parts.push('(' + writeLine(alternative, p, true) + ')');
        if (alternatives.length > 0) force = true; // le coup noir suivant redonne son numéro : « 2... Kd6 »
      }
      node = node.children.length > 0 ? node.children[0] : null;
      p++;
    }
    return parts.join(' ');
  };

  return writeLine(first, ply, false);
}
