// 1ère Compagnie d'Arc de Clichy-sous-Bois — interactions (menu, filtres de résultats, visionneuse photo).
// Le site reste entièrement utilisable sans JavaScript.
(function () {
  'use strict';

  // Menu mobile
  var btn = document.querySelector('.nav-btn');
  var nav = document.getElementById('nav');
  if (btn && nav) {
    var close = function () { btn.setAttribute('aria-expanded', 'false'); nav.classList.remove('is-open'); };
    btn.addEventListener('click', function () {
      var open = btn.getAttribute('aria-expanded') !== 'true';
      btn.setAttribute('aria-expanded', String(open));
      nav.classList.toggle('is-open', open);
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && nav.classList.contains('is-open')) { close(); btn.focus(); } });
    nav.addEventListener('click', function (e) { if (e.target.closest('a')) close(); });
  }

  // Filtres des résultats (discipline / catégorie / compétition), synchronisés avec l'adresse
  var form = document.querySelector('[data-filters]');
  if (form) {
    form.hidden = false;
    var cards = [].slice.call(document.querySelectorAll('.result'));
    var count = document.querySelector('[data-count]');
    var empty = document.querySelector('[data-empty]');
    var selects = [].slice.call(form.querySelectorAll('select'));
    var params = new URLSearchParams(location.search);
    selects.forEach(function (s) {
      var v = params.get(s.dataset.filter);
      if (v && [].some.call(s.options, function (o) { return o.value === v; })) s.value = v;
    });
    var apply = function () {
      var f = {}; selects.forEach(function (s) { f[s.dataset.filter] = s.value; });
      var shown = 0;
      cards.forEach(function (c) {
        var ok = (!f.discipline || c.dataset.discipline === f.discipline) &&
          (!f.niveau || c.dataset.niveau === f.niveau) &&
          (!f.categorie || c.dataset.cats.split('|').indexOf(f.categorie) >= 0);
        c.classList.toggle('is-hidden', !ok);
        [].forEach.call(c.querySelectorAll('.pod'), function (p) { p.classList.toggle('is-hidden', !!f.categorie && p.dataset.cat !== f.categorie); });
        if (ok) shown++;
      });
      if (count) count.textContent = shown + ' compétition' + (shown > 1 ? 's' : '') + ' affichée' + (shown > 1 ? 's' : '');
      if (empty) empty.hidden = shown > 0;
      var q = new URLSearchParams(); Object.keys(f).forEach(function (k) { if (f[k]) q.set(k, f[k]); });
      history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : '') + location.hash);
    };
    form.addEventListener('change', apply);
    form.addEventListener('reset', function () { setTimeout(apply, 0); });
    apply();
  }

  // Formulaire de contact : messages d'erreur accessibles, puis envoi à Web3Forms ; en cas d'échec, message d'erreur
  // avec l'adresse e-mail et le bouton « Envoyer un e-mail ». Sans JavaScript : validation du navigateur et envoi classique.
  var cf = document.getElementById('contact-form');
  if (cf && window.fetch && window.FormData) {
    cf.noValidate = true;
    var champs = [].slice.call(cf.querySelectorAll('input[required], select[required], textarea[required]'));
    var echec = cf.querySelector('.form-echec');
    var btn = cf.querySelector('button[type="submit"]');
    var verifier = function (c) {
      if (c.value && c.value.trim() === '' && c.tagName !== 'SELECT') c.value = '';
      var ok = c.checkValidity();
      var err = document.getElementById(c.id + '-err');
      if (ok) c.removeAttribute('aria-invalid'); else c.setAttribute('aria-invalid', 'true');
      if (err) err.hidden = ok;
      return ok;
    };
    champs.forEach(function (c) {
      var ev = c.tagName === 'SELECT' ? 'change' : 'input';
      c.addEventListener(ev, function () { if (c.getAttribute('aria-invalid')) verifier(c); });
      c.addEventListener('blur', function () { if (c.value) verifier(c); });
    });
    cf.addEventListener('submit', function (e) {
      e.preventDefault();
      var invalides = champs.filter(function (c) { return !verifier(c); });
      if (invalides.length) { invalides[0].focus(); return; }
      echec.hidden = true;
      btn.disabled = true; var texte = btn.textContent; btn.textContent = 'Envoi en cours…';
      fetch(cf.action, { method: 'POST', body: new FormData(cf), headers: { Accept: 'application/json' } })
        .then(function (r) { return r.json().then(function (d) { return r.ok && d && d.success; }); })
        .catch(function () { return false; })
        .then(function (ok) {
          if (ok) { location.href = cf.getAttribute('data-merci'); return; }
          btn.disabled = false; btn.textContent = texte;
          echec.hidden = false; echec.setAttribute('tabindex', '-1'); echec.focus();
        });
    });
  }

  // Contact : sujet pré-rempli depuis l'adresse (/contact/?sujet=essai-septembre)
  var SUJETS = { 'essai-septembre': 'Essai de septembre' };
  var sujet = SUJETS[new URLSearchParams(location.search).get('sujet')];
  if (sujet) {
    var sel = document.getElementById('c-sujet');
    if (sel && [].some.call(sel.options, function (o) { return o.value === sujet; })) sel.value = sujet;
    [].forEach.call(document.querySelectorAll('a[href^="mailto:"][data-sujet]'), function (a) {
      a.href = a.href.split('?')[0] + '?subject=' + encodeURIComponent(sujet);
    });
  }

  // Visionneuse photo : un clic sur une miniature ouvre la photo en grand dans la page (fenêtre modale).
  // Sans JavaScript (ou sans <dialog>), le lien de la miniature reste un simple lien vers la photo.
  var dlg = document.querySelector('.lightbox');
  var links = [].slice.call(document.querySelectorAll('[data-lightbox]'));
  if (dlg && links.length && typeof dlg.showModal === 'function') {
    var im = dlg.querySelector('.lb-img');
    var leg = dlg.querySelector('.lb-legende');
    var cnt = dlg.querySelector('.lb-count');
    var ann = dlg.querySelector('.lb-annonce');
    var btnClose = dlg.querySelector('.lb-close');
    var btnPrev = dlg.querySelector('.lb-prev');
    var btnNext = dlg.querySelector('.lb-next');
    var root = document.documentElement;
    var i = 0, opener = null;
    var seul = links.length < 2;
    btnPrev.hidden = seul; btnNext.hidden = seul;
    var precharger = function (n) { var a = links[(n + links.length) % links.length]; var p = new Image(); p.src = a.href; };
    var show = function (n) {
      i = (n + links.length) % links.length;
      var a = links[i], vignette = a.querySelector('img');
      im.src = a.href;
      im.alt = vignette ? vignette.alt : '';            // texte alternatif de la miniature conservé
      leg.textContent = a.getAttribute('data-legende') || '';
      leg.hidden = !leg.textContent;
      // compteur visible « 3 / 12 » (masqué aux lecteurs d'écran, qui entendent « Photo 3 sur 12 » dans l'annonce)
      var position = 'Photo ' + (i + 1) + ' sur ' + links.length;
      cnt.textContent = (i + 1) + ' / ' + links.length;
      // annonce pour les lecteurs d'écran : position, description (texte alternatif) puis légende
      if (ann) ann.textContent = position + ' : ' + im.alt + (leg.textContent ? '. ' + leg.textContent : '');
      if (!seul) { precharger(i + 1); precharger(i - 1); }
    };
    var ouvrir = function (n, a) {
      opener = a;
      show(n);
      // aucun défilement de la page en arrière-plan (la largeur de la barre de défilement est compensée)
      var barre = window.innerWidth - root.clientWidth;
      root.classList.add('lb-ouverte');
      if (barre > 0) document.body.style.paddingRight = barre + 'px';
      dlg.showModal();
      btnClose.focus();
      // la zone d'annonce n'est lue qu'une fois la fenêtre affichée : on la remplit de nouveau après l'ouverture
      if (ann) { var t = ann.textContent; ann.textContent = ''; setTimeout(function () { ann.textContent = t; }, 80); }
    };
    var fermer = function () { if (dlg.open) dlg.close(); };
    dlg.addEventListener('close', function () {
      root.classList.remove('lb-ouverte');
      document.body.style.paddingRight = '';
      im.removeAttribute('src');
      if (opener) opener.focus();                       // retour du focus sur la miniature
    });
    links.forEach(function (a, n) {
      a.addEventListener('click', function (e) {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.button > 0) return;   // ouverture volontaire dans un nouvel onglet
        e.preventDefault(); ouvrir(n, a);
      });
    });
    btnPrev.addEventListener('click', function () { show(i - 1); });
    btnNext.addEventListener('click', function () { show(i + 1); });
    btnClose.addEventListener('click', fermer);
    dlg.addEventListener('cancel', function (e) { e.preventDefault(); fermer(); });   // touche Échap
    dlg.addEventListener('click', function (e) { if (e.target === dlg) fermer(); });   // clic sur le fond
    dlg.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); fermer(); return; }
      if (e.key === 'ArrowLeft' && !seul) { e.preventDefault(); show(i - 1); return; }
      if (e.key === 'ArrowRight' && !seul) { e.preventDefault(); show(i + 1); return; }
      if (e.key === 'Tab') {                             // focus piégé dans la visionneuse
        var f = [].filter.call(dlg.querySelectorAll('button'), function (b) { return !b.hidden; });
        var premier = f[0], dernier = f[f.length - 1];
        if (e.shiftKey && (document.activeElement === premier || !dlg.contains(document.activeElement))) { e.preventDefault(); dernier.focus(); }
        else if (!e.shiftKey && (document.activeElement === dernier || !dlg.contains(document.activeElement))) { e.preventDefault(); premier.focus(); }
      }
    });
    // Balayage horizontal sur écran tactile
    var sx = null, sy = null;
    dlg.addEventListener('touchstart', function (e) { if (e.touches.length !== 1) { sx = null; return; } sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
    dlg.addEventListener('touchend', function (e) {
      if (sx === null || seul) return;
      var dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) show(dx > 0 ? i - 1 : i + 1);
      sx = null;
    });
  }
})();
