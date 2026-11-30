#!/usr/bin/env python3
"""
Floutage des visages avant publication : méthode par DÉSIGNATION.

Règle :
  - tout visage est FLOUTÉ par défaut ;
  - seuls restent nets les visages que le responsable désigne, un par un : enfants et adultes
    DE LA COMPAGNIE dont l'autorisation est signée (feuille des parents pour un mineur) ou l'accord recueilli ;
  - les enfants et adultes d'autres clubs restent floutés dans tous les cas ;
  - un visage ne peut être désigné « net » que si le registre privé work/consentements.json indique
    que la feuille d'autorisation couvre le site internet, avec sa durée (sinon : refus) ;
  - l'outil ne devine ni l'âge, ni le club, ni l'accord d'une personne : sans désignation, c'est flou.

Les originaux restent HORS du projet (archive). L'outil lit des copies de travail hors projet
et refuse toute source située dans le projet. Les fiches de désignation et les planches avant/après
montrent des visages non floutés : elles sont écrites dans le dossier « controle » de la liste, hors projet.

Trois étapes (voir AJOUTER_UN_RESULTAT.md, section 5) :

  1. python tools/flouter-photos.py detecter --liste work/listes/bal-2026.json
       détecte et numérote (1, 2, 3…, de gauche à droite) les visages de chaque photo ;
       écrit work/visages/<album>/<photo>.json (numéro, position, état « flou » par défaut) ;
       produit une fiche par photo (cadres numérotés + visages agrandis) et un index.html.
       Une désignation existante n'est jamais écrasée (--redetecter pour repartir de zéro).

  2. python tools/flouter-photos.py designer --liste work/listes/bal-2026.json "bal-2026-03 : nets 2 et 5 ; bal-2026-07 : aucun net"
       enregistre la réponse du responsable. Tout visage non cité reste flou.
       Facultatif : « bal-2026-04 : aucun net faux 3 » = le cadre 3 n'est pas un visage (cible, objet) : non flouté.
       Réversible : relancer avec une autre réponse (l'historique est gardé dans le fichier JSON).

  3. python tools/flouter-photos.py generer --liste work/listes/bal-2026.json
       versions finales : flou fort sur tous les visages sauf ceux désignés « net »
       et sur les zones de texte ; WebP 480 / 960 / 1600 px ; AUCUNE métadonnée
       (EXIF, GPS, miniature, XMP, ICC) ; noms neutres <photo>-<largeur>.webp.
       Planches avant/après dans le dossier « controle » (hors projet).

Fichier liste (JSON) :
  {
    "source":   "<archive des originaux>/…/sources/2026/bal-des-debutants",       (hors projet)
    "sortie":   "work/photos-floutees/2026/bal-des-debutants",
    "controle": "<archive des originaux>/…/designation/2026-bal-des-debutants",   (hors projet)
    "prefixe":  "bal-2026",
    "photos": [
      { "fichier": "IMG-xxxx.jpg", "nom": "bal-2026-01" },
      { "fichier": "IMG-yyyy.jpg", "zones": [[x, y, l, h]], "zones_texte": [[x, y, l, h, "plaque"]], "recadrage": [x, y, l, h] }
    ]
  }
  - zones       : visage non détecté à ajouter (numéroté avec les autres, flou par défaut)
  - zones_texte : texte identifiant (plaque, nom sur un maillot, dossard…) : TOUJOURS flouté
  - recadrage   : rectangle conservé (pixels de l'original), appliqué après le floutage

Dépendances : pip install opencv-python-headless pillow
Modèle : YuNet (OpenCV Zoo), téléchargé automatiquement dans work/models/ au premier lancement.
"""
import argparse, datetime, html, json, os, re, sys, urllib.request
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
import numpy as np
import cv2
from PIL import Image, ImageDraw, ImageFont, ImageOps

RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODELE = os.path.join(RACINE, 'work', 'models', 'face_detection_yunet_2023mar.onnx')
URL_MODELE = 'https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx'
VISAGES = os.path.join(RACINE, 'work', 'visages')
CONSENTEMENTS = os.path.join(RACINE, 'work', 'consentements.json')   # registre privé : jamais versionné ni publié
LARGEURS = (480, 960, 1600)
SEUIL = 0.45            # seuil volontairement bas : mieux vaut numéroter (et flouter) une zone de trop
MARGE_X, MARGE_HAUT, MARGE_BAS = 0.45, 0.70, 0.40
AUJOURDHUI = datetime.date.today().isoformat()


# ---------------------------------------------------------------- détection
def charger_modele():
    if not os.path.exists(MODELE):
        os.makedirs(os.path.dirname(MODELE), exist_ok=True)
        print('Téléchargement du modèle YuNet…')
        urllib.request.urlretrieve(URL_MODELE, MODELE)
    return cv2.FaceDetectorYN.create(MODELE, '', (320, 320), SEUIL, 0.3, 5000)


def detecter_yunet(det, img):
    """Détection multi-échelle, sur l'image et son miroir (profils), avec tuiles pour les petits visages."""
    h, w = img.shape[:2]
    boites = []

    def passe(sous, ox, oy, echelle, miroir):
        sh, sw = sous.shape[:2]
        det.setInputSize((sw, sh))
        _, res = det.detect(sous)
        if res is None:
            return
        for r in res:
            x, y, bw, bh, score = r[0], r[1], r[2], r[3], r[-1]
            if miroir:
                x = sw - x - bw
            boites.append([ox + x / echelle, oy + y / echelle, bw / echelle, bh / echelle, float(score)])

    for cible in (640, 1024, 1600):
        e = cible / max(h, w)
        sous = cv2.resize(img, (int(w * e), int(h * e)), interpolation=cv2.INTER_AREA)
        passe(sous, 0, 0, e, False)
        passe(cv2.flip(sous, 1), 0, 0, e, True)
    # tuiles 2 x 2 avec recouvrement, à pleine résolution (petits visages à l'arrière-plan)
    th, tw = int(h * 0.6), int(w * 0.6)
    for oy in (0, h - th):
        for ox in (0, w - tw):
            tuile = img[oy:oy + th, ox:ox + tw]
            e = min(1.0, 1600 / max(th, tw))
            sous = cv2.resize(tuile, (int(tw * e), int(th * e)), interpolation=cv2.INTER_AREA)
            passe(sous, ox, oy, e, False)
            passe(cv2.flip(sous, 1), ox, oy, e, True)
    return boites


def detecter_profils(img):
    """Détecteur secondaire (cascades de Haar) pour les profils que YuNet manquerait."""
    if not hasattr(cv2, 'CascadeClassifier'):   # absent d'OpenCV 5 : YuNet (miroir + tuiles) suffit
        return []
    gris = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    e = min(1.0, 1400 / max(gris.shape))
    petit = cv2.resize(gris, None, fx=e, fy=e)
    boites = []
    for nom in ('haarcascade_profileface.xml', 'haarcascade_frontalface_alt2.xml'):
        casc = cv2.CascadeClassifier(os.path.join(cv2.data.haarcascades, nom))
        for miroir in (False, True):
            src = cv2.flip(petit, 1) if miroir else petit
            for (x, y, bw, bh) in casc.detectMultiScale(src, 1.08, 6, minSize=(18, 18)):
                if miroir:
                    x = src.shape[1] - x - bw
                boites.append([x / e, y / e, bw / e, bh / e, 0.0])
    return boites


def fusionner(boites, w_img, h_img):
    """Supprime les doublons (même visage vu à plusieurs échelles) sans agrandir les zones.
    Les détections démesurées (plus de 40 % de l'image) à score faible sont des faux positifs."""
    res = []
    for b in sorted(boites, key=lambda b: -b[4]):
        x, y, w, h = b[:4]
        if (w > 0.4 * w_img or h > 0.4 * h_img) and b[4] < 0.8:
            continue
        doublon = False
        for r in res:
            ix = max(0, min(x + w, r[0] + r[2]) - max(x, r[0]))
            iy = max(0, min(y + h, r[1] + r[3]) - max(y, r[1]))
            # recouvrement fort avec une zone déjà retenue : même visage
            if ix * iy > 0.5 * min(w * h, r[2] * r[3]):
                doublon = True
                break
        if not doublon:
            res.append(list(b))
    return res


def elargir(b, w, h):
    x, y, bw, bh = b[:4]
    x0 = max(0, int(x - bw * MARGE_X)); x1 = min(w, int(x + bw * (1 + MARGE_X)))
    y0 = max(0, int(y - bh * MARGE_HAUT)); y1 = min(h, int(y + bh * (1 + MARGE_BAS)))
    return x0, y0, x1, y1


def zone_visage(v, w, h):
    """Zone floutée pour un visage : élargie (cheveux, oreilles) s'il est détecté, exacte s'il est ajouté à la main."""
    if v.get('manuel'):
        return max(0, v['x']), max(0, v['y']), min(w, v['x'] + v['l']), min(h, v['y'] + v['h'])
    return elargir((v['x'], v['y'], v['l'], v['h']), w, h)


# ---------------------------------------------------------------- floutage
def flouter(img, zone, aplat=False, rectangle=False):
    """Flou très fort. Visage : masque elliptique dont le cœur est entièrement couvert. Texte : rectangle entier."""
    x0, y0, x1, y1 = zone
    roi = img[y0:y1, x0:x1]
    if roi.size == 0:
        return
    if aplat:
        couleur = roi.reshape(-1, 3).mean(axis=0)
        flou = np.zeros_like(roi); flou[:] = couleur
    else:
        # réduction à 3 px de large puis agrandissement lissé, puis flou gaussien
        petit = cv2.resize(roi, (3, max(3, int(3 * roi.shape[0] / max(1, roi.shape[1])))), interpolation=cv2.INTER_AREA)
        flou = cv2.resize(petit, (roi.shape[1], roi.shape[0]), interpolation=cv2.INTER_LINEAR)
        k = (max(roi.shape[:2]) // 2) * 2 + 1
        flou = cv2.GaussianBlur(flou, (k, k), 0)
    if rectangle:
        roi[:] = flou
        return
    masque = np.zeros(roi.shape[:2], np.uint8)
    cv2.ellipse(masque, (roi.shape[1] // 2, roi.shape[0] // 2), (roi.shape[1] // 2, roi.shape[0] // 2), 0, 0, 360, 255, -1)
    masque = cv2.GaussianBlur(masque, (0, 0), max(2, roi.shape[1] / 25)).astype(np.float32)[..., None] / 255
    roi[:] = (flou * masque + roi * (1 - masque)).astype(np.uint8)
    cx0, cy0 = int(roi.shape[1] * 0.2), int(roi.shape[0] * 0.2)
    roi[cy0:roi.shape[0] - cy0, cx0:roi.shape[1] - cx0] = flou[cy0:roi.shape[0] - cy0, cx0:roi.shape[1] - cx0]


def sans_metadonnees(chemin):
    """Vérifie qu'un WebP ne contient ni EXIF, ni XMP, ni profil ICC (ni drapeau VP8X les annonçant)."""
    data = open(chemin, 'rb').read()
    if data[:4] != b'RIFF' or data[8:12] != b'WEBP':
        return False, 'pas un WebP'
    i, trouves = 12, []
    while i + 8 <= len(data):
        fourcc, taille = data[i:i + 4], int.from_bytes(data[i + 4:i + 8], 'little')
        if fourcc in (b'EXIF', b'XMP ', b'ICCP'):
            trouves.append(fourcc.decode().strip())
        if fourcc == b'VP8X' and taille >= 1 and data[i + 8] & 0x2C:
            trouves.append('drapeau VP8X')
        i += 8 + taille + (taille & 1)
    return (not trouves), ', '.join(trouves)


# ---------------------------------------------------------------- utilitaires
def police(t):
    for f in ('arialbd.ttf', 'arial.ttf', 'DejaVuSans-Bold.ttf'):
        try:
            return ImageFont.truetype(f, t)
        except OSError:
            pass
    return ImageFont.load_default()


def charger_liste(chemin):
    cfg = json.load(open(chemin, encoding='utf-8'))
    src = os.path.abspath(cfg['source'])
    if os.path.normcase(src).startswith(os.path.normcase(RACINE)):
        sys.exit('La source doit être une copie de travail HORS du projet (les originaux ne doivent jamais y entrer).')
    ctrl = os.path.abspath(cfg.get('controle', ''))
    if not cfg.get('controle') or os.path.normcase(ctrl).startswith(os.path.normcase(RACINE)):
        sys.exit('Le dossier « controle » doit être HORS du projet (les fiches montrent des visages non floutés).')
    album = '-'.join(cfg['sortie'].replace('\\', '/').rstrip('/').split('/')[-2:])
    for n, ph in enumerate(cfg['photos'], 1):
        ph.setdefault('nom', f"{cfg['prefixe']}-{n:02d}")
    return cfg, album


def chemin_visages(album, nom):
    return os.path.join(VISAGES, album, f'{nom}.json')


def lire_image(chemin):
    pil = ImageOps.exif_transpose(Image.open(chemin)).convert('RGB')
    return cv2.cvtColor(np.array(pil), cv2.COLOR_RGB2BGR)


def zones_texte(ph):
    return [{'x': int(z[0]), 'y': int(z[1]), 'l': int(z[2]), 'h': int(z[3]), 'motif': (z[4] if len(z) > 4 else 'texte')}
            for z in ph.get('zones_texte', [])]


# ---------------------------------------------------------------- 1. détecter
def fiche(img, d, titre):
    """Fiche de désignation : photo avec cadres numérotés, puis bandeau des visages agrandis."""
    h, w = img.shape[:2]
    W = 1600; e = W / w
    pil = Image.fromarray(cv2.cvtColor(img, cv2.COLOR_BGR2RGB))
    grande = pil.resize((W, round(h * e)), Image.LANCZOS)
    dr = ImageDraw.Draw(grande)
    f = police(30); ep = 4
    for z in d['zones_texte']:
        dr.rectangle([z['x'] * e, z['y'] * e, (z['x'] + z['l']) * e, (z['y'] + z['h']) * e], outline=(255, 150, 0), width=ep)
        dr.text((z['x'] * e + 3, (z['y'] + z['h']) * e + 2), 'texte', fill=(255, 150, 0), font=police(20))
    vignettes = []
    for v in d['visages']:
        x0, y0, x1, y1 = zone_visage(v, w, h)
        coul = (0, 170, 0) if v['etat'] == 'net' else (130, 130, 130) if v['etat'] == 'faux' else (230, 0, 0)
        dr.rectangle([x0 * e, y0 * e, x1 * e, y1 * e], outline=coul, width=ep)
        lab = str(v['n']); tb = dr.textbbox((0, 0), lab, font=f)
        lx, ly = x0 * e, max(0, y0 * e - (tb[3] + 10))
        dr.rectangle([lx, ly, lx + tb[2] + 12, ly + tb[3] + 8], fill=coul)
        dr.text((lx + 6, ly + 2), lab, fill='white', font=f)
        vignettes.append((v, pil.crop((x0, y0, x1, y1)), coul))
    # bandeau des visages agrandis (pour distinguer les personnes)
    VH = 170; lignes, ligne, lw = [], [], 0
    for v, c, coul in vignettes:
        c = c.resize((max(1, round(c.width * VH / max(1, c.height))), VH), Image.LANCZOS)
        if ligne and lw + c.width + 10 > W:
            lignes.append(ligne); ligne, lw = [], 0
        ligne.append((v, c, coul)); lw += c.width + 10
    if ligne:
        lignes.append(ligne)
    HT = 70; hb = len(lignes) * (VH + 44)
    out = Image.new('RGB', (W, HT + grande.height + hb + (10 if lignes else 0)), 'white')
    od = ImageDraw.Draw(out)
    od.text((10, 8), titre, fill='black', font=police(26))
    od.text((10, 40), 'Rouge = flouté (par défaut)   Vert = désigné net   Gris = pas un visage   Orange = texte toujours flouté', fill=(80, 80, 80), font=police(18))
    out.paste(grande, (0, HT))
    y = HT + grande.height + 10
    for ligne in lignes:
        x = 5
        for v, c, coul in ligne:
            od.rectangle([x, y, x + c.width, y + 34], fill=coul)
            od.text((x + 6, y + 3), f"{v['n']}" + (' (ajouté)' if v.get('manuel') else ''), fill='white', font=police(24))
            out.paste(c, (x, y + 34)); x += c.width + 10
        y += VH + 44
    return out


def ecrire_index(cfg, album, resume):
    ctrl = cfg['controle']
    json.dump(resume, open(os.path.join(ctrl, 'resume.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    lignes = ''.join(f'<section><h2>{html.escape(r["nom"])} : {r["visages"]} visage(s)'
                     + (f', {r["nets"]} désigné(s) net(s)' if r['nets'] else '') + f'</h2><img src="{html.escape(r["nom"])}.jpg" alt=""></section>\n'
                     for r in resume)
    open(os.path.join(ctrl, 'index.html'), 'w', encoding='utf-8').write(
        f'<!doctype html><meta charset="utf-8"><title>{html.escape(album)}</title>'
        '<style>body{font:16px system-ui;margin:20px;max-width:1640px}img{max-width:100%;border:1px solid #ccc}section{margin:0 0 40px}</style>'
        f'<h1>{html.escape(album)} : désignation des visages</h1><p>Document local (visages non floutés) : ne pas diffuser. '
        'Répondre par exemple « 03 : nets 2 et 5 ; 07 : aucun net ». Signaler aussi tout visage sans cadre.</p>\n' + lignes)
    # index général de tous les albums
    racine = os.path.dirname(ctrl)
    albums = sorted(d for d in os.listdir(racine) if os.path.exists(os.path.join(racine, d, 'resume.json')))
    items = ''
    for a in albums:
        rs = json.load(open(os.path.join(racine, a, 'resume.json'), encoding='utf-8'))
        items += (f'<li><a href="{a}/index.html">{a}</a> : {len(rs)} photo(s), {sum(r["visages"] for r in rs)} visage(s) — '
                  + ', '.join(f'{r["nom"]} ({r["visages"]})' for r in rs) + '</li>\n')
    open(os.path.join(racine, 'index.html'), 'w', encoding='utf-8').write(
        '<!doctype html><meta charset="utf-8"><title>Désignation des visages</title><style>body{font:16px system-ui;margin:20px}li{margin:6px 0}</style>'
        '<h1>Désignation des visages, par album</h1><p>Document local (visages non floutés) : ne pas diffuser.</p><ul>' + items + '</ul>')


def cmd_detecter(cfg, album, redetecter):
    det = charger_modele()
    os.makedirs(cfg['controle'], exist_ok=True)
    resume = []
    for ph in cfg['photos']:
        nom = ph['nom']; cj = chemin_visages(album, nom)
        img = lire_image(os.path.join(cfg['source'], ph['fichier'])); h, w = img.shape[:2]
        if os.path.exists(cj) and not redetecter:
            d = json.load(open(cj, encoding='utf-8'))
            if d['taille'] != [w, h]:
                sys.exit(f'{nom} : la taille de la photo a changé depuis la détection : relancer avec --redetecter')
        else:
            b = fusionner(detecter_yunet(det, img) + detecter_profils(img), w, h)
            b = sorted(b, key=lambda r: (r[0] + r[2] / 2, r[1]))
            visages = [{'n': 0, 'x': int(r[0]), 'y': int(r[1]), 'l': int(r[2]), 'h': int(r[3]), 'score': round(r[4], 2), 'etat': 'flou'} for r in b]
            visages += [{'n': 0, 'x': int(z[0]), 'y': int(z[1]), 'l': int(z[2]), 'h': int(z[3]), 'manuel': True, 'etat': 'flou'}
                        for z in ph.get('zones', [])]
            for i, v in enumerate(visages, 1):
                v['n'] = i
            d = {'photo': nom, 'album': album, 'fichier_source': ph['fichier'], 'taille': [w, h], 'detecte_le': AUJOURDHUI,
                 'regle': 'tout visage est flouté sauf ceux désignés « net » par le responsable (personnes de la Compagnie dont l’autorisation est signée ; autres clubs toujours floutés)',
                 'visages': visages, 'historique': []}
        d['zones_texte'] = zones_texte(ph)
        os.makedirs(os.path.dirname(cj), exist_ok=True)
        json.dump(d, open(cj, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
        nets = sum(v['etat'] == 'net' for v in d['visages'])
        fiche(img, d, f"{album}  —  photo {nom}  —  {len(d['visages'])} visage(s) numéroté(s)").save(
            os.path.join(cfg['controle'], f'{nom}.jpg'), quality=85)
        resume.append({'nom': nom, 'visages': len(d['visages']), 'nets': nets, 'textes': len(d['zones_texte'])})
        print(f"{nom} : {len(d['visages'])} visage(s)" + (f', {nets} net(s)' if nets else ''))
    ecrire_index(cfg, album, resume)
    print(f'Fiches de désignation : {cfg["controle"]}\\index.html\nDésignations : {os.path.join(VISAGES, album)}')


# ---------------------------------------------------------------- 2. désigner
def feuille_couvre_le_site():
    """True si le registre privé confirme que la feuille d'autorisation couvre le site internet, pour une durée connue ;
    sinon le motif du refus (texte)."""
    if not os.path.exists(CONSENTEMENTS):
        return 'registre des autorisations absent (work/consentements.json)'
    try:
        reg = json.load(open(CONSENTEMENTS, encoding='utf-8'))
    except ValueError as e:
        return f'registre des autorisations illisible ({e})'
    f = reg.get('feuille') or {}
    if f.get('site_internet') is not True:
        return 'la feuille d’autorisation n’est pas confirmée pour le site internet (work/consentements.json : feuille.site_internet doit valoir true)'
    duree = str(f.get('duree') or '').strip()
    if not duree or '[' in duree:
        return 'durée de l’autorisation non confirmée (work/consentements.json : feuille.duree)'
    # Seules les personnes marquées « oui » peuvent rester nettes ; un adulte n'est « oui » que sur indication du responsable
    oui = [p for p in reg.get('personnes', []) if str(p.get('autorisation')).strip().lower() == 'oui']
    if not oui:
        return 'aucune personne marquée « oui » dans le registre (liste des autorisations signées à fournir)'
    return True


def cmd_designer(cfg, album, texte):
    noms = {ph['nom']: ph for ph in cfg['photos']}

    def trouver(ident):
        if ident in noms:
            return ident
        if ident.isdigit():
            ok = [n for n in noms if re.search(r'(\d+)$', n) and int(re.search(r'(\d+)$', n).group(1)) == int(ident)]
            if len(ok) == 1:
                return ok[0]
        return None

    modifs = []
    feuille_ok = feuille_couvre_le_site()
    for morceau in re.split(r'[;\n]+', texte):
        if not morceau.strip():
            continue
        m = re.match(r'^\s*([\w-]+)\s*:\s*(.+?)\s*$', morceau)
        if not m:
            sys.exit(f'Réponse illisible : « {morceau.strip()} » (forme attendue : « 03 : nets 2 et 5 » ou « 07 : aucun net »)')
        nom = trouver(m.group(1))
        if not nom:
            sys.exit(f'Photo inconnue dans cet album : « {m.group(1)} ». Rien n\'a été modifié.')
        # « nets 2 et 5 » : visages désignés (personnes de la Compagnie autorisées) ; « faux 3 7 » : cadre qui n'est pas un visage (cible, objet) ; « aucun net »
        val = m.group(2).lower()
        partie_net, _, partie_faux = val.partition('faux')
        nets = [] if re.search(r'\baucun', partie_net) else sorted({int(x) for x in re.findall(r'\d+', partie_net)})
        faux = sorted({int(x) for x in re.findall(r'\d+', partie_faux)})
        if set(nets) & set(faux):
            sys.exit(f'{nom} : un même numéro est à la fois « net » et « faux ». Rien n\'a été modifié.')
        d = json.load(open(chemin_visages(album, nom), encoding='utf-8'))
        inconnus = [n for n in nets + faux if n not in {v['n'] for v in d['visages']}]
        if inconnus:
            sys.exit(f'{nom} : visage(s) {inconnus} inexistant(s) sur la fiche. Rien n\'a été modifié.')
        if nets and feuille_ok is not True:
            sys.exit(f'{nom} : aucun visage ne peut être laissé net : {feuille_ok}. Rien n’a été modifié.')
        modifs.append((nom, nets, faux, d))
    for nom, nets, faux, d in modifs:     # tout ou rien : on n'écrit qu'après avoir tout vérifié
        for v in d['visages']:
            v['etat'] = 'net' if v['n'] in nets else 'faux' if v['n'] in faux else 'flou'
        d['historique'].append({'date': AUJOURDHUI, 'nets': nets, 'faux': faux})
        json.dump(d, open(chemin_visages(album, nom), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
        print(f"{nom} : " + (f"nets {', '.join(map(str, nets))}" if nets else 'aucun net')
              + (f" ; pas des visages : {', '.join(map(str, faux))}" if faux else '') + ' ; tous les autres visages floutés')
    print('Rappel : « net » uniquement pour un enfant ou un adulte de la Compagnie dont l’autorisation est signée '
          '(registre work/consentements.json). Jamais pour une personne d’un autre club.')


# ---------------------------------------------------------------- 3. générer
def cmd_generer(cfg, album, aplat):
    sortie = os.path.join(RACINE, cfg['sortie'])
    os.makedirs(sortie, exist_ok=True); os.makedirs(cfg['controle'], exist_ok=True)
    rapport, vignettes = [], []
    for ph in cfg['photos']:
        nom = ph['nom']; cj = chemin_visages(album, nom)
        if not os.path.exists(cj):
            sys.exit(f'{nom} : aucune désignation ({cj}) : lancer d\'abord « detecter ».')
        d = json.load(open(cj, encoding='utf-8'))
        img = lire_image(os.path.join(cfg['source'], ph['fichier'])); h, w = img.shape[:2]
        if d['taille'] != [w, h]:
            sys.exit(f'{nom} : la photo ne correspond plus à la désignation (taille différente) : relancer « detecter --redetecter ».')
        if any(v['etat'] not in ('flou', 'net', 'faux') for v in d['visages']):
            sys.exit(f'{nom} : état de visage inconnu dans {cj} (attendu : flou, net ou faux).')
        avant = img.copy()
        for v in d['visages']:
            if v['etat'] == 'flou':
                flouter(img, zone_visage(v, w, h), aplat)
        for z in zones_texte(ph):
            flouter(img, (max(0, z['x']), max(0, z['y']), min(w, z['x'] + z['l']), min(h, z['y'] + z['h'])), aplat, rectangle=True)
        if ph.get('recadrage'):
            x, y, rw, rh = ph['recadrage']
            img = img[y:y + rh, x:x + rw]
        fini = Image.fromarray(cv2.cvtColor(img, cv2.COLOR_BGR2RGB))   # image neuve : aucune métadonnée héritée
        fichiers = []
        for L in LARGEURS:
            e = min(1.0, L / fini.width)
            v = fini.resize((round(fini.width * e), round(fini.height * e)), Image.LANCZOS)
            dest = os.path.join(sortie, f'{nom}-{L}.webp')
            v.save(dest, 'WEBP', quality=80, method=6)
            ok, quoi = sans_metadonnees(dest)
            if not ok:
                sys.exit(f'Métadonnées restantes dans {dest} : {quoi}')
            fichiers.append(os.path.basename(dest))
        nets = [v['n'] for v in d['visages'] if v['etat'] == 'net']
        vignettes.append((nom, avant, fini, d))
        floutes = sum(v['etat'] == 'flou' for v in d['visages'])
        rapport.append({'photo': nom, 'visages': len(d['visages']), 'floutes': floutes, 'nets': nets,
                        'zones_texte': len(d['zones_texte']), 'fichiers': fichiers})
        print(f"{nom} : {floutes} visage(s) flouté(s)" + (f", net(s) : {nets}" if nets else '') +
              (f", {len(d['zones_texte'])} zone(s) de texte" if d['zones_texte'] else ''))
    # planches avant | après (hors projet)
    H = 520
    for page in range(0, len(vignettes), 3):
        lignes = []
        for nom, avant, fini, d in vignettes[page:page + 3]:
            hh, ww = avant.shape[:2]
            av = fiche(avant, d, '').crop((0, 70, 1600, 70 + round(hh * 1600 / ww)))
            a1 = av.resize((round(av.width * H / av.height), H)); a2 = fini.resize((round(fini.width * H / fini.height), H))
            ligne = Image.new('RGB', (a1.width + a2.width + 30, H + 50), 'white')
            ligne.paste(a1, (0, 50)); ligne.paste(a2, (a1.width + 30, 50))
            nets = [v['n'] for v in d['visages'] if v['etat'] == 'net']
            ImageDraw.Draw(ligne).text((4, 8), f"{nom} — {len(d['visages'])} visage(s), net(s) : {nets or 'aucun'} — avant | après", fill='black', font=police(26))
            lignes.append(ligne)
        W = max(l.width for l in lignes)
        planche = Image.new('RGB', (W, sum(l.height for l in lignes)), 'white')
        y = 0
        for l in lignes:
            planche.paste(l, (0, y)); y += l.height
        planche.save(os.path.join(cfg['controle'], f"avant-apres-{page // 3 + 1}.jpg"), quality=82)
    json.dump(rapport, open(os.path.join(cfg['controle'], 'rapport-generation.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
    print(f'Copies floutées : {sortie}\nPlanches avant/après (hors projet) : {cfg["controle"]}')


def main():
    p = argparse.ArgumentParser(description='Floutage des visages par désignation (défaut : tout flouté).')
    p.add_argument('etape', choices=('detecter', 'designer', 'generer'))
    p.add_argument('reponse', nargs='?', help='pour « designer » : « 03 : nets 2 et 5 ; 07 : aucun net »')
    p.add_argument('--liste', required=True)
    p.add_argument('--redetecter', action='store_true', help='refaire la détection (efface les désignations de ces photos)')
    p.add_argument('--aplat', action='store_true', help='aplat opaque au lieu du flou')
    a = p.parse_intermixed_args()   # la réponse peut être placée avant ou après --liste
    cfg, album = charger_liste(a.liste)
    if a.etape == 'detecter':
        cmd_detecter(cfg, album, a.redetecter)
    elif a.etape == 'designer':
        if not a.reponse:
            sys.exit('Donner la réponse, par exemple : "03 : nets 2 et 5 ; 07 : aucun net"')
        cmd_designer(cfg, album, a.reponse)
    else:
        cmd_generer(cfg, album, a.aplat)


if __name__ == '__main__':
    main()
