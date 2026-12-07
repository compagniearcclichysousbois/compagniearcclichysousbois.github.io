#!/usr/bin/env python3
"""
Photos TRIÉES PAR LE RESPONSABLE : publiées SANS FLOU (décision du responsable du 2026-11-30).

Le responsable trie lui-même les photos avant de les remettre : n'y figurent que des personnes dont
l'autorisation est signée (feuille couvrant le site internet et les réseaux sociaux, sans limite de durée)
ou des adultes qui ont donné leur accord. Ces photos ne passent donc PAS par tools/flouter-photos.py.

PÉRIMÈTRE STRICT : seuls les dossiers validés par le responsable (data/photos-validees-responsable.json, décision
du 2026-12-07) relèvent de ce circuit, et seulement depuis leur sous-dossier de l'archive, déclaré dans le fichier
PRIVÉ data/local/sources-archive.json (clé « photos_triees », ignoré par Git, catégorie B) : contrôle technique de
provenance, pas un choix de photos. Aucun nom de dossier de l'archive n'est écrit dans ce script.
Tout le reste (anciennes archives jamais publiées, photos en attente 2025-2026, autres clubs…) garde ses règles :
flou par désignation, ou dérogation de l'ancien site (tools/ancien-site-photos.py).
La vidéo n'est jamais concernée.

  python tools/photos-triees.py traiter --liste work/listes/bal-2026-triees.json

Pour chaque photo : original lu dans l'archive des originaux (hors projet), dossier donné par la variable
d'environnement ARCHIVE_ORIGINAUX (sans valeur par défaut) ; empreinte contrôlée, orientation appliquée,
conversion sRGB, image neuve (AUCUNE métadonnée : EXIF, GPS, miniature, XMP, ICC), WebP 480 / 960 / 1600 px,
noms neutres <nom>-<largeur>.webp dans docs/assets/photos/<album>/, puis enregistrement dans
tools/images-validees.txt (catégorie « photo-triee », via tools/verifier-images.py --valider --triee).
Aucun flou des visages, aucun recadrage. Seule exception : « zones_texte » d'une photo de la liste
([[x, y, l, h, "motif"], …], pixels de l'original après orientation) = texte identifiant (prénom sur un
maillot, dossard…), masqué de façon irréversible (pixellisation + flou) ; le reste de la photo est intact.
Option --seulement nom1,nom2 : ne retraiter que ces photos.
"""
import argparse, glob, hashlib, io, json, os, subprocess, sys
if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
from PIL import Image, ImageCms, ImageFilter, ImageOps

RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PHOTOS = os.path.join(RACINE, 'docs', 'assets', 'photos')
LARGEURS = (480, 960, 1600)
ARCHIVE = os.environ.get('ARCHIVE_ORIGINAUX') or None   # l'archive des originaux (hors projet) ; aucune valeur par défaut
DECISION_PHOTOS = os.path.join(RACINE, 'data', 'photos-validees-responsable.json')
# album (AAAA/nom) -> sous-dossier de l'archive des originaux (hors projet) autorisé comme source (chemin relatif) :
# lu dans le fichier PRIVÉ data/local/sources-archive.json (clé « photos_triees »), jamais écrit dans le dépôt
SOURCES_PRIVEES = os.path.join(RACINE, 'data', 'local', 'sources-archive.json')


def sources_archive():
    if not os.path.isfile(SOURCES_PRIVEES):
        sys.exit('REFUSÉ : data/local/sources-archive.json introuvable (fichier privé, catégorie B : le restaurer '
                 'depuis la sauvegarde chiffrée, node tools/importer-prive.js)')
    return {k: v['source'] for k, v in json.load(open(SOURCES_PRIVEES, encoding='utf-8'))['photos_triees'].items()}


def sha256(chemin):
    return hashlib.sha256(open(chemin, 'rb').read()).hexdigest()


def nettoyer(im):
    """Orientation appliquée, conversion en sRGB si un profil ICC est présent, puis image NEUVE (aucune métadonnée)."""
    im = ImageOps.exif_transpose(im)
    icc = im.info.get('icc_profile')
    if im.mode != 'RGB':
        im = im.convert('RGBA').convert('RGB') if 'A' in im.mode or im.mode == 'P' else im.convert('RGB')
    if icc:
        try:
            im = ImageCms.profileToProfile(im, ImageCms.ImageCmsProfile(io.BytesIO(icc)), ImageCms.createProfile('sRGB'), outputMode='RGB')
        except Exception:
            pass
    propre = Image.new('RGB', im.size)
    propre.paste(im)
    return propre


def masquer_texte(im, zones):
    """Masque irréversible des zones de texte identifiant : pixellisation grossière puis flou, rectangle seul."""
    for z in zones:
        x, y, l, h = (int(v) for v in z[:4])
        x0, y0 = max(0, x), max(0, y)
        x1, y1 = min(im.width, x + l), min(im.height, y + h)
        if x1 <= x0 or y1 <= y0:
            sys.exit(f'REFUSÉ : zone de texte {z} hors de l\'image ({im.width} × {im.height})')
        roi = im.crop((x0, y0, x1, y1))
        petit = roi.resize((max(1, (x1 - x0) // 24), max(1, (y1 - y0) // 24)), Image.BILINEAR)
        roi = petit.resize(roi.size, Image.NEAREST).filter(ImageFilter.GaussianBlur(max(6, (x1 - x0) / 10)))
        im.paste(roi, (x0, y0))
    return im


def empreintes_archive(dossier):
    f = glob.glob(os.path.join(dossier, '..', f'SHA256-{os.path.basename(dossier)}.txt'))
    if not f:
        sys.exit(f'Liste d\'empreintes de l\'archive introuvable pour {dossier}')
    r = {}
    for ligne in open(f[0], encoding='utf-8'):
        p = ligne.split()
        if len(p) >= 2 and len(p[0]) == 64:
            r[os.path.basename(p[-1].lstrip('*'))] = p[0].lower()
    return r


def cmd_traiter(o):
    cfg = json.load(open(os.path.join(RACINE, o.liste), encoding='utf-8'))
    album = cfg.get('album', '')
    valides = json.load(open(DECISION_PHOTOS, encoding='utf-8'))['dossiers']
    if album not in valides:
        sys.exit(f'REFUSÉ : le dossier « {album} » n\'est pas validé par le responsable (data/photos-validees-responsable.json). '
                 'Les autres photos restent sous la règle du flou par désignation.')
    sources = sources_archive()
    if album not in sources:
        sys.exit(f'REFUSÉ : aucun sous-dossier de l\'archive déclaré pour « {album} » (data/local/sources-archive.json)')
    if not ARCHIVE or not os.path.isdir(ARCHIVE):
        sys.exit('REFUSÉ : variable d\'environnement ARCHIVE_ORIGINAUX non définie ou dossier introuvable '
                 '(elle doit désigner l\'archive des originaux, hors projet)')
    source = os.path.join(ARCHIVE, *sources[album].split('/'))
    if os.path.normcase(os.path.abspath(cfg.get('source', ''))) != os.path.normcase(os.path.abspath(source)):
        sys.exit(f'REFUSÉ : source {cfg.get("source")} différente de l\'archive autorisée {source}')
    ref = empreintes_archive(source)
    dossier = os.path.join(PHOTOS, *album.split('/'))
    os.makedirs(dossier, exist_ok=True)
    produits = []
    seulement = set(filter(None, (o.seulement or '').split(',')))
    inconnus = seulement - {ph['nom'] for ph in cfg['photos']}
    if inconnus:
        sys.exit(f'REFUSÉ : {", ".join(sorted(inconnus))} absent(s) de la liste')
    photos = [ph for ph in cfg['photos'] if not seulement or ph['nom'] in seulement]
    for ph in photos:
        f, nom = ph['fichier'], ph['nom']
        if not f.lower().endswith(('.jpg', '.jpeg', '.png')):
            sys.exit(f'REFUSÉ : {f} n\'est pas une photo (la vidéo n\'est pas concernée)')
        src = os.path.join(source, f)
        if ref.get(f) != sha256(src):
            sys.exit(f'REFUSÉ : {f} absent de la liste d\'empreintes de l\'archive ou modifié')
        im = nettoyer(Image.open(src))
        if ph.get('zones_texte'):
            im = masquer_texte(im, ph['zones_texte'])
        for vieux in glob.glob(os.path.join(dossier, f'{nom}-*.webp')):
            os.remove(vieux)
        for l in sorted({min(l, im.width) for l in LARGEURS}):
            v = im if l == im.width else im.resize((l, round(im.height * l / im.width)), Image.LANCZOS)
            chemin = os.path.join(dossier, f'{nom}-{l}.webp')
            v.save(chemin, 'WEBP', quality=80, method=6)
            produits.append(chemin)
        print(f'  {nom}  ({im.width} × {im.height})' + (f'  texte masqué : {len(ph["zones_texte"])} zone(s)' if ph.get('zones_texte') else ''))
    r = subprocess.run([sys.executable, os.path.join(RACINE, 'tools', 'verifier-images.py'), '--valider', '--triee', *produits])
    print(f'\n{len(photos)} photo(s), {len(produits)} fichier(s) WebP, sans flou ni métadonnées, dans {os.path.relpath(dossier, RACINE)}')
    sys.exit(r.returncode)


def exiger_registres():
    """Garde-fou (SYNC-PC-MAC.md) : rien n'est écrit dans docs/ sans le registre privé (même règle que tools/lib/prive.js)."""
    manquants = [r for r in ('data/local/noms-proteges.txt', 'work/consentements.json')
                 if not os.path.isfile(os.path.join(RACINE, *r.split('/')))]
    if manquants:
        sys.stderr.reconfigure(encoding='utf-8', errors='replace') if hasattr(sys.stderr, 'reconfigure') else None
        sys.exit("ARRÊT : registre absent : le restaurer sur la machine maître (Mac) depuis la sauvegarde chiffrée (" + ', '.join(manquants)
                 + ' introuvable(s)). Procédure : SYNC-PC-MAC.md.')


def main():
    a = argparse.ArgumentParser(description='Photos triées par le responsable (sans flou), album par album.')
    s = a.add_subparsers(dest='cmd', required=True)
    t = s.add_parser('traiter'); t.add_argument('--liste', required=True); t.add_argument('--seulement', default='')
    o = a.parse_args()
    exiger_registres()
    cmd_traiter(o)


if __name__ == '__main__':
    main()
