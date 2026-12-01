#!/usr/bin/env node
// Mac (machine maître depuis le 2026-11-30) : prépare la SAUVEGARDE chiffrée de la catégorie B, SANS GitHub
// (SYNC-PC-MAC.md §5). Le PC est gelé : il n'exporte plus rien.
//
//   node tools/exporter-prive.js                     minimum : data/local/, work/consentements.json
//   node tools/exporter-prive.js --photos            en plus : work/listes/, work/sources-privees.txt
//   option --destination <dossier hors du projet>    dossier de l'archive dans la commande affichée (clé USB, disque de sauvegarde)
//
// Écrit seulement work/transfert-prive/manifeste.json (chemins, tailles, sommes SHA-256) et
// work/transfert-prive/liste-7z.txt (liste des fichiers pour 7-Zip), puis AFFICHE la commande 7-Zip à lancer.
// Ne crée aucune archive, n'affiche le contenu d'aucun fichier, ne demande aucun mot de passe et ne contacte pas
// le réseau (seules commandes Git : check-ignore et ls-files, locales).
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const P = require('./lib/prive');
// Écriture synchrone : rien n'est perdu si le script s'arrête (process.exit) pendant que la sortie passe par un tube
const out = (s = '') => fs.writeSync(1, s + '\n');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const avecPhotos = args.includes('--photos');
const iDest = args.indexOf('--destination');
const destination = iDest >= 0 ? args[iDest + 1] : null;
const inconnus = args.filter((a, i) => !['--photos', '--destination'].includes(a) && !(iDest >= 0 && i === iDest + 1));
const arret = m => { fs.writeSync(2, `✗ ${m}\n`); process.exit(1); };

if (inconnus.length || (iDest >= 0 && !destination))
  arret('usage : node tools/exporter-prive.js [--photos] [--destination <dossier de la clé USB>]');
if (process.platform !== 'darwin')
  arret('à lancer sur le Mac : depuis le 2026-11-30, il est la machine maître pour la catégorie B (le PC est gelé, archive seulement)');
const manquants = P.registresManquants(ROOT);
if (manquants.length) arret(`registre introuvable sur le Mac (${manquants.join(', ')}) : rien à sauvegarder`);

// 1. Fichiers à transférer
const entrees = avecPhotos ? P.MINIMUM.concat(P.PHOTOS) : P.MINIMUM;
const { fichiers, absents, liens } = P.lister(ROOT, entrees);
if (liens.length) arret(`lien symbolique dans la catégorie B (refusé) : ${liens.join(', ')}`);
if (absents.length) arret(`introuvable : ${absents.join(', ')}`);

// 2. Aucun de ces fichiers ne doit être suivi par Git ni pouvoir l'être
const git = (a, input) => spawnSync('git', ['-C', ROOT, ...a], { encoding: 'utf8', input, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
const chemins = fichiers.map(f => f.chemin);
const ign = git(['check-ignore', '--no-index', '-z', '--stdin'], chemins.join('\0') + '\0');
if (ign.error || ign.status > 1) arret('git introuvable ou dépôt illisible : contrôle .gitignore impossible');
const ignores = new Set(ign.stdout.split('\0').filter(Boolean));
const nonIgnores = chemins.filter(c => !ignores.has(c));
const suivis = git(['ls-files', '-z', '--', ...chemins]).stdout.split('\0').filter(Boolean);
if (nonIgnores.length) arret(`non ignoré par .gitignore (pourrait partir sur GitHub) : ${nonIgnores.join(', ')}`);
if (suivis.length) arret(`SUIVI PAR GIT (git rm --cached, puis vérifier .gitignore) : ${suivis.join(', ')}`);

// 3. Sommes de contrôle et manifeste
for (const f of fichiers) { f.sha256 = P.sha256(f.abs); f.groupe = P.groupeDe(f.chemin); }
const groupes = {};
for (const g of avecPhotos ? ['minimum', 'photos'] : ['minimum']) {
  const fg = fichiers.filter(f => f.groupe === g);
  groupes[g] = { fichiers: fg.length, octets: fg.reduce((s, f) => s + f.taille, 0), empreinte: P.empreinte(fg) };
}
const manifeste = {
  format: 1,
  outil: 'tools/exporter-prive.js',
  cree_le: new Date().toISOString(),
  photos: avecPhotos,
  groupes,
  fichiers: fichiers.map(f => ({ chemin: f.chemin, groupe: f.groupe, taille: f.taille, sha256: f.sha256 })),
};
const fm = path.join(ROOT, ...P.MANIFESTE.split('/'));
fs.mkdirSync(path.dirname(fm), { recursive: true });
fs.writeFileSync(fm, JSON.stringify(manifeste, null, 2) + '\n');
fs.writeFileSync(path.join(ROOT, ...P.LISTE_7Z.split('/')), chemins.concat(P.MANIFESTE).join('\n') + '\n');

// 4. Rapport (chemins, tailles et sommes uniquement)
out(`Sauvegarde de la catégorie B (${avecPhotos ? 'minimum + photos' : 'minimum'}) — aucun contenu affiché\n`);
for (const f of fichiers) out(`  ${f.groupe === 'minimum' ? 'M' : 'P'}  ${P.octets(f.taille).padStart(9)}  ${f.sha256.slice(0, 12)}  ${f.chemin}`);
out('');
for (const [g, v] of Object.entries(groupes)) out(`  ${g.padEnd(8)} : ${v.fichiers} fichier(s), ${P.octets(v.octets)}, empreinte ${v.empreinte}`);
out(`\n  Écrits : ${P.MANIFESTE} et ${P.LISTE_7Z} (ignorés par Git).`);

// 5. Commande 7-Zip à lancer par le responsable (Terminal du Mac, depuis la racine du projet)
const date = new Date();
const jour = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
let dossier = '<dossier de la clé USB>', nom = `ciearccsb-prive-${jour}${avecPhotos ? '-photos' : ''}`;
if (destination) {
  const d = path.resolve(destination);
  const r = path.relative(ROOT, d);
  if (!r || (!r.startsWith('..') && !path.isAbsolute(r))) arret('la destination est dans le projet : choisir une clé USB ou un disque de sauvegarde (jamais d\'archive dans le projet)');
  if (!fs.existsSync(d)) arret(`destination introuvable : ${d}`);
  dossier = d;
  for (let i = 2; fs.existsSync(path.join(d, nom + '.7z')); i++) nom = `ciearccsb-prive-${jour}${avecPhotos ? '-photos' : ''}-${i}`;
}
const archive = path.posix.join(dossier, `${nom}.7z`);
const a7z = spawnSync('7zz', ['i'], { encoding: 'utf8' });
out('\nCommande à lancer dans le Terminal, à la racine du projet (7-Zip demande la phrase secrète, saisie par le');
out('responsable seul ; -mhe=on chiffre aussi les noms de fichiers) :\n');
out(`  7zz a -t7z -mhe=on -scsUTF-8 -p "${archive}" "@${P.LISTE_7Z}"\n`);
if (a7z.error) out('  ! 7-Zip (7zz) n\'est pas installé sur ce Mac : brew install sevenzip\n');
out('Restauration (réinstallation du Mac), à la racine du clone (7-Zip demande avant de remplacer un fichier) :\n');
out(`  7zz x "${archive}"`);
out('  node tools/importer-prive.js\n');
out('Garder la sauvegarde hors du projet, sur un support chiffré. Jamais par GitHub, l\'e-mail ou un service en ligne.');
