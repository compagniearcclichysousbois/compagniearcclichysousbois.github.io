#!/usr/bin/env node
// Photos validées par le responsable (décision du 2026-12-07) : source UNIQUE du choix des photos publiées,
// data/photos-validees-responsable.json. Ce module la lit et la contrôle pour tools/preparer-depot.js, et produit
// docs/assets/photos/.gitignore (photos versionnées dans le dépôt de synchronisation).
//
//   node tools/photos-validees.js              -> régénère docs/assets/photos/.gitignore
//   node tools/photos-validees.js --verifier   -> code 1 si docs/assets/photos/.gitignore n'est pas à jour
//
// Le choix des photos ne remplace aucun contrôle technique : tools/verifier-images.py (métadonnées, originaux,
// chemins), tools/preparer-depot.js (secrets, noms protégés, chemins locaux) et tools/build.js restent bloquants.
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const FICHIER = 'data/photos-validees-responsable.json';
const GITIGNORE = 'docs/assets/photos/.gitignore';
const DOSSIER = /^\d{4}\/[a-z0-9]+(-[a-z0-9]+)*$/;
const NOM = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// Lit et contrôle le fichier ; lève une erreur au moindre écart (jamais de valeur par défaut permissive).
function lire(racine = ROOT) {
  const f = path.join(racine, FICHIER);
  if (!fs.existsSync(f)) throw new Error(`${FICHIER} introuvable : aucune photo ne peut être publiée sans la décision du responsable`);
  const d = JSON.parse(fs.readFileSync(f, 'utf8'));
  if (!d || typeof d.dossiers !== 'object' || Array.isArray(d.dossiers)) throw new Error(`${FICHIER} : objet « dossiers » absent`);
  for (const [dos, v] of Object.entries(d.dossiers)) {
    const ou = `${FICHIER} : « ${dos} »`;
    if (!DOSSIER.test(dos)) throw new Error(`${ou} : dossier invalide (AAAA/nom-du-dossier)`);
    if (!v || !DATE.test(v.decision || '')) throw new Error(`${ou} : date de décision absente ou invalide (AAAA-MM-JJ)`);
    if (v.photos === 'toutes') {
      if (v.sauf !== undefined && (!Array.isArray(v.sauf) || !v.sauf.every(n => NOM.test(n)))) throw new Error(`${ou} : « sauf » doit être une liste de noms`);
    } else {
      if (!Array.isArray(v.photos) || !v.photos.length || !v.photos.every(n => NOM.test(n))) throw new Error(`${ou} : « photos » doit valoir « toutes » ou une liste de noms`);
      if (v.sauf !== undefined) throw new Error(`${ou} : « sauf » ne s'emploie qu'avec « photos »: « toutes »`);
    }
  }
  return d.dossiers;
}

// Une référence AAAA/dossier/nom est-elle validée ?
function estValidee(dossiers, ref) {
  const i = ref.lastIndexOf('/'), dos = ref.slice(0, i), nom = ref.slice(i + 1), v = dossiers[dos];
  if (!v) return false;
  return v.photos === 'toutes' ? !(v.sauf || []).includes(nom) : v.photos.includes(nom);
}

// Photos exclues explicitement (« sauf ») : AAAA/dossier/nom
const exclues = dossiers => Object.entries(dossiers).flatMap(([d, v]) => (v.sauf || []).map(n => `${d}/${n}`));

function gitignore(dossiers) {
  const L = [
    '# FICHIER GÉNÉRÉ par « node tools/photos-validees.js » depuis data/photos-validees-responsable.json : ne pas modifier à la main.',
    '# Dépôt de synchronisation privé « ciearccsb » : seules les photos validées par le responsable sont versionnées',
    '# (décision du 2026-12-07). Tout est exclu par défaut. Les photos non validées restent sur le Mac (machine maître), hors de Git.',
    '# Ce fichier ne part pas dans le dépôt de publication : tools/preparer-depot.js ne garde dans sa copie que les photos publiées.',
    '/**', '!/**/', '!/.gitignore', '',
  ];
  for (const d of Object.keys(dossiers).sort()) {
    const v = dossiers[d];
    L.push(`# ${d} (décision du ${v.decision})`);
    if (v.photos === 'toutes') {
      L.push(`!/${d}/*`);
      for (const n of v.sauf || []) L.push(`/${d}/${n}-*`);
    } else for (const n of v.photos) L.push(`!/${d}/${n}-*`);
  }
  return L.join('\n') + '\n';
}

module.exports = { FICHIER, GITIGNORE, lire, estValidee, exclues, gitignore };

if (require.main === module) {
  const attendu = gitignore(lire());
  const f = path.join(ROOT, GITIGNORE);
  const actuel = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
  if (process.argv.includes('--verifier')) {
    if (actuel !== attendu) { console.error(`${GITIGNORE} n'est pas à jour : lancer  node tools/photos-validees.js`); process.exit(1); }
    console.log(`${GITIGNORE} : à jour`);
  } else {
    fs.writeFileSync(f, attendu);
    console.log(`${GITIGNORE} ${actuel === attendu ? 'déjà à jour' : 'régénéré'} (${Object.keys(lire()).length} dossiers validés)`);
  }
}
