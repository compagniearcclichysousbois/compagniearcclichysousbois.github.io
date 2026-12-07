#!/usr/bin/env python3
"""
Photos reprises de l'ANCIEN SITE PUBLIC du club (https://www.1erecompagniedarcdeclichysousbois.fr/).

Dérogation décidée le 2026-11-29 : ces photos avaient été mises en ligne par le club avec le consentement des
personnes ; elles ne sont PAS floutées. La dérogation ne vaut QUE pour les photos présentes sur l'ancien site :
toute autre photo suit le circuit des photos floutées (tools/flouter-photos.py + validation).

  node tools/ancien-site-recuperer.js            # 1. relevé en lecture seule (work/ancien-site/releve.json)
  python tools/ancien-site-photos.py registre    # 2. registre de provenance : data/provenance-photos.json
  python tools/ancien-site-photos.py associer    # 3. correspondance photos des albums <-> ancien site (empreinte perceptuelle)
  python tools/ancien-site-photos.py traiter     # 4. WebP sans métadonnées dans docs/assets/photos/ (photos des listes « photos: »,
                                                 #    c'est-à-dire la sélection) ; les photos sorties de la sélection sont retirées du site
  python tools/ancien-site-photos.py rapport     # 5. albums de l'ancien site par année, photos hors périmètre

  traiter --refs AAAA/album/NN …                 # seulement ces photos ; les autres publications restent intactes
  traiter --essai                                # essai à blanc : affiche ce qui serait fait, n'écrit rien

Garde-fou de « traiter » : rien n'est écrit ni retiré si le fichier de l'ancien site d'une photo concernée manque dans
l'archive des originaux (<ARCHIVE_ORIGINAUX>/CieArcCsB-ancien-site/AAAA-MM-JJ/<sha256>.<ext>) ou n'a pas l'empreinte
du registre. Sans --refs, la passe complète retire du site toute photo non retraitée : elle exige donc des sources
conformes pour toutes les photos de la sélection ET toutes les photos déjà publiées.

Le registre est la seule source des photos de ce circuit : tools/verifier-images.py n'accepte une photo non floutée
que si son chemin et son empreinte SHA-256 y figurent, rattachés à une image de l'ancien site.
Dépendances : Python 3, Pillow, numpy.
"""
import argparse, collections, glob, hashlib, io, json, os, re, sys
from datetime import date

import numpy as np
from PIL import Image, ImageCms, ImageOps

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ORIGINE = 'https://www.1erecompagniedarcdeclichysousbois.fr'
RELEVE = os.path.join(RACINE, 'work', 'ancien-site', 'releve.json')
CORRESP = os.path.join(RACINE, 'work', 'ancien-site', 'correspondances.json')
REGISTRE = os.path.join(RACINE, 'data', 'provenance-photos.json')
PHOTOS = os.path.join(RACINE, 'docs', 'assets', 'photos')
ARCHIVE = os.environ.get('ARCHIVE_ORIGINAUX') or None   # l'archive des originaux (hors projet) ; aucune valeur par défaut
LARGEURS = (480, 960, 1600)
SEUIL = 40          # distance de Hamming maximale (sur 256 bits) pour considérer deux images comme identiques
ANS_MAX = 5         # au-delà : album « ancien », pas de publication sans accord s'il contient des mineurs probables
PETITE = 480        # côté le plus court (px) en dessous duquel une photo ne sert qu'en vignette ou en galerie (cf. tools/build.js)
# Copies locales non floutées où chercher la photo « AAAA/album/NN » d'un album : motifs relatifs à l'archive des originaux
# (hors projet), lus dans le fichier PRIVÉ data/local/sources-archive.json (clé « ancien_site_sources_locales »),
# jamais écrits dans le dépôt
SOURCES_PRIVEES = os.path.join(RACINE, 'data', 'local', 'sources-archive.json')
# Contextes où des mineurs sont probables (à confirmer par un responsable : on ne devine jamais un âge)
MINEURS_PROBABLES = re.compile(r'bal-des-debutants|debutant|jeune|ecole|merites|ceremonie', re.I)


def sha256_octets(b):
    return hashlib.sha256(b).hexdigest()


def sha256(chemin):
    return sha256_octets(open(chemin, 'rb').read())


def dhash(im, n=16):
    """Empreinte perceptuelle (différence de gradients, n*n bits) : robuste au redimensionnement et à la recompression."""
    g = np.asarray(ImageOps.exif_transpose(im).convert('L').resize((n + 1, n), Image.LANCZOS), dtype=np.int16)
    bits = (g[:, 1:] > g[:, :-1]).flatten()
    return '%0*x' % (n * n // 4, int(''.join('1' if b else '0' for b in bits), 2))


def distance(a, b):
    return bin(int(a, 16) ^ int(b, 16)).count('1')


def lire(chemin, defaut=None):
    return json.load(open(chemin, encoding='utf-8')) if os.path.exists(chemin) else defaut


def ecrire(chemin, obj):
    os.makedirs(os.path.dirname(chemin), exist_ok=True)
    with open(chemin, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
        f.write('\n')


def anciens_albums():
    """Correspondance ancienne adresse d'album -> AAAA/nom (reprise des redirections de tools/build.js)."""
    src = open(os.path.join(RACINE, 'tools', 'build.js'), encoding='utf-8').read()
    bloc = re.search(r'const OLD_ALBUMS = \{(.*?)\};', src, re.S).group(1)
    return dict(re.findall(r"'([^']+)':\s*'(\d{4}/[^']+)'", bloc))


def album_de(page):
    chemin = page.replace(ORIGINE, '').strip('/')
    return chemin or 'accueil'


# ---------------------------------------------------------------- registre
def cmd_registre(o):
    rel = lire(RELEVE)
    if not rel:
        sys.exit(f'Relevé introuvable : lancer d\'abord  node tools/ancien-site-recuperer.js')
    anciens = anciens_albums()
    ancien_reg = {e['image']: e for e in (lire(REGISTRE, {}) or {}).get('photos', [])}
    nb_pages = len([p for p in rel['pages'] if p.get('statut') == 200])
    photos = []
    for im in rel['images']:
        if not im.get('sha256') or not os.path.exists(im.get('fichier_brut', '')):
            continue
        b = open(im['fichier_brut'], 'rb').read()
        if sha256_octets(b) != im['sha256']:
            sys.exit(f"Fichier brut modifié depuis le relevé : {im['fichier_brut']}")
        try:
            img = Image.open(io.BytesIO(b)); img.load()
        except Exception as e:
            print(f"  illisible, ignorée : {im['url']} ({e})"); continue
        w, h = ImageOps.exif_transpose(img).size
        pages = sorted({p['page'] for p in im['pages']})
        # Graphisme : image présente sur (presque) toutes les pages, ou uniquement en en-tête / pied de page
        commun = len(pages) >= max(3, nb_pages * 0.6) or all(p.get('en_tete_ou_pied') for p in im['pages'])
        albums = sorted({album_de(p) for p in pages})
        alb = next((a for a in albums if a.startswith('photos/') and a != 'photos'), albums[0])
        slug = alb.split('/')[-1]
        nouveau = anciens.get(slug)
        annee = int(nouveau[:4]) if nouveau else int(m.group(0)) if (m := re.search(r'20\d\d', slug)) else None
        e = {
            'id': im['sha256'][:12],
            'image': im['url'],
            'pages': pages,
            'album_ancien_site': alb,
            'album_nouveau_site': nouveau,
            'annee': annee,
            'recupere_le': im.get('recupere_le') or rel['date'],
            'sha256_source': im['sha256'],
            'largeur': w, 'hauteur': h,
            'dhash': dhash(img),
            'nature': 'graphisme' if commun else 'photo',
        }
        # Même photo publiée sous plusieurs adresses (pleine taille liée dans la galerie, variante redimensionnée) :
        # même identifiant go-x et même recadrage -> même groupe
        m = re.search(r'/u/([0-9a-f-]{36})/((?:l\d+,t\d+,w\d+,h\d+/)?)', im['url'])
        e['groupe'] = (m.group(1) + ('/' + m.group(2).rstrip('/') if m.group(2) else '')) if m else im['sha256'][:12]
        if im['url'] in ancien_reg:   # on conserve les publications déjà faites
            e['publie'] = ancien_reg[im['url']].get('publie', [])
        photos.append(e)
    # Version de référence d'un groupe : l'image pleine taille liée (…/image.jpg), sinon la plus grande
    groupes = {}
    for e in photos:
        groupes.setdefault(e['groupe'], []).append(e)
    for g in groupes.values():
        ref = max(g, key=lambda e: (bool(re.search(r'/image\.\w+$', e['image'])), e['largeur'] * e['hauteur']))
        for e in g:
            e['reference'] = e is ref
    photos.sort(key=lambda e: (e['annee'] or 0, e['album_ancien_site'], e['image']))
    ecrire(REGISTRE, {
        '_aide': ("Registre de provenance des photos reprises de l'ancien site public du club (dérogation du 2026-11-29 : "
                  "pas de flou, ces photos avaient été publiées par le club avec le consentement des personnes). "
                  "Généré par tools/ancien-site-photos.py : ne pas éditer à la main. Une photo de docs/assets/photos/ "
                  "non floutée n'est acceptée par tools/verifier-images.py que si son chemin et son empreinte figurent "
                  "dans « publie » d'une entrée ci-dessous."),
        'origine': ORIGINE,
        'releve_du': rel['date'],
        'photos': photos,
    })
    n = sum(e['nature'] == 'photo' for e in photos)
    print(f'Registre : {len(photos)} images ({n} photos, {len(photos) - n} graphismes) -> {os.path.relpath(REGISTRE, RACINE)}')


# ---------------------------------------------------------------- albums du nouveau site
LISTES = ('photos', 'photos_en_attente', 'photos_hors_selection')


def albums_locaux():
    """[(fichier, ref, liste)] pour chaque photo citée dans data/albums/ (photos:, photos_en_attente:, photos_hors_selection:)."""
    res = []
    for f in sorted(glob.glob(os.path.join(RACINE, 'data', 'albums', '*', '*.md'))):
        txt = open(f, encoding='utf-8').read()
        fm = txt.split('---')[1] if txt.startswith('---') else ''
        cle = None
        for l in fm.splitlines():
            m = re.match(r'^(\w+):\s*$', l)
            if m:
                cle = m.group(1); continue
            m = re.match(r'^\s+-\s+(\S+)\s*$', l)
            if m and cle in LISTES:
                res.append((os.path.relpath(f, RACINE).replace('\\', '/'), m.group(1).strip('"\''), cle))
            elif not l.startswith(' '):
                cle = None
    return res


def archive():
    if not ARCHIVE or not os.path.isdir(ARCHIVE):
        sys.exit('Variable d\'environnement ARCHIVE_ORIGINAUX non définie ou dossier introuvable '
                 '(elle doit désigner l\'archive des originaux, hors projet)')
    return ARCHIVE


def sources_locales():
    if not os.path.isfile(SOURCES_PRIVEES):
        sys.exit('data/local/sources-archive.json introuvable (fichier privé, catégorie B : le restaurer depuis la '
                 'sauvegarde chiffrée, node tools/importer-prive.js)')
    return json.load(open(SOURCES_PRIVEES, encoding='utf-8'))['ancien_site_sources_locales']['motifs']


def source_locale(ref):
    a, alb, n = ref.split('/')
    for motif in sources_locales():
        fs = glob.glob(os.path.join(archive(), motif.format(a=a, alb=alb, n=n)))
        if fs:   # la plus grande variante
            return max(fs, key=lambda p: Image.open(p).size[0])
    return None


def fichier_brut(e):
    fs = glob.glob(os.path.join(archive(), 'CieArcCsB-ancien-site', '*', e['sha256_source'] + '.*'))
    return fs[0] if fs else None


def ecart_pixels(a, b):
    """Différence moyenne (0-255) entre deux images ramenées à 96x96 en niveaux de gris : départage les rafales."""
    f = lambda im: np.asarray(ImageOps.exif_transpose(im).convert('L').resize((96, 96), Image.LANCZOS), dtype=np.float32)
    return float(np.abs(f(a) - f(b)).mean())


def cmd_associer(o):
    reg = lire(REGISTRE)
    if not reg:
        sys.exit('Registre absent : lancer  python tools/ancien-site-photos.py registre')
    cand = [e for e in reg['photos'] if e['nature'] == 'photo' and e.get('reference', True)]
    cache = {}
    res = []
    for fichier, ref, liste in albums_locaux():
        src = source_locale(ref)
        r = {'fichier': fichier, 'ref': ref, 'liste': liste, 'source_locale': src}
        if not src:
            r['statut'] = 'source locale introuvable'
        else:
            im = Image.open(src); h = dhash(im); w0, h0 = ImageOps.exif_transpose(im).size
            classement = sorted(((distance(h, e['dhash']), e) for e in cand
                                 if abs(e['largeur'] / e['hauteur'] - w0 / h0) < 0.04), key=lambda x: x[0])
            if classement and classement[0][0] <= SEUIL:
                # candidats proches : départagés au pixel près (rafales quasi identiques)
                proches = [(d, e) for d, e in classement if d <= classement[0][0] + 8][:6]
                notes = []
                for d, e in proches:
                    if e['id'] not in cache:
                        cache[e['id']] = Image.open(fichier_brut(e)); cache[e['id']].load()
                    notes.append((ecart_pixels(im, cache[e['id']]), d, e))
                notes.sort(key=lambda x: x[0])
                px, d, e = notes[0]
                r.update(statut='ancien site', id=e['id'], image=e['image'], distance=d, ecart_pixels=round(px, 2),
                         ecart_pixels_suivant=round(notes[1][0], 2) if len(notes) > 1 else None)
            else:
                r.update(statut='absente de l\'ancien site', distance_min=classement[0][0] if classement else None)
        res.append(r)
    ecrire(CORRESP, {'date': date.today().isoformat(), 'seuil': SEUIL, 'photos': res})
    ok = [r for r in res if r['statut'] == 'ancien site']
    print(f'Photos citées dans les albums : {len(res)} · retrouvées sur l\'ancien site : {len(ok)} · hors périmètre : {len(res) - len(ok)}')
    # Douteuse : écart au pixel élevé, ou deuxième candidat presque aussi proche
    douteuses = [r for r in ok if r['ecart_pixels'] > 6 or (r['ecart_pixels_suivant'] is not None and r['ecart_pixels_suivant'] - r['ecart_pixels'] < 1.5)]
    for r in douteuses:
        print(f"  à vérifier : {r['ref']} -> {r['image'].split('/u/')[-1]} (distance {r['distance']}, écart pixels {r['ecart_pixels']}, suivant {r['ecart_pixels_suivant']})")
    doublons = {}
    for r in ok:
        doublons.setdefault(r['id'], []).append(r)
    for i, rs in doublons.items():
        if len(rs) > 1:
            print(f'  même image de l\'ancien site pour {", ".join(x["ref"] + " (" + str(x["ecart_pixels"]) + ")" for x in rs)}')
            for x in rs:
                x['doublon'] = [y['ref'] for y in rs if y is not x]
    ecrire(CORRESP, {'date': date.today().isoformat(), 'seuil': SEUIL, 'photos': res})
    print('\nHors périmètre de la dérogation (règles de floutage inchangées) :')
    for r in res:
        if r['statut'] != 'ancien site':
            print(f"  {r['ref']:45s} {r['liste']:18s} {r['statut']}")


# ---------------------------------------------------------------- traitement
def nettoyer(im):
    """Orientation appliquée, conversion en sRGB si un profil ICC est présent, puis image NEUVE (aucune métadonnée)."""
    im = ImageOps.exif_transpose(im)
    icc = im.info.get('icc_profile')
    if im.mode not in ('RGB', 'L'):
        im = im.convert('RGBA').convert('RGB') if 'A' in im.mode or im.mode == 'P' else im.convert('RGB')
    if icc:
        try:
            im = ImageCms.profileToProfile(im, ImageCms.ImageCmsProfile(io.BytesIO(icc)), ImageCms.createProfile('sRGB'), outputMode='RGB')
        except Exception:
            pass
    propre = Image.new('RGB', im.size)
    propre.paste(im.convert('RGB'))
    return propre


DECISION_PHOTOS = os.path.join(RACINE, 'data', 'photos-validees-responsable.json')


def validee(ref):
    """Photo validée par le responsable (data/photos-validees-responsable.json, décision du 2026-12-07)."""
    dossier, nom = ref.rsplit('/', 1)
    v = json.load(open(DECISION_PHOTOS, encoding='utf-8'))['dossiers'].get(dossier)
    if not v:
        return False
    return nom not in v.get('sauf', []) if v['photos'] == 'toutes' else nom in v['photos']


def sources_non_conformes(reg, corr, refs=None):
    """Photos d'album à traiter (ou déjà publiées) dont le fichier de l'ancien site manque dans l'archive des originaux
    ou n'a pas l'empreinte du registre. Avec refs : seulement ces photos."""
    par_id = {e['id']: e for e in reg['photos']}
    a_voir = {(r['ref'], r['id']) for r in corr['photos'] if r['statut'] == 'ancien site' and r['liste'] == 'photos'}
    a_voir |= {(p['ref'], e['id']) for e in reg['photos'] for p in e.get('publie', [])}
    manque = []
    for ref, i in sorted(a_voir):
        if refs is not None and ref not in refs:
            continue
        brut = fichier_brut(par_id[i])
        if not brut or sha256(brut) != par_id[i]['sha256_source']:
            manque.append((ref, par_id[i]['image']))
    return manque


def cmd_traiter(o):
    reg = lire(REGISTRE); corr = lire(CORRESP)
    if not reg or not corr:
        sys.exit('Lancer d\'abord  registre  puis  associer.')
    refs = set(o.refs) if o.refs else None
    if refs is not None:
        connues = {r['ref'] for r in corr['photos'] if r['statut'] == 'ancien site' and r['liste'] == 'photos'}
        if refs - connues:
            sys.exit('ARRÊT : --refs hors sélection « photos: » de l\'ancien site : ' + ', '.join(sorted(refs - connues)))
    # Garde-fou : rien n'est écrit ni retiré tant qu'une source manque. Sans --refs, la passe complète retire du site
    # toute photo non retraitée : elle exige donc que les sources de TOUTES les photos (sélection et déjà publiées) soient conformes.
    manque = sources_non_conformes(reg, corr, refs)
    if manque:
        for ref, u in manque:
            print(f'  source absente ou empreinte différente : {ref} <- {u}')
        sys.exit(f'ARRÊT : {len(manque)} source(s) de l\'ancien site absente(s) ou non conforme(s) dans l\'archive des originaux'
                 + ('' if refs is not None else ' : passe complète refusée (utiliser --refs pour un traitement limité)'))
    if o.essai:
        print('ESSAI À BLANC : aucun fichier écrit, retiré ni enregistré')
    par_id = {e['id']: e for e in reg['photos']}
    annee_courante = date.today().year
    faits = refus = 0
    traitees = set()   # photos d'album publiées à l'issue de ce traitement (les autres sont retirées du site)
    deja = {}   # image de l'ancien site -> première photo d'album qui l'utilise
    for r in corr['photos']:
        if r['statut'] != 'ancien site' or r['liste'] != 'photos':
            continue
        if refs is not None and r['ref'] not in refs:
            # hors --refs : on note seulement l'image utilisée, pour la détection des doublons
            deja.setdefault(r['id'], r['ref'])
            continue
        e = par_id[r['id']]
        a = int(r['ref'][:4])
        if annee_courante - a > ANS_MAX and MINEURS_PROBABLES.search(r['ref']) and r['ref'] not in (o.accord or []) \
                and not validee(r['ref']):
            print(f"  NON TRAITÉE (album de plus de {ANS_MAX} ans, mineurs probables : accord requis) {r['ref']}"); refus += 1
            continue
        if r['id'] in deja and r['ref'] not in (o.accord or []):
            print(f"  NON TRAITÉE (doublon : même photo que {deja[r['id']]}, à retirer de l'album) {r['ref']}"); refus += 1
            continue
        deja[r['id']] = r['ref']
        if not e['image'].startswith(ORIGINE + '/'):
            sys.exit(f"Provenance invalide : {e['image']}")
        brut = fichier_brut(e)
        if not brut or sha256(brut) != e['sha256_source']:
            sys.exit(f"Fichier de l'ancien site introuvable ou modifié pour {e['image']}")
        if o.essai:
            print(f"  serait traitée : {r['ref']} <- {e['image'].split('/u/')[-1]}")
            traitees.add(r['ref']); faits += 1
            continue
        im = nettoyer(Image.open(brut))
        dossier = os.path.join(PHOTOS, *r['ref'].split('/')[:2]); os.makedirs(dossier, exist_ok=True)
        nom = r['ref'].split('/')[2]
        # anciennes variantes de cette photo : remplacées
        for vieux in glob.glob(os.path.join(dossier, f'{nom}-*.webp')):
            os.remove(vieux)
        fichiers = {}
        largeurs = sorted({min(l, im.width) for l in LARGEURS})
        for l in largeurs:
            v = im if l == im.width else im.resize((l, round(im.height * l / im.width)), Image.LANCZOS)
            buf = io.BytesIO(); v.save(buf, 'WEBP', quality=80, method=6)
            chemin = os.path.join(dossier, f'{nom}-{l}.webp')
            open(chemin, 'wb').write(buf.getvalue())
            fichiers[os.path.relpath(chemin, RACINE).replace('\\', '/')] = sha256_octets(buf.getvalue())
        # une photo d'album n'est rattachée qu'à UNE image de l'ancien site : on retire tout rattachement antérieur
        for x in reg['photos']:
            if 'publie' in x:
                x['publie'] = [p for p in x['publie'] if p['ref'] != r['ref']]
                if not x['publie']:
                    del x['publie']
        e['publie'] = e.get('publie', []) + [{'ref': r['ref'], 'fichiers': fichiers}]
        traitees.add(r['ref'])
        faits += 1
    if o.essai:
        print(f'ESSAI À BLANC : {faits} photo(s) seraient traitées' + (f' · non traitées : {refus}' if refus else '')
              + ('' if refs is not None else ' · les photos publiées hors de cette liste seraient retirées du site'))
        return
    # Photos publiées auparavant mais absentes de la sélection actuelle (« photos: ») : fichiers retirés du site.
    # Avec --refs, seules les photos nommées sont concernées : les autres publications restent intactes.
    retirees = 0
    racine_photos = os.path.normcase(os.path.realpath(PHOTOS)) + os.sep
    for x in reg['photos']:
        garde = []
        for p in x.get('publie', []):
            if p['ref'] in traitees or (refs is not None and p['ref'] not in refs):
                garde.append(p); continue
            for chemin in p.get('fichiers', {}):
                ab = os.path.join(RACINE, chemin)
                if os.path.normcase(os.path.realpath(ab)).startswith(racine_photos) and os.path.isfile(ab):
                    os.remove(ab)
            retirees += 1
        if garde:
            x['publie'] = garde
        elif 'publie' in x:
            del x['publie']
    for d, _, _ in sorted(os.walk(PHOTOS), key=lambda t: -len(t[0])):
        if d != PHOTOS and not os.listdir(d):
            os.rmdir(d)
    ecrire(REGISTRE, reg)
    print(f'Photos traitées : {faits} (WebP {", ".join(map(str, LARGEURS))} px max, sans métadonnées, sans flou)'
          + (f' · non traitées : {refus}' if refus else '')
          + (f' · retirées du site (hors sélection) : {retirees}' if retirees else ''))


# ---------------------------------------------------------------- rapport
def cmd_rapport(o):
    reg = lire(REGISTRE); corr = lire(CORRESP, {'photos': []})
    annee_courante = date.today().year
    # Photos distinctes (une même photo publiée sous plusieurs adresses ne compte qu'une fois)
    groupes = {}
    for e in reg['photos']:
        if e['nature'] == 'photo':
            groupes.setdefault(e.get('groupe', e['id']), []).append(e)
    albums = {}
    for g in groupes.values():
        alb = next((x['album_ancien_site'] for x in g if x['album_ancien_site'].startswith('photos/') and x['album_ancien_site'] != 'photos'), g[0]['album_ancien_site'])
        annee = next((x['annee'] for x in g if x['annee']), None)
        refs = [p['ref'] for x in g for p in x.get('publie', [])]
        if annee is None and refs:
            annee = int(refs[0][:4])
        albums.setdefault((annee, alb), []).append(bool(refs))
    print('Albums et pages de l\'ancien site par année : photos distinctes (dont publiées sur le nouveau site)')
    for an in range(2015, annee_courante + 1):
        ls = [(k, v) for k, v in albums.items() if k[0] == an]
        print(f'\n{an} : ' + ('aucun album' if not ls else ''))
        for (a, alb), v in sorted(ls, key=lambda x: x[0][1]):
            ancien = annee_courante - a > ANS_MAX
            flag = ' ← plus de 5 ans, MINEURS PROBABLES : pas de publication sans accord' if ancien and MINEURS_PROBABLES.search(alb) else (' ← plus de 5 ans' if ancien else '')
            mineurs = ' (mineurs probables : contexte jeunes/débutants)' if MINEURS_PROBABLES.search(alb) else ''
            print(f'  {len(v):4d} ({sum(v):3d})  {alb}{mineurs}{flag}')
    sans = [(k, v) for k, v in albums.items() if k[0] is None]
    if sans:
        print('\nAnnée non déterminée (pages de résultats, index) :')
        for (a, alb), v in sorted(sans, key=lambda x: x[0][1]):
            print(f'  {len(v):4d} ({sum(v):3d})  {alb}')
    # Nouveau site : où en est chaque album
    statut = {r['ref']: r['statut'] for r in corr['photos']}
    par = {}
    for _, ref, liste in albums_locaux():
        cle = (liste, statut.get(ref) == 'ancien site')
        par.setdefault(ref.rsplit('/', 1)[0], collections.Counter())[cle] += 1
    print('\nNouveau site, par album : photos de l\'ancien site (sélection / hors sélection / en attente d\'accord), '
          'photos hors périmètre de la dérogation (règles de floutage)')
    for a, c in sorted(par.items()):
        print(f"  {a:42s} sélection {c[('photos', True)]:2d} · hors sélection {c[('photos_hors_selection', True)]:2d} · "
              f"accord requis {c[('photos_en_attente', True)]:2d} · hors périmètre {sum(v for (l, s), v in c.items() if not s):2d}")
    print(f'\nPetites images de l\'ancien site (côté le plus court < {PETITE} px) : vignettes et galeries uniquement')
    for e in reg['photos']:
        if e['nature'] == 'photo' and min(e['largeur'], e['hauteur']) < PETITE:
            refs = [f"{r['ref']} ({r['liste']})" for r in corr['photos'] if r.get('id') == e['id']]
            print(f"  {e['largeur']:4d} x {e['hauteur']:4d}  {e['album_ancien_site']:45s} -> {', '.join(refs) or 'non reprise dans un album'}")


def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument('commande', choices=['registre', 'associer', 'traiter', 'rapport'])
    a.add_argument('--accord', nargs='*', help='refs AAAA/album/NN d\'albums anciens explicitement autorisées')
    a.add_argument('--refs', nargs='+', help='traiter : seulement ces refs AAAA/album/NN (les autres publications restent intactes)')
    a.add_argument('--essai', action='store_true', help='traiter : essai à blanc, rien n\'est écrit ni retiré')
    o = a.parse_args()
    if o.commande == 'traiter':  # écrit dans docs/assets/photos/
        # Garde-fou (SYNC-PC-MAC.md) : rien n'est écrit dans docs/ sans le registre privé (même règle que tools/lib/prive.js)
        manquants = [r for r in ('data/local/noms-proteges.txt', 'work/consentements.json')
                     if not os.path.isfile(os.path.join(RACINE, *r.split('/')))]
        if manquants:
            sys.stderr.reconfigure(encoding='utf-8', errors='replace') if hasattr(sys.stderr, 'reconfigure') else None
            sys.exit("ARRÊT : registre absent : le restaurer sur la machine maître (Mac) depuis la sauvegarde chiffrée (" + ', '.join(manquants)
                     + ' introuvable(s)). Procédure : SYNC-PC-MAC.md.')
    {'registre': cmd_registre, 'associer': cmd_associer, 'traiter': cmd_traiter, 'rapport': cmd_rapport}[o.commande](o)


if __name__ == '__main__':
    main()
