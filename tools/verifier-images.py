#!/usr/bin/env python3
"""
Contrôle des images avant commit : à relancer AVANT CHAQUE COMMIT (aucune dépendance, Python 3 suffit).

  python tools/verifier-images.py                  # images du prochain commit (fichiers indexés) ;
                                                   # hors dépôt Git : simulation de tout ce qui serait versionné
  python tools/verifier-images.py --tout           # toutes les images versionnées ou versionnables
  python tools/verifier-images.py --site           # toutes les images de docs/ et src/ (lancé et BLOQUANT dans tools/build.js)
  python tools/verifier-images.py --valider FICHIER...           # enregistre des photos floutées APRÈS accord
  python tools/verifier-images.py --valider --graphisme FICHIER... # idem pour un logo / une illustration sans personne
  python tools/verifier-images.py --valider --triee FICHIER...     # photo TRIÉE PAR LE RESPONSABLE (sans flou), album autorisé seulement
  python tools/verifier-images.py --installer-hook # installe le contrôle comme hook pre-commit (dépôt Git requis)

Une image n'est acceptée que si elle relève de l'un des DEUX circuits :
  A. photo floutée validée (ou graphisme) : son empreinte SHA-256 et son chemin figurent dans tools/images-validees.txt
     (uniquement après validation album par album) ;
     variante « photo-triee » (décision du 2026-11-30) : photo triée par le responsable lui-même, publiée SANS flou,
     acceptée UNIQUEMENT dans un dossier validé par le responsable (data/photos-validees-responsable.json, décision
     du 2026-12-07), produite par tools/photos-triees.py ; partout ailleurs une photo « photo-triee » est bloquée ;
  B. photo reprise de l'ancien site public (dérogation du 2026-11-29, sans flou) : son chemin et son empreinte figurent
     dans data/provenance-photos.json (champ « publie »), rattachés à une image de https://www.1erecompagniedarcdeclichysousbois.fr/
     (registre produit par tools/ancien-site-photos.py, jamais à la main) ;
  C. image historique sous licence libre (décision du 2026-12-01) : uniquement sous src/assets/img/histoire/ (et sa copie
     docs/assets/img/histoire/), enregistrée dans data/credits-images.json avec la même empreinte SHA-256, un auteur,
     une source https et une licence acceptée (domaine public marqué, CC0, CC BY, CC BY-SA) ; toute autre licence
     (NC, ND, droits réservés, inconnue), une image sans crédit ou modifiée depuis l'enregistrement est bloquée ;
et, dans tous les cas :
  1. elle ne correspond à AUCUN original connu (archive et copies de travail hors projet) ;
  2. elle est réellement dans le projet (pas de lien vers un fichier extérieur) ;
  3. les photos sont sous docs/assets/photos/, les graphismes sous src/assets/img/ ou docs/assets/img/ ;
  4. elle ne contient aucune métadonnée : EXIF (dont GPS et miniature intégrée), XMP, IPTC, ICC, commentaires, textes PNG.
Toute autre image bloque : le script s'arrête avec le code 1 et le commit (ou le build) est refusé.

Dossier de l'archive des originaux (hors projet) : variable d'environnement ARCHIVE_ORIGINAUX, sans valeur par défaut.
Sans elle, seules les empreintes déjà en cache (work/cache-empreintes-originaux.json) servent de référence.
Les empreintes des originaux sont mises en cache dans work/cache-empreintes-originaux.json (recalculées si un fichier change).
"""
import argparse, hashlib, json, os, subprocess, sys, tempfile

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MANIFESTE = os.path.join(RACINE, 'tools', 'images-validees.txt')
REGISTRE_ANCIEN_SITE = os.path.join(RACINE, 'data', 'provenance-photos.json')
ORIGINE_ANCIEN_SITE = 'https://www.1erecompagniedarcdeclichysousbois.fr/'
ARCHIVE = os.environ.get('ARCHIVE_ORIGINAUX') or None   # l'archive des originaux (hors projet) ; aucune valeur par défaut
EXT_IMAGES = ('.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.heic', '.heif', '.tif', '.tiff', '.bmp', '.svg', '.ico', '.jxl')
EXT_ACCEPTEES = ('.jpg', '.jpeg', '.png', '.webp')
MARQUES_IMAGES_FTYP = (b'heic', b'heix', b'heim', b'heis', b'hevc', b'hevx', b'mif1', b'msf1', b'avif', b'avis')
DOSSIER_PHOTOS = 'docs/assets/photos/'
DOSSIERS_GRAPHISMES = ('src/assets/img/', 'docs/assets/img/')
# Circuit C : images historiques sous licence libre, registre des crédits (page /credits-images/)
DOSSIERS_LICENCE = ('src/assets/img/histoire/', 'docs/assets/img/histoire/')
REGISTRE_CREDITS = os.path.join(RACINE, 'data', 'credits-images.json')
LICENCES_ACCEPTEES = ('domaine-public', 'cc0', 'cc-by', 'cc-by-sa')   # fixées ici, jamais lues dans le registre
# Dossiers validés par le responsable (décision du 2026-12-07) : source unique data/photos-validees-responsable.json.
# Une photo « photo-triee » (sans flou) n'est acceptée que dans l'un de ces dossiers. Fichier illisible : arrêt.
DECISION_PHOTOS = os.path.join(RACINE, 'data', 'photos-validees-responsable.json')


def dossiers_valides():
    try:
        d = json.load(open(DECISION_PHOTOS, encoding='utf-8'))['dossiers']
    except (OSError, ValueError, KeyError, TypeError) as e:
        sys.exit(f'ARRÊT : data/photos-validees-responsable.json illisible ({e})')
    return tuple(f'{DOSSIER_PHOTOS}{k}/' for k in d)


DOSSIERS_TRIES = dossiers_valides()
# Originaux : l'archive hors projet (copies de travail comprises) ; les anciens emplacements du projet,
# désormais vides, restent surveillés au cas où un original y serait remis.
SOURCES_ORIGINAUX = [d for d in [ARCHIVE] if d] + [os.path.join(RACINE, 'work', 'sources'), os.path.join(RACINE, 'photos-en-attente'),
                     os.path.join(RACINE, 'photos')]
DOSSIER_FLOUTEES = os.path.join(RACINE, 'work', 'photos-floutees')
CACHE = os.path.join(RACINE, 'work', 'cache-empreintes-originaux.json')


def sha256(chemin):
    m = hashlib.sha256()
    with open(chemin, 'rb') as f:
        for bloc in iter(lambda: f.read(1 << 20), b''):
            m.update(bloc)
    return m.hexdigest()


def empreintes_dossiers(dossiers, cache=False):
    """Empreintes de toutes les images des dossiers. Avec cache : réutilise l'empreinte si taille et date sont inchangées."""
    anciennes = {}
    if cache and os.path.exists(CACHE):
        try:
            anciennes = json.load(open(CACHE, encoding='utf-8'))
        except (OSError, ValueError):
            anciennes = {}
    vues, nouvelles = set(), {}
    absents = [d for d in dossiers if not os.path.isdir(d)]
    for d in dossiers:
        if not os.path.isdir(d):
            continue
        for r, _, fs in os.walk(d):
            for f in fs:
                if f.lower().endswith(EXT_IMAGES):
                    p = os.path.join(r, f); st = os.stat(p); cle = f'{st.st_size}:{st.st_mtime_ns}'
                    h = anciennes[p][1] if p in anciennes and anciennes[p][0] == cle else sha256(p)
                    nouvelles[p] = [cle, h]; vues.add(h)
    if cache and (absents or not ARCHIVE):
        # Archive non accessible (variable non définie ou disque absent) : les empreintes déjà connues restent
        # des originaux de référence (contrôle plus strict, jamais plus souple) et le cache n'est pas réduit.
        for p, v in anciennes.items():
            if p not in nouvelles:
                nouvelles[p] = v; vues.add(v[1])
    if cache and os.path.isdir(os.path.dirname(CACHE)):
        json.dump(nouvelles, open(CACHE, 'w', encoding='utf-8'))
    return vues


# ---------------------------------------------------------------- métadonnées
def meta_webp(d):
    if d[:4] != b'RIFF' or d[8:12] != b'WEBP':
        return ['en-tête WebP invalide']
    trouves, i = [], 12
    while i + 8 <= len(d):
        cc, n = d[i:i + 4], int.from_bytes(d[i + 4:i + 8], 'little')
        if cc in (b'EXIF', b'XMP ', b'ICCP'):
            trouves.append(cc.decode().strip())
        if cc == b'VP8X' and n >= 1 and d[i + 8] & 0x2C:   # drapeaux ICC / EXIF / XMP annoncés
            trouves.append('drapeau VP8X (ICC/EXIF/XMP)')
        i += 8 + n + (n & 1)
    return trouves


def meta_jpeg(d):
    if d[:2] != b'\xff\xd8':
        return ['en-tête JPEG invalide']
    trouves, i = [], 2
    while i + 4 <= len(d):
        if d[i] != 0xFF:
            return trouves + ['structure JPEG inattendue']
        m = d[i + 1]
        if m in (0xD9, 0xDA):          # fin d'image ou début des données : plus de segment de métadonnées
            break
        if 0xD0 <= m <= 0xD7 or m == 0x01:
            i += 2; continue
        n = int.from_bytes(d[i + 2:i + 4], 'big')
        seg = d[i + 4:i + 2 + n]
        if m == 0xE1:
            trouves.append('EXIF (GPS / miniature possibles)' if seg.startswith(b'Exif') else 'XMP' if b'adobe' in seg[:40].lower() else 'APP1')
        elif m == 0xE0 and seg.startswith(b'JFXX'):
            trouves.append('miniature JFXX')
        elif m == 0xE0 and seg.startswith(b'JFIF') and len(seg) > 14 and seg[12] and seg[13]:
            trouves.append('miniature JFIF')
        elif m == 0xE2:
            trouves.append('ICC' if seg.startswith(b'ICC_PROFILE') else 'APP2 (FlashPix / MPF : miniatures possibles)')
        elif m == 0xED:
            trouves.append('IPTC / Photoshop')
        elif 0xE3 <= m <= 0xEF:
            trouves.append(f'APP{m - 0xE0}')
        elif m == 0xFE:
            trouves.append('commentaire')
        i += 2 + n
    return trouves


def meta_png(d):
    if d[:8] != b'\x89PNG\r\n\x1a\n':
        return ['en-tête PNG invalide']
    trouves, i = [], 8
    while i + 8 <= len(d):
        n = int.from_bytes(d[i:i + 4], 'big'); t = d[i + 4:i + 8]
        if t in (b'eXIf', b'tEXt', b'iTXt', b'zTXt', b'iCCP', b'tIME'):
            trouves.append(t.decode())
        if t == b'IEND':
            break
        i += 12 + n
    return trouves


def metadonnees(chemin):
    d = open(chemin, 'rb').read()
    ext = os.path.splitext(chemin)[1].lower()
    return meta_webp(d) if ext == '.webp' else meta_jpeg(d) if ext in ('.jpg', '.jpeg') else meta_png(d)


# ---------------------------------------------------------------- manifeste
def lire_manifeste():
    m = {}
    if os.path.exists(MANIFESTE):
        for ligne in open(MANIFESTE, encoding='utf-8'):
            ligne = ligne.strip()
            if ligne and not ligne.startswith('#'):
                h, chemin, cat = ligne.split('  ')
                m[chemin] = (h, cat)
    return m


def lire_registre_ancien_site():
    """{chemin: (sha256, adresse de l'image sur l'ancien site)} pour les photos publiées via le registre de provenance."""
    r = {}
    if not os.path.exists(REGISTRE_ANCIEN_SITE):
        return r
    try:
        reg = json.load(open(REGISTRE_ANCIEN_SITE, encoding='utf-8'))
    except ValueError as e:
        sys.exit(f'Registre de provenance illisible ({REGISTRE_ANCIEN_SITE}) : {e}')
    for e in reg.get('photos', []):
        src = str(e.get('image', ''))
        if not src.startswith(ORIGINE_ANCIEN_SITE) or len(str(e.get('sha256_source', ''))) != 64 or e.get('nature') != 'photo':
            continue   # entrée sans provenance vérifiable : ignorée (la photo sera bloquée)
        for p in e.get('publie', []):
            for chemin, h in p.get('fichiers', {}).items():
                r[chemin] = (h, src)
    return r


def lire_credits():
    """{chemin (src/... et docs/...): entrée} pour les images du registre des crédits (circuit C)."""
    r = {}
    if not os.path.exists(REGISTRE_CREDITS):
        return r
    try:
        reg = json.load(open(REGISTRE_CREDITS, encoding='utf-8'))
    except ValueError as e:
        sys.exit(f'Registre des crédits illisible ({REGISTRE_CREDITS}) : {e}')
    for e in reg.get('images', []):
        f = str(e.get('fichier', '')).strip().lstrip('/')
        if f:
            r['src/' + f] = e
            r['docs/' + f] = e
    return r


def controle_credit(e, h):
    """Erreurs d'une image du circuit C (licence, crédit complet, empreinte)."""
    if e is None:
        return ['IMAGE SANS CRÉDIT : absente de data/credits-images.json (auteur, licence, source, somme de contrôle)']
    err = []
    lic = str(e.get('licence', '')).strip().lower()
    if lic not in LICENCES_ACCEPTEES:
        err.append(f'LICENCE REFUSÉE « {e.get("licence", "")} » (acceptées : {", ".join(LICENCES_ACCEPTEES)})')
    manque = [k for k in ('auteur', 'source', 'licence_nom', 'recupere_le', 'alt', 'legende') if not str(e.get(k, '')).strip()]
    if manque:
        err.append('crédit incomplet dans data/credits-images.json : ' + ', '.join(manque))
    if not str(e.get('source', '')).startswith('https://'):
        err.append('source du crédit absente ou non https')
    if lic.startswith('cc-by') and not str(e.get('licence_url', '')).startswith('https://'):
        err.append('adresse de la licence manquante (licence avec attribution)')
    if str(e.get('sha256', '')).lower() != h:
        err.append('image modifiée depuis son enregistrement (empreinte différente de data/credits-images.json)')
    return err


def ecrire_manifeste(m):
    entete = ('# Images autorisées dans le dépôt (empreinte SHA-256, chemin, catégorie).\n'
              '# Ne jamais éditer à la main : utiliser  python tools/verifier-images.py --valider ...\n'
              '# photo-floutee : copie floutée issue de work/photos-floutees/, validée album par album.\n'
              '# photo-triee : photo triée par le responsable, sans flou (albums autorisés seulement : Bal des débutants 2026).\n'
              '# graphisme : logo ou illustration sans personne.\n')
    with open(MANIFESTE, 'w', encoding='utf-8', newline='\n') as f:
        f.write(entete + ''.join(f'{h}  {c}  {cat}\n' for c, (h, cat) in sorted(m.items())))


# ---------------------------------------------------------------- liste des fichiers
def git(*args, git_dir=None):
    base = ['git'] + ([f'--git-dir={git_dir}', f'--work-tree={RACINE}'] if git_dir else ['-C', RACINE])
    return subprocess.run(base + list(args), capture_output=True, text=True, encoding='utf-8').stdout.splitlines()


def controle_registre_prive():
    """Le registre des autorisations (work/consentements.json) ne doit jamais être suivi ni indexé par Git,
    ni copié dans docs/. Renvoie la liste des erreurs."""
    erreurs = []
    if git('rev-parse', '--is-inside-work-tree') == ['true']:
        suivis = [f for f in git('ls-files', '--cached', '--', ':(glob)**/consentement*') if f]
        if suivis:
            erreurs.append('registre privé des autorisations suivi par Git : ' + ', '.join(suivis)
                           + ' (git rm --cached, puis vérifier le .gitignore)')
        if git('check-ignore', '--no-index', 'work/consentements.json') != ['work/consentements.json']:
            erreurs.append('work/consentements.json n’est pas ignoré par Git (.gitignore)')
    for dossier, _, fichiers in os.walk(os.path.join(RACINE, 'docs')):
        for f in fichiers:
            if 'consentement' in f.lower():
                erreurs.append('registre des autorisations dans le site publié : '
                               + os.path.relpath(os.path.join(dossier, f), RACINE).replace(os.sep, '/'))
    return erreurs


def est_lien(p):
    """Lien symbolique, jonction Windows ou raccourci de dossier : le chemin réel diffère du chemin écrit."""
    if os.path.islink(p) or (hasattr(os.path, 'isjunction') and os.path.isjunction(p)):
        return True
    return os.path.normcase(os.path.realpath(p)) != os.path.normcase(os.path.abspath(p))


# Signatures d'images : un fichier image est contrôlé même s'il porte une extension neutre (.dat, sans extension…)
def est_image(chemin):
    if chemin.lower().endswith(EXT_IMAGES):
        return True
    try:
        with open(chemin, 'rb') as f:
            d = f.read(16)
    except OSError:
        return False
    # « ftyp » : HEIC / AVIF (images) ; les vidéos MP4 / MOV relèvent de tools/verifier-videos.py (lancé aussi par le build)
    return (d.startswith((b'\xff\xd8\xff', b'\x89PNG\r\n\x1a\n', b'GIF87a', b'GIF89a', b'II*\x00', b'MM\x00*'))
            or (d[:4] == b'RIFF' and d[8:12] == b'WEBP') or (d[4:8] == b'ftyp' and d[8:12] in MARQUES_IMAGES_FTYP))


EXT_VIDEOS = ('.mp4', '.m4v', '.mov', '.qt', '.3gp', '.3g2', '.webm', '.mkv', '.avi', '.wmv', '.mpg', '.mpeg', '.ts', '.mts',
              '.m2ts', '.flv', '.ogv', '.vob', '.asf', '.f4v')


def est_video(chemin):
    """Fichier vidéo, même renommé ou sans extension (MP4/MOV/3GP « ftyp » hors images HEIC/AVIF, WebM/MKV, AVI, MPEG)."""
    if chemin.lower().endswith(EXT_VIDEOS):
        return True
    try:
        with open(chemin, 'rb') as f:
            d = f.read(16)
    except OSError:
        return False
    return ((d[4:8] == b'ftyp' and d[8:12] not in MARQUES_IMAGES_FTYP) or d[:4] == b'\x1aE\xdf\xa3'
            or (d[:4] == b'RIFF' and d[8:12] == b'AVI ') or d[:4] in (b'\x00\x00\x01\xba', b'\x00\x00\x01\xb3'))


def fichiers_site():
    """Tous les fichiers de docs/ (site publié) et src/ (copiés dans docs/ par le build).
    Les liens (fichiers ou dossiers) ne sont pas suivis : ils sont signalés à part et bloquent."""
    res, liens = [], []
    for base in ('docs', 'src'):
        for r, ds, fs in os.walk(os.path.join(RACINE, base), followlinks=False):
            for d in list(ds):
                if est_lien(os.path.join(r, d)):
                    liens.append(os.path.relpath(os.path.join(r, d), RACINE).replace('\\', '/')); ds.remove(d)
            for f in fs:
                rel = os.path.relpath(os.path.join(r, f), RACINE).replace('\\', '/')
                (liens if est_lien(os.path.join(r, f)) else res).append(rel)
    return res, liens, 'site : tous les fichiers de docs/ et src/'


def fichiers_candidats(tout):
    dans_depot = subprocess.run(['git', '-C', RACINE, 'rev-parse', '--show-toplevel'], capture_output=True, text=True).returncode == 0
    if dans_depot:
        if tout:
            return git('ls-files', '-co', '--exclude-standard'), 'dépôt Git : fichiers versionnés et versionnables'
        return git('diff', '--cached', '--name-only', '--diff-filter=ACMRT'), 'dépôt Git : fichiers indexés pour le prochain commit'
    with tempfile.TemporaryDirectory() as t:
        subprocess.run(['git', 'init', '-q', '--bare', t], check=True)
        return git('ls-files', '-o', '--exclude-standard', git_dir=t), 'pas encore de dépôt Git : simulation de « git add -A »'


LOGOS = ('logo.webp', 'logo.png')


def logos_attendus(site):
    """Logo source (src/assets/img/) et, dès que le site est généré (docs/index.html), sa copie dans docs/assets/img/."""
    res = [f'src/assets/img/{f}' for f in LOGOS]
    if site or os.path.isfile(os.path.join(RACINE, 'docs', 'index.html')):
        res += [f'docs/assets/img/{f}' for f in LOGOS]
    return res


def controle_logo(rel, manif):
    p = os.path.join(RACINE, rel)
    if not os.path.isfile(p):
        return 'LOGO INTROUVABLE : le blason de l\'en-tête et du pied de page manque (relancer « node tools/build.js », aperçu fermé)'
    if manif.get(rel, (None, None))[1] != 'graphisme':
        return 'logo absent de tools/images-validees.txt (catégorie graphisme)'
    try:
        if sha256(p) != manif[rel][0]:
            return 'logo différent de la version validée (empreinte)'
    except OSError as e:
        return f'logo illisible ({e.strerror}) : fermer le programme qui le verrouille'
    return None


def controler(rel, manif, originaux, ancien_site, credits=None):
    p = os.path.join(RACINE, rel)
    ext = os.path.splitext(rel)[1].lower()
    # Fichier hors projet : lien symbolique, jonction ou raccourci vers un fichier extérieur (ou tout autre lien)
    reel = os.path.normcase(os.path.realpath(p))
    if not reel.startswith(os.path.normcase(os.path.realpath(RACINE)) + os.sep):
        return ['FICHIER HORS PROJET (lien vers ' + os.path.realpath(p) + ')']
    if est_lien(p):
        return ['LIEN (symbolique ou jonction) : interdit, le fichier doit être réellement copié dans le projet']
    erreurs = []
    try:
        h = sha256(p)
    except OSError as e:   # fichier verrouillé ou inaccessible : contrôle impossible, donc refusé
        return [f'ILLISIBLE ({e.strerror}) : contrôle impossible — fermer le programme qui le verrouille (aperçu tools/serve.js ?) puis relancer']
    # Un graphisme validé (logo, icône : aucune personne) peut aussi figurer dans l'archive (copies de l'ancien site).
    # Une photo, elle, ne doit JAMAIS correspondre à un fichier archivé (même renommée ou sans extension).
    if h in originaux and manif.get(rel) != (h, 'graphisme'):
        return ['ORIGINAL (empreinte identique à un fichier archivé hors projet)']
    if ext not in EXT_ACCEPTEES:
        return [f'format {ext or "(sans extension)"} non autorisé pour une image']
    if rel.startswith(DOSSIERS_LICENCE):    # circuit C : image historique sous licence libre
        erreurs = controle_credit((credits or {}).get(rel), h)
        meta = metadonnees(p)
        if meta:
            erreurs.append('métadonnées présentes : ' + ', '.join(meta))
        return erreurs
    if not (rel.startswith(DOSSIER_PHOTOS) or rel.startswith(DOSSIERS_GRAPHISMES)):
        erreurs.append('emplacement non autorisé (photos : docs/assets/photos/, graphismes : src|docs/assets/img/)')
    if rel in manif:            # circuit A : liste validée (photos floutées, graphismes)
        if manif[rel][0] != h:
            erreurs.append('contenu modifié depuis la validation (empreinte différente)')
        elif manif[rel][1] == 'photo-triee' and not rel.startswith(DOSSIERS_TRIES):
            erreurs.append('photo « triée par le responsable » hors des dossiers validés (data/photos-validees-responsable.json)')
        elif rel.startswith(DOSSIER_PHOTOS) and manif[rel][1] not in ('photo-floutee', 'photo-triee'):
            erreurs.append('photo non enregistrée comme copie floutée ni comme photo triée')
    elif rel in ancien_site:    # circuit B : photo reprise de l'ancien site public (registre de provenance)
        if ancien_site[rel][0] != h:
            erreurs.append('contenu modifié depuis son traitement (empreinte différente de data/provenance-photos.json)')
        elif not rel.startswith(DOSSIER_PHOTOS):
            erreurs.append('photo de l\'ancien site hors de docs/assets/photos/')
    else:
        erreurs.append('ni dans tools/images-validees.txt (photo floutée validée) ni dans data/provenance-photos.json (ancien site)')
    meta = metadonnees(p)
    if meta:
        erreurs.append('métadonnées présentes : ' + ', '.join(meta))
    return erreurs


def main():
    a = argparse.ArgumentParser(description='Contrôle des images avant commit.')
    a.add_argument('--tout', action='store_true')
    a.add_argument('--site', action='store_true')
    a.add_argument('--valider', action='store_true')
    a.add_argument('fichiers', nargs='*', metavar='FICHIER')
    a.add_argument('--graphisme', action='store_true')
    a.add_argument('--triee', action='store_true')
    a.add_argument('--installer-hook', action='store_true')
    o = a.parse_args()

    if o.installer_hook:
        hooks = git('rev-parse', '--git-path', 'hooks')
        if not hooks:
            sys.exit('Pas de dépôt Git : lancer « git init » d\'abord.')
        h = os.path.join(RACINE, hooks[0], 'pre-commit')
        if os.path.normcase(os.path.abspath(os.path.dirname(h))) == os.path.normcase(os.path.join(RACINE, 'tools', 'hooks')):
            # Dépôt de synchronisation : le hook versionné tools/hooks/pre-commit lance déjà ce contrôle (tools/synchro.js)
            print('Rien à installer : le hook versionné tools/hooks/pre-commit lance déjà ce contrôle '
                  '(activation : node tools/installer-hooks.js).'); return
        open(h, 'w', newline='\n').write('#!/bin/sh\nexec python tools/verifier-images.py\n')
        print('Hook installé :', h); return

    print('Calcul des empreintes des originaux connus…')
    originaux = empreintes_dossiers(SOURCES_ORIGINAUX, cache=True)
    print(f'  {len(originaux)} originaux de référence'
          + ('' if ARCHIVE and os.path.isdir(ARCHIVE) else
             '  (ATTENTION : archive des originaux (hors projet) non accessible : variable ARCHIVE_ORIGINAUX '
             'non définie ou dossier introuvable ; empreintes en cache utilisées)'))

    if o.valider:
        floutees = empreintes_dossiers([DOSSIER_FLOUTEES])
        manif = lire_manifeste(); refus = 0
        if not o.fichiers:
            sys.exit('Indiquer les fichiers à valider.')
        for f in o.fichiers:
            ab = os.path.abspath(f)
            if not os.path.normcase(ab).startswith(os.path.normcase(RACINE + os.sep)):
                print(f'REFUSÉ  {f} : hors du projet (une photo validée doit être sous docs/assets/photos/)'); refus += 1
                continue
            rel = os.path.relpath(ab, RACINE).replace('\\', '/')
            h = sha256(os.path.join(RACINE, rel)); meta = metadonnees(os.path.join(RACINE, rel))
            raison = ('original non flouté' if h in originaux else
                      'métadonnées : ' + ', '.join(meta) if meta else
                      None if o.graphisme else
                      'dossier non validé par le responsable (data/photos-validees-responsable.json)' if o.triee and not rel.startswith(DOSSIERS_TRIES) else
                      None if o.triee else
                      'ne provient pas de work/photos-floutees/' if h not in floutees else
                      'doit être sous docs/assets/photos/' if not rel.startswith(DOSSIER_PHOTOS) else None)
            if raison:
                print(f'REFUSÉ  {rel} : {raison}'); refus += 1
            else:
                manif[rel] = (h, 'graphisme' if o.graphisme else 'photo-triee' if o.triee else 'photo-floutee'); print(f'validé  {rel}')
        ecrire_manifeste(manif)
        sys.exit(1 if refus else 0)

    if o.site:
        liste, liens, mode = fichiers_site()
    else:
        liste, mode = fichiers_candidats(o.tout)
        liens = [f for f in liste if os.path.lexists(os.path.join(RACINE, f)) and est_lien(os.path.join(RACINE, f))]
        liste = [f for f in liste if f not in liens]
    images = sorted(f for f in liste if os.path.isfile(os.path.join(RACINE, f)) and est_image(os.path.join(RACINE, f)))
    # Vidéos : aucune n'est autorisée (décision du 2026-11-30), quelle que soit l'extension (signature contrôlée)
    videos = sorted(f for f in liste if os.path.isfile(os.path.join(RACINE, f)) and est_video(os.path.join(RACINE, f)))
    manif = lire_manifeste()
    ancien_site = lire_registre_ancien_site()
    credits = lire_credits()
    print(f'Mode : {mode}\nImages contrôlées : {len(images)}')
    print(f'  circuits : {len(manif)} image(s) validée(s) (floutées / graphismes), {len(ancien_site)} fichier(s) de l\'ancien site (registre de provenance), '
          f'{len(credits) // 2} image(s) sous licence libre (registre des crédits)')
    bloque = 0
    # Liens (fichier ou dossier, quelle que soit l'extension) : jamais dans le site ni dans le dépôt
    for rel in sorted(liens):
        cible = os.path.realpath(os.path.join(RACINE, rel))
        print(f'  BLOQUÉ  {rel}\n            - LIEN vers {cible} : interdit (le site ne doit contenir que de vrais fichiers du projet)')
        bloque += 1
    for rel in videos:
        print(f'  BLOQUÉ  {rel}\n            - VIDÉO INTERDITE : aucune vidéo sur le site ni dans le dépôt (décision du 2026-11-30)'); bloque += 1
    for rel in images:
        err = controler(rel, manif, originaux, ancien_site, credits)
        circuit = '' if err else ('  [ancien site]' if rel in ancien_site and rel not in manif else '  [licence libre]' if rel.startswith(DOSSIERS_LICENCE) else '')
        print(('  OK      ' if not err else '  BLOQUÉ  ') + rel + circuit + ('' if not err else '\n            - ' + '\n            - '.join(err)))
        bloque += bool(err)
    # Registre privé des autorisations (droit à l'image) : jamais suivi par Git, jamais dans le site publié
    for err in controle_registre_prive():
        print(f'  BLOQUÉ  work/consentements.json\n            - {err}'); bloque += 1
    # Blason de la Compagnie (en-tête et pied de page de toutes les pages) : il doit exister, en source et dans le
    # site généré, et rester celui qui a été validé. Un logo absent bloque (cf. build interrompu du 2026-11-29).
    for rel in logos_attendus(o.site):
        err = controle_logo(rel, manif)
        if err:
            print(f'  BLOQUÉ  {rel}\n            - {err}'); bloque += 1
    if bloque:
        print(f'\n{bloque} image(s) bloquée(s) : ' + ('SITE REFUSÉ.' if o.site else 'COMMIT REFUSÉ.')); sys.exit(1)
    print('\nToutes les images sont conformes.')


if __name__ == '__main__':
    main()
