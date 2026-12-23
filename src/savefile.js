// ==================================================
// ENREGISTRER UN FICHIER : le nom et l'emplacement se choisissent dans une fenêtre
// ==================================================
//
//   pickSaveTarget({ suggestedName, description, mime })  → cible, ou null si l'utilisateur annule
//   writeToTarget(cible, blob)                            → écrit le fichier
//   askFileName(suggestedName, title)                     → nom choisi (sans passer par un emplacement), ou null
//
// Chrome, Edge et Opera ouvrent la vraie fenêtre « Enregistrer sous » du système (choix du dossier et du nom).
// Firefox et Safari n'ont pas cette fenêtre : on demande alors le nom dans une fenêtre du logiciel, puis le navigateur
// enregistre dans son dossier de téléchargement (ou demande l'emplacement si son réglage « toujours demander » est actif).
// ==================================================

function element(tag, className, attributes = {}) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

/** Fenêtre de saisie d'un nom de fichier. Résout avec le nom (extension ajoutée si absente) ou null. */
export function askFileName(suggestedName, title = 'Nom du fichier') {
  return new Promise((resolve) => {
    const extensionMatch = /\.[A-Za-z0-9]+$/.exec(suggestedName);
    const extension = extensionMatch ? extensionMatch[0] : '';
    const dialog = element('dialog', 'diagram-dialog', { 'aria-label': title });
    const form = element('form', 'diagram-form', { method: 'dialog' });
    const heading = element('h2', 'diagram-title');
    heading.textContent = title;
    const row = element('label', 'diagram-row');
    const caption = element('span');
    caption.textContent = 'Nom';
    const input = element('input', '', { type: 'text', value: suggestedName.replace(/\.[A-Za-z0-9]+$/, ''), autocomplete: 'off', 'aria-label': 'Nom du fichier' });
    row.append(caption, input);
    const actions = element('div', 'diagram-actions');
    const cancel = element('button', '', { type: 'button' });
    cancel.textContent = 'Annuler';
    const ok = element('button', 'diagram-save', { type: 'submit' });
    ok.textContent = 'Enregistrer';
    actions.append(cancel, ok);
    form.append(heading, row, actions);
    dialog.append(form);
    document.body.append(dialog);
    let result = null;
    cancel.addEventListener('click', () => dialog.close());
    form.addEventListener('submit', () => {
      const clean = input.value.replace(/[\\/:*?"<>|]+/g, ' ').trim() || suggestedName.replace(/\.[A-Za-z0-9]+$/, '');
      result = clean.toLowerCase().endsWith(extension.toLowerCase()) ? clean : clean + extension;
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(result);
    });
    dialog.showModal();
    input.select();
  });
}

/** À appeler tout de suite après le clic (le navigateur exige un geste de l'utilisateur), avant de fabriquer le fichier. */
export async function pickSaveTarget({ suggestedName, description, mime }) {
  const extension = (/\.[A-Za-z0-9]+$/.exec(suggestedName) || ['.bin'])[0];
  if (typeof window.showSaveFilePicker === 'function') {
    try {
      const handle = await window.showSaveFilePicker({ suggestedName, types: [{ description, accept: { [mime]: [extension] } }] });
      return { handle, name: handle.name };
    } catch (error) {
      if (error && error.name === 'AbortError') return null; // annulé
      /* autre erreur (iframe, droits) : on passe à la méthode de repli */
    }
  }
  const name = await askFileName(suggestedName, 'Enregistrer ' + description.toLowerCase());
  return name ? { handle: null, name } : null;
}

export async function writeToTarget(target, blob) {
  if (target.handle) {
    const writable = await target.handle.createWritable();
    await writable.write(blob);
    await writable.close();
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = target.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
