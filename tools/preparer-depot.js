#!/usr/bin/env node
// Prépare la copie PROPRE du dépôt de l'aperçu public (work/depot-simule/arbre) à partir du projet.
// Le projet reste la source de vérité : cette copie est entièrement régénérée à chaque lancement
// (seul son dossier .git est conservé), puis construite et vérifiée. Aucun commit, aucun push, aucun remote.
//
//   node tools/preparer-depot.js              -> copie + exclusions + build d'aperçu + vérifications + index Git (git add)
//   node tools/preparer-depot.js --audit      -> idem, puis audit Playwright et contrôle responsive (serveur 127.0.0.1:8091,
//                                                fermé à la fin ; un seul navigateur à la fois)
//
// Code de sortie 1 si une vérification échoue. Rapport : work/depot-simule/rapport-preparation.json (+ .txt).
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
// Garde-fou (SYNC-PC-MAC.md) : jamais de dépôt de publication préparé sans le registre privé
require('./lib/prive').exigerRegistres(ROOT, 'Préparation du dépôt de publication');
const SIMU = path.join(ROOT, 'work', 'depot-simule');
const DEST = path.join(SIMU, 'arbre');
const AUDIT = process.argv.includes('--audit');
const PORT = 8091;
// Seul dépôt distant admis pour la copie (remote « origin ») : le dépôt de publication github.io. Ce script ne pousse rien.
const URL_PUBLICATION = /^(https:\/\/github\.com\/|git@github\.com:)compagniearcclichysousbois\/compagniearcclichysousbois\.github\.io(\.git)?\/?$/i;

/* =====================================================================
   Décisions du responsable appliquées à l'APERÇU PUBLIC (modifier ici, jamais à la main dans la copie)
   ===================================================================== */
// Choix des photos publiées : décision du responsable, source unique data/photos-validees-responsable.json (2026-12-07).
// Une photo n'est publiée que si son dossier y figure et qu'elle n'en est pas exclue (« sauf »).
const PV = require('./photos-validees');
const VALIDEES = PV.lire(ROOT);
// Photos exclues pour une raison TECHNIQUE (fichier absent, non traité). Les photos exclues par le responsable
// (« sauf » du fichier de décision) s'y ajoutent ci-dessous : elles passent par le même test de non-fuite (5h).
// Pour publier une version floutée : mettre { statut: 'floutee' } ET lister ses empreintes (sha256, chemin relatif)
// dans tools/floutees-volontairement.txt ; le test refuse alors toute autre version du fichier.
const PHOTOS_SENSIBLES = {
  // Photos citées dans un album validé le 2026-11-30 mais absentes de l'ancien site : ni dans le registre de provenance,
  // ni floutées et validées (originaux absents du Mac). Non publiables tant qu'elles ne sont pas traitées.
  '2025/tir-du-roy-de-france/01': { statut: 'exclue', motif: 'absente de l\'ancien site, non floutée (originaux absents)' },
  '2025/bouquet-provincial/26': { statut: 'exclue', motif: 'absente de l\'ancien site, non floutée (originaux absents)' },
  '2025/challenge-michel-vicomte/11': { statut: 'exclue', motif: 'absente de l\'ancien site, non floutée (originaux absents)' },
  '2026/bouquet-provincial/33': { statut: 'exclue', motif: 'absente de l\'ancien site, non floutée (originaux absents)' },
  '2026/saint-sebastien/09': { statut: 'exclue', motif: 'absente de l\'ancien site, non floutée (originaux absents)' },
};
for (const ref of PV.exclues(VALIDEES)) PHOTOS_SENSIBLES[ref] = { statut: 'exclue', motif: `hors du choix du responsable (${PV.FICHIER})` };
const FLOUTEES_VOLONTAIREMENT = path.join(ROOT, 'tools', 'floutees-volontairement.txt');
// Personnes affichées en initiale dans l'aperçu tant que leur accord personnel n'est pas écrit (D4).
// Le nom complet est lu dans le registre privé (work/consentements.json, champ nom_prive), jamais écrit ici.
const INITIALE_SEULEMENT = [];
// Texte interdit partout dans ce qui serait commité (D2 : aucun lien ni nom de compte Facebook)
// Les noms de compte et textes interdits sont lus dans le fichier PRIVÉ work/sources-privees.txt (lignes « compte_interdit: … »
// ou « texte_interdit: … »),
// jamais écrits ici : ce script est commité.
const INTERDITS_TEXTE = [/https?:\/\/([a-z]+\.)?(facebook|fb)\.com/i];
{
  const fp = path.join(ROOT, 'work', 'sources-privees.txt');
  if (fs.existsSync(fp)) for (const l of fs.readFileSync(fp, 'utf8').split(/\r?\n/)) {
    const m = /^(?:compte_interdit|texte_interdit):\s*(\S.*)$/.exec(l.trim());
    if (m) INTERDITS_TEXTE.push(new RegExp('(?<![\\p{L}\\d])' + m[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\d])', 'iu'));
  }
}

/* ===================================================================== */
const rapport = { date: new Date().toISOString(), erreurs: [], avertissements: [], etapes: {} };
const err = m => { rapport.erreurs.push(m); console.error('  ✗ ' + m); };
const warn = m => { rapport.avertissements.push(m); console.log('  ! ' + m); };
const titre = t => console.log('\n== ' + t);
const rel = (base, f) => path.relative(base, f).split(path.sep).join('/');
const sha256 = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    const st = fs.lstatSync(p);
    if (st.isSymbolicLink()) throw new Error(`lien symbolique ou jonction refusé : ${p}`);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}
function copier(src, dst, exclure = () => false) {
  const st = fs.lstatSync(src);
  if (st.isSymbolicLink()) throw new Error(`lien symbolique ou jonction refusé : ${src}`);
  if (st.isDirectory()) {
    for (const n of fs.readdirSync(src)) {
      const s = path.join(src, n);
      if (exclure(rel(ROOT, s))) continue;
      copier(s, path.join(dst, n), exclure);
    }
  } else {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}
function git(...args) {
  const r = spawnSync('git', ['-C', DEST, ...args], { encoding: 'utf8', maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} : ${r.stderr.trim()}`);
  return r.stdout;
}
function lancer(cmd, args, opts = {}) {
  return new Promise(res => {
    const p = spawn(cmd, args, { cwd: DEST, env: { ...process.env, ...opts.env }, windowsHide: true });
    let sortie = '';
    p.stdout.on('data', d => { sortie += d; }); p.stderr.on('data', d => { sortie += d; });
    p.on('close', code => res({ code, sortie }));
    p.on('error', e => res({ code: -1, sortie: String(e) }));
  });
}
const python = () => [process.env.PYTHON, 'python', 'py', 'python3'].filter(Boolean)
  .find(c => spawnSync(c, ['--version'], { encoding: 'utf8' }).status === 0);

/* ---------- En-têtes Markdown : déplacer des photos de « photos: » vers « photos_en_attente: » ---------- */
function deplacerPhotos(texte, doitPartir) {
  const nl = texte.includes('\r\n') ? '\r\n' : '\n';
  const L = texte.split(/\r?\n/);
  if (L[0].replace(/^﻿/, '') !== '---') return { texte, partis: [] };
  const fin = L.indexOf('---', 1);
  if (fin < 0) return { texte, partis: [] };
  const cle = l => (/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(l) || [])[1];
  const partis = [];
  let k = null;
  for (let i = 1; i < fin; i++) {
    if (/^\S/.test(L[i])) { k = cle(L[i]); continue; }
    const m = /^\s+-\s+(.+?)\s*$/.exec(L[i]);
    if (k === 'photos' && m && doitPartir(m[1])) partis.push(m[1]);
  }
  if (!partis.length) return { texte, partis };
  const out = []; let insere = false; k = null;
  for (let i = 0; i < L.length; i++) {
    const l = L[i];
    if (i > 0 && i < fin) {
      if (/^\S/.test(l)) {
        k = cle(l);
        if (k === 'couverture' && partis.includes(l.replace(/^couverture\s*:\s*/, '').replace(/^["']|["']$/g, '').trim())) continue;
        out.push(l);
        if (k === 'photos_en_attente') { for (const r of partis) out.push('  - ' + r); insere = true; }
        continue;
      }
      const m = /^\s+-\s+(.+?)\s*$/.exec(l);
      if (k === 'photos' && m && partis.includes(m[1])) continue;
      out.push(l); continue;
    }
    if (i === fin && !insere) { out.push('photos_en_attente:'); for (const r of partis) out.push('  - ' + r); }
    out.push(l);
  }
  return { texte: out.join(nl), partis };
}
const enTete = t => { const m = /^﻿?---\r?\n([\s\S]*?)\r?\n---/.exec(t); return m ? m[1] : ''; };
const valeur = (h, k) => { const m = new RegExp(`^${k}\\s*:\\s*(.*)$`, 'm').exec(h); return m ? m[1].trim().replace(/^["']|["']$/g, '') : undefined; };
const listePhotos = h => {
  const out = []; let k = null;
  for (const l of h.split(/\r?\n/)) {
    if (/^\S/.test(l)) { k = (/^([A-Za-z_][\w-]*)\s*:/.exec(l) || [])[1]; continue; }
    const m = /^\s+-\s+(.+?)\s*$/.exec(l); if (k === 'photos' && m) out.push(m[1]);
  }
  return out;
};
const fichiersDeRef = (racinePhotos, ref) => {
  const dir = path.join(racinePhotos, path.dirname(ref)), base = path.basename(ref);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(n => new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-\\d+\\.(webp|jpe?g|png)$`).test(n)).map(n => path.join(dir, n));
};

(async () => {
  /* ---------- 0. Garde-fous ---------- */
  titre('Garde-fous');
  if (!DEST.startsWith(SIMU + path.sep)) throw new Error('destination hors de work/depot-simule');
  fs.mkdirSync(DEST, { recursive: true });
  if (fs.existsSync(path.join(DEST, '.git'))) {
    const remotes = git('remote').trim().split(/\r?\n/).filter(Boolean);
    if (remotes.length) {
      // Version adaptée au seul dépôt distant github.io : un unique remote « origin » vers ce dépôt, rien d'autre
      const urls = remotes.length === 1 && remotes[0] === 'origin' ? git('remote', 'get-url', '--all', 'origin').trim().split(/\r?\n/) : [];
      const pushs = remotes.length === 1 && remotes[0] === 'origin' ? git('remote', 'get-url', '--push', '--all', 'origin').trim().split(/\r?\n/) : [];
      if (!urls.length || ![...urls, ...pushs].every(u => URL_PUBLICATION.test(u)))
        throw new Error(`la copie a un remote Git non autorisé (${remotes.join(', ')}) : seul « origin » vers compagniearcclichysousbois/compagniearcclichysousbois.github.io est admis`);
      console.log('  .git conservé, remote unique : origin = compagniearcclichysousbois.github.io (aucun push par ce script)');
    } else console.log('  .git conservé, aucun remote');
  } else {
    git('init', '-q', '-b', 'main');
    git('config', 'core.autocrlf', 'false');
    console.log('  dépôt Git local créé (sans remote)');
  }

  /* ---------- 1. Copie depuis le projet ---------- */
  titre('Copie depuis le projet');
  for (const n of fs.readdirSync(DEST)) if (n !== '.git') fs.rmSync(path.join(DEST, n), { recursive: true, force: true });
  const EXCLUS_TOOLS = /^tools\/(node_modules|legacy|__pycache__)(\/|$)|^tools\/package-lock\.json$|\.pyc$/;
  for (const f of ['.gitignore', 'README.md', 'AJOUTER_UN_RESULTAT.md']) copier(path.join(ROOT, f), path.join(DEST, f));
  copier(path.join(ROOT, 'data'), path.join(DEST, 'data'));
  copier(path.join(ROOT, 'src'), path.join(DEST, 'src'));
  copier(path.join(ROOT, 'tools'), path.join(DEST, 'tools'), r => EXCLUS_TOOLS.test(r));
  copier(path.join(ROOT, 'docs', 'assets', 'photos'), path.join(DEST, 'docs', 'assets', 'photos'));
  // Fichiers locaux nécessaires au build et aux contrôles (ignorés par Git, jamais commités)
  for (const f of ['work/consentements.json', 'work/cache-empreintes-originaux.json', 'work/cache-empreintes-videos.json'])
    if (fs.existsSync(path.join(ROOT, f))) copier(path.join(ROOT, f), path.join(DEST, f));
  console.log(`  ${walk(DEST).filter(f => !rel(DEST, f).startsWith('.git/')).length} fichiers copiés`);

  /* ---------- 2. Exclusions de l'aperçu public ---------- */
  titre('Exclusions (photos non validées par le responsable, photos sensibles, bandeau)');
  // docs/assets/photos/.gitignore (dépôt de synchronisation) doit refléter la même décision
  if (fs.readFileSync(path.join(ROOT, PV.GITIGNORE), 'utf8') !== PV.gitignore(VALIDEES))
    err(`${PV.GITIGNORE} ne correspond pas à ${PV.FICHIER} : lancer  node tools/photos-validees.js`);
  const exclusions = { albums: [], photos: [], fichiers_retires: 0 };
  const mdFiles = walk(path.join(DEST, 'data')).filter(f => f.endsWith('.md'));
  for (const f of mdFiles) {
    const t = fs.readFileSync(f, 'utf8'), h = enTete(t);
    if (!h) continue;
    const sel = valeur(h, 'selection_validee');
    const refs = listePhotos(h);
    // « selection_validee » (affichage du build) doit suivre la décision : aucune photo validée dans un album « false »
    if (sel !== undefined && sel !== 'true' && refs.some(r => PV.estValidee(VALIDEES, r)))
      err(`${rel(DEST, f)} : « selection_validee: ${sel} » alors que ${PV.FICHIER} valide des photos de cet album`);
    const nonValide = (sel !== undefined && sel !== 'true') || (refs.length > 0 && !refs.some(r => PV.estValidee(VALIDEES, r)));
    const { texte, partis } = deplacerPhotos(t, ref => nonValide || !PV.estValidee(VALIDEES, ref) || (PHOTOS_SENSIBLES[ref] && PHOTOS_SENSIBLES[ref].statut === 'exclue'));
    if (!partis.length) continue;
    fs.writeFileSync(f, texte);
    if (nonValide) exclusions.albums.push({ fichier: rel(DEST, f), titre: valeur(h, 'titre'), photos_retirees: partis.length });
    else exclusions.photos.push({ fichier: rel(DEST, f), refs: partis });
  }
  // Photos réellement publiées = listes « photos: » après exclusion ; tout autre fichier photo est retiré de la copie
  const PH = path.join(DEST, 'docs', 'assets', 'photos');
  const publiees = new Map(); // ref -> { fichier md, titre }
  for (const f of mdFiles) {
    const h = enTete(fs.readFileSync(f, 'utf8'));
    for (const r of listePhotos(h)) publiees.set(r, { fichier: rel(DEST, f), titre: valeur(h, 'titre') });
  }
  const garder = new Set([...publiees.keys()].flatMap(r => fichiersDeRef(PH, r)));
  for (const f of walk(PH)) if (!garder.has(f)) { fs.rmSync(f, { maxRetries: 10, retryDelay: 200 }); exclusions.fichiers_retires++; }
  // Windows : une suppression peut rester « en attente » si un autre programme (antivirus, indexation) tient le
  // fichier ouvert. On attend qu'il ait vraiment disparu ; sinon arrêt (le build le publierait).
  for (let essai = 0; ; essai++) {
    const restants = walk(PH).filter(f => !garder.has(f));
    if (!restants.length) break;
    if (essai >= 50) throw new Error(`fichiers impossibles à retirer de la copie : ${restants.map(f => rel(DEST, f)).join(', ')}`);
    for (const f of restants) try { fs.rmSync(f, { force: true }); } catch { /* nouvel essai */ }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
  }
  // Dossiers vides
  const purger = d => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); if (fs.statSync(p).isDirectory()) purger(p); } if (d !== PH && !fs.readdirSync(d).length) fs.rmdirSync(d); };
  if (fs.existsSync(PH)) purger(PH);
  // Photo du bandeau d'accueil : retirée si elle n'est pas publiée
  {
    const fc = path.join(DEST, 'data', 'club.json');
    const club = JSON.parse(fs.readFileSync(fc, 'utf8'));
    if (club.photo_accueil && !publiees.has(club.photo_accueil)) {
      exclusions.bandeau_accueil = `retiré (${club.photo_accueil} : album non validé)`;
      delete club.photo_accueil; delete club.photo_accueil_alt;
      fs.writeFileSync(fc, JSON.stringify(club, null, 2) + '\n');
    } else exclusions.bandeau_accueil = club.photo_accueil ? `conservé (${club.photo_accueil})` : 'aucun';
    // Photos de pages (« photo: ») non publiées : refus
    for (const f of walk(path.join(DEST, 'data', 'pages')).filter(x => x.endsWith('.md'))) {
      const p = valeur(enTete(fs.readFileSync(f, 'utf8')), 'photo');
      if (p && !publiees.has(p)) err(`${rel(DEST, f)} : photo de page « ${p} » non publiée`);
    }
  }
  // Manifeste de la copie (tools/images-validees.txt) : sans les empreintes des photos sensibles exclues
  {
    const fm = path.join(DEST, 'tools', 'images-validees.txt');
    const bases = Object.entries(PHOTOS_SENSIBLES).filter(([, d]) => d.statut === 'exclue').map(([r]) => `docs/assets/photos/${r}-`);
    const lignes = fs.readFileSync(fm, 'utf8').split(/\r?\n/);
    const gardees = lignes.filter(l => { const m = /^[0-9a-f]{64}\s+(\S+)/.exec(l.trim()); return !(m && bases.some(b => m[1].startsWith(b))); });
    exclusions.manifeste_lignes_retirees = lignes.length - gardees.length;
    fs.writeFileSync(fm, gardees.join('\n'));
  }
  rapport.exclusions = exclusions;
  console.log(`  ${exclusions.albums.length} album(s) non validé(s) sans photo ; photos sensibles retirées : ${exclusions.photos.flatMap(x => x.refs).join(', ') || 'aucune'}`);
  console.log(`  ${exclusions.fichiers_retires} fichier(s) image retiré(s) de la copie ; bandeau d'accueil : ${exclusions.bandeau_accueil}`);
  console.log(`  manifeste de la copie : ${exclusions.manifeste_lignes_retirees} empreinte(s) de photos exclues retirée(s)`);

  /* ---------- 2 bis. Données publiques : rien de ce qui est masqué sur le site (copie seulement, jamais les sources) ---------- */
  // Le dépôt public contient data/ : les entrées non validées (« valide » ou « confirme » à false), les propositions en
  // attente, les remarques internes (« _aide… », « _note… ») et les noms de l'encadrement sans accord en sont retirés.
  // Le build qui suit doit donner les mêmes pages (ces éléments n'y apparaissent déjà pas).
  titre('Données publiques (entrées masquées retirées de la copie)');
  {
    const retraits = [];
    const nettoyer = (o, ou) => {
      if (Array.isArray(o)) return o.filter((v, i) => {
        if (v && typeof v === 'object' && (v.valide === false || v.confirme === false)) { retraits.push(`${ou}[${i}]${v.id ? ` (${v.id})` : v.titre ? ` (${v.titre})` : ''}`); return false; }
        return true;
      }).map((v, i) => nettoyer(v, `${ou}[${i}]`));
      if (o && typeof o === 'object') {
        const r = {};
        for (const [k, v] of Object.entries(o)) {
          if (/^_(aide|note|regle|avertissement)/.test(k)) { retraits.push(`${ou}.${k} (remarque interne)`); continue; }
          if (v && typeof v === 'object' && !Array.isArray(v) && (v.valide === false || v.confirme === false)) { retraits.push(`${ou}.${k}`); continue; }
          r[k] = nettoyer(v, `${ou}.${k}`);
        }
        return r;
      }
      return o;
    };
    // histoire-generale.json : la page en relecture (« relecture: true ») et ses données sont publiées dans la copie,
    // sans aucune entrée « valide: false » (ex. schéma du jeu beursault) ; disciplines et crédits des images : idem.
    for (const nom of ['club.json', 'histoire.json', 'histoire-generale.json', 'disciplines.json', 'credits-images.json']) {
      const f = path.join(DEST, 'data', nom);
      if (!fs.existsSync(f)) continue;
      let d = nettoyer(JSON.parse(fs.readFileSync(f, 'utf8')), nom);
      // Encadrement : sans accord personnel « oui », prénom + initiale seulement (comme sur le site)
      if (nom === 'club.json' && d.encadrement && Array.isArray(d.encadrement.membres)) d.encadrement.membres = d.encadrement.membres.map((m, i) => {
        if (String(m.accord_personnel || '').trim().toLowerCase() === 'oui' || !String(m.nom || '').trim()) return m;
        retraits.push(`club.json.encadrement.membres[${i}].nom (nom complet sans accord : initiale seulement)`);
        return { ...m, nom: String(m.nom).trim().charAt(0).toUpperCase() + '.' };
      });
      fs.writeFileSync(f, JSON.stringify(d, null, 2) + '\n');
    }
    // Rendez-vous annuels masqués faute de date : fichier retiré de la copie
    const dirA = path.join(DEST, 'data', 'evenements', 'annuels');
    if (fs.existsSync(dirA)) for (const n of fs.readdirSync(dirA).filter(x => x.endsWith('.md'))) {
      const t = fs.readFileSync(path.join(dirA, n), 'utf8');
      if (/^masque_sans_date:\s*true\s*$/m.test(t) && !/^(date_2027|prochaine_date):\s*["']?\d{4}/m.test(t)) { fs.rmSync(path.join(dirA, n)); retraits.push(`data/evenements/annuels/${n} (rendez-vous masqué, date à fournir)`); }
    }
    rapport.donnees_publiques_retraits = retraits;
    console.log(`  ${retraits.length} élément(s) retiré(s) de la copie publique de data/ (liste : rapport-preparation.json)`);
  }

  /* ---------- 3. Build d'aperçu et contrôle des images ---------- */
  titre('Build d\'aperçu (node tools/build.js, sans --production)');
  const b = await lancer(process.execPath, ['tools/build.js']);
  fs.writeFileSync(path.join(SIMU, 'build-apercu.log'), b.sortie + `\nexit=${b.code}\n`);
  rapport.etapes.build = { code: b.code, validation: /✓ Validation réussie/.test(b.sortie) };
  if (b.code !== 0) err(`build en échec (code ${b.code}) : voir work/depot-simule/build-apercu.log`); else console.log('  ✓ build réussi');
  const PY = python();
  if (!PY) err('Python introuvable : verifier-images.py non lancé');
  else {
    const v = await lancer(PY, ['tools/verifier-images.py', '--site']);
    fs.writeFileSync(path.join(SIMU, 'verifier-images.log'), v.sortie + `\nexit=${v.code}\n`);
    rapport.etapes.verifier_images = { code: v.code, resume: (v.sortie.match(/Images contrôlées : \d+/) || [''])[0], conclusion: v.sortie.trim().split(/\r?\n/).pop() };
    if (v.code !== 0) err('verifier-images.py --site en échec : voir work/depot-simule/verifier-images.log'); else console.log(`  ✓ verifier-images.py --site : ${rapport.etapes.verifier_images.resume}`);
  }

  /* ---------- 4. Index Git (ce qui serait commité) ---------- */
  titre('Index Git (aucun commit)');
  // Rapports techniques du build (references/a-completer.json, a-confirmer.json) : versionnés dans le dépôt privé,
  // jamais dans le dépôt de publication. Ils sont retirés de la copie après le build.
  fs.rmSync(path.join(DEST, 'references'), { recursive: true, force: true });
  git('read-tree', '--empty');
  git('add', '-A');
  const suivis = git('ls-files', '-z').split('\0').filter(Boolean).sort();
  let octets = 0;
  const lignes = suivis.map(f => { const s = fs.statSync(path.join(DEST, f)).size; octets += s; return `${String(s).padStart(9)}  ${f}`; });
  fs.writeFileSync(path.join(SIMU, 'fichiers-commites.txt'), lignes.join('\n') + `\n\n${suivis.length} fichiers, ${octets} octets\n`);
  rapport.fichiers = { nombre: suivis.length, octets, liste: 'work/depot-simule/fichiers-commites.txt' };
  if (PY) {
    const v2 = await lancer(PY, ['tools/verifier-images.py']);
    rapport.etapes.verifier_images_index = { code: v2.code, conclusion: v2.sortie.trim().split(/\r?\n/).pop() };
    fs.appendFileSync(path.join(SIMU, 'verifier-images.log'), '\n--- contrôle pré-commit (fichiers indexés) ---\n' + v2.sortie + `\nexit=${v2.code}\n`);
    if (v2.code !== 0) err('verifier-images.py (fichiers indexés) en échec');
  }
  console.log(`  ${suivis.length} fichiers, ${(octets / 1048576).toFixed(2)} Mio`);

  /* ---------- 5. Vérifications ---------- */
  titre('Vérifications');
  // 5a. Fichiers exclus
  const INTERDITS_CHEMIN = [/^work\//, /^references\//, /^data\/local\//, /consentement/i, /noms-proteges/i, /\.pdf$/i,
    /\.(mp4|m4v|mov|qt|webm|mkv|avi|wmv|mpe?g|3gp|3g2|mts|m2ts|flv|f4v|ogv|vob|asf)$/i, /node_modules\//, /(^|\/)\.env/, /(^|\/)CNAME$/i,
    /originaux/i, /\.playwright/, /password|mot.?de.?passe|mdp/i, /^tools\/legacy\//, /\.zip$/i, /\.onnx$/i, /__pycache__|\.pyc$/,
    /ancien-site-bruts/i, /^photos/, /photos-en-attente/, /(^|\/)auth\//, /\.log$/i, /package-lock\.json$/];
  const horsListe = suivis.filter(f => INTERDITS_CHEMIN.some(r => r.test(f)));
  rapport.verif_fichiers_exclus = horsListe.length ? horsListe : 'OK';
  horsListe.forEach(f => err(`fichier exclu présent dans l'index : ${f}`));
  // 5b. CNAME absent partout
  const cnames = walk(DEST).filter(f => !rel(DEST, f).startsWith('.git/') && /^CNAME$/i.test(path.basename(f)));
  rapport.cname = cnames.length ? cnames.map(f => rel(DEST, f)) : 'absent';
  cnames.forEach(f => err(`CNAME présent : ${rel(DEST, f)}`));
  // 5c. noindex sur toutes les pages, robots.txt, pas de sitemap, pas de domaine de production
  const DOCS = path.join(DEST, 'docs');
  const pages = walk(DOCS).filter(f => f.endsWith('.html'));
  const sansNoindex = pages.filter(f => !fs.readFileSync(f, 'utf8').includes('<meta name="robots" content="noindex, nofollow">'));
  const robots = fs.existsSync(path.join(DOCS, 'robots.txt')) ? fs.readFileSync(path.join(DOCS, 'robots.txt'), 'utf8') : '';
  const club = JSON.parse(fs.readFileSync(path.join(DEST, 'data', 'club.json'), 'utf8'));
  const domaineProd = new URL(club.site_url).hostname.replace(/^www\./, '');
  const avecDomaine = walk(DOCS).filter(f => /\.(html|xml|txt|json|js|css|webmanifest)$/.test(f) && fs.readFileSync(f, 'utf8').includes(domaineProd));
  rapport.noindex = { pages: pages.length, sans_noindex: sansNoindex.map(f => rel(DEST, f)), robots_disallow: /^User-agent: \*\nDisallow: \/\n$/.test(robots), sitemap: fs.existsSync(path.join(DOCS, 'sitemap.xml')), domaine_production: avecDomaine.map(f => rel(DEST, f)) };
  sansNoindex.forEach(f => err(`page sans noindex, nofollow : ${rel(DEST, f)}`));
  if (!rapport.noindex.robots_disallow) err('robots.txt n\'interdit pas tout le site');
  if (rapport.noindex.sitemap) err('sitemap.xml présent dans l\'aperçu');
  avecDomaine.forEach(f => err(`domaine de production dans ${rel(DEST, f)}`));
  // 5d. Secrets et texte interdit dans les fichiers commités (texte seulement)
  const TEXTE = /\.(html|md|json|js|css|txt|xml|py|yml|yaml|svg|webmanifest|gitignore)$|^\.gitignore$/i;
  const SECRETS = [[/gh[pousr]_[A-Za-z0-9]{30,}/, 'jeton GitHub'], [/github_pat_[A-Za-z0-9_]{20,}/, 'jeton GitHub'], [/AKIA[0-9A-Z]{16}/, 'clé AWS'],
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'clé privée'], [/\b(password|passwd|pwd|mot de passe|mdp)\s*[:=]\s*["']?[^\s"'<]{4,}/i, 'mot de passe'],
    [/\b(api[_-]?key|secret|token)\s*[:=]\s*["'][A-Za-z0-9_\-]{16,}["']/i, 'clé ou jeton'], [/xox[baprs]-[A-Za-z0-9-]{10,}/, 'jeton Slack'],
    [/\b\d{6}[A-Z]\b/, 'numéro de licence FFTA possible']];
  const autorise = new Set([club.web3forms_cle].filter(Boolean)); // clé Web3Forms publique par conception
  const secrets = [], emails = new Map(), interdits = [];
  for (const f of suivis.filter(x => TEXTE.test(x) || TEXTE.test(path.basename(x)))) {
    const t = fs.readFileSync(path.join(DEST, f), 'utf8');
    t.split(/\r?\n/).forEach((l, i) => {
      for (const [r, nom] of SECRETS) { const m = r.exec(l); if (m && ![...autorise].some(a => m[0].includes(a))) secrets.push(`${f}:${i + 1} ${nom} « ${m[0].slice(0, 40)} »`); }
      for (const r of INTERDITS_TEXTE) if (r.test(l)) interdits.push(`${f}:${i + 1} (texte interdit n° ${INTERDITS_TEXTE.indexOf(r) + 1})`);
      for (const m of l.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) { const e = m[0].toLowerCase(); if (!emails.has(e)) emails.set(e, new Set()); emails.get(e).add(f); }
    });
  }
  const emailsOk = new Set([String(club.email_contact).toLowerCase()]);
  const emailsAutres = [...emails.keys()].filter(e => !emailsOk.has(e) && !/noreply|example\.(com|org)|@users\.noreply\.github\.com$/.test(e));
  rapport.secrets = secrets.length ? secrets : 'aucun';
  rapport.texte_interdit = interdits.length ? interdits : 'aucun';
  rapport.emails = Object.fromEntries([...emails].map(([e, s]) => [e, s.size + ' fichier(s)']));
  secrets.forEach(s => err(`secret possible : ${s}`));
  interdits.forEach(s => err(`texte interdit (lien ou compte Facebook) : ${s}`));
  emailsAutres.forEach(e => warn(`adresse e-mail autre que celle de contact : ${e} (${[...emails.get(e)].join(', ')})`));
  // 5d bis. Noms des sous-dossiers de l'archive des originaux : jamais dans un fichier commité. Ils sont lus dans le
  // fichier PRIVÉ data/local/sources-archive.json (racine « CieArcCsB-… » et dossiers « …originaux… »), et toute autre
  // racine « CieArcCsB-… » est aussi refusée. Seul nom admis : le dossier générique des fichiers de l'ancien site.
  const DOSSIERS_AUTORISES = new Set(['CieArcCsB-ancien-site']);
  const nomsArchive = new Set();
  {
    const fsa = path.join(ROOT, 'data', 'local', 'sources-archive.json');
    if (!fs.existsSync(fsa)) warn('data/local/sources-archive.json absent : contrôle des noms de dossiers de l\'archive limité au motif « CieArcCsB-… »');
    else {
      const sa = JSON.parse(fs.readFileSync(fsa, 'utf8'));
      const motifs = Object.values(sa.photos_triees || {}).map(v => v.source).concat((sa.ancien_site_sources_locales || {}).motifs || []);
      for (const m of motifs) for (const seg of m.split('/')) if (!seg.includes('{') && (/^CieArcCsB-/.test(seg) || /originaux/i.test(seg))) nomsArchive.add(seg);
    }
  }
  for (const n of DOSSIERS_AUTORISES) nomsArchive.delete(n);
  const dossiersArchive = [];
  for (const f of suivis.filter(x => TEXTE.test(x) || TEXTE.test(path.basename(x)))) {
    fs.readFileSync(path.join(DEST, f), 'utf8').split(/\r?\n/).forEach((l, i) => {
      const vus = new Set([...l.matchAll(/CieArcCsB-[A-Za-z0-9_.-]+/g)].map(m => m[0]).filter(n => !DOSSIERS_AUTORISES.has(n)));
      for (const n of nomsArchive) if (l.includes(n)) vus.add(n);
      for (const n of vus) dossiersArchive.push(`${f}:${i + 1} « ${n} »`);
    });
  }
  rapport.noms_dossiers_archive = { controles: nomsArchive.size, autorises: [...DOSSIERS_AUTORISES], occurrences: dossiersArchive.length ? dossiersArchive : 'aucune' };
  dossiersArchive.forEach(s => err(`nom de dossier de l'archive des originaux : ${s}`));
  console.log(`  noms de dossiers de l'archive : ${nomsArchive.size} contrôlé(s), ${dossiersArchive.length} occurrence(s)`);
  // 5e. Noms : formes protégées (registre privé + noms-proteges.txt) absentes ; inventaire des noms affichés
  const reg = fs.existsSync(path.join(DEST, 'work', 'consentements.json')) ? JSON.parse(fs.readFileSync(path.join(DEST, 'work', 'consentements.json'), 'utf8')) : { personnes: [] };
  const proteges = [];
  const fnp = path.join(DEST, 'data', 'local', 'noms-proteges.txt');
  if (fs.existsSync(fnp)) for (const l of fs.readFileSync(fnp, 'utf8').split(/\r?\n/)) { const s = l.trim(); if (s && !s.startsWith('#') && !s.startsWith('=')) proteges.push(s); }
  for (const p of reg.personnes || []) if (INITIALE_SEULEMENT.includes(p.prenom) && p.nom_prive) proteges.push(`${p.prenom} ${p.nom_prive}`);
  const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ');
  const fuites = [];
  for (const f of suivis.filter(x => TEXTE.test(x))) {
    const t = norm(fs.readFileSync(path.join(DEST, f), 'utf8').replace(/<[^>]+>/g, ' '));
    for (const n of new Set(proteges)) if (n.includes(' ') && t.includes(norm(n))) fuites.push(`${f} : « ${n.split(' ')[0]} ${n.split(' ').slice(1).map(x => x[0]).join('')}. » en nom complet`);
  }
  rapport.noms_proteges = { controles: new Set(proteges).size, fuites: fuites.length ? fuites : 'aucune' };
  fuites.forEach(e => err(`nom protégé : ${e}`));
  for (const p of INITIALE_SEULEMENT) {
    const nb = pages.filter(f => fs.readFileSync(f, 'utf8').includes(`${p} ${(reg.personnes || []).find(x => x.prenom === p)?.initiale || ''}.`)).length;
    rapport.noms_proteges[`${p}_en_initiale_pages`] = nb;
  }
  // Inventaire des noms visibles (texte des pages + JSON-LD)
  const STOP = new Set(['TAE', 'FFTA', 'CNIL', 'RNA', 'SIRET', 'SIREN', 'URL', 'HTML', 'PDF', 'FAQ', 'II', 'III', 'IV', 'CD', 'USA', 'RGPD', 'NB', 'TTC', 'HT', 'ID', 'OK']);
  const noms = new Map();
  const ajouter = (forme, nom, page) => { const k = `${forme}|${nom}`; if (!noms.has(k)) noms.set(k, new Set()); noms.get(k).add(page); };
  for (const f of pages) {
    const page = '/' + rel(DOCS, f).replace(/index\.html$/, '');
    const t = fs.readFileSync(f, 'utf8').replace(/<script(?![^>]*ld\+json)[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&').replace(/&nbsp;|\s+/g, ' ');
    for (const m of t.matchAll(/\b([A-ZÀ-Ý][a-zà-ÿ]+(?:-[A-ZÀ-Ý][a-zà-ÿ]+)?(?: [A-ZÀ-Ý][a-zà-ÿ]+)?) ((?:(?:DE|DU|LE|LA|D')\s?)?[A-ZÀ-Ý][A-ZÀ-Ý'-]{2,}(?: [A-ZÀ-Ý][A-ZÀ-Ý'-]{1,})*)\b/g))
      if (!STOP.has(m[2]) && !/^(Saison|Championnat|Coupe|Tir|Trophée|Classement|Concours|Prix|Bouquet|Equipe|Équipe)$/.test(m[1])) ajouter('nom complet', `${m[1]} ${m[2]}`, page);
    for (const m of t.matchAll(/\b([A-ZÀ-Ý][a-zà-ÿ]+(?:-[A-ZÀ-Ý][a-zà-ÿ]+)?) ([A-ZÀ-Ý])\.(?=[\s,;:)\]»]|$)/g))
      if (!/^(M|Mme|Mlle|St|Ste)$/.test(m[1])) ajouter('prénom + initiale', `${m[1]} ${m[2]}.`, page);
  }
  rapport.noms_affiches = [...noms].map(([k, s]) => { const [forme, nom] = k.split('|'); return { nom, forme, pages: s.size }; }).sort((a, b) => a.forme.localeCompare(b.forme) || a.nom.localeCompare(b.nom));
  // 5f. Photos publiées par album, compteurs, couvertures
  const parAlbum = new Map();
  for (const [r, info] of publiees) { const k = `${info.titre} (${info.fichier})`; parAlbum.set(k, (parAlbum.get(k) || 0) + 1); }
  rapport.photos_publiees = Object.fromEntries([...parAlbum].sort());
  for (const [r] of publiees) if (!fichiersDeRef(PH, r).length) err(`photo listée sans fichier : ${r}`);
  // 5g. [À COMPLÉTER] visibles
  const todos = new Map(); let occ = 0;
  for (const f of pages) for (const m of fs.readFileSync(f, 'utf8').matchAll(/<mark class="todo[^"]*">\[À COMPLÉTER : ([^\]]*)\]<\/mark>/g)) { occ++; todos.set(m[1], (todos.get(m[1]) || 0) + 1); }
  rapport.a_completer_visibles = { occurrences: occ, distincts: todos.size, liste: Object.fromEntries([...todos].sort()) };
  const aConfirmer = pages.filter(f => fs.readFileSync(f, 'utf8').includes('[À CONFIRMER'));
  if (aConfirmer.length) err(`[À CONFIRMER] visible sur ${aConfirmer.length} page(s)`);
  // 5h. Photos sensibles (exclusions techniques et « sauf » du fichier de décision) : version floutée volontaire seulement, ou exclusion totale
  const listeFloutees = new Map();
  if (fs.existsSync(FLOUTEES_VOLONTAIREMENT)) for (const l of fs.readFileSync(FLOUTEES_VOLONTAIREMENT, 'utf8').split(/\r?\n/)) { const m = /^([0-9a-f]{64})\s+(\S+)/.exec(l.trim()); if (m) listeFloutees.set(m[2], m[1]); }
  const manifeste = new Map();
  // Manifeste COMPLET du projet (celui de la copie n'a plus les empreintes des photos exclues)
  for (const l of fs.readFileSync(path.join(ROOT, 'tools', 'images-validees.txt'), 'utf8').split(/\r?\n/)) { const m = /^([0-9a-f]{64})\s+(\S+)/.exec(l.trim()); if (m) manifeste.set(m[2], m[1]); }
  const tousHash = new Map(); // sha -> fichier (docs de la copie)
  for (const f of walk(DOCS)) if (/\.(webp|jpe?g|png)$/i.test(f)) tousHash.set(sha256(f), rel(DEST, f));
  rapport.test_photos_sensibles = {};
  for (const [ref, d] of Object.entries(PHOTOS_SENSIBLES)) {
    const base = path.basename(ref), res = { statut_attendu: d.statut };
    const presents = fichiersDeRef(PH, ref).map(f => rel(DEST, f));
    // Chemin complet de la photo (« 2025/bouquet-provincial/26- ») : un nom court comme « 26 » apparaît partout dans le texte
    const nonFloutes = [...manifeste].filter(([p]) => p.includes(`/${ref}-`)).map(([p, h]) => [p, h]);
    const references = pages.filter(f => fs.readFileSync(f, 'utf8').includes(`/${ref}-`)).map(f => rel(DEST, f));
    const nonFloutesPublies = nonFloutes.filter(([, h]) => tousHash.has(h) && listeFloutees.get(tousHash.get(h)) !== h).map(([p]) => p);
    if (d.statut === 'exclue') {
      res.fichiers_dans_la_copie = presents; res.pages_qui_la_citent = references; res.versions_non_floutees_trouvees = nonFloutesPublies;
      res.verdict = !presents.length && !references.length && !nonFloutesPublies.length && !publiees.has(ref) ? 'OK : exclue (aucun fichier, aucune page, aucune empreinte de la version non floutée)' : 'ÉCHEC';
    } else {
      const ko = presents.filter(p => listeFloutees.get(p) !== sha256(path.join(DEST, p)));
      res.fichiers = presents; res.non_conformes = ko; res.versions_non_floutees_trouvees = nonFloutesPublies;
      res.verdict = presents.length && !ko.length && !nonFloutesPublies.length ? 'OK : seules les versions floutées volontairement sont publiées' : 'ÉCHEC';
    }
    if (res.verdict === 'ÉCHEC') err(`photo sensible ${ref} : ${JSON.stringify(res)}`);
    rapport.test_photos_sensibles[ref] = res;
  }
  console.log(`  fichiers exclus : ${horsListe.length ? 'ÉCHEC' : 'OK'} ; CNAME : ${cnames.length ? 'PRÉSENT' : 'absent'} ; noindex : ${pages.length - sansNoindex.length}/${pages.length} pages`);
  console.log(`  secrets : ${secrets.length} ; Facebook : ${interdits.length} ; noms protégés en clair : ${fuites.length} ; [À COMPLÉTER] visibles : ${occ} (${todos.size} distincts)`);
  for (const [r, v] of Object.entries(rapport.test_photos_sensibles)) console.log(`  ${path.basename(r)} : ${v.verdict}`);

  /* ---------- 6. Audit et responsive (option --audit) ---------- */
  if (AUDIT && !rapport.erreurs.length) {
    titre(`Audit et responsive (serveur temporaire 127.0.0.1:${PORT})`);
    const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
    const srv = http.createServer((q, r) => {
      let p = decodeURIComponent(q.url.split('?')[0]);
      let f = path.join(DOCS, p);
      if (!f.startsWith(DOCS)) { r.writeHead(403); return r.end(); }
      if (p.endsWith('/')) f = path.join(f, 'index.html');
      else if (fs.existsSync(f) && fs.statSync(f).isDirectory()) { r.writeHead(301, { Location: p + '/' }); return r.end(); }
      fs.readFile(f, (e, d) => {
        if (e) { r.writeHead(404, { 'Content-Type': TYPES['.html'] }); return r.end(fs.existsSync(path.join(DOCS, '404.html')) ? fs.readFileSync(path.join(DOCS, '404.html')) : ''); }
        r.writeHead(200, { 'Content-Type': TYPES[path.extname(f).toLowerCase()] || 'application/octet-stream' }); r.end(d);
      });
    });
    await new Promise(res => srv.listen({ port: PORT, host: '127.0.0.1', backlog: 128 }, res));
    try {
      const env = { PORT: String(PORT), NODE_PATH: path.join(ROOT, 'tools', 'node_modules'), ALBUM_TEST: '/actualites/2026/bal-des-debutants/' };
      fs.rmSync(path.join(SIMU, 'audit'), { recursive: true, force: true });
      const a = await lancer(process.execPath, [path.join(ROOT, 'tools', 'audit.js'), path.join(SIMU, 'audit')], { env });
      fs.writeFileSync(path.join(SIMU, 'audit.log'), a.sortie + `\nexit=${a.code}\n`);
      rapport.etapes.audit = { code: a.code, conclusion: (a.sortie.match(/Aucun problème détecté\.|\d+ problème[^\n]*/) || ['voir audit.log'])[0], visionneuse: (a.sortie.match(/Visionneuse : [^\n]*/) || [''])[0] };
      if (a.code !== 0) err('audit.js en échec : voir work/depot-simule/audit.log'); else console.log(`  audit : ${rapport.etapes.audit.conclusion} ; ${rapport.etapes.audit.visionneuse}`);
      fs.rmSync(path.join(SIMU, 'responsive'), { recursive: true, force: true });
      const rs = await lancer(process.execPath, [path.join(SIMU, 'responsive.js'), path.join(SIMU, 'responsive')], { env });
      fs.writeFileSync(path.join(SIMU, 'responsive.log'), rs.sortie + `\nexit=${rs.code}\n`);
      let res = {};
      try { res = JSON.parse(fs.readFileSync(path.join(SIMU, 'responsive', 'resultats.json'), 'utf8')); } catch { /* signalé ci-dessous */ }
      const deb = (res.resume || []).filter(x => x.debordement > 0).map(x => `${x.largeur}px ${x.page} : ${x.debordement}px`);
      rapport.etapes.responsive = { code: rs.code, defilement_horizontal: deb.length ? deb : 'aucun (7 largeurs)', defauts: (res.defauts || []).length };
      if (rs.code !== 0) err('responsive.js en échec : voir work/depot-simule/responsive.log');
      deb.forEach(d => err(`défilement horizontal : ${d}`));
      console.log(`  responsive : défilement horizontal ${deb.length ? deb.join(', ') : 'aucun'} ; ${(res.defauts || []).length} remarque(s), voir work/depot-simule/responsive.log`);
    } finally { await new Promise(res => srv.close(res)); console.log(`  (serveur ${PORT} fermé)`); }
  }

  /* ---------- Rapport ---------- */
  fs.writeFileSync(path.join(SIMU, 'rapport-preparation.json'), JSON.stringify(rapport, null, 1));
  console.log(`\nRapport : work/depot-simule/rapport-preparation.json`);
  console.log(rapport.erreurs.length ? `\n✗ ${rapport.erreurs.length} vérification(s) en échec.` : '\n✓ Copie prête. Rien n\'a été commité ni publié.');
  process.exit(rapport.erreurs.length ? 1 : 0);
})().catch(e => { console.error('\n✗ ' + (e.stack || e)); process.exit(1); });
