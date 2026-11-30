#!/usr/bin/env node
// Active les hooks Git versionnés de tools/hooks/ pour CETTE copie du dépôt (machine maître : le Mac).
// À lancer une fois après chaque clone, avant tout « git push » :
//
//   node tools/installer-hooks.js              -> active (git config core.hooksPath tools/hooks) puis vérifie
//   node tools/installer-hooks.js --verifier   -> vérifie seulement (code de sortie 1 si le hook n'est pas actif)
//
// Le hook tools/hooks/pre-push n'accepte que l'envoi de main vers main du dépôt compagniearcclichysousbois/ciearccsb,
// en avance rapide ; il refuse toute autre branche, --all, --mirror et --force (détails dans le fichier du hook).
// Le hook tools/hooks/pre-commit lance « node tools/synchro.js commit » (contrôle de l'index, images, vidéos).
// Procédure (rôles des machines, docs/, catégorie B) : SYNC-PC-MAC.md.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const HOOKS = 'tools/hooks';
const NOMS = ['pre-push', 'pre-commit'];
const verifierSeulement = process.argv.includes('--verifier');
const git = (...a) => spawnSync('git', ['-C', ROOT, ...a], { encoding: 'utf8' });
const arret = m => { console.error('✗ ' + m); process.exit(1); };
const memeDossier = (a, b) => {
  const n = p => { const r = fs.realpathSync.native(p); return process.platform === 'win32' || process.platform === 'darwin' ? r.toLowerCase() : r; };
  return n(a) === n(b);
};

const top = git('rev-parse', '--show-toplevel');
if (top.error || top.status !== 0) arret('ce dossier n\'est pas un dépôt Git');
if (!memeDossier(top.stdout.trim(), ROOT)) arret(`tools/ n'est pas à la racine du dépôt (${top.stdout.trim()})`);
for (const nom of NOMS) {
  const hook = path.join(ROOT, 'tools', 'hooks', nom);
  if (!fs.existsSync(hook)) arret(`hook introuvable : tools/hooks/${nom}`);
  const contenu = fs.readFileSync(hook, 'latin1');
  if (!contenu.startsWith('#!/bin/sh')) arret(`tools/hooks/${nom} ne commence pas par « #!/bin/sh »`);
  if (contenu.includes('\r')) arret(`tools/hooks/${nom} a des fins de ligne CRLF : il ne s'exécuterait pas (voir .gitattributes)`);
  if (process.platform !== 'win32' && !verifierSeulement) fs.chmodSync(hook, 0o755);
}

if (!verifierSeulement) {
  const r = git('config', 'core.hooksPath', HOOKS);
  if (r.status !== 0) arret('git config core.hooksPath a échoué : ' + r.stderr.trim());
}
const actif = git('config', '--get', 'core.hooksPath').stdout.trim();
if (actif !== HOOKS) arret(`hooks NON actifs (core.hooksPath = « ${actif || 'non défini'} », attendu « ${HOOKS} ») : lancer node tools/installer-hooks.js`);
for (const nom of NOMS)
  if (process.platform !== 'win32' && !(fs.statSync(path.join(ROOT, 'tools', 'hooks', nom)).mode & 0o111)) arret(`tools/hooks/${nom} n'est pas exécutable`);
console.log(`✓ hook pre-push actif (core.hooksPath = ${HOOKS}) : seule la branche main peut être poussée, sans --all, --mirror ni --force.`);
console.log('✓ hook pre-commit actif : chaque commit passe par « node tools/synchro.js commit » (index, images, vidéos).');
