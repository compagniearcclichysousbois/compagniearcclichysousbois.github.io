#!/usr/bin/env node
// Audit Playwright du site généré (docs/) : captures desktop / tablette / mobile, liens, débordements,
// erreurs console, images sans alt, titres. Nécessite tools/node_modules (playwright-core) et Google Chrome (sinon
// Microsoft Edge ; AUDIT_NAVIGATEUR=chrome|edge pour forcer, voir tools/lib/navigateur.js).
// Usage : node tools/serve.js (dans un autre terminal), puis node tools/audit.js [dossier de sortie]
'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');
const { chromium } = require('playwright-core');
const { lancerNavigateur } = require('./lib/navigateur');
const BASE = 'http://127.0.0.1:' + (process.env.PORT || 8080);
const OUT = path.resolve(process.argv[2] || path.join(__dirname, '..', 'references', 'audit-apres'));
const SHOTS = ['/', '/la-compagnie/', '/pratiquer/', '/pratiquer/enfants/', '/nous-rejoindre/', '/competitions/', '/competitions/2025-2026/', '/competitions/bal-des-debutants/', '/competitions/palmares/', '/actualites/', '/actualites/2026/tae-aulnay/', '/actualites/2026/bal-des-debutants/', '/actualites/2026/', '/pratiquer/histoire-du-tir-a-l-arc/', '/actualites/agenda/', '/contact/', '/mentions-legales/', '/confidentialite/', '/credits-images/'];
const VIEWPORTS = [
  ['desktop', { viewport: { width: 1440, height: 900 } }],
  ['tablette', { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true }],
  ['mobile', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }],
];
const head = url => new Promise(res => {
  const req = https.request(url, { method: 'GET', timeout: 15000, headers: { 'User-Agent': 'Mozilla/5.0 (verification de liens)' } }, r => { r.resume(); res(r.statusCode); });
  req.on('error', e => res('ERR ' + e.code)); req.on('timeout', () => { req.destroy(); res('TIMEOUT'); }); req.end();
});

// Visionneuse photo : clavier, tactile, rôles et noms accessibles, focus, défilement, mouvement réduit.
// Renvoie la liste des contrôles réussis ; chaque échec est ajouté à « ko ».
const ALBUM_TEST = process.env.ALBUM_TEST || '/actualites/2026/championnat-de-france-tae/';
async function testerVisionneuse(page, name, touch, OUTV, ko) {
  const ok = [];
  const check = (cond, label) => (cond ? ok : ko).push(`[${name}] visionneuse : ${label}`);
  await page.goto(BASE + ALBUM_TEST, { waitUntil: 'load' });
  const n = await page.locator('[data-lightbox]').count();
  if (!n) { ko.push(`[${name}] visionneuse : aucune miniature sur ${ALBUM_TEST}`); return ok; }
  const etat = () => page.evaluate(() => {
    const d = document.querySelector('.lightbox'), a = document.activeElement;
    return { open: d.open, modal: d.getAttribute('aria-modal'), compte: d.querySelector('.lb-count').textContent,
      src: d.querySelector('.lb-img').getAttribute('src'), alt: d.querySelector('.lb-img').alt,
      focus: a ? (a.getAttribute('aria-label') || a.getAttribute('data-lightbox') || a.tagName) : null, dansFenetre: d.contains(a),
      verrou: document.documentElement.classList.contains('lb-ouverte') && getComputedStyle(document.documentElement).overflow === 'hidden',
      animation: getComputedStyle(d.querySelector('.lb-img')).animationName, annonce: d.querySelector('.lb-annonce').textContent };
  });
  // Rôles et noms accessibles (calcul ARIA de Playwright)
  const lien0 = page.locator('[data-lightbox="0"]');
  const altVignette = await lien0.locator('img').getAttribute('alt');
  check(!!altVignette && await page.getByRole('link', { name: altVignette, exact: true }).count() >= 1, `miniature = lien nommé par son texte alternatif (« ${altVignette} »)`);
  check(await lien0.getAttribute('aria-haspopup') === 'dialog', 'miniature annoncée comme ouvrant une fenêtre (aria-haspopup="dialog")');
  // Sans JavaScript : nouvel onglet, jamais de téléchargement (aucun attribut download, photo servie en image/webp)
  const liens = await page.$$eval('[data-lightbox]', l => l.map(a => ({ t: a.target, r: a.rel, d: a.hasAttribute('download') })));
  check(liens.every(x => x.t === '_blank' && /\bnoopener\b/.test(x.r) && !x.d), `miniatures : target="_blank" rel="noopener", sans attribut download (${liens.length})`);
  const hrefGrand = await lien0.getAttribute('href');
  const typeGrand = (await page.request.get(BASE + hrefGrand)).headers()['content-type'] || '';
  check(typeGrand.startsWith('image/webp'), `photo en grand servie en image/webp (« ${typeGrand} ») : affichée, pas téléchargée`);
  // Ouverture : clavier (Entrée) sur ordinateur, toucher sur mobile et tablette
  await lien0.scrollIntoViewIfNeeded();
  const y0 = await page.evaluate(() => window.scrollY);
  if (touch) await lien0.tap(); else { await lien0.focus(); await page.keyboard.press('Enter'); }
  await page.waitForTimeout(250);
  let e = await etat();
  check(e.open, `ouverture au ${touch ? 'toucher' : 'clavier (Entrée)'} dans la page (aucun téléchargement)`);
  check(page.url() === BASE + ALBUM_TEST, "l'adresse de la page ne change pas");
  check(e.modal === 'true', 'aria-modal="true"');
  check(await page.getByRole('dialog', { name: 'Visionneuse photo' }).count() === 1, 'rôle dialog nommé « Visionneuse photo »');
  for (const b of ['Fermer la visionneuse', 'Photo précédente', 'Photo suivante']) check(await page.getByRole('button', { name: b }).isVisible(), `bouton « ${b} » visible et nommé`);
  check(e.focus === 'Fermer la visionneuse', `focus placé sur « Fermer la visionneuse » (${e.focus})`);
  check(!!e.src && new URL(e.src, BASE).pathname === hrefGrand, 'photo en grand = cible du lien de la miniature');
  check(e.alt === altVignette, 'texte alternatif conservé sur la photo agrandie');
  check(e.compte === `1 / ${n}`, `légende de position (« ${e.compte} »)`);
  check(e.verrou, "défilement de la page bloqué en arrière-plan (overflow: hidden)");
  check(e.animation === 'none', `mouvement réduit respecté (animation : ${e.animation})`);
  await page.waitForTimeout(150);
  e = await etat();
  check(e.annonce.startsWith(`Photo 1 sur ${n} : `) && e.annonce.includes(altVignette), "annonce lecteur d'écran (position + description)");
  await page.mouse.wheel(0, 800); await page.waitForTimeout(150);
  check(await page.evaluate(() => window.scrollY) === y0, 'la molette ne fait pas défiler la page derrière');
  await page.screenshot({ path: path.join(OUTV, 'visionneuse-ouverte.png') });
  if (n > 1) {
    if (touch) {
      // Balayage horizontal (événements tactiles réels du navigateur)
      const swipe = dx => page.evaluate(dx => {
        const d = document.querySelector('.lightbox'), x = innerWidth / 2, y = innerHeight / 2;
        const t = (cx) => new Touch({ identifier: 1, target: d, clientX: cx, clientY: y });
        d.dispatchEvent(new TouchEvent('touchstart', { touches: [t(x)], changedTouches: [t(x)], bubbles: true }));
        d.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [t(x + dx)], bubbles: true }));
      }, dx);
      await swipe(-140); e = await etat(); check(e.compte === `2 / ${n}`, `balayage vers la gauche = photo suivante (${e.compte})`);
      await swipe(140); e = await etat(); check(e.compte === `1 / ${n}`, `balayage vers la droite = photo précédente (${e.compte})`);
      await page.getByRole('button', { name: 'Photo suivante' }).tap(); e = await etat(); check(e.compte === `2 / ${n}`, 'bouton « Photo suivante » au toucher');
      await page.getByRole('button', { name: 'Photo précédente' }).tap(); e = await etat(); check(e.compte === `1 / ${n}`, 'bouton « Photo précédente » au toucher');
    } else {
      await page.keyboard.press('ArrowRight'); e = await etat(); check(e.compte === `2 / ${n}`, `flèche droite = photo suivante (${e.compte})`);
      await page.keyboard.press('ArrowLeft'); e = await etat(); check(e.compte === `1 / ${n}`, `flèche gauche = photo précédente (${e.compte})`);
      await page.keyboard.press('ArrowLeft'); e = await etat(); check(e.compte === `${n} / ${n}`, `flèche gauche depuis la 1re = dernière photo (${e.compte})`);
      await page.keyboard.press('ArrowRight');
      // Focus piégé : Tab et Maj+Tab restent dans la fenêtre
      const vus = [];
      for (let k = 0; k < 4; k++) { await page.keyboard.press('Tab'); e = await etat(); vus.push(e.dansFenetre ? e.focus : `HORS(${e.focus})`); }
      check(vus.every(v => !v.startsWith('HORS')) && vus[3] === vus[0], `Tab piégé dans la fenêtre (${vus.join(' → ')})`);
      await page.keyboard.press('Shift+Tab'); e = await etat(); check(e.dansFenetre, `Maj+Tab reste dans la fenêtre (${e.focus})`);
      await page.getByRole('button', { name: 'Photo suivante' }).click(); e = await etat(); check(e.compte === `2 / ${n}`, 'bouton « Photo suivante » à la souris');
      await page.getByRole('button', { name: 'Photo précédente' }).click(); e = await etat(); check(e.compte === `1 / ${n}`, 'bouton « Photo précédente » à la souris');
    }
  }
  // Fermeture : Échap (clavier) ou bouton (toucher), puis retour du focus sur la miniature
  if (touch) await page.getByRole('button', { name: 'Fermer la visionneuse' }).tap(); else await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  e = await etat();
  check(!e.open, `fermeture par ${touch ? 'le bouton Fermer' : 'la touche Échap'}`);
  check(e.focus === '0', `focus rendu à la miniature d'origine (${e.focus})`);
  check(!e.verrou && await page.evaluate(() => window.scrollY) === y0, 'défilement de la page rétabli, position conservée');
  if (!touch) {
    await lien0.click(); await page.waitForTimeout(150);
    await page.getByRole('button', { name: 'Fermer la visionneuse' }).click(); e = await etat();
    check(!e.open && e.focus === '0', 'ouverture à la souris, fermeture par le bouton, focus rendu');
  }
  check(await page.getByText("Demander le retrait d'une photo").isVisible(), "lien « Demander le retrait d'une photo » visible sous la galerie");
  return ok;
}

(async () => {
  // Pages à auditer : plan du site (production) ; en aperçu (pas de sitemap.xml), toutes les pages HTML hors redirections et 404
  const DOCS = path.join(__dirname, '..', 'docs'), SM = path.join(DOCS, 'sitemap.xml');
  const all = fs.existsSync(SM)
    ? [...fs.readFileSync(SM, 'utf8').matchAll(/<loc>https?:\/\/[^/]+(\/[^<]*)<\/loc>/g)].map(m => m[1])
    : (function pages(d, acc = []) {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, e.name);
          if (e.isDirectory()) { if (e.name !== 'assets') pages(p, acc); }
          else if (e.name === 'index.html' && !/http-equiv="refresh"/.test(fs.readFileSync(p, 'utf8'))) acc.push('/' + path.relative(DOCS, path.dirname(p)).replace(/\\/g, '/') + (p === path.join(DOCS, 'index.html') ? '' : '/'));
        }
        return acc;
      })(DOCS).map(u => u.replace(/^\/\/$/, '/'));
  const browser = await lancerNavigateur(chromium);
  const problems = []; const internal = new Set(); const external = new Set(); const stats = {};
  // Tests BLOQUANTS (code de sortie 1) : blason présent et affiché, images servies, visionneuse photo accessible
  const logoProblems = []; const logoUrls = new Set(); const images = new Set(); const lbProblems = []; const lbOk = [];
  for (const [name, opt] of VIEWPORTS) {
    fs.mkdirSync(path.join(OUT, name), { recursive: true });
    const ctx = await browser.newContext({ ...opt, locale: 'fr-FR', reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    page.on('console', m => { if (m.type() === 'error') problems.push(`[${name}] erreur console ${page.url()} : ${m.text()}`); });
    page.on('response', r => { if (r.status() >= 400 && r.url().startsWith(BASE)) problems.push(`[${name}] HTTP ${r.status()} ${r.url()}`); });
    for (const u of all) {
      await page.goto(BASE + u, { waitUntil: 'load' });
      const info = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        h1: document.querySelectorAll('h1').length,
        noAlt: document.querySelectorAll('img:not([alt])').length,
        smallTargets: [...document.querySelectorAll('main a.btn, main button, .nav-btn, .mobile-cta a')].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.height && (r.height < 40 || r.width < 40); }).length,
        // liens HTML et liens SVG (frise de l'histoire : href est alors un SVGAnimatedString)
        links: [...document.querySelectorAll('a[href]')].map(a => typeof a.href === 'string' ? a.href : new URL(a.getAttribute('href'), location.href).href),
        emptyLinks: [...document.querySelectorAll('a[href]')].filter(a => !a.textContent.trim() && !a.getAttribute('aria-label') && !a.querySelector('img[alt]:not([alt=""])')).length,
        // blason : en-tête (chargé tout de suite) et pied de page (chargement différé)
        logos: ['.brand img', '.footer-brand img'].map(s => { const i = document.querySelector(s); return i ? i.src : null; }),
        logoEntete: (i => !!i && i.complete && i.naturalWidth > 0)(document.querySelector('.brand img')),
        imgs: [...document.querySelectorAll('img[src]')].map(i => i.src),
      }));
      if (info.logos.some(s => !s || !/\/assets\/img\/logo\.webp$/.test(s))) logoProblems.push(`[${name}] blason absent de l'en-tête ou du pied de page sur ${u}`);
      else if (!info.logoEntete) logoProblems.push(`[${name}] blason de l'en-tête non affiché (image cassée) sur ${u}`);
      info.logos.filter(Boolean).forEach(s => logoUrls.add(s));
      info.imgs.forEach(s => { if (s.startsWith(BASE)) images.add(s); });
      if (info.overflow > 1) problems.push(`[${name}] débordement horizontal de ${info.overflow}px sur ${u}`);
      if (info.h1 !== 1) problems.push(`[${name}] ${info.h1} titre(s) h1 sur ${u}`);
      if (info.noAlt) problems.push(`[${name}] ${info.noAlt} image(s) sans alt sur ${u}`);
      if (info.smallTargets) problems.push(`[${name}] ${info.smallTargets} cible(s) tactile(s) < 40px sur ${u}`);
      if (info.emptyLinks) problems.push(`[${name}] ${info.emptyLinks} lien(s) sans texte sur ${u}`);
      info.links.forEach(h => (h.startsWith(BASE) ? internal : external).add(h.split('#')[0]));
      if (SHOTS.includes(u)) {
        await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 40)); } window.scrollTo(0, 0); });
        await page.waitForTimeout(300);
        await page.screenshot({ path: path.join(OUT, name, (u.replace(/\//g, '_').replace(/^_|_$/g, '') || 'accueil') + '.png'), fullPage: true });
      }
    }
    // Menu mobile : ouverture au clavier
    if (name !== 'desktop') {
      await page.goto(BASE + '/');
      await page.click('.nav-btn');
      const open = await page.isVisible('#nav a[href="/nous-rejoindre/"]');
      if (!open) problems.push(`[${name}] le menu mobile ne s'ouvre pas`);
      await page.screenshot({ path: path.join(OUT, name, 'menu-ouvert.png') });
    }
    // Filtres des résultats
    await page.goto(BASE + '/competitions/2025-2026/?discipline=beursault');
    const shown = await page.$$eval('.result:not(.is-hidden)', e => e.map(x => x.dataset.discipline));
    if (!shown.length || shown.some(d => d !== 'beursault')) problems.push(`[${name}] filtre discipline=beursault incorrect (${shown.join(',')})`);
    // Blason : captures de l'en-tête et du pied de page (accueil)
    await page.goto(BASE + '/', { waitUntil: 'load' });
    await page.locator('.header').screenshot({ path: path.join(OUT, name, 'logo-entete.png') });
    await page.locator('.footer-brand img').scrollIntoViewIfNeeded(); await page.waitForTimeout(400);
    if (!await page.evaluate(() => { const i = document.querySelector('.footer-brand img'); return !!i && i.complete && i.naturalWidth > 0; })) logoProblems.push(`[${name}] blason du pied de page non affiché (image cassée)`);
    await page.locator('.footer-brand').screenshot({ path: path.join(OUT, name, 'logo-pied-de-page.png') });
    // Visionneuse photo (clavier sur ordinateur, tactile sur tablette et mobile)
    lbOk.push(...await testerVisionneuse(page, name, name !== 'desktop', path.join(OUT, name), lbProblems));
    stats[name] = { pages: all.length };
    await ctx.close();
  }
  // Liens internes (y compris redirections des anciennes adresses)
  const ctx = await browser.newContext();
  const OLD = ['/le-club/', '/agenda/', '/resultat/', '/resultat/tir-beursault/', '/resultat/tir-en-salle/', '/resultat/tir-taed-taei/', '/resultat/tir-salle-challenge-michel-vicomte/', '/resultat/tir-campagne/', '/photos/', '/photos/tae-aulnay-2026/', '/photos/bal-des-debutants/', '/prix-generaux/', '/histoire-du-tir-a-l-arc/'];
  const p2 = await ctx.newPage();
  const redirs = [];
  // Redirection (meta refresh) : on attend que l'adresse change (jusqu'à 5 s) au lieu d'un délai fixe trop court
  for (const o of OLD) { await p2.goto(BASE + o, { waitUntil: 'load' }); await p2.waitForURL(u => u.href !== BASE + o, { timeout: 5000 }).catch(() => {}); redirs.push([o, p2.url().replace(BASE, '')]); if (p2.url() === BASE + o) problems.push(`redirection inopérante ${o}`); }
  for (const h of internal) { const r = await ctx.request.get(h); if (r.status() >= 400) problems.push(`lien interne cassé (${r.status()}) ${h}`); }
  // Images servies (type image/*), et blason en particulier
  for (const h of images) {
    const r = await ctx.request.get(h); const ct = r.headers()['content-type'] || '';
    if (r.status() >= 400 || !ct.startsWith('image/')) (logoUrls.has(h) ? logoProblems : problems).push(`image non servie correctement (${r.status()}, ${ct || 'sans type'}) ${h}`);
  }
  if (!logoUrls.size) logoProblems.push('aucun blason trouvé dans les pages');
  await browser.close();
  // Liens externes
  const ext = [];
  // Sites qui interdisent l'accès automatisé : jamais interrogés (vérification manuelle uniquement)
  const NON_INTERROGES = /(^|\.)(facebook\.com|fb\.com|instagram\.com|archerygb\.org)$/i;
  for (const h of external) {
    if (!/^https?:/.test(h)) continue;
    if (NON_INTERROGES.test(new URL(h).hostname)) { ext.push([h, 'non vérifié (accès automatisé interdit)']); continue; }
    const s = await head(h); ext.push([h, s]); if (!(typeof s === 'number' && s < 400)) problems.push(`lien externe à vérifier (${s}) ${h}`);
  }
  const report = { date: new Date().toISOString(), pages: all.length, liensInternes: internal.size, liensExternes: ext, redirections: redirs, problemes: problems, blason: logoProblems, visionneuse: { reussis: lbOk, echecs: lbProblems } };
  fs.writeFileSync(path.join(OUT, 'audit.json'), JSON.stringify(report, null, 1));
  console.log(`Pages auditées : ${all.length} × ${VIEWPORTS.length} formats · liens internes : ${internal.size} · externes : ${ext.length}`);
  console.log('Redirections :'); redirs.forEach(([a, b]) => console.log(`  ${a} -> ${b}`));
  console.log('Liens externes :'); ext.forEach(([h, s]) => console.log(`  ${s}  ${h}`));
  console.log(problems.length ? `\n${problems.length} point(s) :\n  - ${problems.join('\n  - ')}` : '\nAucun problème détecté.');
  const liste = l => l.map(x => `\n  - ${x}`).join('');
  console.log(`\nBlason (en-tête et pied de page, ${all.length} pages × ${VIEWPORTS.length} formats) : ${logoProblems.length ? `ÉCHEC${liste(logoProblems)}` : 'présent et affiché partout'}`);
  console.log(`Visionneuse : ${lbOk.length} contrôle(s) réussi(s), ${lbProblems.length} échec(s)${liste(lbProblems)}`);
  if (logoProblems.length || lbProblems.length) { console.log('\n✗ AUDIT EN ÉCHEC (blason ou visionneuse).'); process.exitCode = 1; }
})().catch(e => { console.error(e); process.exit(1); });
