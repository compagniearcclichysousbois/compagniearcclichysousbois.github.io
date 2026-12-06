// Version de production (node tools/build.js --production) : docs/ n'est JAMAIS modifié par un échec.
//
// Ce module est le processus PARENT. Il crée un dossier temporaire (hors du projet), y lance la génération et tous
// ses contrôles dans un processus enfant (même script, variable CIEARC_PROD_SORTIE), puis :
//   - échec, plantage de l'enfant ou interruption (Ctrl+C, SIGTERM, SIGHUP) : docs/ n'est pas touché ;
//   - succès : contrôle que la sortie est complète (jamais un dossier vide ou partiel), puis remplacement de docs/,
//     sauf docs/assets/photos/ et docs/assets/videos/ (sources validées une par une, conservées) ;
//   - dans tous les cas, le dossier temporaire est supprimé.
// Un Ctrl+C pendant le remplacement est différé jusqu'à sa fin (docs/ jamais à moitié remplacé par une interruption).
// Les dossiers laissés par un arrêt brutal antérieur (kill -9, coupure) sont supprimés au lancement suivant.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const PREFIXE = 'ciearc-production-';
const CONSERVES = new Set(['photos', 'videos']);   // sous docs/assets/
// Fichiers sans lesquels la sortie n'est pas un site complet : docs/ n'est alors pas remplacé
const ATTENDUS = ['index.html', '404.html', 'mentions-legales/index.html', 'sitemap.xml', 'robots.txt', '.nojekyll',
  'assets/css/site.css', 'assets/js/site.js', 'assets/img/logo.webp'];
const PAGES_MIN = 10;

const vivant = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const pagesHtml = d => fs.readdirSync(d, { withFileTypes: true })
  .reduce((n, e) => n + (e.isDirectory() ? pagesHtml(path.join(d, e.name)) : e.name.endsWith('.html') ? 1 : 0), 0);

// Dossiers temporaires d'un build arrêté brutalement (processus parent disparu)
function menage() {
  for (const e of fs.readdirSync(os.tmpdir())) {
    const m = e.match(new RegExp(`^${PREFIXE}(\\d+)-`));
    if (m && !vivant(+m[1])) fs.rmSync(path.join(os.tmpdir(), e), { recursive: true, force: true });
  }
}

// Sortie complète ? Renvoie la liste des manques (vide si docs/ peut être remplacé)
function manques(sortie) {
  const m = ATTENDUS.filter(f => !fs.existsSync(path.join(sortie, f)));
  const n = fs.existsSync(sortie) ? pagesHtml(sortie) : 0;
  if (n < PAGES_MIN) m.push(`${n} page(s) HTML seulement (minimum ${PAGES_MIN})`);
  return m;
}

function remplacer(docs, sortie) {
  fs.mkdirSync(docs, { recursive: true });
  for (const e of fs.readdirSync(docs)) {
    const kids = e === 'assets'
      ? fs.readdirSync(path.join(docs, e)).filter(k => !CONSERVES.has(k)).map(k => path.join(docs, e, k))
      : [path.join(docs, e)];
    for (const k of kids) fs.rmSync(k, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  fs.cpSync(sortie, docs, { recursive: true });
}

// Lance la génération de production ; renvoie (promesse) le code de sortie du build
function lancer(script, root, args) {
  const docs = path.join(root, 'docs');
  menage();
  const sortie = fs.mkdtempSync(path.join(os.tmpdir(), `${PREFIXE}${process.pid}-`));
  const SIGNAUX = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  let interruption = null, enfant = null;
  // Signal reçu par le parent seul (SIGTERM) : transmis à l'enfant. Ctrl+C dans le terminal atteint les deux.
  const noter = sig => { interruption = interruption || sig; if (enfant && enfant.exitCode === null) enfant.kill(sig); };
  for (const sig of SIGNAUX) process.on(sig, noter);
  const fin = code => {
    try { fs.rmSync(sortie, { recursive: true, force: true }); } catch (e) { /* signalé au lancement suivant (menage) */ }
    for (const sig of SIGNAUX) process.removeListener(sig, noter);
    return code;
  };
  return new Promise(resolve => {
    enfant = spawn(process.execPath, [script, ...args], { stdio: 'inherit', env: { ...process.env, CIEARC_PROD_SORTIE: sortie } });
    enfant.on('error', err => { console.error(`\n✗ build impossible (${err.message}) : docs/ n'a pas été modifié.`); resolve(fin(1)); });
    enfant.on('exit', (status, signal) => {
      if (interruption || signal) { console.error(`\n✗ Interrompu (${interruption || signal}) : docs/ n'a pas été modifié.`); return resolve(fin(130)); }
      if (status !== 0) { console.error('\ndocs/ n\'a pas été modifié (version de production abandonnée).'); return resolve(fin(status || 1)); }
      const m = manques(sortie);
      if (m.length) { console.error(`\n✗ Sortie de production incomplète, docs/ n'a pas été remplacé :\n  - ${m.join('\n  - ')}`); return resolve(fin(1)); }
      // Synchrone : un signal arrivé pendant le remplacement n'est traité qu'après
      try { remplacer(docs, sortie); } catch (err) {
        console.error(`\n✗ Remplacement de docs/ interrompu (${err.code || err.message}) : relancer node tools/build.js --production`);
        return resolve(fin(1));
      }
      console.log('docs/ remplacé par la version de production validée.');
      resolve(fin(0));
    });
  });
}

// Processus enfant : dossier de sortie fourni par le parent (contrôlé : dossier temporaire de ce module, existant)
function sortieEnfant() {
  const s = process.env.CIEARC_PROD_SORTIE;
  if (!s) return null;
  const abs = path.resolve(s);
  if (path.dirname(abs) !== path.resolve(os.tmpdir()) || !path.basename(abs).startsWith(PREFIXE) || !fs.existsSync(abs)) {
    fs.writeSync(2, `\n✗ CIEARC_PROD_SORTIE invalide (${abs}) : lancer simplement node tools/build.js --production\n`);
    process.exit(1);
  }
  return abs;
}

module.exports = { lancer, sortieEnfant, manques, PREFIXE, ATTENDUS, PAGES_MIN };
