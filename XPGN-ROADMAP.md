# XPgn (Extended PGN) — feuille de route

Objectif : transformer l'éditeur en outil de rédaction de **cours d'échecs interactifs** où texte mis en forme,
coups synchronisés avec l'échiquier et annotations graphiques coexistent, comme dans un livre. Un format XPgn
(extension du PGN, ou nouveau format si nécessaire) doit pouvoir être rouvert tel quel dans l'éditeur ou dans une
version « lecteur » simplifiée.

## Vision (demande d'origine)

### 1. Éditeur de texte riche dans le cadre de droite (paysage)
- Page type traitement de texte, bandeau d'outils en haut.
- Texte avant un coup, après un coup, ou indépendant des coups ; les coups restent cliquables et synchronisés avec l'échiquier.
- Symboles standards de commentaire et d'évaluation (! ? !? ?! !! ?? ±  ∓ = +- -+ ∞ …).
- Mise en forme encodée dans le fichier : police, couleur, souligné, surlignage, graisse, taille, italique, espacement
  de paragraphes, retours et sauts de ligne, indentation, 1 ou 2 colonnes, tableaux…
- Réaffichage fidèle dans l'éditeur ou dans un lecteur simplifié.

### 2. Annotations graphiques dans les coups/commentaires
- Utiliser le panneau d'annotations existant (formes, flèches, zones, textes, figurines…).
- Affichage automatique quand un coup précis est joué ; possibilité de les masquer ensuite, puis d'en afficher d'autres.

### 3. Réorganisation de l'interface
- Cadre de droite : environ la moitié de l'écran.
- Fonctions regroupées derrière des boutons :
  - **Charger** : PGN, FEN, navigateur local, éditeur manuel (figurines actuelles) ;
  - **Enregistrer** : diagramme de position, annotations, projet XPgn (coups + commentaires), …
  - **Réglages** ;
  - **Annotations** ;
  - **Informations** : fonctionnement de l'interface (utile pour la diffusion).

## État d'avancement

| Étape | État |
|---|---|
| Annotations graphiques liées à un coup (affichage automatique, conservation, masquage), icône d'édition, mode lecteur | **Fait (xpgn1)** |
| Éditeur de texte riche par blocs (cadre de droite) : première version | **Fait (xpgn2), à faire évoluer** |
| Symboles de commentaire/évaluation | **Fait (xpgn2)** : NAG posés sur le coup + symboles insérés dans le texte |
| Format XPgn pour la mise en forme (styles, colonnes, tableaux…) | Première version : `[%xrich …]` (voir ci-dessous) ; à étendre |
| Réorganisation de l'interface en trois colonnes (outils / échiquier + annotations / texte sur la moitié de l'écran), bandeau de texte refondu, œil, page A4, disquette, bouton « i » | **Fait (xpgn3)** — ordinateur ; téléphone en paysage : ancienne disposition |
| Images dans le texte (import) et diagramme de la position affichée | **Fait (xpgn3)** : intégrés au PGN en base64 (réduits à 900 px) |
| Export PGN : variantes après le coup, et réparation des anciens fichiers | **Fait (xpgn3)** |
| Diagramme indépendant (second éditeur de position), sauts de section, 2 colonnes par section, vraie pagination A4, version « lecteur » autonome | À faire |
| Version « lecteur » autonome | À faire (le mode « Lecteur » actuel masque déjà les repères d'édition : classe `editor-only`) |

## Étape 1 — annotations liées à un coup (réalisée)

**Modèle** : `node.xmarks = { code, keep }` sur un coup (ou sur la position de départ).
- `code` : code texte des annotations (voir `src/marks.js`) ; vide = « masquer ici ».
- `keep` : `false` = affichées seulement quand ce coup est affiché ; `true` = conservées sur les coups suivants,
  jusqu'au prochain coup qui porte lui-même des annotations (ou un marqueur « masquer »).

**Dans le PGN** (commentaire du coup, ignoré par les autres logiciels) :

    1. e4 {[%xmarks once circle:rouge:e4]} e5 {[%xmarks keep arrow:bleu:e7>e5]} 2. Nf3 {[%xmarks none]}

- `once` : seulement sur ce coup ; `keep` : aussi sur les suivants ; `none` : masque ici.
- Compatible avec `[%cal …]` / `[%csl …]` (flèches et cercles Lichess), toujours lus à part.

**Dans l'interface** :
- Crayon → tracer → bouton **Lier à ce coup** (avec la case « Garder sur les coups suivants »).
- Une petite icône bleue apparaît après le coup dans la liste ; un clic dessus affiche le coup et ouvre la barre.
- **Reprendre pour modifier** / **Détacher** / **Masquer ici** dans la barre.
- Bouton **Lecteur** (bas du cadre droit) : masque les repères d'édition (éléments de classe `editor-only`).

**Code** : `src/pgn.js` (balise, lecture), `src/marks-ui.js` (couche « liées » et ligne de liaison), `src/app.js`
(section « ANNOTATIONS LIÉES À UN COUP », icône, export PGN).

## Notes de conception pour la suite
- Le cadre de droite devra devenir un document (blocs de texte + coups + annotations) plutôt qu'une simple liste de coups ;
  l'arbre des coups actuel (`rootNode`/`children`) peut rester le modèle des coups, avec des blocs de texte rattachés
  « avant » / « après » un coup ou libres.
- Pour la mise en forme, prévoir un format de fichier propre (par ex. PGN + extension `[%xtext …]` ou fichier `.xpgn`
  structuré en JSON/XML) tout en gardant un PGN valide en sortie « simple ».
- Un nom de dossier sans caractère `#` est indispensable (Vite lit le chemin comme une URL).

## Étape 2 — éditeur de texte par blocs (première version)

**Principe** : chaque coup (ou l'introduction de la partie) peut porter **un bloc de texte enrichi** affiché juste après lui.
Le texte « avant » un coup est le bloc du coup précédent ; un texte « indépendant » est un bloc rattaché au coup où l'on
veut l'insérer. Les coups restent des boutons cliquables, synchronisés avec l'échiquier, entre les blocs.

**Modèle** : `node.rich` (HTML restreint, enveloppé dans `<section data-cols data-space>`) ; `node.note` en garde la version
texte brut. Un bloc vidé disparaît à la mise à jour suivante.

**Dans le PGN** : le texte brut vient d'abord, puis la balise (HTML encodé en %XX, donc sans `]` ni `}`) :

    1. e4 {Le centre [%xrich %3Csection%3E%3Cp%3ELe%20%3Cb%3Ecentre%3C%2Fb%3E%3C%2Fp%3E%3C%2Fsection%3E]} e5

**Sécurité** : le HTML venant d'un fichier est toujours reconstruit à partir d'une liste blanche (`src/richtext.js`,
`sanitizeRich`) : pas de script, d'image, de lien ni de gestionnaire d'évènement ; styles limités (couleur, surlignage,
police, taille, graisse, italique, soulignement, alignement, retrait, interligne).

**Outils du bandeau** : texte avant / après le coup affiché ; style (paragraphe, titres 1 à 3) ; police ; taille ; gras,
italique, souligné, barré ; couleur du texte ; surlignage ; alignement (4) ; retrait ; listes à puces / numérotées ;
espacement (4 niveaux) ; 1 ou 2 colonnes ; tableaux (insertion, lignes et colonnes, Tab pour passer de cellule en cellule) ;
symboles (NAG du coup : jugement et évaluation ; symboles à insérer dans le texte) ; annuler / rétablir ; effacer la mise en forme.

**Code** : `src/richtext.js` (format et nettoyage), `src/texteditor.js` (bandeau et blocs), `src/app.js`
(section « TEXTE ENRICHI »), `src/pgn.js` (lecture de la balise).

**Limites connues / suite** :
- le cadre de droite n'a été que légèrement élargi (`--rfw`) : la vraie réorganisation (≈ moitié de l'écran) reste à faire ;
- pas encore d'images, de liens ni de numérotation de pages ; les tableaux n'ont pas de fusion de cellules à l'édition ;
- le texte est un bloc par coup (pas de plusieurs blocs successifs au même endroit) ;
- tout est éditable au clic ; un mode « lecture seule » existe déjà (bouton Lecteur) mais le lecteur autonome reste à faire.

## Étape 3 — réorganisation de l'écran (ordinateur)

**Disposition** (grande fenêtre en paysage, `desktopQuery` dans `app.js`, bloc « XPGN STUDIO » en fin de `style.css`) :
- gauche : titre, boutons « i » (guide, `src/info.js`) et réglages ; panneau d'édition (dossier de fichier, dossier TdB, champs PGN et FEN,
  position de départ, échiquier vide, figurines en 2 colonnes) ; choix du camp ; évaluation ;
- centre : panneau d'annotations toujours ouvert (un clic dans le panneau arme le tracé), échiquier, navigation ;
- droite : moitié de l'écran, bandeau de texte en trois zones puis document.

**Bandeau de texte** (`texteditor.js`) : style / police / taille / tableau / image ; gras, italique, souligné, barré, couleur, surlignage, exposant, indice ;
alignement, retrait, listes, espacement, colonnes ; texte avant / après le coup, **liaison** (bloc collé ou détaché : `data-inline="1"`) ;
symboles ; **damier +** (diagramme) ; œil (aperçu = ancien « Lecteur ») ; page (A4 / plein champ) ; disquette (PGN, diagramme) ; annuler / rétablir / effacer.

**Images** : `richtext.js` n'accepte que des `<img src="data:image/(png|jpeg|webp|gif);base64,…">` (jamais d'adresse extérieure, jamais de SVG).
`texteditor.js` (`imageFileToData`) réduit une image à 900 px et la refuse au-delà de ≈ 600 000 caractères. Le diagramme de la position affichée
vient de `diagram-ui.js` (`toDataUrl`).

**Limites connues / suite** : pagination A4 indicative (un trait tous les 1123 px, pas de coupure réelle) ; colonnes encore par bloc ;
pas de saut de section ; le diagramme indépendant (second éditeur) est annoncé dans le menu mais pas encore actif.

## Étape 4 — xpgn5 (maquette révisée)

- Colonne de gauche étroite (icônes `public/images/folder-open.svg`, `flag-start.svg`, `board-empty.svg`), « ? » pour l'aide, indice et solution dans la navigation,
  pendule et ZZ supprimés : **disques blanc / noir** à droite de l'échiquier (`#disc-white`, `#disc-black`), cerclage bleu = trait, clic = comme l'ancienne pendule.
- Panneau d'annotations : ouvert par défaut, **chevron** (`.marks-fold`) ; replié = seule la palette de couleurs reste et le tracé est désarmé.
- Bandeau de texte : exposant / indice, image et tableau en bout de ligne, cavalier noir, `public/images/create-position.svg`, annuler / rétablir / effacer au centre,
  page / œil / disquette à droite. Aperçu : flèche de retour (`#preview-back`).
- **Sections** : un bloc portant `data-break="1"` ouvre une section, `data-cols` = ses colonnes ; le début du document suit l'en-tête PGN `[XCols "2"]`
  (`applySections()` regroupe la liste dans des `<div class="xsection">`).
- **Images** : SVG accepté (`data:image/svg+xml;base64`, nettoyé : ni script ni évènement) ; barre de taille au clic (`.xt-imgbar`) ; diagramme en PNG ou SVG.
- **Page A4** : `paginate()` (app.js) repousse tout atome qui franchirait le bas de la zone de texte ; marges virtuelles dessinées en fond.
- **Export** : Word (`src/docx.js`, sans dépendance, lit les styles calculés ; sections et colonnes conservées ; images en PNG) ; PDF par l'impression du navigateur.

À faire : diagramme indépendant (second éditeur), pagination fine des sections à 2 colonnes (traitées comme un seul bloc), zoom de la page A4 sur petit écran.

## Étape 5 — xpgn6 (export, en-tête/pied de page, figurines, éditeur)

- **PDF** : surlignages des variantes conservés (`print-color-adjust`), figurines réduites (1,2 em), en-tête et pied de page (`src/headerfooter.js` : 3 zones, champs `{page}` `{pages}` `{titre}` `{date}` ; boîtes de marge CSS, Chrome/Edge).
- **Word** : même en-tête / pied de page (champs PAGE et NUMPAGES), légendes de diagrammes sans surlignage hérité, figurines en police **XPgn Figurines** embarquée dans le .docx (texte modifiable sous Word).
- **Police de figurines** : `tools/build-figurine-font.py` construit `public/fonts/XPgnFigurines.ttf` à partir de `public/pieces/alpha/*.svg` (pour changer de dessin : remplacer les SVG puis relancer le script).
- **Éditeur** : tailles 8-9-10-13-15 ajoutées ; exposant/indice = police réduite de 2 tailles ; police / taille / style en cours cochés dans les menus ; taille manuelle (px) des images à la place de XL ; police « Figurines » + symboles ♔…♟ ; bouton ¶ (zone de texte d'introduction avant les coups) ; annuler / rétablir réécrits (instantanés du texte de tous les coups + colonnes, Ctrl+Z / Ctrl+Y).

À faire : taille / alignement / retrait des coups et variantes (sélection) ; plusieurs zones de texte au même endroit ; écran « plein champ » = lecteur, « A4 » = export ; vérifier l'écart de colonnes PDF / Word.

## Étape 6 — V2

- **Police de figurines Alpha2 en couleur** (`XPgn Figurines`) : clavier R D T F C P (blancs) / r d t f c p (noirs), glyphes COLR/CPAL tirés des SVG (`tools/build-figurine-font.py`) ; utilisée dans l'éditeur (menu Police, symboles), les en-têtes/pieds de page et l'export Word (police embarquée).
- **En-tête / pied de page dans l'éditeur** : mode « A4 », clic dans la marge, 3 zones indépendantes, texte enrichi, champs `{page} {pages} {titre} {date}` ; enregistrés dans le PGN (`[XHeader]`, `[XFooter]`) ; Word = vrais en-tête/pied de page ; PDF = boîtes de marge (style du premier texte de chaque zone, figurines en images).
- **Zones de texte indépendantes** (bouton « T ») : plusieurs par coup, y compris avant le premier coup (`[%xzone]`).
- **Menu « Coups »** : taille des coups / variantes / figurines, retrait des variantes, justification — pour tout le document (`[XMoves]`).
- **Mode A4** sans boutons de variantes ; boutons « remonter » et « supprimer » masqués dans l'aperçu (œil).
- **Enregistrement** : fenêtre « Enregistrer sous » (Chrome / Edge) pour XPgn et Word ; PDF : nom choisi puis fenêtre d'impression.
- Annuler / rétablir couvre aussi les zones de texte.

### Police de figurines sous Windows / Word
- `public/fonts/XPgnFigurines.ttf` : version couleur (Alpha2). `public/fonts/XPgnFigurines-Mono.ttf` : même nom de famille, contour seul, plus compatible. N'installer qu'UNE des deux.
- Installation Windows : clic droit sur le fichier → « Installer pour tous les utilisateurs », puis fermer complètement Word et le rouvrir.
- Export Word : au choix police embarquée (texte modifiable) ou images PNG ; le choix est mémorisé.

### Étape 7
- Word : interligne identique à l'écran / PDF (conversion de `line-height`), justification et réglages des coups par section, figurines un peu plus grandes, marge élargie dans la police.
- Repère de saut de section en mode page (étiquette dans la marge + trait pointillé, non imprimé).
- Diagrammes insérés : qualité au choix (PNG 520 / 1040 / 2080 px ou SVG) ; l'export Word garde la définition d'origine.
- Menu « Coups » : portée « tout le document » ou « section du coup affiché » (réglage porté par le saut de section, `data-mstyle`).

### Étape 8
- Surlignage des variantes porté par des `.var-run` (coups seulement) : les diagrammes et commentaires d'une variante en retrait ne sont plus colorés.
- PDF : les images (diagrammes) sont redessinées en haute définition avant l'impression.
- Word : espacement extérieur des blocs de texte (marge + marge intérieure), diagrammes en interligne simple, interligne des coups calé sur l'écran ; police du mode page fixée à 16 px (identique au PDF et au Word).

### Étape 9
- Word : colonnes équilibrées (fin de section continue après la dernière section à 2 colonnes), interligne mesuré sur l'écran pour les coups et les paragraphes.
- Diagrammes insérés : options « trait » (disque blanc ou noir à droite de l'échiquier, `turn` dans `buildDiagram`) et « légende au-dessus / au-dessous » (paragraphes centrés).
