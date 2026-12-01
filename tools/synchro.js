#!/usr/bin/env node
// Synchronisation du dépôt privé « ciearccsb » : contrôles en LECTURE SEULE.
// Depuis le 2026-11-30, le Mac est la machine maître (registre, noms protégés, photos, docs/, publication) ;
// le PC est gelé et ne sert plus que d'archive : aucun commit depuis le PC.
// Procédure complète : SYNC-PC-MAC.md (à la racine du projet).
//
//   node tools/synchro.js debut    en arrivant sur une machine : réglages, avance ou retard sur GitHub, catégorie B
//   node tools/synchro.js fin      avant de quitter la machine : tout est-il commité et envoyé ? (passage de témoin)
//   node tools/synchro.js commit   contrôle de l'index ; lancé à chaque commit par le hook tools/hooks/pre-commit
//   node tools/synchro.js push     avant un envoi : dépôt privé, auteurs, contenu de chaque commit à envoyer
//   node tools/synchro.js audit    contrôles des chemins et du contenu sur TOUS les fichiers versionnés
//   option --sans-reseau           (debut, fin) : pas de « git fetch » ; l'état de GitHub affiché peut être ancien
//
// Ce script ne pousse jamais et ne commite jamais. Ses seules écritures : « git fetch » (debut, fin, push), qui met à
// jour la référence origin/main sans toucher aux fichiers, et, à l'étape commit sur la machine maître quand docs/ est
// dans l'index, une régénération de docs/ (node tools/build.js) pour vérifier qu'elle redonne exactement l'index.
// Code de sortie : 0 = rien de bloquant ; 1 = ARRÊT (au moins un point bloquant) ; 2 = commande inconnue.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const P = require('./lib/prive'); // catégorie B : listes, sommes de contrôle, garde-fou « registre absent »

const ROOT = path.resolve(__dirname, '..');
const DEPOT = 'compagniearcclichysousbois/ciearccsb';
const URL_DEPOT = /^(https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)compagniearcclichysousbois\/ciearccsb(\.git)?\/?$/i;
const EMAIL_AUTEUR = '362323171+compagniearcclichysousbois@users.noreply.github.com';
const BRANCHE = 'main';
const BRANCHE_SAUVEGARDE = 'sauvegarde-locale-ne-pas-pousser';
const HOOKS = 'tools/hooks';
const HOOKS_REQUIS = ['pre-commit', 'pre-push'];
const PC = process.platform === 'win32';
const MAC = process.platform === 'darwin';
const MAITRE = MAC; // machine maître depuis le 2026-11-30 ; le PC est gelé (archive seulement)
const MACHINE = PC ? 'PC (Windows, gelé : archive)' : MAC ? 'Mac (machine maître)' : process.platform;
const PYTHON = process.env.PYTHON || (PC ? 'python' : 'python3'); // sous Windows, « python3 » peut n'être qu'un raccourci du Microsoft Store

// Fichiers qui ne doivent JAMAIS entrer dans ce dépôt, quel que soit le .gitignore (protège aussi contre « git add -f »)
const VIDEO = /\.(mp4|m4v|mov|qt|webm|mkv|avi|wmv|mpe?g|3gp|3g2|mts|m2ts|flv|f4v|ogv|vob|asf)$/i;
const INTERDITS_CHEMIN = [
  [/^work\//, 'dossier de travail local work/'],
  [/^data\/local\//, 'données locales sensibles data/local/'],
  [/^references\/(?!(a-confirmer|a-completer)\.json$)/, 'references/ (seuls a-confirmer.json et a-completer.json sont versionnés)'],
  [/consentement/i, 'registre des autorisations'],
  [/noms-proteges/i, 'liste des noms protégés'],
  [/sources-privees/i, 'sources privées'],
  [/cache-empreintes/i, 'empreintes des originaux'],
  [/ciearccsb-prive|\.7z$/i, 'archive chiffrée de la catégorie B'],
  [/\.(zip|rar|tar|tgz)$/i, 'archive'],
  [/\.pdf$/i, 'PDF (les fiches officielles contiennent des numéros de licence)'],
  [VIDEO, 'vidéo (aucune vidéo, décision du 2026-11-30)'],
  [/(^|\/)\.env($|\.)|\.env$/i, 'variables d\'environnement'],
  [/(^|\/)auth\//, 'identifiants'],
  [/\.playwright/, 'session de navigation'],
  [/password|mot.?de.?passe|mdp/i, 'fichier de mots de passe'],
  [/(^|\/)CNAME$/i, 'CNAME (aucun domaine)'],
  [/originaux/i, 'originaux'],
  [/ancien-site-bruts|CieArcCsB-ancien-site/i, 'fichiers bruts de l\'ancien site'],
  [/^photos|(^|\/)photos-en-attente\//, 'photos hors du site'],
  [/(^|\/)node_modules\//, 'node_modules'],
  [/^tools\/legacy\//, 'tools/legacy'],
  [/\.onnx$/i, 'modèle de détection'],
  [/__pycache__|\.pyc$/, 'cache Python'],
  [/\.log$/i, 'journal'],
  [/\.stackdump$|(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$|(^|\/)\._/i, 'fichier système'],
];
// Fichiers qui portent les règles de sécurité : toute modification est signalée pour relecture
const REGLES_SECURITE = /^(\.gitignore|\.gitattributes|docs\/assets\/photos\/\.gitignore|tools\/hooks\/.*|tools\/synchro\.js|tools\/installer-hooks\.js|CLAUDE\.md)$/;
// Contenu interdit (lignes ajoutées) ; mêmes motifs que tools/preparer-depot.js, plus les chemins locaux et téléphones
const REGLES_TEXTE = [
  [/(?<![A-Za-z0-9])[A-Za-z]:[\\/](?![\\/])/, 'chemin local (lecteur Windows)'],
  [/(?<![\w.\/-])\/(Users|home)\/[A-Za-z0-9][\w.-]*/, 'chemin local (dossier personnel)'],
  [/gh[pousr]_[A-Za-z0-9]{30,}/, 'jeton GitHub'],
  [/github_pat_[A-Za-z0-9_]{20,}/, 'jeton GitHub'],
  [/AKIA[0-9A-Z]{16}/, 'clé AWS'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'clé privée'],
  [/\b(password|passwd|pwd|mot de passe|mdp)\s*[:=]\s*["']?[^\s"'<]{4,}/i, 'mot de passe'],
  [/\b(api[_-]?key|secret|token)\s*[:=]\s*["'][A-Za-z0-9_\-]{16,}["']/i, 'clé ou jeton'],
  [/xox[baprs]-[A-Za-z0-9-]{10,}/, 'jeton Slack'],
  [/\b\d{6}[A-Z]\b/, 'numéro de licence FFTA possible'],
  [/(?<![\w+])(?:\+33[\s.]?|0)[1-9](?:[\s.-]?\d{2}){4}(?!\w)/, 'numéro de téléphone'],
  [/https?:\/\/([a-z]+\.)?(facebook|fb)\.com/i, 'lien Facebook (interdit)'],
];
const SANS_CONTROLE_TEXTE = /^tools\/package-lock\.json$/; // produit par npm (sommes d'intégrité)
const TAILLE_MAX = 25 * 1024 * 1024;
const TAILLE_ALERTE = 5 * 1024 * 1024;
const MAX_DETAILS = 15;

/* ---------- Outils ---------- */
function git(args, opts = {}) {
  const r = spawnSync('git', ['-C', ROOT, '-c', 'core.quotepath=false', '-c', 'color.ui=never', ...args], {
    encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024, input: opts.input, timeout: opts.timeout || 120000,
    env: Object.assign({}, process.env, { GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' }),
  });
  return { code: r.status, out: r.stdout || '', err: ((r.stderr || '') + (r.error ? ' ' + r.error.message : '')).trim() };
}
const gitOut = (...a) => git(a).out.trim();
const sha12 = s => s.slice(0, 12);
const unquote = p => (p.startsWith('"') && p.endsWith('"') ? p.slice(1, -1).replace(/\\(["\\])/g, '$1').replace(/\\t/g, '\t') : p);

let nbArret = 0, nbAvert = 0;
const SYMBOLE = { ok: '✓', info: '·', avert: '!', arret: '✗' };
function dire(niveau, texte, details = []) {
  if (niveau === 'arret') nbArret++;
  if (niveau === 'avert') nbAvert++;
  const prefixe = niveau === 'arret' ? 'ARRÊT : ' : niveau === 'avert' ? 'attention : ' : '';
  console.log(`  ${SYMBOLE[niveau]} ${prefixe}${texte}`);
  details.slice(0, MAX_DETAILS).forEach(d => console.log(`      ${d}`));
  if (details.length > MAX_DETAILS) console.log(`      … et ${details.length - MAX_DETAILS} autre(s)`);
}
const titre = t => console.log('\n' + t);

function lireJSON(rel) {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8')); } catch (e) { return null; }
}
const club = lireJSON('data/club.json') || {};
const EMAIL_CONTACT = String(club.email_contact || '').toLowerCase();
const EMAIL_PRO = (() => { // adresse de la configuration globale (jamais écrite dans le dépôt) : ne doit jamais apparaître ici
  const e = git(['config', '--global', '--get', 'user.email']).out.trim().toLowerCase();
  return e && e !== EMAIL_AUTEUR && e !== EMAIL_CONTACT ? e : '';
})();

/* ---------- Réglages de cette copie du dépôt ---------- */
function verifierReglages(etape) {
  titre(`Réglages de cette copie (${MACHINE})`);
  const top = git(['rev-parse', '--show-toplevel']);
  if (top.code !== 0) { dire('arret', 'ce dossier n\'est pas un dépôt Git'); return false; }
  const n = p => { const r = fs.realpathSync.native(p); return PC || MAC ? r.toLowerCase() : r; };
  if (n(top.out.trim()) !== n(ROOT)) { dire('arret', `tools/ n'est pas à la racine du dépôt (${top.out.trim()})`); return false; }

  const branche = git(['symbolic-ref', '-q', '--short', 'HEAD']).out.trim();
  if (branche === BRANCHE) dire('ok', `branche ${BRANCHE}`);
  else if (branche === BRANCHE_SAUVEGARDE) dire('arret', `branche ${BRANCHE_SAUVEGARDE} extraite : revenir sur main (git switch main) sans rien commiter ici`);
  else if (!branche) dire(etape === 'commit' ? 'info' : 'arret', 'aucune branche extraite (opération en cours ?)');
  else dire('arret', `branche « ${branche} » : ce dépôt ne se travaille que sur ${BRANCHE}`);

  for (const [fichier, nom] of [['MERGE_HEAD', 'fusion'], ['rebase-merge', 'rebasage'], ['rebase-apply', 'rebasage'], ['CHERRY_PICK_HEAD', 'cherry-pick'], ['REVERT_HEAD', 'annulation']]) {
    const p = gitOut('rev-parse', '--git-path', fichier);
    if (p && fs.existsSync(path.resolve(ROOT, p)) && etape !== 'commit')
      dire('arret', `${nom} en cours : s'arrêter, ne rien forcer, prévenir le responsable (SYNC-PC-MAC.md §6)`);
  }

  const hp = gitOut('config', '--get', 'core.hooksPath');
  const hooksKo = [];
  if (hp !== HOOKS) hooksKo.push(`core.hooksPath = « ${hp || 'non défini'} » (attendu « ${HOOKS} »)`);
  for (const h of HOOKS_REQUIS) {
    const f = path.join(ROOT, HOOKS, h);
    if (!fs.existsSync(f)) { hooksKo.push(`${HOOKS}/${h} absent`); continue; }
    const c = fs.readFileSync(f, 'latin1');
    if (!c.startsWith('#!/bin/sh')) hooksKo.push(`${HOOKS}/${h} ne commence pas par « #!/bin/sh »`);
    if (c.includes('\r')) hooksKo.push(`${HOOKS}/${h} a des fins de ligne CRLF`);
    if (!PC && !(fs.statSync(f).mode & 0o111)) hooksKo.push(`${HOOKS}/${h} n'est pas exécutable`);
  }
  if (hooksKo.length) dire('arret', 'hooks Git non actifs : lancer « node tools/installer-hooks.js »', hooksKo);
  else dire('ok', `hooks actifs : ${HOOKS_REQUIS.join(', ')}`);

  const email = gitOut('config', 'user.email').toLowerCase();
  const auteur = gitOut('var', 'GIT_AUTHOR_IDENT'), commiteur = gitOut('var', 'GIT_COMMITTER_IDENT');
  if (email !== EMAIL_AUTEUR) dire('arret', 'adresse des commits : ce n\'est pas l\'adresse noreply GitHub du compte (MIGRATION-MAC.md §2)');
  else if (!auteur.includes(`<${EMAIL_AUTEUR}>`) || !commiteur.includes(`<${EMAIL_AUTEUR}>`))
    dire('arret', 'une variable GIT_AUTHOR_EMAIL / GIT_COMMITTER_EMAIL remplace l\'adresse noreply : la retirer');
  else dire('ok', 'auteur des commits : adresse noreply GitHub');

  if (etape !== 'commit') {
    const remotes = gitOut('remote').split(/\s+/).filter(Boolean);
    const urlF = git(['remote', 'get-url', 'origin']).out.trim(), urlP = git(['remote', 'get-url', '--push', 'origin']).out.trim();
    if (!remotes.includes('origin')) dire('arret', 'aucun dépôt distant « origin »');
    else if (!URL_DEPOT.test(urlF) || !URL_DEPOT.test(urlP)) dire('arret', `origin ne pointe pas vers ${DEPOT}`, [`récupération : ${urlF}`, `envoi : ${urlP}`]);
    else dire('ok', `origin = ${DEPOT}`);
    const autres = remotes.filter(r => r !== 'origin');
    if (autres.length) dire('avert', `autre(s) dépôt(s) distant(s) : ${autres.join(', ')} (le hook refuse tout envoi vers eux)`);
    const suivi = `${gitOut('config', '--get', `branch.${BRANCHE}.remote`)}/${gitOut('config', '--get', `branch.${BRANCHE}.merge`)}`;
    if (suivi !== `origin/refs/heads/${BRANCHE}`) dire('avert', `${BRANCHE} ne suit pas origin/${BRANCHE} : git branch --set-upstream-to=origin/${BRANCHE} ${BRANCHE}`);
  }
  if (MAC && gitOut('config', '--get', 'core.precomposeunicode') !== 'true')
    dire('avert', 'core.precomposeunicode n\'est pas activé : git config core.precomposeunicode true (noms accentués en Unicode composé, comme dans le dépôt)');

  if (git(['rev-parse', '-q', '--verify', `refs/heads/${BRANCHE_SAUVEGARDE}`]).code === 0 &&
      git(['merge-base', '--is-ancestor', BRANCHE_SAUVEGARDE, BRANCHE]).code === 0)
    dire('arret', `${BRANCHE} contient l'ancien commit de ${BRANCHE_SAUVEGARDE} : ne rien envoyer, demander de l'aide`);
  return true;
}

/* ---------- État par rapport à GitHub ---------- */
function recuperer(obligatoire) {
  const r = git(['fetch', '--no-tags', 'origin'], { timeout: 90000 });
  if (r.code === 0) return true;
  dire(obligatoire ? 'arret' : 'avert', 'GitHub injoignable (git fetch a échoué) : état de GitHub inconnu', [r.err.split('\n')[0]]);
  return false;
}
function avanceRetard() {
  if (git(['rev-parse', '-q', '--verify', `refs/remotes/origin/${BRANCHE}`]).code !== 0) return null;
  const [avance, retard] = gitOut('rev-list', '--left-right', '--count', `${BRANCHE}...origin/${BRANCHE}`).split(/\s+/).map(Number);
  return { avance, retard };
}
const listeCommits = plage => gitOut('log', '--format=%h %ad %s', '--date=format:%d/%m %H:%M', plage).split('\n').filter(Boolean);

function etatCopie() {
  const r = git(['status', '--porcelain=v1', '-z', '--untracked-files=normal']);
  const ent = r.out.split('\0').filter(Boolean);
  const modifies = [], nouveaux = [];
  for (let i = 0; i < ent.length; i++) {
    const xy = ent[i].slice(0, 2), p = ent[i].slice(3);
    if (xy[0] === 'R' || xy[0] === 'C') i++;
    (xy === '??' ? nouveaux : modifies).push(`${xy} ${p}`);
  }
  return { modifies, nouveaux, propre: !modifies.length && !nouveaux.length };
}

/* ---------- Catégorie B et mémoire de Claude ---------- */
function categorieB() {
  titre('Catégorie B (hors Git, sauvegarde chiffrée : SYNC-PC-MAC.md §5)');
  const manquants = P.registresManquants(ROOT);
  if (manquants.length) dire('arret', `${P.MESSAGE_ABSENT} (${manquants.join(', ')})`);
  for (const [nom, entrees] of [['minimum', P.MINIMUM], ['photos', P.PHOTOS]]) {
    const { fichiers, absents } = P.lister(ROOT, entrees);
    fichiers.forEach(f => { f.sha256 = P.sha256(f.abs); });
    const taille = fichiers.reduce((s, f) => s + f.taille, 0);
    const texte = `${nom.padEnd(7)} : ${fichiers.length} fichier(s), ${P.octets(taille)}, empreinte ${fichiers.length ? P.empreinte(fichiers) : '—'}`
      + (absents.length ? ` (absents : ${absents.join(', ')})` : '');
    if (nom === 'minimum') dire(absents.length ? 'avert' : 'ok', texte);
    else dire('info', texte + (absents.length && MAITRE ? ' — nécessaires pour préparer ou contrôler des photos' : ''));
  }
  const m = P.lireManifeste(ROOT);
  if (!m) dire('info', MAITRE ? 'aucune sauvegarde chiffrée préparée (node tools/exporter-prive.js) : en faire une après chaque changement de la catégorie B' : 'aucun manifeste : cette machine n\'est pas la machine maître');
  else {
    const ecarts = P.comparerAuManifeste(ROOT, m);
    const quand = `manifeste du ${String(m.cree_le).slice(0, 10)}`;
    if (!ecarts.length) dire('ok', `identique au ${quand}`);
    else if (MAITRE) dire('avert', `modifiée depuis le ${quand} : refaire la sauvegarde chiffrée (node tools/exporter-prive.js)`, ecarts);
    else dire('avert', `différente du ${quand} : seule la machine maître (Mac) modifie la catégorie B`, ecarts);
  }

  const base = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const mem = path.join(base, 'projects', ROOT.replace(/[^A-Za-z0-9]/g, '-'), 'memory');
  const affiche = process.env.CLAUDE_CONFIG_DIR ? mem : path.join('~', path.relative(os.homedir(), mem));
  if (fs.existsSync(mem)) {
    const fm = fs.readdirSync(mem).filter(f => f.endsWith('.md')).map(f => ({ chemin: f, sha256: P.sha256(path.join(mem, f)) }));
    console.log(`    Mémoire de Claude (${affiche}) : ${fm.length} fichier(s), empreinte ${P.empreinte(fm)}`);
  } else console.log(`    Mémoire de Claude : introuvable, attendue dans ${affiche} (facultatif, SYNC-PC-MAC.md §5)`);
}

function outilsNode() {
  const lock = path.join(ROOT, 'tools', 'package-lock.json'), installe = path.join(ROOT, 'tools', 'node_modules', '.package-lock.json');
  if (!fs.existsSync(path.join(ROOT, 'tools', 'node_modules'))) dire('info', 'tools/node_modules absent (nécessaire seulement pour l\'audit) : cd tools && npm ci');
  else if (fs.existsSync(lock) && fs.existsSync(installe) && fs.statSync(lock).mtimeMs > fs.statSync(installe).mtimeMs + 1000)
    dire('avert', 'tools/package-lock.json a changé depuis la dernière installation : cd tools && npm ci');
}

/* ---------- Contrôle des chemins et du contenu ---------- */
let nomsProteges = null, comptesInterdits = null;
function chargerListesPrivees() {
  if (nomsProteges) return;
  nomsProteges = []; comptesInterdits = [];
  const norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const fnp = path.join(ROOT, 'data', 'local', 'noms-proteges.txt');
  if (fs.existsSync(fnp)) for (const l of fs.readFileSync(fnp, 'utf8').split(/\r?\n/)) {
    const s = l.trim();
    if (s && !s.startsWith('#') && !s.startsWith('=') && s.includes(' '))
      nomsProteges.push({ cle: norm(s), affiche: `${s.split(/\s+/)[0]} ${s.split(/\s+/).slice(1).map(x => x[0]).join('')}.` });
  }
  else nomsProteges = null;
  const fsp = path.join(ROOT, 'work', 'sources-privees.txt');
  if (fs.existsSync(fsp)) for (const l of fs.readFileSync(fsp, 'utf8').split(/\r?\n/)) {
    const m = /^(?:compte_interdit|texte_interdit):\s*(\S.*)$/.exec(l.trim());
    if (m) comptesInterdits.push(new RegExp('(?<![\\p{L}\\d])' + m[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\d])', 'iu'));
  }
  chargerListesPrivees.norm = norm;
}

function nouveauRapport() { return { arret: new Map(), avert: new Map() }; }
function ajouter(rap, niveau, regle, detail) {
  if (!rap[niveau].has(regle)) rap[niveau].set(regle, []);
  rap[niveau].get(regle).push(detail);
}
function afficherRapport(rap, okTexte) {
  for (const [regle, d] of rap.arret) dire('arret', regle, d);
  for (const [regle, d] of rap.avert) dire('avert', regle, d);
  if (!rap.arret.size && !rap.avert.size) dire('ok', okTexte);
}

function verifierChemins(chemins, rap, audit = false) {
  const ou = '';
  for (const p of chemins) {
    for (const [r, nom] of INTERDITS_CHEMIN) if (r.test(p)) ajouter(rap, 'arret', `fichier interdit dans le dépôt : ${nom}`, `${ou}${p}`);
    if (p !== p.normalize('NFC')) ajouter(rap, 'arret', 'nom de fichier en Unicode décomposé (créé sur le Mac sans core.precomposeunicode)', `${ou}${p}`);
    else if (/[^\x20-\x7e]/.test(p)) ajouter(rap, 'avert', 'nom de fichier accentué (préférer des noms sans accent)', `${ou}${p}`);
    if (!audit && !MAITRE && /^docs\//.test(p)) ajouter(rap, 'arret', 'docs/ ne se commite que sur la machine maître (le Mac), après régénération complète : git restore --staged docs/', `${ou}${p}`);
    if (!audit && REGLES_SECURITE.test(p)) ajouter(rap, 'avert', 'fichier de règles de sécurité modifié : relire le changement', `${ou}${p}`);
  }
  if (chemins.length) {
    const r = git(['check-ignore', '--no-index', '-z', '--stdin'], { input: chemins.join('\0') + '\0' });
    r.out.split('\0').filter(Boolean).forEach(p => ajouter(rap, 'arret', 'fichier exclu par .gitignore (ajouté de force ?) : git restore --staged <fichier>', `${ou}${p}`));
  }
}

function verifierLigne(fichier, ligne, num, rap, ou = '') {
  if (SANS_CONTROLE_TEXTE.test(fichier)) return;
  const lieu = `${ou}${fichier}${num ? ':' + num : ''}`;
  for (const [r, nom] of REGLES_TEXTE) if (r.test(ligne)) ajouter(rap, 'arret', `contenu interdit : ${nom}`, lieu);
  for (const r of comptesInterdits || []) if (r.test(ligne)) ajouter(rap, 'arret', 'contenu interdit : compte ou texte interdit (work/sources-privees.txt)', lieu);
  if (nomsProteges && nomsProteges.length) {
    const t = chargerListesPrivees.norm(ligne.replace(/<[^>]+>/g, ' '));
    for (const n of nomsProteges) if (t.includes(n.cle)) ajouter(rap, 'arret', 'nom protégé en nom complet (data/local/noms-proteges.txt)', `${lieu} « ${n.affiche} »`);
  }
  for (const m of ligne.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) {
    const e = m[0].toLowerCase();
    if (EMAIL_PRO && e === EMAIL_PRO) ajouter(rap, 'arret', 'adresse e-mail de la configuration Git globale (jamais dans ce dépôt)', lieu);
    else if (!(e === EMAIL_CONTACT || e.endsWith('@users.noreply.github.com') || /^noreply@/.test(e) || /@example\.(com|org)$/.test(e)))
      ajouter(rap, 'avert', 'adresse e-mail autre que celle de la Compagnie', `${lieu} (domaine @${e.split('@')[1]})`);
  }
}

// Parcourt une sortie « git diff -U0 » ou « git log -p -U0 --format=%x01%H » et contrôle les lignes ajoutées
function verifierPatch(sortie, rap) {
  let etat = 'hors', fichier = null, commit = '', num = 0;
  for (const brute of sortie.split('\n')) {
    const l = brute.replace(/\r$/, '');
    if (l.startsWith('\x01')) { commit = l.slice(1, 8) + ' '; etat = 'hors'; continue; }
    if (l.startsWith('diff --git ')) { etat = 'entete'; fichier = null; continue; }
    if (etat === 'entete') {
      if (l.startsWith('+++ ')) { const p = unquote(l.slice(4)); fichier = p === '/dev/null' ? null : p.replace(/^b\//, ''); }
      else if (l.startsWith('@@')) { etat = 'bloc'; num = Number((/\+(\d+)/.exec(l) || [0, 0])[1]); }
      continue;
    }
    if (etat === 'bloc') {
      if (l.startsWith('@@')) { num = Number((/\+(\d+)/.exec(l) || [0, 0])[1]); continue; }
      if (l.startsWith('+')) { if (fichier) verifierLigne(fichier, l.slice(1), num, rap, commit); num++; }
    }
  }
}

function verifierTailles(lignesBatch, rap, ou = '') {
  for (const l of lignesBatch.split('\n').filter(Boolean)) {
    const [type, taille, ...reste] = l.split(' ');
    if (type !== 'blob') continue;
    const t = Number(taille), p = reste.join(' ') || '(sans nom)';
    if (t > TAILLE_MAX) ajouter(rap, 'arret', `fichier de plus de ${TAILLE_MAX / 1048576} Mo`, `${ou}${p} (${(t / 1048576).toFixed(1)} Mo)`);
    else if (t > TAILLE_ALERTE) ajouter(rap, 'avert', `fichier de plus de ${TAILLE_ALERTE / 1048576} Mo`, `${ou}${p} (${(t / 1048576).toFixed(1)} Mo)`);
  }
}

function collisionsCasse(chemins, cibles, rap) {
  const vus = new Map();
  for (const p of chemins) {
    const parts = p.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const pre = parts.slice(0, i).join('/'), k = pre.toLowerCase();
      if (!vus.has(k)) vus.set(k, new Set());
      vus.get(k).add(pre);
    }
  }
  for (const [, s] of vus) if (s.size > 1 && (!cibles || [...s].some(x => cibles.some(c => c === x || c.startsWith(x + '/')))))
    ajouter(rap, 'arret', 'noms qui ne diffèrent que par la casse (un seul fichier sur Windows et macOS)', [...s].join(' / '));
}

/* ---------- Étapes ---------- */
function etapeDebutFin(etape, sansReseau) {
  console.log(`Synchronisation du dépôt privé : ${etape === 'debut' ? 'début de session' : 'fin de session'} sur ${MACHINE}`);
  verifierReglages(etape);
  if (!MAITRE) dire('avert', 'cette machine n\'est pas la machine maître : le PC est gelé depuis le 2026-11-30 et ne sert plus que d\'archive (travailler sur le Mac)');
  const arretsReglages = nbArret;
  titre('État par rapport à GitHub');
  const frais = sansReseau ? (dire('avert', 'sans réseau : origin/main peut être ancien'), false) : recuperer(false);
  const ar = avanceRetard();
  const copie = etatCopie();
  if (!ar) dire('arret', 'origin/main inconnu : lancer git fetch origin');
  else {
    const txt = `${ar.avance} commit(s) local(aux) non envoyé(s), ${ar.retard} commit(s) de GitHub non récupéré(s)${frais ? '' : ' (état non actualisé)'}`;
    if (ar.avance && ar.retard) dire('arret', `DIVERGENCE : ${txt} → s'arrêter, ne rien forcer, prévenir le responsable (SYNC-PC-MAC.md §6)`, ['locaux : ' + listeCommits(`origin/${BRANCHE}..${BRANCHE}`).join(' | '), 'GitHub : ' + listeCommits(`${BRANCHE}..origin/${BRANCHE}`).join(' | ')]);
    else if (ar.avance) dire(etape === 'fin' ? 'arret' : 'avert', txt, listeCommits(`origin/${BRANCHE}..${BRANCHE}`));
    else if (ar.retard) dire(etape === 'fin' ? 'arret' : 'info', txt, listeCommits(`${BRANCHE}..origin/${BRANCHE}`));
    else dire('ok', `à jour avec GitHub (${gitOut('log', '-1', '--format=%h %s')})`);
  }
  if (copie.propre) dire('ok', 'aucune modification en cours');
  else {
    const docsSeul = copie.modifies.concat(copie.nouveaux).every(l => /^.. docs\//.test(l));
    dire(etape === 'fin' ? 'arret' : 'avert', `${copie.modifies.length} fichier(s) modifié(s), ${copie.nouveaux.length} nouveau(x) non suivi(s)`
      + (docsSeul && MAITRE ? ' : seulement docs/ (build) : commiter après régénération complète et vérification des images, ou annuler par « git restore docs/ »' : ''), copie.modifies.concat(copie.nouveaux));
  }
  outilsNode();
  categorieB();

  titre('À faire');
  const faire = [];
  if (arretsReglages || !ar) faire.push('corriger les réglages marqués ARRÊT ci-dessus');
  if (ar && ar.avance && ar.retard) faire.push('divergence : s\'arrêter, ne rien forcer, prévenir le responsable avec ce rapport (SYNC-PC-MAC.md §6)');
  else if (etape === 'debut') {
    if (ar && ar.retard && !copie.propre) faire.push('commiter ou annuler les modifications en cours, puis : git pull --ff-only');
    else if (ar && ar.retard) faire.push('git pull --ff-only', 'node tools/synchro.js debut  (doit afficher « à jour avec GitHub »)');
    if (ar && ar.avance) faire.push('commits non envoyés : node tools/synchro.js push, puis envoi (SYNC-PC-MAC.md §4)');
    if (!MAITRE) faire.push('le PC est gelé (archive) : ne pas travailler ici, utiliser le Mac (SYNC-PC-MAC.md §1)');
    if (!faire.length && !nbArret) faire.push('rien à récupérer : vous pouvez travailler ; en fin de session, routine d\'arrivée (SYNC-PC-MAC.md §4)');
  } else {
    if (!copie.propre) faire.push(MAITRE ? 'commiter (git add <chemins précis> ; docs/ seulement après régénération complète, SYNC-PC-MAC.md §7) ou annuler les modifications en cours' : 'le PC est gelé : annuler les modifications en cours (aucun commit depuis le PC)');
    if (ar && ar.avance) faire.push('node tools/synchro.js push, puis envoi : git push origin main (Claude : seulement après « go push » écrit)');
    if (ar && ar.retard) faire.push('GitHub a reçu des commits d\'une autre machine pendant cette session : git pull --ff-only, puis relancer fin');
    if (!faire.length && !nbArret) faire.push('rien : vous pouvez quitter cette machine ; noter l\'empreinte de la catégorie B ci-dessus');
  }
  faire.forEach((f, i) => console.log(`  ${i + 1}. ${f}`));
}

function etapeCommit() {
  console.log(`Contrôle avant commit (${MACHINE})`);
  verifierReglages('commit');
  if (!MAITRE) dire('arret', 'le PC est gelé depuis le 2026-11-30 (archive seulement) : aucun commit en dehors de la machine maître (le Mac)');
  // Garde-fou : sans le registre privé, les noms protégés ne peuvent pas être contrôlés → aucun commit
  const manquants = P.registresManquants(ROOT);
  if (manquants.length) dire('arret', `${P.MESSAGE_ABSENT} (${manquants.join(', ')} introuvable(s)) : aucun commit possible`);
  chargerListesPrivees();
  if (!comptesInterdits.length) dire('avert', 'work/sources-privees.txt absent : le nom du compte interdit n\'est pas contrôlé (les liens Facebook le sont)');
  titre('Fichiers du commit');
  // Fusion en cours : seuls les fichiers qui diffèrent AUSSI de la version reçue sont attribués à ce commit
  const fusion = git(['rev-parse', '-q', '--verify', 'MERGE_HEAD']).code === 0;
  let chemins = gitOut('diff', '--cached', '--name-only', '--no-renames', '--diff-filter=AMRCT', '-z').split('\0').filter(Boolean);
  if (fusion) {
    const recus = new Set(gitOut('diff', '--cached', '--name-only', '--no-renames', 'MERGE_HEAD', '-z').split('\0').filter(Boolean));
    chemins = chemins.filter(p => recus.has(p));
  }
  if (!chemins.length) { dire('ok', 'aucun fichier ajouté ou modifié'); return; }
  const rap = nouveauRapport();
  verifierChemins(chemins, rap);
  const raw = git(['diff', '--cached', '--raw', '--no-renames', '--diff-filter=AMRCT', '-z']).out.split('\0').filter(Boolean);
  const blobs = [];
  for (let i = 0; i + 1 < raw.length; i += 2) if (chemins.includes(raw[i + 1])) blobs.push(`${raw[i].split(' ')[3]} ${raw[i + 1]}`);
  verifierTailles(git(['cat-file', '--batch-check=%(objecttype) %(objectsize) %(rest)'], { input: blobs.join('\n') + '\n' }).out, rap);
  collisionsCasse(gitOut('ls-files', '-z').split('\0').filter(Boolean), chemins, rap);
  const patch = git(['diff', '--cached', '-U0', '--no-renames', '--no-ext-diff', '--no-textconv', '--src-prefix=a/', '--dst-prefix=b/', '--', ...chemins]).out;
  verifierPatch(patch, rap);
  afficherRapport(rap, `${chemins.length} fichier(s) contrôlé(s) : chemins, tailles, contenu ajouté`);
  if (MAITRE && !nbArret && chemins.some(p => p.startsWith('docs/'))) verifierDocsRegeneres();

  titre('Images et vidéos (tools/verifier-images.py, tools/verifier-videos.py)');
  for (const s of ['tools/verifier-images.py', 'tools/verifier-videos.py']) {
    const r = spawnSync(PYTHON, [s], { cwd: ROOT, encoding: 'utf8', env: Object.assign({}, process.env, { PYTHONIOENCODING: 'utf-8' }) });
    if (r.error) dire('arret', `${PYTHON} introuvable : contrôle ${s} impossible`);
    else if (r.status !== 0) dire('arret', `${s} refuse le commit`, (r.stdout + r.stderr).trim().split(/\r?\n/).slice(-12));
    else dire('ok', `${s} : conforme`);
  }
}

// docs/ dans l'index (machine maître) : il doit être exactement le résultat d'une régénération complète et reproductible.
// On relance node tools/build.js ; ensuite, docs/ sur le disque doit être identique à l'index (aucune différence, aucun
// fichier nouveau non ignoré). Les images sont ensuite contrôlées par tools/verifier-images.py (étape suivante).
function verifierDocsRegeneres() {
  titre('docs/ : régénération complète et build reproductible (node tools/build.js)');
  const b = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'build.js')], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 });
  if (b.error || b.status !== 0) { dire('arret', 'le build échoue : docs/ ne peut pas être commité', ((b.stdout || '') + (b.stderr || '')).trim().split(/\r?\n/).slice(-8)); return; }
  const diff = gitOut('diff', '--name-only', '-z', '--', 'docs/').split('\0').filter(Boolean);
  const nouveaux = gitOut('ls-files', '--others', '--exclude-standard', '-z', '--', 'docs/').split('\0').filter(Boolean);
  if (diff.length || nouveaux.length) dire('arret', 'docs/ dans l\'index ≠ régénération complète (build non reproductible ou docs/ incomplet) : git add docs/ après le build, puis recommencer', diff.concat(nouveaux).slice(0, 12));
  else dire('ok', 'docs/ dans l\'index identique à une régénération complète');
}

function etapePush() {
  console.log(`Contrôle avant envoi vers ${DEPOT} (${MACHINE}) — ce script n'envoie rien`);
  verifierReglages('push');
  chargerListesPrivees();
  titre('Dépôt GitHub');
  const vis = spawnSync('gh', ['repo', 'view', DEPOT, '--json', 'visibility', '-q', '.visibility'], { encoding: 'utf8', timeout: 60000 });
  const v = (vis.stdout || '').trim();
  if (vis.error || vis.status !== 0) dire('arret', 'visibilité du dépôt invérifiable (gh absent ou non connecté : gh auth status)');
  else if (v !== 'PRIVATE') dire('arret', `le dépôt ${DEPOT} n'est pas privé (${v}) : ne rien envoyer, prévenir le responsable`);
  else dire('ok', `${DEPOT} est privé`);
  if (!recuperer(true)) return;
  const ar = avanceRetard();
  if (!ar) { dire('arret', 'origin/main inconnu'); return; }
  const plage = `origin/${BRANCHE}..${BRANCHE}`;
  if (ar.retard) dire('arret', `${ar.retard} commit(s) sur GitHub absents ici : l'envoi serait refusé (pas d'avance rapide) → git pull --ff-only ; s'il refuse : s'arrêter et prévenir le responsable (SYNC-PC-MAC.md §6)`);
  if (!ar.avance) { dire('ok', 'rien à envoyer'); return; }

  titre(`Commits à envoyer (${ar.avance})`);
  listeCommits(plage).forEach(c => console.log(`    ${c}`));
  const rap = nouveauRapport();
  const journal = gitOut('log', '--format=%x01%H%x02%ae%x02%ce%x02%B%x03', plage).split('\x03').map(s => s.trim()).filter(Boolean);
  for (const bloc of journal) {
    const [h, ae, ce, msg] = bloc.replace(/^\x01/, '').split('\x02');
    if (ae.toLowerCase() !== EMAIL_AUTEUR || ce.toLowerCase() !== EMAIL_AUTEUR)
      ajouter(rap, 'arret', 'commit dont l\'auteur ou le commiteur n\'est pas l\'adresse noreply : ne rien envoyer, prévenir le responsable', h.slice(0, 7));
    for (const m of (msg || '').matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) {
      const e = m[0].toLowerCase();
      if (EMAIL_PRO && e === EMAIL_PRO) ajouter(rap, 'arret', 'message de commit avec l\'adresse de la configuration Git globale', h.slice(0, 7));
      else if (e !== EMAIL_AUTEUR) ajouter(rap, 'avert', 'adresse e-mail dans un message de commit (à garder ou non : décision du responsable avant l\'envoi)', `${h.slice(0, 7)} (domaine @${e.split('@')[1]})`);
    }
  }
  const noms = git(['log', '--no-merges', '--format=%x01%H', '--name-only', '--no-renames', '--diff-filter=AMRCT', plage]).out.split('\n');
  const parCommit = new Map(); let c = '';
  for (const l of noms) { if (l.startsWith('\x01')) c = l.slice(1, 8); else if (l.trim()) { const p = unquote(l.trim()); if (!parCommit.has(p)) parCommit.set(p, c); } }
  const chemins = [...parCommit.keys()];
  verifierChemins(chemins, rap);
  verifierTailles(git(['cat-file', '--batch-check=%(objecttype) %(objectsize) %(rest)'], {
    input: gitOut('rev-list', '--objects', plage) + '\n' }).out, rap);
  collisionsCasse(gitOut('ls-tree', '-r', '--name-only', '-z', BRANCHE).split('\0').filter(Boolean), chemins, rap);
  verifierPatch(git(['log', '-p', '--no-merges', '-U0', '--no-renames', '--no-ext-diff', '--no-textconv', '--src-prefix=a/', '--dst-prefix=b/', '--format=%x01%H', plage]).out, rap);
  if (!nomsProteges) dire('avert', 'data/local/noms-proteges.txt absent : noms protégés NON contrôlés');
  titre('Contenu des commits à envoyer');
  afficherRapport(rap, `${chemins.length} fichier(s) dans ${ar.avance} commit(s) : auteurs, chemins, tailles, contenu ajouté`);
  const copie = etatCopie();
  if (!copie.propre) dire('info', `${copie.modifies.length + copie.nouveaux.length} modification(s) non commitée(s) : elles ne partiront pas`);

  titre('Envoi');
  if (nbArret) console.log('  Ne rien envoyer : corriger d\'abord les points ARRÊT.');
  else {
    console.log('  Contrôles réussis. Commande à lancer par le responsable (Claude : seulement après le message écrit « go push ») :');
    console.log(`      git push origin ${BRANCHE}`);
    console.log('  Puis : node tools/synchro.js fin');
  }
}

function etapeAudit() {
  console.log(`Audit de tous les fichiers versionnés (${MACHINE})`);
  chargerListesPrivees();
  const chemins = gitOut('ls-files', '-z').split('\0').filter(Boolean);
  const rap = nouveauRapport();
  verifierChemins(chemins, rap, true);
  collisionsCasse(chemins, null, rap);
  const index = git(['ls-files', '-s', '-z']).out.split('\0').filter(Boolean)
    .map(l => `${l.split(' ')[1]} ${l.slice(l.indexOf('\t') + 1)}`); // « mode sha étape\tchemin »
  verifierTailles(git(['cat-file', '--batch-check=%(objecttype) %(objectsize) %(rest)'], { input: index.join('\n') + '\n' }).out, rap);
  const attrs = new Map(git(['check-attr', '-z', 'binary', '--stdin'], { input: chemins.join('\0') + '\0' }).out.split('\0')
    .reduce((acc, x, i, a) => (i % 3 === 0 && a[i + 2] !== undefined ? acc.concat([[x, a[i + 2]]]) : acc), []));
  let n = 0;
  for (const p of chemins) {
    if (attrs.get(p) === 'set') continue;
    const abs = path.join(ROOT, p);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
    const buf = fs.readFileSync(abs);
    if (buf.subarray(0, 8000).includes(0)) continue;
    n++;
    buf.toString('utf8').split(/\r?\n/).forEach((l, i) => verifierLigne(p, l, i + 1, rap));
  }
  titre('Résultat');
  if (!nomsProteges) dire('avert', 'data/local/noms-proteges.txt absent : noms protégés NON contrôlés');
  afficherRapport(rap, `${chemins.length} fichier(s) versionné(s), ${n} fichier(s) texte lu(s) : rien d'interdit`);
}

/* ---------- Programme ---------- */
const etape = process.argv[2];
const sansReseau = process.argv.includes('--sans-reseau');
const ETAPES = { debut: () => etapeDebutFin('debut', sansReseau), fin: () => etapeDebutFin('fin', sansReseau), commit: etapeCommit, push: etapePush, audit: etapeAudit };
// process.exitCode plutôt que process.exit() : la sortie n'est jamais tronquée quand elle passe par un tube (macOS)
if (!ETAPES[etape]) {
  console.error('Usage : node tools/synchro.js debut|fin|commit|push|audit [--sans-reseau]   (procédure : SYNC-PC-MAC.md)');
  process.exitCode = 2;
} else {
  ETAPES[etape]();
  console.log(`\nRésultat : ${nbArret ? `ARRÊT (${nbArret} point(s) bloquant(s))` : 'OK'}${nbAvert ? `, ${nbAvert} avertissement(s)` : ''}`);
  process.exitCode = nbArret ? 1 : 0;
}
