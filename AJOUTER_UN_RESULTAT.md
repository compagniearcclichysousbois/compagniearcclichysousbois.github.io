# Ajouter un résultat, un album ou un événement

Ce guide s'adresse à une personne qui n'est pas informaticienne. Il suffit de savoir copier un fichier, le renommer et modifier du texte dans le Bloc-notes.

> **Règle d'or pour les jeunes (catégories U11, U13, U15, U18)** : on écrit **le prénom et l'initiale du nom**, jamais le nom complet. Exemple : `Alexis S.` et non le nom de famille entier. Le site refuse de se générer si cette règle n'est pas respectée.
>
> Exception unique (décision du responsable du 2026-12-06) : dans `data/resultats/2026/2026-12-05-esbly.md`, quatre enfants U11 sont cités par leur prénom seul (initiale inconnue, feuille d'autorisation parentale signée). Le build n'admet cette exception que pour ce fichier et les quatre prénoms de `PRENOM_SEUL` (`tools/build.js`).
>
> **Photos : deux circuits.**
> - **Photos reprises de l'ancien site public** (www.1erecompagniedarcdeclichysousbois.fr) : publiées autrefois par la Compagnie avec le consentement des personnes, elles ne sont **pas floutées**. Elles sont reprises telles que l'ancien site les montrait, sans métadonnées, et enregistrées dans le registre de provenance `data/provenance-photos.json` (section 5 bis).
> - **Toute autre photo** (nouvelles photos, archives jamais mises en ligne, photos en attente, photos d'autres clubs) : tout visage est flouté par défaut ; seuls restent nets les visages désignés de personnes de la Compagnie dont l'autorisation est signée (registre privé work/consentements.json), jamais une personne d'un autre club ; rien n'est publié sans validation (section 5).
>
> Dans les deux cas, les originaux ne sont **jamais** mis dans le dossier du site, et les légendes ne citent un mineur que par son prénom et l'initiale de son nom.

---

## 1. Ajouter un résultat de compétition

Sans photos, la fiche de résultat suffit : elle apparaît dans /competitions/ et sur la page de sa saison. Ne créez pas d'actualité (voir section 2).

### Étape 1 — Créer le fichier

1. Ouvrez le dossier `data/resultats/`, puis le dossier de l'année (par exemple `2026`). S'il n'existe pas, créez-le.
2. Copiez un résultat existant et renommez la copie sous la forme :

   `AAAA-MM-JJ-nom-court.md` → par exemple `2026-05-30-tae-aulnay.md`

   - la date est celle du **premier jour** de la compétition ;
   - le nom court est en **minuscules, sans accents ni espaces** (des tirets à la place).

### Étape 2 — Remplir l'en-tête

Ouvrez le fichier avec le Bloc-notes. Le haut du fichier, entre les deux lignes `---`, s'appelle l'en-tête :

```
---
type: resultat
titre: "Championnat départemental TAE International 2026"
date: 2026-05-30
discipline: tae
niveau: departemental
lieu: "Pantin"
organisateur: "Compagnie d'Arc d'Aulnay-sous-Bois"
lien_resultats: "https://www.ianseo.net/..."
album: 2026/tae-aulnay
podiums:
  - archer: "Alexis S."
    categorie: U18H
    arme: Arc classique
    place: 1
    titre: Champion départemental
  - archer: "Prénom NOM"
    categorie: S3H
    arme: Arc à poulies
    place: 1
---
Texte libre (facultatif) : quelques phrases sur la compétition.
```

| Champ | Obligatoire | Ce qu'il faut écrire |
|---|---|---|
| `titre` | oui | Le nom de la compétition, entre guillemets |
| `date` | oui | `AAAA-MM-JJ` (ex. `2026-05-30`). Si le jour est inconnu : `2026-05` ou `2026` (le site le signalera comme « à compléter ») |
| `discipline` | oui | `salle`, `tae`, `beursault` ou `medieval` |
| `niveau` | oui | `departemental`, `regional`, `national` ou `concours` |
| `lieu`, `organisateur` | non | En clair, entre guillemets |
| `lien_resultats` | non | Lien vers le classement complet (ianseo, etc.) |
| `album` | non | Si un album photo existe : `année/nom-court` de l'album |
| `podiums` | non | Un bloc par archer (voir ci-dessous) |

Pour chaque archer, dans `podiums:` :

- la ligne commence par **deux espaces, un tiret et un espace** : `  - archer: "Prénom N."`
- les lignes suivantes commencent par **quatre espaces** : `    categorie: U15F`
- `place` est un nombre (`1`, `2`, `3`, `7`…) ;
- `titre`, `arme`, `distance`, `score`, `note` sont facultatifs.

La saison (par exemple 2025-2026) est calculée toute seule à partir de la date : de septembre à août.

### Étape 3 — Vérifier

Ouvrez un terminal dans le dossier du site et tapez :

```
node tools/build.js
```

- **✓ Validation réussie** : tout va bien.
- **✗ erreur(s)** : le message dit quel fichier et quelle ligne corriger (date mal écrite, champ manquant, nom complet d'un mineur…). Corrigez puis relancez.

Pour voir le résultat dans le navigateur : `python tools/serveur-local.py`, puis ouvrez <http://127.0.0.1:8000/> (ou `node tools/serve.js`, sur <http://127.0.0.1:8080/>). Fermez l'aperçu (Ctrl + C) avant de relancer le build.

---

## 2. Ajouter un album photo ou une actualité

1. Préparez les photos selon leur origine :
   - photo **présente sur l'ancien site public** : circuit de la section 5 bis (pas de flou) ;
   - **toute autre photo** : floutez-la avec la méthode de la section 5 (les originaux restent hors du dossier du site), puis faites-la valider.
2. Les photos prêtes sont dans `docs/assets/photos/AAAA/nom-court/` et enregistrées soit dans la liste des images validées (`tools/images-validees.txt`, photos floutées), soit dans le registre de provenance (`data/provenance-photos.json`, ancien site). Une photo qui n'est ni dans l'un ni dans l'autre n'est **pas publiée** : le contrôle des images bloque le site et le commit.
3. Créez `data/albums/AAAA/AAAA-MM-JJ-nom-court.md` :

```
---
type: album
titre: "Championnat départemental TAE 2026"
date: 2026-05-30
discipline: tae
description: "Une phrase de résumé (environ 150 caractères) pour Google et les réseaux."
photos:
  - 2026/tae-aulnay/01
  - 2026/tae-aulnay/02
photos_en_attente:
  - 2026/tae-aulnay/03
---
Le récit de la journée, en paragraphes séparés par une ligne vide.

## Un intertitre commence par deux dièses

- une liste commence par un tiret
- **gras** entre deux astérisques doubles
- un lien : [texte du lien](https://adresse.fr)
```

- La première photo de la liste sert d'image de couverture.
- `01` désigne les fichiers `01-480.webp`, `01-960.webp` et `01-1600.webp` (produits par le floutage, ou par `tools/ancien-site-photos.py traiter` pour une photo de l'ancien site).
- `photos_en_attente:` sert seulement de mémo (photos qui attendent un accord) : elles ne sont jamais publiées. **Pour en publier une** après accord : selon son origine, floutez-la et validez-la (section 5) ou traitez-la comme photo de l'ancien site (section 5 bis), puis déplacez sa ligne vers `photos:`.
- Règle du 2026-12-06 (décision du responsable) : une actualité n'existe que si des photos sont fournies, et elle prend alors la forme d'un album (`data/albums/AAAA/`). Sans photos, on ajoute seulement la fiche de résultat (`data/resultats/AAAA/`, section 1). On ne crée plus de fichier dans `data/actualites/`. Les actualités anciennes déjà validées y restent.

---

## 3. Ajouter un événement à l'agenda

Créez `data/evenements/AAAA/AAAA-MM-JJ-nom-court.md` :

```
---
type: evenement
titre: "Forum des associations de Clichy-sous-Bois"
date: AAAA-MM-JJ
heure: "11:00 – 19:00"
lieu: "Clichy-sous-Bois"
---
Une phrase facultative.
```

La date d'un contenu vient toujours de son en-tête (jamais de la saison). Le build avertit si un résultat, un album ou une actualité porte une date future ; seul l'agenda (`data/evenements/`) peut avoir des dates futures.

L'événement apparaît dans « À venir » jusqu'à sa date, puis passe dans « Passés ». Les trois prochains s'affichent sur l'accueil.

Les **rendez-vous annuels** dont la date n'est pas encore connue (comme le Bal des débutants) sont dans `data/evenements/annuels/` : remplissez `prochaine_date: AAAA-MM-JJ` dès qu'elle est confirmée.

---

## 4. Modifier les informations de la Compagnie

Tout se change **à un seul endroit** :

| Quoi | Fichier |
|---|---|
| Horaires d'entraînement et rendez-vous au local (15 min avant ; le site vérifie le calcul) | `data/horaires.json` |
| E-mail, adresses, slogan, inscription (âge, tenue, documents), déroulement d'une séance, mentions légales (dont le délai de retrait d'une photo ; le responsable de la publication n'est jamais déduit du bureau) | `data/club.json` |
| Bureau (capitaine, président…) : **source unique** de la page La Compagnie, des données structurées et du pied de page | `data/club.json`, liste `bureau` : `titre` accordé (Présidente, Trésorier…), `civilite`, `nom`, `confirme` — nom et fonction seulement, jamais de téléphone, d'adresse ni d'e-mail personnels. Un membre `confirme: false` n'apparaît que dans l'aperçu ; la version publiée n'affiche que les membres confirmés, et seulement la capitaine tant que moins de deux le sont. N'ajoutez un poste qu'une fois son titulaire confirmé par le bureau. |
| Fondation et histoire de la Compagnie | `data/club.json` : `annee_fondation` (1852 ; l'ancienneté est calculée par le build, n'écrivez jamais de nombre d'années), bloc `histoire` (fondateur, lieu d'origine, siège et jeu d'arc, `reperes` sourcés de la frise) |
| Page « Histoire du tir à l'arc » (histoire générale, distincte de celle de la Compagnie) | `data/pages/pratiquer/histoire-du-tir-a-l-arc.md` (`article: true` et `date:` pour les données structurées Article) |
| Tarifs de la saison (catégories, dates de naissance, détail des parts, totaux, kit, arc de compétition, réduction famille) — **source unique**, montants recopiés tels qu'imprimés | `data/tarifs.json` |
| Textes des disciplines | `data/disciplines.json` |
| Page « Le Bal des débutants » | `data/pages/competitions/bal-des-debutants.md` |
| Séances d'essai gratuites de septembre (offre saisonnière) | `data/club.json`, bloc `essai` : dates dans `seances` (`date`, `debut`, `fin`, `confirmee`) — une séance `confirmee: false` n'est jamais affichée comme un fait (« et le samedi suivant ») ; passez `ouvert_maintenant` à `true` pendant la session, puis à `false` |

Dans les fichiers `.json`, ne modifiez que le texte **entre guillemets**, et gardez les virgules. Une valeur vide (`""`) s'affiche « [À COMPLÉTER] » dans l'aperçu. Un champ `…_confirme(e): false` (ou une mention `[À CONFIRMER : …]` écrite dans un texte) affiche « [À CONFIRMER] » dans l'aperçu : l'information correspondante est **retirée** de la version publiée tant qu'elle n'est pas confirmée.

**Jamais** de mot de passe, de clé secrète, de numéro de téléphone personnel, de date de naissance ni de numéro de licence dans ces fichiers.

---

## 5. Nouvelles photos : flouter les visages (obligatoire avant publication)

Ce circuit concerne **toute photo qui n'était pas sur l'ancien site public** : nouvelles photos, archives jamais mises en ligne, photos en attente, photos d'autres clubs. Pour les photos de l'ancien site, voir la section 5 bis.

Règle :

- **tout visage est flouté par défaut** ;
- un responsable **désigne**, personne par personne, les visages qui restent nets : uniquement des **enfants et adultes de la Compagnie dont l'autorisation est signée** (feuille des parents pour un mineur) ou l'accord recueilli ;
- **les enfants et adultes d'autres clubs restent floutés dans tous les cas** ;
- l'autorisation est notée dans le **registre privé `work/consentements.json`** (prénom, initiale, enfant/adulte, oui/non, date de la feuille, périmètre). Il n'est jamais versionné ni publié ; la feuille scannée reste hors du projet. Tant que le registre n'indique pas que la feuille couvre le site internet (avec sa durée), l'outil refuse toute désignation « net » ;
- légendes : prénom + initiale au plus pour un mineur ; texte alternatif sans aucun nom (contrôlé par le build) ;
- l'outil ne devine ni l'âge, ni le club, ni l'accord de quelqu'un : un visage non désigné reste flouté.

Les **originaux ne vont jamais dans le dossier du site**. Rangez-les dans l'archive des originaux (hors projet) et travaillez sur une **copie** hors du dossier du site (par exemple un sous-dossier `sources/AAAA/nom/` d'un dossier de travail placé à côté de l'archive). Les scripts qui lisent cette archive (`tools/photos-triees.py`, `tools/ancien-site-photos.py`, `tools/ancien-site-recuperer.js`, et le contrôle des originaux de `tools/verifier-images.py` / `tools/verifier-videos.py`) prennent son dossier dans la variable d'environnement `ARCHIVE_ORIGINAUX`, **sans valeur par défaut** : aucun chemin local n'est écrit dans le dépôt. Exemple (PowerShell) : `$env:ARCHIVE_ORIGINAUX = '<dossier de l''archive>'`. Sans cette variable, les scripts de traitement s'arrêtent et les contrôles utilisent les empreintes déjà connues (cache local de `work/`). Le script refuse une source située dans le dossier du site.

1. Une seule fois : installez Python 3, puis tapez `python -m pip install opencv-python-headless pillow`.
2. Créez une liste dans `work/listes/` (copiez une liste existante, par exemple `work/listes/bal-2026.json`) : dossier des copies d'originaux (`source`, hors du site), dossier de sortie dans `work/photos-floutees/…`, dossier `controle` **hors du site** (les fiches montrent des visages non floutés), préfixe neutre (`nom-AAAA`), et la liste des fichiers.
3. **Détecter et numéroter** : `python tools/flouter-photos.py detecter --liste work/listes/nom-AAAA.json`
   Pour chaque photo : une fiche (cadres rouges numérotés 1, 2, 3… de gauche à droite, et les visages agrandis en dessous) et un `index.html` dans le dossier `controle`. Les numéros et positions sont enregistrés dans `work/visages/AAAA-nom/<photo>.json`, tous à l'état « flou ».
4. **Désigner** les visages nets, photo par photo, sous la forme :
   `python tools/flouter-photos.py designer --liste work/listes/nom-AAAA.json "nom-AAAA-03 : nets 2 et 5 ; nom-AAAA-07 : aucun net"`
   Un visage non cité reste flouté. Un cadre qui n'est pas un visage (cible, objet) peut être signalé par « faux » : `nom-AAAA-04 : aucun net faux 3` ; il n'est alors pas flouté. Pour changer d'avis, relancez avec une autre réponse : rien n'est perdu (historique dans le fichier JSON).
   - Visage sans cadre (oublié) : ajoutez `"zones": [[x, y, largeur, hauteur]]` à la photo dans la liste, puis relancez `detecter --redetecter` (les numéros peuvent changer : redésignez).
   - Texte identifiant (plaque, nom sur un maillot, dossard, étiquette) : ajoutez `"zones_texte": [[x, y, largeur, hauteur, "motif"]]` ; ces zones sont **toujours** floutées.
5. **Générer** : `python tools/flouter-photos.py generer --liste work/listes/nom-AAAA.json`
   Flou fort sur tous les visages sauf les nets désignés, WebP 480 / 960 / 1600 px, **aucune métadonnée** (EXIF, GPS, miniature, XMP), noms neutres (`nom-AAAA-01-960.webp`). Planches avant/après dans le dossier `controle`.
6. **Valider** après relecture des planches : copiez les `.webp` dans `docs/assets/photos/AAAA/nom/`, puis enregistrez-les :
   `python tools/verifier-images.py --valider docs/assets/photos/AAAA/nom/*.webp`
   (refuse un original, un fichier qui ne sort pas du floutage, ou un fichier avec métadonnées).
7. Une photo douteuse (enfant reconnaissable malgré le flou, nom lisible, dossard) **n'est pas validée**.

Avant chaque commit : `python tools/verifier-images.py` (le build lance aussi ce contrôle et échoue en cas de problème). Le dossier `work/` n'est jamais envoyé sur GitHub.

---

## 5 bis. Photos reprises de l'ancien site public (sans flou)

Les photos qui étaient publiées sur l'ancien site (www.1erecompagniedarcdeclichysousbois.fr) y avaient été mises par la Compagnie avec le consentement des personnes : elles ne sont **pas floutées**. Cette exception ne vaut **que** pour elles.

1. **Relevé** (lecture seule, aucune connexion) : `node tools/ancien-site-recuperer.js`
   Parcourt les pages publiques de l'ancien site, note pour chaque image l'adresse de la page et celle de l'image, et télécharge les fichiers **hors du dossier du site**, dans l'archive des originaux (hors projet) : sous-dossier `CieArcCsB-ancien-site/AAAA-MM-JJ/` du dossier donné par la variable `ARCHIVE_ORIGINAUX` (ou dossier donné par `ANCIEN_SITE_BRUTS`).
2. **Registre de provenance** : `python tools/ancien-site-photos.py registre`
   Écrit `data/provenance-photos.json` : page, image, album, date de récupération, empreintes. Ne jamais le modifier à la main.
3. **Correspondance** : `python tools/ancien-site-photos.py associer`
   Compare chaque photo citée dans les albums (`data/albums/`) aux images de l'ancien site (empreinte perceptuelle) et **signale celles qui n'y figurent pas** : elles restent dans le circuit de la section 5.
4. **Traitement** : `python tools/ancien-site-photos.py traiter`
   Pour les photos des listes `photos:` (la **sélection**) retrouvées sur l'ancien site : version publiée sur l'ancien site, **aucune métadonnée** (EXIF, GPS, miniature, XMP, ICC), WebP 480 / 960 / 1600 px, noms neutres (`01-960.webp`), dans `docs/assets/photos/AAAA/nom/`. Les fichiers produits sont inscrits dans le registre. Les photos de `photos_en_attente:` (accord requis) et de `photos_hors_selection:` ne sont pas traitées ; une photo sortie de la sélection est retirée du site.
   **Sélection** : 10 à 15 photos par album au plus, validées par un responsable. Tant que l'album porte `selection_validee: false`, la version publiée (`--production`) est refusée ; passez-le à `true` après validation.
5. **Ancienneté** : `python tools/ancien-site-photos.py rapport` liste les albums de l'ancien site par année. Un album de **plus de 5 ans** qui contient probablement des mineurs n'est **pas publié sans accord** d'un responsable.

Le contrôle des images (`python tools/verifier-images.py`, lancé aussi par le build) accepte une photo non floutée **uniquement** si son chemin et son empreinte figurent dans le registre de provenance. Il bloque toujours les originaux, les fichiers avec métadonnées et les fichiers situés hors du projet.

---

Dans l'album, chaque photo (quel que soit son circuit) peut recevoir un texte alternatif **descriptif, sans nom de personne** :

```
legendes:
  - photo: AAAA/nom-court/nom-AAAA-01
    alt: "Jeune archer en pleine allonge face aux cibles"
```

---

## 5 ter. Vidéo (jamais la vidéo entière sans accord écrit)

Aucune vidéo YouTube, Facebook ou autre n'est intégrée (pas de cookies tiers) : une vidéo est un fichier du site, lu par la balise `<video>` (contrôles, aucune lecture automatique, `preload="metadata"`).

1. **Inventaire** (lecture seule, rien n'est écrit) : `python tools/verifier-videos.py --inventaire CHEMIN\VERS\video.mp4` donne la durée, le poids, la résolution, le codec, la présence d'une piste audio et les métadonnées (date, GPS, appareil, logiciel). L'original reste dans l'archive des originaux (hors projet), jamais dans le projet.
2. **Décision du bureau**, par écrit : ne pas publier ; un **extrait** de 10 à 30 s sans visage reconnaissable ni son d'origine ; ou la vidéo entière avec l'**accord écrit de toutes les personnes identifiables**.
3. **Extrait** (ffmpeg requis : `winget install Gyan.FFmpeg`) : MP4 H.264, 720p au maximum, moins de 20 Mo, sans piste audio, sans aucune métadonnée, et une image d'aperçu sans visage reconnaissable, floutée et validée comme une photo (section 5). Il est montré au bureau **avant** tout ajout au projet.
4. **Validation** (après accord écrit seulement) : copier l'extrait dans `docs/assets/videos/AAAA/nom-court/`, puis
   `python tools/verifier-videos.py --valider --categorie extrait-sans-visage docs/assets/videos/AAAA/nom-court/fichier.mp4`
   (catégorie `accord-ecrit` pour une vidéo entière avec accord de toutes les personnes identifiables). Le fichier est inscrit dans `tools/videos-validees.txt`.
5. **Album** :

```
videos:
  - fichier: AAAA/nom-court/fichier.mp4
    apercu: AAAA/nom-court/nom-AAAA-NN
    legende: "Légende affichée sous la vidéo"
    description: "Ce que montre la vidéo (alternative textuelle), sans nom de personne"
    parole: false
```

Si une parole est audible (`parole: true`), ajouter `sous_titres: AAAA/nom-court/fichier.vtt` (WebVTT) : sans sous-titres, la version publiée est refusée.

Le build lance `python tools/verifier-videos.py --site` : toute vidéo absente de la liste validée, modifiée, trop lourde (20 Mo), au-delà de 720p, avec son d'origine (extrait), avec métadonnées, ou identique à un original archivé **bloque** le site. Avant chaque commit : `python tools/verifier-videos.py`.

---

## 6. Avant de publier

```
node tools/build.js --production
```

Cette commande refuse de générer le site tant qu'il reste une information **bloquante** (tarifs, mentions légales…). Les informations non bloquantes sont simplement masquées.
