// ==================================================
// EN-TÊTE ET PIED DE PAGE DES EXPORTS (PDF et Word)
// ==================================================
//
// Six zones : en-tête et pied de page, chacun avec une partie gauche, centrale et droite.
// Un texte peut contenir des champs : {page} numéro de page, {pages} nombre de pages, {titre} titre du document,
// {date} date du jour. Les choix sont mémorisés dans le navigateur (localStorage).
//
//   loadHeaderFooter()                     → { header: {left, center, right}, footer: {…}, title }
//   expandFields(text, { title, date })    → texte sans les champs {page}/{pages} (laissés tels quels pour le PDF et Word)
//   pdfPageCss(settings, title)            → règles @page avec boîtes de marge (Chrome, Edge ; Firefox les ignore)
//   askHeaderFooter(initial)               → Promise<settings | null> : fenêtre de saisie
// ==================================================

const STORAGE_KEY = 'winning-zone.headerfooter';
const ZONES = ['left', 'center', 'right'];
const ZONE_LABELS = { left: 'Gauche', center: 'Centre', right: 'Droite' };

export const DEFAULT_HEADER_FOOTER = {
  title: '',
  header: { left: '', center: '{titre}', right: '' },
  footer: { left: '', center: 'Page {page} / {pages}', right: '' },
};

function sanitize(value) {
  const out = JSON.parse(JSON.stringify(DEFAULT_HEADER_FOOTER));
  if (!value || typeof value !== 'object') return out;
  if (typeof value.title === 'string') out.title = value.title.slice(0, 200);
  for (const part of ['header', 'footer']) {
    for (const zone of ZONES) {
      const text = value[part] && value[part][zone];
      if (typeof text === 'string') out[part][zone] = text.slice(0, 200);
    }
  }
  return out;
}

export function loadHeaderFooter() {
  try {
    return sanitize(JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'));
  } catch (error) {
    return sanitize(null);
  }
}

function save(settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch (error) {
    /* stockage indisponible : les choix valent pour cet export seulement */
  }
}

const today = () => new Date().toLocaleDateString('fr-FR');

/** Remplace {titre} et {date} ; {page} et {pages} restent pour les étapes suivantes. */
export function expandFields(text, { title = '', date = today() } = {}) {
  return String(text).replace(/\{titre\}/gi, title).replace(/\{date\}/gi, date);
}

// ---------- PDF : boîtes de marge CSS ----------

const cssString = (text) => '"' + text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ') + '"';

/** Contenu CSS (« content: … ») d'un texte contenant éventuellement {page} et {pages}. */
function cssContent(text) {
  const parts = [];
  for (const piece of text.split(/(\{pages?\})/i)) {
    if (!piece) continue;
    if (/^\{page\}$/i.test(piece)) parts.push('counter(page)');
    else if (/^\{pages\}$/i.test(piece)) parts.push('counter(pages)');
    else parts.push(cssString(piece));
  }
  return parts.length ? parts.join(' ') : '""';
}

export function pdfPageCss(settings, title) {
  const boxes = {
    header: { left: 'top-left', center: 'top-center', right: 'top-right' },
    footer: { left: 'bottom-left', center: 'bottom-center', right: 'bottom-right' },
  };
  let css = '@page { size: A4; margin: 2cm;';
  for (const part of ['header', 'footer']) {
    for (const zone of ZONES) {
      const text = expandFields(settings[part][zone], { title });
      if (text.trim() === '') continue;
      css += ` @${boxes[part][zone]} { content: ${cssContent(text)}; font: 9pt Arial, sans-serif; color: #444; }`;
    }
  }
  return css + ' }';
}

// ---------- fenêtre de saisie ----------

function element(tag, className, attributes = {}) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

/** Ouvre la fenêtre ; résout avec les réglages choisis, ou null si l'utilisateur annule. */
export function askHeaderFooter(actionLabel = 'Continuer') {
  return new Promise((resolve) => {
    const initial = loadHeaderFooter();
    const dialog = element('dialog', 'diagram-dialog hf-dialog', { 'aria-label': 'En-tête et pied de page' });
    const form = element('form', 'diagram-form', { method: 'dialog' });
    const title = element('h2', 'diagram-title');
    title.textContent = 'En-tête et pied de page';

    const inputs = { header: {}, footer: {} };
    const docTitle = element('input', '', { type: 'text', value: initial.title, autocomplete: 'off', 'aria-label': 'Titre du document', placeholder: 'Titre du document (champ {titre})' });
    const titleRow = element('label', 'diagram-row');
    const titleCaption = element('span');
    titleCaption.textContent = 'Titre';
    titleRow.append(titleCaption, docTitle);
    form.append(title, titleRow);

    for (const [part, label] of [['header', 'En-tête'], ['footer', 'Pied de page']]) {
      const group = element('fieldset', 'hf-group');
      const legend = element('legend');
      legend.textContent = label;
      group.append(legend);
      for (const zone of ZONES) {
        const input = element('input', '', { type: 'text', value: initial[part][zone], autocomplete: 'off', 'aria-label': `${label} — ${ZONE_LABELS[zone]}` });
        inputs[part][zone] = input;
        const row = element('label', 'diagram-row');
        const caption = element('span');
        caption.textContent = ZONE_LABELS[zone];
        row.append(caption, input);
        group.append(row);
      }
      form.append(group);
    }

    const help = element('p', 'hf-help');
    help.textContent = 'Champs : {page} numéro de page, {pages} nombre de pages, {titre}, {date}. Laisser vide pour ne rien afficher. ' +
      'Pour le PDF : dans la fenêtre d’impression, décocher « En-têtes et pieds de page » du navigateur ; Firefox n’affiche pas ces zones.';

    const actions = element('div', 'diagram-actions');
    const cancel = element('button', '', { type: 'button' });
    cancel.textContent = 'Annuler';
    const ok = element('button', 'diagram-save', { type: 'submit' });
    ok.textContent = actionLabel;
    actions.append(cancel, ok);
    form.append(help, actions);
    dialog.append(form);
    document.body.append(dialog);

    let result = null;
    cancel.addEventListener('click', () => dialog.close());
    form.addEventListener('submit', () => {
      const settings = { title: docTitle.value, header: {}, footer: {} };
      for (const part of ['header', 'footer']) for (const zone of ZONES) settings[part][zone] = inputs[part][zone].value;
      result = sanitize(settings);
      save(result);
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(result);
    });
    dialog.showModal();
  });
}
