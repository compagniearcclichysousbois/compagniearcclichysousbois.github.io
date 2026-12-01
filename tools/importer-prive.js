#!/usr/bin/env node
// Mac (machine maître) : vérifie la catégorie B restaurée depuis la sauvegarde chiffrée, APRÈS extraction de l'archive
// à la racine du clone (SYNC-PC-MAC.md §5).
//
//   7zz x "<dossier de la clé USB>/ciearccsb-prive-AAAAMMJJ.7z"     (à la racine du clone)
//   node tools/importer-prive.js
//
// Compare chaque fichier au manifeste écrit lors de la sauvegarde (work/transfert-prive/manifeste.json) : présence, taille,
// somme SHA-256, aucun fichier en trop, aucun lien. Vérifie aussi qu'aucun fichier ne peut partir sur GitHub
// (ignoré par .gitignore, non suivi). En cas d'écart : REFUS (code 1), ne pas travailler.
// N'écrit rien, n'affiche le contenu d'aucun fichier, ne demande aucun mot de passe et ne contacte pas le réseau.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const P = require('./lib/prive');
// Écriture synchrone : rien n'est perdu si le script s'arrête (process.exit) pendant que la sortie passe par un tube
const out = (s = '') => fs.writeSync(1, s + '\n');

const ROOT = path.resolve(__dirname, '..');
const refus = (titre, lignes = []) => {
  fs.writeSync(2, `\n✗ IMPORT REFUSÉ : ${titre}\n${lignes.map(l => `    ${l}\n`).join('')}`
    + '  Ne pas travailler sur cette machine. Extraire à nouveau la sauvegarde chiffrée à la racine du clone,\n'
    + '  puis relancer node tools/importer-prive.js. Au moindre doute, prévenir le responsable.\n');
  process.exit(1);
};

out(`Restauration de la catégorie B sur ${process.platform === 'darwin' ? 'le Mac (machine maître)' : process.platform === 'win32' ? 'le PC (gelé depuis le 2026-11-30 : ne pas y travailler)' : process.platform} — aucun contenu affiché`);
const m = P.lireManifeste(ROOT);
if (!m) refus(`manifeste introuvable ou illisible (${P.MANIFESTE}) : extraire d'abord l'archive à la racine du clone`);
if (m.format !== 1 || !Array.isArray(m.fichiers) || !m.groupes || !m.groupes.minimum) refus('manifeste dans un format inconnu');
out(`  archive préparée le ${m.cree_le} (${m.photos ? 'minimum + photos' : 'minimum'}, ${m.fichiers.length} fichier(s))`);

// 1. Chemins du manifeste : uniquement la catégorie B attendue, jamais en dehors
const entrees = m.photos ? P.MINIMUM.concat(P.PHOTOS) : P.MINIMUM;
const horsListe = m.fichiers.map(f => String(f.chemin)).filter(c =>
  c.includes('..') || c.startsWith('/') || /^[A-Za-z]:/.test(c) || !entrees.some(e => c === e || c.startsWith(e + '/')));
if (horsListe.length) refus('le manifeste cite des fichiers hors de la catégorie B attendue', horsListe);

// 2. Présence, taille, somme de contrôle, fichiers en trop, liens
const ecarts = P.comparerAuManifeste(ROOT, m);
if (ecarts.length) refus(`${ecarts.length} écart(s) avec le manifeste de la sauvegarde`, ecarts);

// 3. Les registres indispensables sont là
const manquants = P.registresManquants(ROOT);
if (manquants.length) refus(`${P.MESSAGE_ABSENT} (${manquants.join(', ')})`);

// 4. Rien ne peut partir sur GitHub (commandes Git locales)
const git = (a, input) => spawnSync('git', ['-C', ROOT, ...a], { encoding: 'utf8', input, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
const chemins = m.fichiers.map(f => f.chemin).concat(P.MANIFESTE);
const ign = git(['check-ignore', '--no-index', '-z', '--stdin'], chemins.join('\0') + '\0');
if (ign.error || ign.status > 1) refus('git introuvable ou dépôt illisible : contrôle .gitignore impossible');
const ignores = new Set(ign.stdout.split('\0').filter(Boolean));
const nonIgnores = chemins.filter(c => !ignores.has(c));
if (nonIgnores.length) refus('fichiers non ignorés par .gitignore (ils pourraient partir sur GitHub)', nonIgnores);
const suivis = git(['ls-files', '-z', '--', ...chemins]).stdout.split('\0').filter(Boolean);
if (suivis.length) refus('fichiers SUIVIS PAR GIT', suivis);

// 5. Conforme
for (const [g, v] of Object.entries(m.groupes)) out(`  ✓ ${g.padEnd(8)} : ${v.fichiers} fichier(s), ${P.octets(v.octets)}, empreinte ${v.empreinte} (identique à la sauvegarde)`);
out('  ✓ tous ignorés par Git, aucun suivi');
out('\nImport conforme : vous pouvez travailler. Supprimer maintenant l\'archive de la clé USB.');
out('Le Mac est la machine maître : après toute modification de ces fichiers, refaire la sauvegarde chiffrée (node tools/exporter-prive.js).');
