#!/usr/bin/env node
// Test d'intégration de « node tools/build.js --production » (tools/lib/production.js).
//
//   node tools/test-build-production.js            -> code 0 si tous les contrôles passent, 1 sinon
//   GARDER_COPIE=1 node tools/test-build-production.js   -> garde la copie isolée pour l'examiner
//
// Travaille sur une COPIE ISOLÉE, dans un dossier temporaire hors du projet : seuls les fichiers suivis ou suivables
// par Git sont copiés (git ls-files), donc AUCUN fichier de la catégorie B (data/local/, work/…). Les deux registres
// exigés par le build sont remplacés par des registres FICTIFS, vides de toute personne réelle. Le projet lui-même
// (docs/, data/, references/) n'est jamais modifié. Rien n'est envoyé nulle part.
//
// Contrôles :
//   (a) un échec (information bloquante) ne modifie pas docs/ ;
//   (b) un succès avec des données fictives complètes remplace docs/ et produit sitemap.xml ;
//   (c) le dossier temporaire est supprimé après un plantage, un Ctrl+C (SIGINT), un SIGTERM, et, après un arrêt
//       brutal (kill -9), au lancement suivant ;
//   (d) docs/ n'est jamais remplacé par un dossier vide ou incomplet.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const PROJET = path.resolve(__dirname, '..');
// Valeurs FICTIVES qui complètent les informations bloquantes actuelles (data/club.json, mentions_legales).
// Si le build signale un nouveau point bloquant, l'ajouter ici avec une valeur fictive.
const COMPLEMENTS = {
  siege_social_adresse_publiable: 'Maison des associations fictive, 1 rue de l\'Exemple, 00000 Ville-Test',
  responsable_publication: 'Personne Fictive, fonction fictive',
};

const BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'ciearc-test-prod-'));
const COPIE = path.join(BASE, 'projet');
const TMP = path.join(BASE, 'tmp');            // dossier temporaire des builds lancés par le test (TMPDIR)
fs.mkdirSync(TMP);
const DOCS = path.join(COPIE, 'docs');
const PREFIXE = 'ciearc-production-';

let echecs = 0;
const ok = (cond, texte) => { console.log(`  ${cond ? '✓' : '✗'} ${texte}`); if (!cond) echecs++; };
const titre = t => console.log(`\n${t}`);

// Empreinte de docs/ (chemins et contenus), photos et vidéos comprises
function empreinte(dir) {
  const h = crypto.createHash('sha256');
  const parcourir = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) parcourir(p);
      else { h.update(path.relative(dir, p)); h.update('\0'); h.update(fs.readFileSync(p)); }
    }
  };
  if (fs.existsSync(dir)) parcourir(dir);
  return h.digest('hex');
}
const temporaires = () => fs.readdirSync(TMP).filter(e => e.startsWith(PREFIXE));
const env = () => {
  const e = { ...process.env, TMPDIR: TMP };
  delete e.ARCHIVE_ORIGINAUX;      // aucune archive des originaux : contrôles sur les empreintes connues seulement
  delete e.CIEARC_PROD_SORTIE;
  return e;
};
const build = (...args) => spawnSync(process.execPath, [path.join(COPIE, 'tools', 'build.js'), ...args],
  { cwd: COPIE, env: env(), encoding: 'utf8', maxBuffer: 64 << 20 });
const sortie = r => `${r.stdout || ''}${r.stderr || ''}`;
const club = f => { const p = path.join(COPIE, 'data', 'club.json'); const d = JSON.parse(fs.readFileSync(p, 'utf8')); f(d); fs.writeFileSync(p, JSON.stringify(d, null, 2)); };
const attendre = ms => new Promise(r => setTimeout(r, ms));

// Lance un build de production, attend que l'enfant ait commencé à écrire, puis envoie le signal au groupe
async function interrompre(signal) {
  const p = spawn(process.execPath, [path.join(COPIE, 'tools', 'build.js'), '--production'],
    { cwd: COPIE, env: env(), stdio: 'ignore', detached: true });
  const fin = new Promise(r => p.on('exit', (code, sig) => r({ code, sig })));
  const debut = Date.now();
  let ecrit = false;
  while (!ecrit && Date.now() - debut < 180000) {
    await attendre(50);
    ecrit = temporaires().some(t => { try { return fs.readdirSync(path.join(TMP, t)).length > 0; } catch (e) { return false; } });
  }
  if (ecrit) process.kill(-p.pid, signal);   // tout le groupe, comme Ctrl+C dans un terminal
  return { ecrit, ...(await fin) };
}

async function main() {
  console.log(`Copie isolée : ${COPIE}`);
  // Copie des fichiers suivis ou suivables par Git (jamais la catégorie B, toujours ignorée par .gitignore)
  const ls = spawnSync('git', ['-C', PROJET, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 64 << 20 });
  if (ls.status !== 0) throw new Error('git ls-files a échoué');
  let n = 0;
  for (const f of ls.stdout.split('\0').filter(Boolean)) {
    const src = path.join(PROJET, f);
    if (!fs.existsSync(src) || !fs.lstatSync(src).isFile()) continue;
    const dst = path.join(COPIE, f);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    n++;
  }
  for (const b of ['data/local', 'work/consentements.json', 'work/listes', 'work/sources-privees.txt'])
    ok(!fs.existsSync(path.join(COPIE, b)), `catégorie B absente de la copie : ${b}`);
  // Registres fictifs (le build refuse de tourner sans eux)
  fs.mkdirSync(path.join(COPIE, 'data', 'local'), { recursive: true });
  fs.mkdirSync(path.join(COPIE, 'work'), { recursive: true });
  fs.writeFileSync(path.join(COPIE, 'data', 'local', 'noms-proteges.txt'), '# Registre FICTIF du test : aucune personne réelle\nPersonne Inexistante-Test\n');
  fs.writeFileSync(path.join(COPIE, 'work', 'consentements.json'), JSON.stringify({ personnes: [] }, null, 1));
  console.log(`  ${n} fichiers copiés`);

  titre('(a) Un échec ne modifie pas docs/');
  club(d => { for (const k of Object.keys(COMPLEMENTS)) d.mentions_legales[k] = ''; });
  let avant = empreinte(DOCS);
  let r = build('--production');
  ok(r.status !== 0, `build en échec (code ${r.status})`);
  ok(/bloquante|BLOQUANT/.test(sortie(r)), 'échec dû aux informations bloquantes');
  ok(empreinte(DOCS) === avant, 'docs/ identique, octet pour octet');
  ok(temporaires().length === 0, 'dossier temporaire supprimé');

  titre('(b) Un succès avec données fictives complètes remplace docs/');
  club(d => Object.assign(d.mentions_legales, COMPLEMENTS));
  const photosAvant = empreinte(path.join(DOCS, 'assets', 'photos'));
  r = build('--production');
  ok(r.status === 0, `build réussi (code ${r.status})`);
  if (r.status !== 0) console.log(sortie(r).split('\n').filter(l => /✗|BLOQUANT|^\s+- /.test(l)).slice(0, 15).join('\n'));
  ok(empreinte(DOCS) !== avant, 'docs/ remplacé');
  ok(fs.existsSync(path.join(DOCS, 'sitemap.xml')), 'docs/sitemap.xml produit');
  ok(/^User-agent: \*\nAllow: \//.test(fs.readFileSync(path.join(DOCS, 'robots.txt'), 'utf8')), 'robots.txt de production');
  ok(fs.readFileSync(path.join(DOCS, 'mentions-legales', 'index.html'), 'utf8').includes('Personne Fictive'), 'données fictives présentes dans les mentions légales');
  ok(empreinte(path.join(DOCS, 'assets', 'photos')) === photosAvant, 'docs/assets/photos/ conservé tel quel');
  ok(!fs.existsSync(path.join(DOCS, 'CNAME')), 'aucun CNAME');
  ok(temporaires().length === 0, 'dossier temporaire supprimé');

  titre('(c) Dossier temporaire supprimé après un plantage ou une interruption');
  avant = empreinte(DOCS);
  // Plantage réel : data/club.json illisible (exception non rattrapée dans l'enfant)
  const clubP = path.join(COPIE, 'data', 'club.json'), clubTexte = fs.readFileSync(clubP, 'utf8');
  fs.writeFileSync(clubP, '{ plantage');
  r = build('--production');
  fs.writeFileSync(clubP, clubTexte);
  ok(r.status !== 0, `plantage : build en échec (code ${r.status})`);
  ok(temporaires().length === 0 && empreinte(DOCS) === avant, 'plantage : temporaire supprimé, docs/ intact');
  // Plantage après écriture : enfant factice qui écrit puis lève une exception
  const plante = path.join(BASE, 'enfant-plante.js');
  fs.writeFileSync(plante, "require('fs').writeFileSync(require('path').join(process.env.CIEARC_PROD_SORTIE, 'index.html'), 'x'); throw new Error('plantage simulé');\n");
  const prod = require(path.join(COPIE, 'tools', 'lib', 'production.js'));
  const tmpAvant = process.env.TMPDIR; process.env.TMPDIR = TMP;
  let code = await prod.lancer(plante, COPIE, []);
  ok(code !== 0 && temporaires().length === 0 && empreinte(DOCS) === avant, 'plantage après écriture : temporaire supprimé, docs/ intact');
  for (const sig of ['SIGINT', 'SIGTERM']) {
    const x = await interrompre(sig);
    ok(x.ecrit, `${sig} : envoyé pendant l'écriture du site`);
    ok(x.code === 130, `${sig} : code de sortie 130 (reçu ${x.code}${x.sig ? `, signal ${x.sig}` : ''})`);
    ok(temporaires().length === 0, `${sig} : dossier temporaire supprimé`);
    ok(empreinte(DOCS) === avant, `${sig} : docs/ intact`);
  }
  // Arrêt brutal (kill -9) : le parent ne peut rien nettoyer ; le lancement suivant supprime le dossier abandonné
  const k = await interrompre('SIGKILL');
  const abandonne = temporaires();
  ok(k.ecrit && abandonne.length === 1, `kill -9 : dossier abandonné (${abandonne.length})`);
  ok(empreinte(DOCS) === avant, 'kill -9 : docs/ intact');
  await attendre(500);   // l'enfant orphelin a reçu le même SIGKILL (groupe)
  r = build('--production');
  ok(r.status === 0 && temporaires().length === 0, 'kill -9 : dossier abandonné supprimé au lancement suivant');

  titre('(d) docs/ n\'est jamais remplacé par un dossier vide ou incomplet');
  avant = empreinte(DOCS);
  const vide = path.join(BASE, 'enfant-vide.js');
  fs.writeFileSync(vide, 'process.exit(0);\n');                       // « succès » sans rien écrire
  code = await prod.lancer(vide, COPIE, []);
  ok(code !== 0 && empreinte(DOCS) === avant, 'sortie vide : refusée, docs/ intact');
  const partiel = path.join(BASE, 'enfant-partiel.js');
  fs.writeFileSync(partiel, "const fs = require('fs'), p = require('path'), o = process.env.CIEARC_PROD_SORTIE;\n"
    + "for (const f of ['index.html', 'sitemap.xml', 'robots.txt']) fs.writeFileSync(p.join(o, f), 'x');\n");
  code = await prod.lancer(partiel, COPIE, []);
  ok(code !== 0 && empreinte(DOCS) === avant, 'sortie partielle (3 fichiers) : refusée, docs/ intact');
  ok(temporaires().length === 0, 'dossiers temporaires supprimés');
  ok(prod.manques(path.join(BASE, 'inexistant')).length > 0, 'dossier inexistant : refusé');
  process.env.TMPDIR = tmpAvant;
}

main()
  .catch(err => { console.error(`\n✗ test interrompu : ${err.stack || err.message}`); echecs++; })
  .finally(() => {
    if (process.env.GARDER_COPIE) console.log(`\nCopie gardée : ${BASE}`);
    else fs.rmSync(BASE, { recursive: true, force: true });
    console.log(echecs ? `\n✗ ${echecs} contrôle(s) en échec.` : '\n✓ Tous les contrôles passent.');
    process.exitCode = echecs ? 1 : 0;
  });
