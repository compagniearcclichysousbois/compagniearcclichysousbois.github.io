// Catégorie B : fichiers PRIVÉS qui ne passent jamais par Git ni par GitHub (procédure : SYNC-PC-MAC.md).
// Module commun à tools/exporter-prive.js (sauvegarde, machine maître : le Mac), tools/importer-prive.js (restauration),
// tools/synchro.js et au garde-fou
// « registre absent » de tools/build.js et tools/preparer-depot.js.
// Ce module ne lit le contenu d'un fichier privé que pour en calculer la somme SHA-256 ; il n'en affiche jamais rien.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Minimum pour le travail courant (textes, design, code) : contrôle des noms protégés et des textes alternatifs
const MINIMUM = ['data/local', 'work/consentements.json'];
// En plus, avec --photos : listes de photos (tri, floutage) et sources privées (comptes interdits)
const PHOTOS = ['work/listes', 'work/sources-privees.txt'];
// Sans ces deux fichiers, aucun commit, aucune génération de docs/, aucune préparation du dépôt de publication
const REGISTRES = ['data/local/noms-proteges.txt', 'work/consentements.json'];
const MANIFESTE = 'work/transfert-prive/manifeste.json';
const LISTE_7Z = 'work/transfert-prive/liste-7z.txt';
const MESSAGE_ABSENT = 'registre absent : le restaurer sur la machine maître (Mac) depuis la sauvegarde chiffrée';
const FICHIERS_SYSTEME = /^(\.DS_Store|Thumbs\.db|desktop\.ini)$|^\._/i;

// La copie de publication (work/depot-simule/arbre, régénérée par tools/preparer-depot.js) ne contient jamais le
// registre : le garde-fou contrôle alors le projet dont elle est issue.
function racineRegistres(root) {
  const p = path.resolve(root).split(/[\\/]+/);
  const n = p.length;
  return n > 3 && p[n - 3] === 'work' && p[n - 2] === 'depot-simule' && p[n - 1] === 'arbre' ? path.resolve(root, '..', '..', '..') : root;
}
const registresManquants = root => REGISTRES.filter(r => !fs.existsSync(path.join(racineRegistres(root), ...r.split('/'))));

// Arrête le script (code 1) si un registre manque. Écriture synchrone : le message n'est jamais tronqué.
function exigerRegistres(root, action) {
  const m = registresManquants(root);
  if (!m.length) return;
  fs.writeSync(2, `\n✗ ${MESSAGE_ABSENT} (${m.join(', ')} introuvable${m.length > 1 ? 's' : ''}).\n`
    + `  ${action} : arrêt. Sur le Mac (machine maître), extraire la sauvegarde chiffrée à la racine du projet, puis : node tools/importer-prive.js.\n`
    + '  Procédure : SYNC-PC-MAC.md.\n');
  process.exit(1);
}

// Fichiers d'une liste d'entrées (dossiers parcourus récursivement), triés, chemins relatifs en « / ».
// Un lien symbolique n'est jamais suivi : il est signalé dans « liens ».
function lister(root, entrees) {
  const fichiers = [], absents = [], liens = [];
  const parcourir = abs => {
    const st = fs.lstatSync(abs);
    const rel = path.relative(root, abs).split(path.sep).join('/');
    if (st.isSymbolicLink()) { liens.push(rel); return; }
    if (st.isDirectory()) { for (const n of fs.readdirSync(abs).sort()) parcourir(path.join(abs, n)); return; }
    if (st.isFile() && !FICHIERS_SYSTEME.test(path.basename(abs))) fichiers.push({ chemin: rel, abs, taille: st.size });
  };
  for (const e of entrees) {
    const abs = path.join(root, ...e.split('/'));
    if (!fs.existsSync(abs)) absents.push(e); else parcourir(abs);
  }
  fichiers.sort((a, b) => (a.chemin < b.chemin ? -1 : a.chemin > b.chemin ? 1 : 0));
  return { fichiers, absents, liens };
}

const sha256 = abs => crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
// Empreinte courte d'un ensemble de fichiers : identique sur deux machines si chemins et contenus sont identiques
function empreinte(fichiers) {
  const h = crypto.createHash('sha256');
  for (const f of fichiers.slice().sort((a, b) => (a.chemin < b.chemin ? -1 : 1))) h.update(`${f.chemin}\0${f.sha256}\n`);
  return h.digest('hex').slice(0, 12);
}
const groupeDe = chemin => (MINIMUM.some(e => chemin === e || chemin.startsWith(e + '/')) ? 'minimum' : 'photos');
const octets = n => (n < 1024 ? `${n} o` : n < 1048576 ? `${(n / 1024).toFixed(1)} Ko` : `${(n / 1048576).toFixed(1)} Mo`);

// Compare les fichiers présents au manifeste : écarts (absent, taille, somme, en trop, lien). N'écrit rien.
function comparerAuManifeste(root, manifeste) {
  const ecarts = [];
  const attendus = new Map(manifeste.fichiers.map(f => [f.chemin, f]));
  const entrees = manifeste.photos ? MINIMUM.concat(PHOTOS) : MINIMUM;
  const { fichiers, liens } = lister(root, entrees);
  const presents = new Map(fichiers.map(f => [f.chemin, f]));
  for (const l of liens) ecarts.push(`${l} : lien symbolique (refusé)`);
  for (const [chemin, a] of attendus) {
    const p = presents.get(chemin);
    if (!p) ecarts.push(`${chemin} : absent`);
    else if (p.taille !== a.taille) ecarts.push(`${chemin} : taille différente (${p.taille} au lieu de ${a.taille} octets)`);
    else if (sha256(p.abs) !== a.sha256) ecarts.push(`${chemin} : somme de contrôle différente`);
  }
  for (const chemin of presents.keys()) if (!attendus.has(chemin)) ecarts.push(`${chemin} : présent ici mais absent de l'archive`);
  return ecarts;
}
const lireManifeste = root => { try { return JSON.parse(fs.readFileSync(path.join(root, ...MANIFESTE.split('/')), 'utf8')); } catch (e) { return null; } };

module.exports = { MINIMUM, PHOTOS, REGISTRES, MANIFESTE, LISTE_7Z, MESSAGE_ABSENT, racineRegistres, registresManquants,
  exigerRegistres, lister, sha256, empreinte, groupeDe, octets, comparerAuManifeste, lireManifeste };
