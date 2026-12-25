// ==================================================
// INFORMATION : guide d'utilisation de l'interface (bouton « i »)
// ==================================================
//
// Une fenêtre modale décrit les trois zones de l'écran. Le texte est écrit ici, en HTML simple et sûr (aucune donnée
// extérieure n'y entre) : pour le modifier, éditer GUIDE ci-dessous.
// ==================================================

const GUIDE = [
  [
    'À gauche : positions et réglages',
    `<ul>
      <li><b>?</b> : ce guide. <b>Roue dentée</b> : réglages (notation, aspect de l’échiquier…).</li>
      <li><b>Dossier</b> : ouvrir un fichier PGN ou XPGN de votre ordinateur. <b>Dossier au pion noir</b> : répertoire TdB.</li>
      <li><b>PGN</b> / <b>FEN</b> : coller un PGN (touche Entrée) ou un code FEN pour charger une partie ou une position.</li>
      <li><b>Damier au drapeau vert</b> : position de départ. <b>Damier à la croix rouge</b> : échiquier vide.</li>
      <li><b>Figurines</b> : glissez-les (ou cliquez, puis cliquez une case) pour installer une position à la main.</li>
      <li><b>Disques blanc et noir</b> (à droite de l’échiquier) : le cerclage bleu indique le camp au trait ; cliquez un disque pour figer la position avec ce camp au trait, changer le trait ou revenir à l’édition.</li>
      <li><b>Rois blanc, noir, bicolore</b> : jouer les Blancs ou les Noirs contre Stockfish, ou analyser (les deux camps).</li>
      <li><b>Gélule</b> : évaluation par Stockfish. <b>Winning Zone</b> : colore les cases accessibles à la pièce sélectionnée selon l’évaluation. Le carré suppose que l’adversaire joue ensuite ; le rond, que vous gardez le trait.</li>
    </ul>`,
  ],
  [
    'Au centre : échiquier et annotations',
    `<ul>
      <li>Le panneau d’annotations est ouvert par défaut : choisissez une couleur et un outil (cercles, zones, flèches, lettres, chiffres, symboles, texte), puis cliquez les cases de l’échiquier. Le <b>chevron</b> (en haut à droite) le replie — seule la palette de couleurs reste — et rend aux clics sur l’échiquier leur rôle de jeu des coups.</li>
      <li><b>Gomme</b> et <b>Effacer tout</b> retirent des annotations. <b>Enregistrer</b> les sauvegarde dans un fichier.</li>
      <li>Les annotations peuvent être <b>liées à un coup</b> : elles s’affichent seules quand ce coup est affiché.</li>
      <li>Boutons du bas : recommencer, première position, coup précédent / suivant, dernière position, retourner l’échiquier, <b>i</b> (indice) et <b>ampoule</b> (solution).</li>
    </ul>`,
  ],
  [
    'À droite : texte et coups',
    `<ul>
      <li>La liste des coups est un <b>document</b> : cliquez un coup pour afficher sa position ; cliquez dans un bloc de texte pour l’écrire.</li>
      <li><b>T‹♘</b> ajoute un texte <b>avant</b> le coup affiché, <b>♘‹T</b> un texte <b>après</b>. <b>♘║T</b> colle le texte au coup (même ligne) ou le détache (nouvelle ligne).</li>
      <li><b>± !?</b> : symboles d’évaluation posés sur le coup, ou insérés dans le texte.</li>
      <li><b>Damier +</b> : insérer un diagramme (la position affichée avec ses annotations, en PNG ou en SVG vectoriel, ou une image enregistrée). <b>Image</b> : photo, coupure de presse, SVG… Un clic sur une image permet d’en régler la taille.</li>
      <li>Mise en forme : style, police, taille, gras, italique, souligné, barré, couleur, surlignage, exposant, indice, tableau, alignement, retrait, listes, espacement.</li>
      <li><b>Colonnes</b> : 1 ou 2 colonnes pour la <b>section</b> où se trouve le curseur (le début du document est la première section). <b>Saut de section</b> : commence une nouvelle section avant le texte du coup ; son réglage de colonnes lui est propre.</li>
      <li><b>Page</b> : affichage en feuilles A4 avec marges (aucun texte à cheval sur deux pages), ou plein champ. <b>Œil</b> : aperçu du rendu, sans les repères d’édition ; la flèche en haut à droite ramène à l’édition.</li>
      <li><b>Disquette</b> : enregistrer en (X)PGN, enregistrer le diagramme (PNG, JPEG, WebP, PDF ou SVG), ou la page en Word (.docx) ou en PDF (choisir « Enregistrer au format PDF » dans la fenêtre d’impression).</li>
    </ul>`,
  ],
  [
    'À savoir',
    `<ul>
      <li>Un fichier XPGN est un PGN valide : les autres logiciels d’échecs en lisent les coups et le texte brut, et ignorent la mise en forme.</li>
      <li>Les images sont intégrées au fichier (réduites à 900 pixels au plus) : un fichier avec beaucoup d’images devient volumineux.</li>
    </ul>`,
  ],
];

export function setupInfo({ button }) {
  if (!button) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'info-dialog';
  dialog.setAttribute('aria-label', 'Guide d’utilisation');

  const heading = document.createElement('h2');
  heading.textContent = 'Guide d’utilisation';
  dialog.appendChild(heading);

  for (const [title, html] of GUIDE) {
    const section = document.createElement('section');
    const h3 = document.createElement('h3');
    h3.textContent = title;
    section.appendChild(h3);
    section.insertAdjacentHTML('beforeend', html);
    dialog.appendChild(section);
  }

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'info-close';
  close.textContent = 'Fermer';
  close.addEventListener('click', () => dialog.close());
  dialog.appendChild(close);

  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close(); // clic sur le fond grisé
  });
  document.body.appendChild(dialog);
  button.addEventListener('click', () => {
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0; // le focus initial est sur « Fermer » : on revient en haut du guide
  });
}
