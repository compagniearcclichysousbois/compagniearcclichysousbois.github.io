# Site de la 1ère Compagnie d'Arc de Clichy-sous-Bois

Site statique généré à partir de fichiers Markdown et JSON. Il faut Node.js pour le site, et Python 3 pour le contrôle
des images (bloquant) et le floutage.

Depuis le 2026-11-30, le **Mac est la machine maître** (registre des accords, noms protégés, photos, floutage, `docs/`,
publication) ; le PC est gelé et ne sert plus que d'archive. Procédure : [SYNC-PC-MAC.md](SYNC-PC-MAC.md).
Sur le Mac, la commande Python est `python3`.

```
node tools/build.js                 # aperçu (les [À COMPLÉTER] sont visibles), écrit dans docs/
node tools/build.js --production    # version publiable : échoue s'il reste une information bloquante
node tools/test-build-production.js # test d'intégration du build de production (copie isolée, sans catégorie B)
PORT=8081 node tools/serve.js       # aperçu local sur http://127.0.0.1:8081/ (dossier docs/ uniquement ; 8080 par défaut, occupé sur le Mac)
python tools/serveur-local.py       # aperçu local sur http://127.0.0.1:8000/ avec les types de GitHub Pages (image/webp…) ; ne pas utiliser « python -m http.server »
python tools/verifier-images.py     # contrôle des images AVANT CHAQUE COMMIT (aussi lancé, en mode --site, par le build)
python tools/verifier-videos.py                  # contrôle des vidéos AVANT CHAQUE COMMIT (aussi lancé, en mode --site, par le build)
python tools/verifier-videos.py --inventaire FICHIER   # inventaire d'une vidéo en lecture seule (durée, audio, métadonnées)
python tools/flouter-photos.py detecter|designer|generer --liste work/listes/xxx.json   # floutage par désignation (voir le guide)
node tools/audit.js                 # audit Playwright (desktop / tablette / mobile) : BLOQUANT si le blason manque ou si la visionneuse photo échoue ; nécessite tools/node_modules et Chrome (sinon Edge ; AUDIT_NAVIGATEUR=chrome|edge pour forcer)
node tools/ancien-site-recuperer.js                      # relevé en lecture seule des images de l'ancien site public
python tools/ancien-site-photos.py registre|associer|traiter|rapport   # photos reprises de l'ancien site (sans flou)
python tools/ancien-site-photos.py traiter --refs AAAA/album/NN … [--essai]   # traitement limité à ces photos ; --essai : à blanc
node tools/photos-validees.js [--verifier]   # choix du responsable (data/photos-validees-responsable.json) -> docs/assets/photos/.gitignore
```

## Photos : deux circuits

- Les **originaux ne sont jamais dans le projet** : ils sont rangés dans l'archive des originaux (hors projet),
  avec leurs sommes de contrôle. Les fichiers téléchargés de l'ancien site y sont aussi rangés (ils peuvent
  contenir des métadonnées).
  Les scripts qui lisent cette archive (`tools/photos-triees.py`, `tools/ancien-site-photos.py`, `tools/ancien-site-recuperer.js`, et le contrôle des originaux de `tools/verifier-images.py` / `tools/verifier-videos.py`) prennent son dossier dans la variable d'environnement `ARCHIVE_ORIGINAUX`, **sans valeur par défaut** : aucun chemin local n'est écrit dans le dépôt. Exemple (Terminal du Mac) : `export ARCHIVE_ORIGINAUX='<dossier de l'\''archive>'`. Sans cette variable, les scripts de traitement s'arrêtent et les contrôles utilisent les empreintes déjà connues (cache local de `work/`). Les noms des sous-dossiers de l'archive (sources des photos triées, copies locales de l'ancien site) ne sont pas non plus écrits dans le dépôt : ils sont dans le fichier privé `data/local/sources-archive.json` (ignoré par Git, sauvegardé avec la catégorie B), et `tools/preparer-depot.js` refuse tout nom de dossier de l'archive dans un fichier commité (rapport `noms_dossiers_archive`, seul `CieArcCsB-ancien-site` est admis).
- **Circuit 1 : photos reprises de l'ancien site public** (www.1erecompagniedarcdeclichysousbois.fr). Elles avaient
  été mises en ligne par la Compagnie avec le consentement des personnes : **pas de flou** (décision du 2026-11-29).
  On reprend la version publiée sur l'ancien site, sans aucune métadonnée, en WebP aux noms neutres. Chaque photo est
  inscrite dans le **registre de provenance** `data/provenance-photos.json` (page, image, album, date de
  récupération, empreintes), produit par `tools/ancien-site-photos.py`. Un album de plus de 5 ans contenant
  probablement des mineurs n'est pas publié sans accord.
- **Circuit 2 : toute autre photo** (nouvelles photos, archives jamais mises en ligne, photos en attente, photos
  d'autres clubs). **Tout visage est flouté par défaut** ; seuls restent nets les visages qu'un responsable
  désigne un par un : enfants et adultes de la Compagnie dont l'autorisation est signée (feuille des parents pour un
  mineur), consignée dans le registre privé `work/consentements.json` (jamais versionné : le build échoue s'il est
  suivi par Git) ; les personnes d'autres clubs restent toujours floutées. Les
  désignations sont gardées dans `work/visages/`. Les copies validées sont enregistrées dans `tools/images-validees.txt`.
- Les deux circuits publient dans `docs/assets/photos/AAAA/nom/`. Une photo citée dans un album mais absente des deux
  listes n'est simplement pas publiée (le build l'indique).
- Légendes : un mineur n'est cité que par son prénom et l'initiale de son nom, sans information qui l'identifie
  (école, adresse, date de naissance) ; texte alternatif descriptif, sans nom.
- Le build (et le contrôle avant commit) échoue si une image du site n'est ni dans la liste validée ni dans le
  registre de provenance, a changé depuis, correspond à un original, se trouve hors du projet (lien), ou contient
  des métadonnées (EXIF, GPS, miniature intégrée, XMP, IPTC, ICC).

Pour ajouter un contenu : voir **[AJOUTER_UN_RESULTAT.md](AJOUTER_UN_RESULTAT.md)**.

## Arborescence

| Dossier | Contenu | Versionné |
|---|---|---|
| `data/club.json`, `data/horaires.json`, `data/disciplines.json`, `data/tarifs.json` | Informations de la Compagnie (tarifs : `data/tarifs.json`, source unique), modifiables en un seul endroit | oui |
| `data/resultats/AAAA/` | Un fichier par compétition | oui |
| `data/albums/AAAA/`, `data/actualites/AAAA/` | Albums photo et articles | oui |
| `data/evenements/AAAA/`, `data/evenements/annuels/` | Agenda | oui |
| `data/pages/` | Pages permanentes rédigées en Markdown | oui |
| `docs/assets/photos/AAAA/nom/` | Photos **floutées et validées**, seules photos publiées (conservées par le build) | oui |
| `tools/images-validees.txt` | Liste des images floutées validées et graphismes (empreinte, chemin, catégorie) | oui |
| `data/provenance-photos.json` | Registre de provenance des photos reprises de l'ancien site (sans flou) | oui |
| `photos/`, `photos-en-attente/`, tout dossier d'originaux | Interdits dans le projet (bloqués par `.gitignore` et par le contrôle) | **non** |
| `src/assets/` | CSS, JavaScript, logo | oui |
| `tools/` | Génération, aperçu, audit, floutage, contrôle des images | oui (sauf `legacy/`, `node_modules/`) |
| `docs/` | Site généré (servi par GitHub Pages depuis `/docs`) ; commité seulement sur la machine maître après régénération complète (SYNC-PC-MAC.md §7) | oui |
| `work/visages/` | Désignations des visages (flou / net), une fiche JSON par photo | **non** |
| `data/local/`, `references/`, `work/`, `.playwright-profile/` | Fichiers de travail locaux (copies floutées, planches de contrôle) | **non** |

## Contrôles automatiques du build

Champs obligatoires, format des dates, rangement par année, disciplines et niveaux connus, photos validées
(contrôle bloquant `tools/verifier-images.py --site`), albums liés, prénom + initiale pour les catégories U11 à U18, noms protégés (liste locale `data/local/noms-proteges.txt`),
absence de téléphone / mot de passe / e-mail autre que celui de la Compagnie, liens internes, images et ancres, aucun lien ni image vers un fichier extérieur au site (chemin absolu, `file:`, `..`, lien symbolique), petites images jamais en couverture ni en bandeau. En `--production` : aucun marqueur [À COMPLÉTER] ou [À CONFIRMER] dans les pages, sélections photo validées (`selection_validee: true`).

### Build de production sans risque pour docs/

`node tools/build.js --production` génère et contrôle le site dans un dossier temporaire, hors du projet, par un
processus enfant (`tools/lib/production.js`). `docs/` n'est remplacé qu'après un succès complet, et seulement si la
sortie contient les fichiers attendus (accueil, 404, mentions légales, `sitemap.xml`, `robots.txt`, CSS, JS, blason,
au moins 10 pages). `docs/assets/photos/` et `docs/assets/videos/` sont conservés. Un échec, un plantage, un Ctrl+C ou un
SIGTERM laisse `docs/` intact et supprime le dossier temporaire. Après un arrêt brutal (kill -9), le dossier abandonné
est supprimé au lancement suivant. L'aperçu (sans `--production`) écrit toujours directement dans `docs/`.

`node tools/test-build-production.js` le vérifie sur une copie isolée des fichiers suivis par Git (aucun fichier de la
catégorie B, registres remplacés par des registres fictifs) : (a) un échec ne modifie pas `docs/`, (b) un succès avec
des données fictives complètes remplace `docs/` et produit `sitemap.xml`, (c) le dossier temporaire est supprimé après
un plantage, un Ctrl+C, un SIGTERM ou un kill -9, (d) `docs/` n'est jamais remplacé par un dossier vide ou incomplet.
Le projet n'est jamais modifié. À lancer après toute modification de `tools/build.js` ou `tools/lib/production.js`.

L'adresse e-mail publique est lue dans `data/club.json` (`email_contact`) ou dans la variable d'environnement `CONTACT_EMAIL`.
