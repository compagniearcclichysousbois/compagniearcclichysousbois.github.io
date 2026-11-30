#!/usr/bin/env python3
"""
Contrôle des vidéos : à relancer AVANT CHAQUE COMMIT (aucune dépendance, Python 3 suffit). Lancé et BLOQUANT dans tools/build.js.

DÉCISION DU 2026-11-30 : AUCUNE VIDÉO n'est publiée sur le site (ni extrait, ni son retiré). Toute vidéo trouvée dans le
projet (docs/, src/ ou ailleurs) ou dans un commit BLOQUE, quelle que soit la liste tools/videos-validees.txt, et
« --valider » est refusé. Les originaux restent dans l'archive des originaux (hors projet), jamais copiés, jamais supprimés.
Les règles ci-dessous ne sont conservées que pour mémoire.

  python tools/verifier-videos.py                    # vidéos du prochain commit (hors dépôt Git : simulation de « git add -A »)
  python tools/verifier-videos.py --tout             # toutes les vidéos versionnées ou versionnables
  python tools/verifier-videos.py --site             # toutes les vidéos de docs/ et src/ (lancé par tools/build.js)
  python tools/verifier-videos.py --inventaire FICHIER...   # LECTURE SEULE : durée, poids, résolution, codec, piste audio,
                                                            # métadonnées (date, GPS, appareil, logiciel). N'écrit rien.
  python tools/verifier-videos.py --valider --categorie extrait-sans-visage FICHIER   # enregistre une vidéo APRÈS accord
  python tools/verifier-videos.py --valider --categorie accord-ecrit FICHIER          # vidéo entière : accord écrit de TOUTES
                                                                                      # les personnes identifiables

Une vidéo n'est acceptée dans le site que si :
  1. son empreinte SHA-256 et son chemin figurent dans tools/videos-validees.txt (après validation écrite du bureau) ;
  2. elle est sous docs/assets/videos/, au format .mp4 (conteneur MP4, vidéo H.264), 720p au maximum (1280 × 720) ;
  3. elle pèse moins de 20 Mo (GitHub refuse 100 Mo ; le site vise des pages légères) ;
  4. elle ne contient AUCUNE métadonnée : pas de date de prise de vue (horodatages mvhd/tkhd/mdhd à zéro), pas de GPS
     (©xyz, loci), pas d'appareil (©mak, ©mod), pas de logiciel (©too), pas de bloc udta / meta / XMP ;
  5. catégorie « extrait-sans-visage » : AUCUNE piste audio (le son d'origine est retiré) ;
     catégorie « accord-ecrit » : piste audio admise (sous-titres exigés par le build si une parole est audible) ;
  6. elle ne correspond à aucun original de l'archive des originaux (hors projet) et n'est pas un lien vers un fichier extérieur.
Toute autre vidéo bloque (code 1). Les originaux restent dans l'archive des originaux (hors projet).

Dossier de l'archive des originaux (hors projet) : variable d'environnement ARCHIVE_ORIGINAUX, sans valeur par défaut.
"""
import argparse, datetime, hashlib, os, struct, subprocess, sys, tempfile

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MANIFESTE = os.path.join(RACINE, 'tools', 'videos-validees.txt')
ARCHIVE = os.environ.get('ARCHIVE_ORIGINAUX') or None   # l'archive des originaux (hors projet) ; aucune valeur par défaut
DOSSIER_VIDEOS = 'docs/assets/videos/'
EXT_VIDEOS = ('.mp4', '.m4v', '.mov', '.3gp', '.3g2', '.webm', '.mkv', '.avi', '.wmv', '.mpg', '.mpeg', '.ts', '.mts', '.m2ts', '.flv', '.ogv')
EXT_SURES = ('.json', '.md', '.txt', '.log', '.html', '.js', '.css', '.py', '.pyc', '.xml', '.svg', '.onnx', '.yml', '.csv')
TAILLE_MAX = 20 * 1000 * 1000         # « moins de 20 Mo »
LARGEUR_MAX, HAUTEUR_MAX = 1280, 720   # 720p au maximum (portrait accepté : 720 × 1280)
CATEGORIES = ('extrait-sans-visage', 'accord-ecrit')
MARQUES_IMAGES = (b'heic', b'heix', b'heim', b'heis', b'hevc', b'hevx', b'mif1', b'msf1', b'avif', b'avis')
EPOQUE_MP4 = datetime.datetime(1904, 1, 1)
CONTENEURS = {b'moov', b'trak', b'mdia', b'minf', b'stbl', b'edts', b'dinf', b'udta', b'mvex', b'moof', b'traf', b'tref'}


def sha256(chemin):
    m = hashlib.sha256()
    with open(chemin, 'rb') as f:
        for bloc in iter(lambda: f.read(1 << 20), b''):
            m.update(bloc)
    return m.hexdigest()


def signature_video(chemin):
    """Vrai pour un fichier vidéo, même renommé ou sans extension (MP4/MOV/3GP, WebM/MKV, AVI, MPEG-TS…).
    Les images HEIC/AVIF (aussi en « ftyp ») restent du ressort de tools/verifier-images.py."""
    if chemin.lower().endswith(EXT_VIDEOS):
        return True
    try:
        with open(chemin, 'rb') as f:
            d = f.read(32)
    except OSError:
        return False
    if d[4:8] == b'ftyp':
        return d[8:12] not in MARQUES_IMAGES
    return (d[:4] == b'\x1aE\xdf\xa3' or (d[:4] == b'RIFF' and d[8:12] == b'AVI ') or d[:4] in (b'\x00\x00\x01\xba', b'\x00\x00\x01\xb3')
            or (len(d) > 0 and d[0] == 0x47 and chemin.lower().endswith(('.ts', '.mts', '.m2ts'))))


# ---------------------------------------------------------------- lecture d'un MP4 (sans dépendance)
def boites(f, debut, fin):
    """Itère sur les boîtes ISO-BMFF entre deux positions : (type, position des données, taille des données)."""
    pos = debut
    while pos + 8 <= fin:
        f.seek(pos)
        en_tete = f.read(8)
        if len(en_tete) < 8:
            return
        taille, typ = struct.unpack('>I4s', en_tete)
        entete = 8
        if taille == 1:
            taille = struct.unpack('>Q', f.read(8))[0]; entete = 16
        elif taille == 0:
            taille = fin - pos
        if taille < entete:
            return
        yield typ, pos + entete, taille - entete
        pos += taille


def date_mp4(sec):
    if not sec:
        return None
    try:
        return (EPOQUE_MP4 + datetime.timedelta(seconds=sec)).strftime('%Y-%m-%d %H:%M:%S UTC')
    except OverflowError:
        return f'valeur {sec}'


def analyser(chemin):
    """Inventaire en lecture seule d'un fichier MP4/MOV : renvoie un dict (aucune écriture)."""
    info = {'fichier': chemin, 'octets': os.path.getsize(chemin), 'pistes': [], 'metadonnees': [], 'erreurs': [], 'duree_s': None}
    with open(chemin, 'rb') as f:
        f.seek(0, 2); fin = f.tell()
        racine = list(boites(f, 0, fin))
        types = [t for t, _, _ in racine]
        if b'ftyp' not in types:
            info['erreurs'].append('pas un conteneur MP4/MOV (boîte ftyp absente)')
            return info
        for t, p, n in racine:
            if t == b'ftyp':
                f.seek(p); info['marque'] = f.read(4).decode('latin-1')
            elif t == b'uuid':
                f.seek(p); u = f.read(16).hex()
                info['metadonnees'].append('bloc XMP (uuid)' if u == 'be7acfcb97a942e89c71999491e3afac' else f'bloc uuid {u}')
            elif t == b'meta':
                info['metadonnees'].append('bloc meta à la racine')
        moov = [(p, n) for t, p, n in racine if t == b'moov']
        if not moov:
            info['erreurs'].append('boîte moov absente'); return info
        info['moov_avant_mdat'] = types.index(b'moov') < (types.index(b'mdat') if b'mdat' in types else 1 << 30)

        def lire_temps(p, version):
            f.seek(p + 4)
            if version == 1:
                c, m = struct.unpack('>QQ', f.read(16))
            else:
                c, m = struct.unpack('>II', f.read(8))
            return c, m

        def parcourir(p, n, piste=None, chemin_b=''):
            for t, q, m in boites(f, p, p + n):
                nom = t.decode('latin-1')
                if t == b'mvhd':
                    f.seek(q); v = f.read(1)[0]
                    c, mo = lire_temps(q, v)
                    f.seek(q + (20 if v == 1 else 12)); echelle = struct.unpack('>I', f.read(4))[0]
                    duree = struct.unpack('>Q' if v == 1 else '>I', f.read(8 if v == 1 else 4))[0]
                    info['duree_s'] = round(duree / echelle, 2) if echelle else None
                    for etiquette, val in (('création', c), ('modification', mo)):
                        if val:
                            info['metadonnees'].append(f'date de {etiquette} (mvhd) : {date_mp4(val)}')
                elif t in (b'tkhd', b'mdhd'):
                    f.seek(q); v = f.read(1)[0]
                    c, mo = lire_temps(q, v)
                    for etiquette, val in (('création', c), ('modification', mo)):
                        if val:
                            info['metadonnees'].append(f'date de {etiquette} ({nom}) : {date_mp4(val)}')
                    if t == b'tkhd' and piste is not None:
                        f.seek(q + m - 8); lw, lh = struct.unpack('>II', f.read(8))
                        piste['largeur'], piste['hauteur'] = lw >> 16, lh >> 16
                elif t == b'hdlr' and piste is not None:
                    f.seek(q + 8); piste['type'] = f.read(4).decode('latin-1')
                elif t == b'stsd' and piste is not None:
                    f.seek(q + 8)
                    for t2, q2, m2 in boites(f, q + 8, q + m):
                        piste['codec'] = t2.decode('latin-1')
                        if piste.get('type') == 'soun' and m2 >= 28:
                            f.seek(q2 + 16); canaux = struct.unpack('>H', f.read(2))[0]
                            f.seek(q2 + 24); freq = struct.unpack('>I', f.read(4))[0] >> 16
                            piste['canaux'], piste['frequence'] = canaux, freq
                        elif piste.get('type') == 'vide' and m2 >= 28:
                            f.seek(q2 + 24); piste['largeur_codee'], piste['hauteur_codee'] = struct.unpack('>HH', f.read(4))
                        break
                elif t == b'trak':
                    nouvelle = {}
                    parcourir(q, m, nouvelle, chemin_b + '/trak')
                    info['pistes'].append(nouvelle)
                elif t == b'udta':
                    contenu = [b.decode('latin-1') for b, _, _ in boites(f, q, q + m)]
                    if m > 0:
                        info['metadonnees'].append(f'bloc udta ({", ".join(contenu) or "données"})')
                        for b, q2, m2 in boites(f, q, q + m):
                            if b in (b'\xa9xyz', b'loci'):
                                f.seek(q2); brut = f.read(min(m2, 64))
                                info['metadonnees'].append('POSITION GPS : ' + brut[4:].decode('latin-1', 'replace').strip('\x00 '))
                            elif b in (b'\xa9mak', b'\xa9mod', b'\xa9too', b'\xa9day', b'\xa9swr', b'\xa9cmt', b'\xa9nam', b'\xa9ART'):
                                f.seek(q2); brut = f.read(min(m2, 120))
                                info['metadonnees'].append(f'{b.decode("latin-1")} : ' + brut[4:].decode('utf-8', 'replace').strip('\x00 '))
                elif t == b'meta':
                    f.seek(q); brut = f.read(min(m, 4096))
                    cles = [k for k in (b'com.apple.quicktime.location.ISO6709', b'com.apple.quicktime.make', b'com.apple.quicktime.model',
                                        b'com.apple.quicktime.software', b'com.apple.quicktime.creationdate', b'com.android.version') if k in brut]
                    info['metadonnees'].append('bloc meta' + (' : ' + ', '.join(k.decode() for k in cles) if cles else ''))
                elif t in CONTENEURS:
                    parcourir(q, m, piste, chemin_b + '/' + nom)
        for p, n in moov:
            parcourir(p, n)
    return info


def resume(info):
    lignes = [f"Fichier : {info['fichier']}", f"Poids : {info['octets']} octets ({info['octets'] / 1e6:.1f} Mo)"]
    if info['erreurs']:
        return '\n'.join(lignes + ['ERREUR : ' + e for e in info['erreurs']])
    lignes.append(f"Durée : {info['duree_s']} s" if info['duree_s'] is not None else 'Durée : inconnue')
    lignes.append(f"Marque du conteneur : {info.get('marque', '?')} ; index (moov) {'au début' if info.get('moov_avant_mdat') else 'à la fin'}")
    for i, p in enumerate(info['pistes'], 1):
        if p.get('type') == 'vide':
            lignes.append(f"Piste {i} : vidéo {p.get('codec', '?')} {p.get('largeur_codee', p.get('largeur'))} × {p.get('hauteur_codee', p.get('hauteur'))} (affichage {p.get('largeur')} × {p.get('hauteur')})")
        elif p.get('type') == 'soun':
            lignes.append(f"Piste {i} : AUDIO {p.get('codec', '?')}, {p.get('canaux', '?')} canal(aux), {p.get('frequence', '?')} Hz")
        else:
            lignes.append(f"Piste {i} : {p.get('type', '?')} {p.get('codec', '')}")
    lignes.append('Métadonnées : ' + ('aucune' if not info['metadonnees'] else '\n  - ' + '\n  - '.join(info['metadonnees'])))
    return '\n'.join(lignes)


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


def ecrire_manifeste(m):
    entete = ('# Vidéos autorisées dans le dépôt (empreinte SHA-256, chemin, catégorie).\n'
              '# Ne jamais éditer à la main : utiliser  python tools/verifier-videos.py --valider --categorie ... FICHIER\n'
              '# extrait-sans-visage : extrait sans visage reconnaissable ni son d\'origine, validé par écrit par le bureau.\n'
              '# accord-ecrit : vidéo publiée avec l\'accord écrit de toutes les personnes identifiables.\n')
    with open(MANIFESTE, 'w', encoding='utf-8', newline='\n') as f:
        f.write(entete + ''.join(f'{h}  {c}  {cat}\n' for c, (h, cat) in sorted(m.items())))


CACHE = os.path.join(RACINE, 'work', 'cache-empreintes-videos.json')


def empreintes_originaux():
    """Empreintes des vidéos archivées (originaux). Cache local (work/, jamais versionné) : une empreinte n'est
    recalculée que si la taille ou la date du fichier change (les gros fichiers .MOV de l'archive sont lents à lire)."""
    import json
    try:
        anciennes = json.load(open(CACHE, encoding='utf-8'))
    except (OSError, ValueError):
        anciennes = {}
    vues, nouvelles = set(), {}
    for d in [x for x in (ARCHIVE, os.path.join(RACINE, 'work', 'sources')) if x]:
        if os.path.isdir(d):
            for r, _, fs in os.walk(d):
                for f in fs:
                    p = os.path.join(r, f)
                    # signature lue seulement pour les fichiers sans extension connue (l'archive compte des milliers de photos)
                    connu = f.lower().endswith(('.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.txt', '.json', '.html', '.pdf', '.csv'))
                    if f.lower().endswith(EXT_VIDEOS) or (not connu and signature_video(p)):
                        try:
                            st = os.stat(p); cle = f'{st.st_size}:{st.st_mtime_ns}'
                            h = anciennes[p][1] if p in anciennes and anciennes[p][0] == cle else sha256(p)
                            nouvelles[p] = [cle, h]; vues.add(h)
                        except OSError:
                            pass
    if not (ARCHIVE and os.path.isdir(ARCHIVE)):
        # archive des originaux (hors projet) non accessible : les empreintes connues restent la référence
        for p, v in anciennes.items():
            if p not in nouvelles:
                nouvelles[p] = v; vues.add(v[1])
    if os.path.isdir(os.path.dirname(CACHE)):
        json.dump(nouvelles, open(CACHE, 'w', encoding='utf-8'))
    return vues


# ---------------------------------------------------------------- liste des fichiers
def git(*args, git_dir=None):
    base = ['git'] + ([f'--git-dir={git_dir}', f'--work-tree={RACINE}'] if git_dir else ['-C', RACINE])
    return subprocess.run(base + list(args), capture_output=True, text=True, encoding='utf-8').stdout.splitlines()


def est_lien(p):
    if os.path.islink(p) or (hasattr(os.path, 'isjunction') and os.path.isjunction(p)):
        return True
    return os.path.normcase(os.path.realpath(p)) != os.path.normcase(os.path.abspath(p))


def fichiers_site():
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
    if subprocess.run(['git', '-C', RACINE, 'rev-parse', '--show-toplevel'], capture_output=True, text=True).returncode == 0:
        if tout:
            return git('ls-files', '-co', '--exclude-standard'), 'dépôt Git : fichiers versionnés et versionnables'
        return git('diff', '--cached', '--name-only', '--diff-filter=ACMRT'), 'dépôt Git : fichiers indexés pour le prochain commit'
    with tempfile.TemporaryDirectory() as t:
        subprocess.run(['git', 'init', '-q', '--bare', t], check=True)
        return git('ls-files', '-o', '--exclude-standard', git_dir=t), 'pas encore de dépôt Git : simulation de « git add -A »'


def controler(rel, manif, originaux):
    return ['VIDÉO INTERDITE : aucune vidéo n\'est publiée sur le site (décision du 2026-11-30) — retirer ce fichier du projet '
            '(l\'original reste dans l\'archive des originaux, hors projet)']
    p = os.path.join(RACINE, rel)
    if not os.path.normcase(os.path.realpath(p)).startswith(os.path.normcase(os.path.realpath(RACINE)) + os.sep):
        return ['FICHIER HORS PROJET (lien vers ' + os.path.realpath(p) + ')']
    if est_lien(p):
        return ['LIEN (symbolique ou jonction) : interdit']
    try:
        h = sha256(p)
    except OSError as e:
        return [f'ILLISIBLE ({e.strerror}) : contrôle impossible']
    if h in originaux:
        return ['ORIGINAL (empreinte identique à une vidéo archivée hors projet) : jamais dans le projet']
    erreurs = []
    if not rel.lower().endswith('.mp4'):
        erreurs.append('format non autorisé (seul .mp4, H.264, est accepté)')
    if not rel.startswith(DOSSIER_VIDEOS):
        erreurs.append('emplacement non autorisé (vidéos : docs/assets/videos/AAAA/album/)')
    cat = None
    if rel not in manif:
        erreurs.append('absente de tools/videos-validees.txt (aucune vidéo sans validation écrite du bureau)')
    elif manif[rel][0] != h:
        erreurs.append('contenu modifié depuis la validation (empreinte différente)')
    else:
        cat = manif[rel][1]
        if cat not in CATEGORIES:
            erreurs.append(f'catégorie « {cat} » inconnue ({", ".join(CATEGORIES)})')
    taille = os.path.getsize(p)
    if taille >= TAILLE_MAX:
        erreurs.append(f'trop lourde : {taille / 1e6:.1f} Mo (maximum : moins de {TAILLE_MAX / 1e6:.0f} Mo)')
    info = analyser(p)
    erreurs += info['erreurs']
    if not info['erreurs']:
        videos = [t for t in info['pistes'] if t.get('type') == 'vide']
        audios = [t for t in info['pistes'] if t.get('type') == 'soun']
        autres = [t for t in info['pistes'] if t.get('type') not in ('vide', 'soun')]
        if len(videos) != 1:
            erreurs.append(f'{len(videos)} piste(s) vidéo (une seule attendue)')
        for v in videos:
            if v.get('codec') not in ('avc1', 'avc3'):
                erreurs.append(f'codec vidéo {v.get("codec")} : H.264 (avc1) attendu')
            lw, lh = v.get('largeur_codee') or v.get('largeur') or 0, v.get('hauteur_codee') or v.get('hauteur') or 0
            if max(lw, lh) > LARGEUR_MAX or min(lw, lh) > HAUTEUR_MAX:
                erreurs.append(f'résolution {lw} × {lh} : 720p au maximum (1280 × 720)')
        if audios and cat != 'accord-ecrit':
            erreurs.append('piste AUDIO présente : un extrait se publie sans le son d\'origine')
        if autres:
            erreurs.append('piste(s) supplémentaire(s) : ' + ', '.join(str(t.get('type')) for t in autres))
        if info['metadonnees']:
            erreurs.append('métadonnées présentes : ' + ' ; '.join(info['metadonnees']))
    return erreurs


def main():
    a = argparse.ArgumentParser(description='Contrôle des vidéos avant commit et inventaire en lecture seule.')
    a.add_argument('--tout', action='store_true')
    a.add_argument('--site', action='store_true')
    a.add_argument('--inventaire', action='store_true', help='décrit les fichiers indiqués sans rien écrire')
    a.add_argument('--valider', action='store_true')
    a.add_argument('--categorie', choices=CATEGORIES)
    a.add_argument('fichiers', nargs='*', metavar='FICHIER')
    o = a.parse_args()

    if o.inventaire:
        if not o.fichiers:
            sys.exit('Indiquer les fichiers à décrire.')
        for f in o.fichiers:
            print(resume(analyser(f)) + '\n')
        return

    if o.valider:
        sys.exit('REFUSÉ : aucune vidéo n\'est publiée sur le site (décision du 2026-11-30). Rien n\'a été enregistré.')
    if o.valider:
        originaux = empreintes_originaux()
        if not o.fichiers or not o.categorie:
            sys.exit('Indiquer --categorie et les fichiers à valider (uniquement après accord écrit du bureau).')
        manif = lire_manifeste(); refus = 0
        for f in o.fichiers:
            ab = os.path.abspath(f)
            rel = os.path.relpath(ab, RACINE).replace('\\', '/')
            if not os.path.normcase(ab).startswith(os.path.normcase(RACINE + os.sep)):
                print(f'REFUSÉ  {f} : hors du projet'); refus += 1; continue
            manif_test = dict(manif); manif_test[rel] = (sha256(ab), o.categorie)
            err = controler(rel, manif_test, originaux)
            if err:
                print(f'REFUSÉ  {rel}\n  - ' + '\n  - '.join(err)); refus += 1
            else:
                manif[rel] = manif_test[rel]; print(f'validé  {rel}  ({o.categorie})')
        ecrire_manifeste(manif)
        sys.exit(1 if refus else 0)

    if o.site:
        liste, liens, mode = fichiers_site()
        # tout le projet, pas seulement le site : une vidéo n'a sa place nulle part dans le projet
        for r, ds, fs in os.walk(RACINE, followlinks=False):
            ds[:] = [d for d in ds if d not in ('.git', 'node_modules', '.playwright-profile')]
            for f in fs:
                rel = os.path.relpath(os.path.join(r, f), RACINE).replace('\\', '/')
                # hors docs/ et src/ (contrôlés en entier) : on écarte d'emblée les types courants sans risque, pour
                # que le build reste rapide ; tout autre fichier (sans extension, extension inconnue) est contrôlé par signature
                if rel not in liste and rel not in liens and not f.lower().endswith(EXT_SURES):
                    liste.append(rel)
        mode = 'projet entier (docs/, src/ et tous les autres dossiers)'
    else:
        liste, mode = fichiers_candidats(o.tout)
        liens = [f for f in liste if os.path.lexists(os.path.join(RACINE, f)) and est_lien(os.path.join(RACINE, f))]
        liste = [f for f in liste if f not in liens]
    videos = sorted(f for f in liste if os.path.isfile(os.path.join(RACINE, f)) and signature_video(os.path.join(RACINE, f)))
    manif = lire_manifeste()
    originaux = empreintes_originaux() if videos else set()   # empreintes calculées seulement s'il y a des vidéos à contrôler
    print(f'Mode : {mode}\nVidéos contrôlées : {len(videos)}  ({len(manif)} vidéo(s) validée(s) dans tools/videos-validees.txt)')
    bloque = 0
    for rel in sorted(liens):
        if signature_video(os.path.join(RACINE, rel)) or rel.lower().endswith(EXT_VIDEOS):
            print(f'  BLOQUÉ  {rel}\n            - LIEN interdit'); bloque += 1
    for rel in videos:
        err = controler(rel, manif, originaux)
        print(('  OK      ' if not err else '  BLOQUÉ  ') + rel + ('' if not err else '\n            - ' + '\n            - '.join(err)))
        bloque += bool(err)
    if bloque:
        print(f'\n{bloque} vidéo(s) bloquée(s) : ' + ('SITE REFUSÉ.' if o.site else 'COMMIT REFUSÉ.')); sys.exit(1)
    print('\nToutes les vidéos sont conformes.')


if __name__ == '__main__':
    main()
