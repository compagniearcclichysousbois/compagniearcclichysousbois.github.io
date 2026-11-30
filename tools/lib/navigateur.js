// Choix du navigateur des contrôles Playwright (audit, contrôle responsive, relevé de l'ancien site).
// Par défaut : Google Chrome s'il est installé, sinon Microsoft Edge.
// Variable d'environnement AUDIT_NAVIGATEUR=chrome ou AUDIT_NAVIGATEUR=edge pour forcer l'un des deux
// (une autre valeur arrête le script). Un seul navigateur à la fois : chaque script le ferme à la fin.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const CANAUX = { chrome: 'chrome', edge: 'msedge' };
const NOMS = { chrome: 'Google Chrome', edge: 'Microsoft Edge' };

// Emplacements habituels d'installation (macOS, Windows, Linux)
function emplacements(nom) {
  const pf = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
  if (nom === 'chrome') return [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    path.join(os.homedir(), 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'),
    ...pf.map(d => path.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe')),
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome',
  ];
  return [
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    path.join(os.homedir(), 'Applications', 'Microsoft Edge.app', 'Contents', 'MacOS', 'Microsoft Edge'),
    ...pf.map(d => path.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
    '/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable', '/opt/microsoft/msedge/msedge',
  ];
}
const installe = nom => emplacements(nom).some(p => { try { return fs.statSync(p).isFile(); } catch { return false; } });

function choisirNavigateur() {
  const force = String(process.env.AUDIT_NAVIGATEUR || '').trim().toLowerCase();
  if (force) {
    if (!CANAUX[force]) throw new Error(`AUDIT_NAVIGATEUR=« ${force} » : valeurs acceptées « chrome » ou « edge »`);
    return { nom: force, channel: CANAUX[force], libelle: `${NOMS[force]} (imposé par AUDIT_NAVIGATEUR)` };
  }
  for (const nom of ['chrome', 'edge']) if (installe(nom)) return { nom, channel: CANAUX[nom], libelle: NOMS[nom] };
  throw new Error('ni Google Chrome ni Microsoft Edge ne sont installés à leur emplacement habituel (AUDIT_NAVIGATEUR=chrome|edge pour forcer)');
}

// Lance le navigateur choisi en mode sans interface et l'annonce sur la sortie standard
async function lancerNavigateur(chromium, options = {}) {
  const n = choisirNavigateur();
  console.log(`Navigateur : ${n.libelle}`);
  return chromium.launch({ headless: true, ...options, channel: n.channel });
}

module.exports = { choisirNavigateur, lancerNavigateur };
