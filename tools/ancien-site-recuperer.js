#!/usr/bin/env node
// Récupération EN LECTURE SEULE des images publiées sur l'ancien site public du club
// (https://www.1erecompagniedarcdeclichysousbois.fr/), pour le registre de provenance.
//
//   node tools/ancien-site-recuperer.js
//
// - Parcourt les pages publiques du site (liens internes + plan du site WordPress s'il est public),
//   en respectant robots.txt ; requêtes GET uniquement, aucune connexion, aucun formulaire, aucun contournement.
// - Pour chaque image affichée : adresse de la page, adresse de l'image publiée (version pleine taille liée
//   dans la galerie si elle existe, sinon la plus grande variante affichée), texte alternatif.
// - Télécharge chaque image HORS DU PROJET (dossier ANCIEN_SITE_BRUTS, sinon <ARCHIVE_ORIGINAUX>/CieArcCsB-ancien-site/AAAA-MM-JJ/ :
//   l'archive des originaux (hors projet), variable d'environnement sans valeur par défaut),
//   car les fichiers bruts peuvent contenir des métadonnées.
// - Écrit work/ancien-site/releve.json (relevé brut), repris ensuite par tools/ancien-site-photos.py.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { chromium } = require('playwright-core');

const ORIGINE = 'https://www.1erecompagniedarcdeclichysousbois.fr';
const ROOT = path.resolve(__dirname, '..');
const JOUR = new Date().toISOString().slice(0, 10);
const BRUTS = process.env.ANCIEN_SITE_BRUTS
  || (process.env.ARCHIVE_ORIGINAUX && path.join(process.env.ARCHIVE_ORIGINAUX, 'CieArcCsB-ancien-site', JOUR));
if (!BRUTS) {
  console.error('Variable d\'environnement ARCHIVE_ORIGINAUX (ou ANCIEN_SITE_BRUTS) non définie : '
    + 'elle doit désigner l\'archive des originaux (hors projet). Arrêt.');
  process.exit(1);
}
const RELEVE = path.join(ROOT, 'work', 'ancien-site', 'releve.json');
const PAUSE = 400; // ms entre deux requêtes : pas de charge sur le serveur

const pause = ms => new Promise(r => setTimeout(r, ms));
const EXCLUS = /\/(wp-json|wp-admin|wp-login|xmlrpc\.php|feed|comments)\b|[?&](p|page_id|replytocom)=|\.(css|js|xml|ico|pdf|jpe?g|png|gif|webp|svg)(\?|$)/i;
const norm = u => { const x = new URL(u, ORIGINE); x.hash = ''; if (!x.pathname.endsWith('/') && !/\.[a-z0-9]+$/i.test(x.pathname)) x.pathname += '/'; return x.href; };

(async () => {
  fs.mkdirSync(BRUTS, { recursive: true });
  fs.mkdirSync(path.dirname(RELEVE), { recursive: true });
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({ locale: 'fr-FR', viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();

  // robots.txt : on respecte les « Disallow » applicables à tous les robots
  const interdits = [];
  try {
    const r = await ctx.request.get(ORIGINE + '/robots.txt');
    if (r.ok()) {
      let tous = false;
      for (const l of (await r.text()).split(/\r?\n/)) {
        const m = /^\s*(user-agent|disallow)\s*:\s*(.*)$/i.exec(l); if (!m) continue;
        if (m[1].toLowerCase() === 'user-agent') tous = m[2].trim() === '*';
        else if (tous && m[2].trim()) interdits.push(m[2].trim());
      }
    }
  } catch (e) { /* pas de robots.txt lisible : on s'en tient aux exclusions ci-dessus */ }
  const autorise = u => { const p = new URL(u).pathname; return !interdits.some(d => p.startsWith(d)); };
  console.log(`robots.txt : ${interdits.length ? interdits.join(', ') : 'aucune restriction'}`);

  // Pages de départ : accueil + plan du site WordPress (s'il est public)
  const aVoir = [norm(ORIGINE + '/')];
  for (const sm of ['/wp-sitemap.xml', '/sitemap.xml', '/sitemap_index.xml']) {
    try {
      const r = await ctx.request.get(ORIGINE + sm); await pause(PAUSE);
      if (!r.ok()) continue;
      const xml = await r.text();
      const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].trim());
      for (const l of locs) {
        if (/\.xml$/i.test(l)) { // sous-plan
          const r2 = await ctx.request.get(l); await pause(PAUSE);
          if (r2.ok()) for (const m of (await r2.text()).matchAll(/<loc>([^<]+)<\/loc>/g)) aVoir.push(norm(m[1].trim()));
        } else aVoir.push(norm(l));
      }
      console.log(`plan du site ${sm} : ${locs.length} entrée(s)`);
    } catch (e) { /* ignoré */ }
  }

  const vues = new Set();
  const pages = [];
  const images = new Map(); // adresse retenue -> { url, affichees:Set, pages:[{page, alt}] }
  while (aVoir.length) {
    const u = aVoir.shift();
    if (vues.has(u) || !u.startsWith(ORIGINE) || EXCLUS.test(u) || !autorise(u)) continue;
    vues.add(u);
    let statut = null;
    try {
      const resp = await page.goto(u, { waitUntil: 'load', timeout: 45000 });
      statut = resp ? resp.status() : null;
    } catch (e) { pages.push({ url: u, statut: 'ERREUR ' + e.message.split('\n')[0] }); continue; }
    if (statut >= 400) { pages.push({ url: u, statut }); await pause(PAUSE); continue; }
    // Défilement pour charger les images différées
    await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 500) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 120)); } window.scrollTo(0, 0); });
    await page.waitForTimeout(800);
    const info = await page.evaluate(() => {
      const abs = s => { try { return new URL(s, location.href).href; } catch (e) { return null; } };
      const estImage = h => /\.(jpe?g|png|webp|gif)(\?|$)/i.test(h || '');
      // Les adresses recadrées contiennent des virgules (…/l469,t109,w1061,h683/image.jpg) : on ne découpe pas sur « , »
      const plusGrand = srcset => {
        if (!srcset) return null;
        const c = [...srcset.matchAll(/(\S+)\s+(\d+)w/g)].map(m => [m[1].replace(/^,/, ''), +m[2]]);
        c.sort((a, b) => b[1] - a[1]); return c.length ? abs(c[0][0]) : null;
      };
      const imgs = [...document.querySelectorAll('img')].map(im => {
        const a = im.closest('a[href]');
        const lien = a && estImage(a.getAttribute('href')) ? abs(a.getAttribute('href')) : null;
        // image différée ou dans un carrousel : currentSrc peut encore être un espace réservé (data:…)
        const reelle = u => u && /^https?:/.test(u) && estImage(u) ? u : null;
        const affichee = reelle(im.currentSrc) || reelle(abs(im.getAttribute('src'))) || reelle(abs(im.getAttribute('data-src')));
        const grande = plusGrand(im.getAttribute('srcset') || im.getAttribute('data-srcset'));
        const r = im.getBoundingClientRect();
        return { lien, affichee, grande, alt: im.getAttribute('alt') || '', w: im.naturalWidth, h: im.naturalHeight, visible: r.width > 0 && r.height > 0, dansEnTete: !!im.closest('header, nav, footer') };
      });
      // Liens directs vers des images (galeries) sans miniature <img>
      const liens = [...document.querySelectorAll('a[href]')].map(a => a.getAttribute('href')).filter(estImage).map(abs);
      const internes = [...document.querySelectorAll('a[href]')].map(a => a.href).filter(h => h.startsWith(location.origin));
      return { titre: document.title, imgs, liens, internes };
    });
    pages.push({ url: u, statut, titre: info.titre });
    for (const h of info.internes) aVoir.push(norm(h));
    const ajouter = (url, affichee, alt, enTete) => {
      if (!url || !url.startsWith(ORIGINE + '/wp-content/uploads/')) return;
      if (!images.has(url)) images.set(url, { url, affichees: new Set(), pages: [] });
      const e = images.get(url);
      if (affichee) e.affichees.add(affichee);
      if (!e.pages.some(p => p.page === u)) e.pages.push({ page: u, alt, en_tete_ou_pied: enTete });
    };
    for (const im of info.imgs) ajouter(im.lien || im.grande || im.affichee, im.affichee, im.alt, im.dansEnTete);
    for (const l of info.liens) ajouter(l, null, '', false);
    console.log(`${statut}  ${u}  (${info.imgs.length} img)`);
    await pause(PAUSE);
  }

  // Téléchargement des images retenues (GET simple, une à une)
  const liste = [...images.values()];
  let n = 0;
  for (const im of liste) {
    try {
      const r = await ctx.request.get(im.url, { timeout: 60000 });
      im.statut = r.status();
      if (r.ok()) {
        const buf = await r.body();
        im.sha256 = crypto.createHash('sha256').update(buf).digest('hex');
        im.octets = buf.length;
        im.type = r.headers()['content-type'] || '';
        const ext = (/\.(jpe?g|png|webp|gif)(\?|$)/i.exec(im.url) || [, 'bin'])[1].toLowerCase().replace('jpeg', 'jpg');
        im.fichier_brut = path.join(BRUTS, `${im.sha256}.${ext}`).replace(/\\/g, '/');
        if (!fs.existsSync(im.fichier_brut)) fs.writeFileSync(im.fichier_brut, buf);
      }
    } catch (e) { im.statut = 'ERREUR ' + e.message.split('\n')[0]; }
    im.recupere_le = JOUR;
    im.affichees = [...im.affichees];
    if (++n % 50 === 0) console.log(`  ${n}/${liste.length} images téléchargées`);
    await pause(PAUSE);
  }
  await browser.close();
  fs.writeFileSync(RELEVE, JSON.stringify({ origine: ORIGINE, date: JOUR, robots_interdits: interdits, dossier_bruts: BRUTS, pages, images: liste }, null, 1));
  console.log(`\nPages visitées : ${pages.length} · images : ${liste.length} · téléchargées : ${liste.filter(i => i.sha256).length}`);
  console.log(`Relevé : ${path.relative(ROOT, RELEVE)} · fichiers bruts (hors projet) : ${BRUTS}`);
})().catch(e => { console.error(e); process.exit(1); });
