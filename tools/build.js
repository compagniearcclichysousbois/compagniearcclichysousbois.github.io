#!/usr/bin/env node
// Générateur du site de la 1ère Compagnie d'Arc de Clichy-sous-Bois.
//
//   node tools/build.js               -> aperçu : les « [À COMPLÉTER] » sont visibles (surlignés)
//   node tools/build.js --production  -> version publiable : échoue s'il reste un « [À COMPLÉTER] » bloquant,
//                                        masque ceux qui peuvent attendre
//
// Lit data/ et les photos floutées validées de docs/assets/photos/, vérifie tout, puis écrit le site complet dans docs/.
// Aucune dépendance Node. Le contrôle des images (tools/verifier-images.py) demande Python 3 : il est BLOQUANT.
'use strict';
const fs = require('fs');
const path = require('path');
const { esc, parseFrontMatter, markdown, plain, imageSize } = require('./lib/util');

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'data');
const SRC = path.join(ROOT, 'src');
const DOCS = path.join(ROOT, 'docs');
const PROD = process.argv.includes('--production');
// --production : un processus parent (tools/lib/production.js) fait générer et contrôler le site dans un dossier
// TEMPORAIRE (hors du projet) par un processus enfant, puis ne remplace docs/ qu'en cas de succès complet.
// Un échec, un plantage ou une interruption laisse docs/ intact. L'aperçu écrit directement dans docs/, comme avant.
const PRODUCTION = require('./lib/production');
const SORTIE_ENFANT = PROD ? PRODUCTION.sortieEnfant() : null;
if (PROD && !SORTIE_ENFANT) {
  require('./lib/prive').exigerRegistres(ROOT, 'Génération de docs/');
  PRODUCTION.lancer(__filename, ROOT, process.argv.slice(2)).then(code => process.exit(code));
  return;   // le parent ne génère rien lui-même
}
const OUT = SORTIE_ENFANT || DOCS;
// Seule source des photos publiées : les copies FLOUTÉES et VALIDÉES (listées dans tools/images-validees.txt).
// Ce dossier est conservé lors du nettoyage de docs/. Les originaux restent hors du projet.
const PHOTOS = path.join(DOCS, 'assets', 'photos');
// Garde-fou (SYNC-PC-MAC.md) : sans le registre privé (data/local/noms-proteges.txt, work/consentements.json), les
// contrôles des noms protégés et des textes alternatifs seraient sautés : aucune génération de docs/.
require('./lib/prive').exigerRegistres(ROOT, 'Génération de docs/');

const readJSON = f => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
const CLUB = readJSON('club.json');
const HOR = readJSON('horaires.json');
const DISC = readJSON('disciplines.json');
const TARIFS = readJSON('tarifs.json');   // source unique des tarifs (une saison)
// URL absolue : domaine de production en --production ; en APERÇU, adresse de l'aperçu de relecture
// (data/club.json « apercu_url », GitHub Pages) : aucune URL de l'aperçu ne pointe vers le domaine de production.
const SITE = (PROD ? CLUB.site_url : (CLUB.apercu_url || CLUB.site_url)).replace(/\/$/, '');
const DOMAINE_PROD = new URL(CLUB.site_url).hostname.replace(/^www\./, '');
const BASE = (CLUB.base_path || '').replace(/\/$/, '');
const U = p => BASE + p;
const NAME = CLUB.nom;
const TODAY = new Date().toISOString().slice(0, 10);

// Adresse e-mail publique du club : variable CONTACT_EMAIL, sinon data/club.json (email_contact).
// C'est la seule adresse e-mail publiée sur le site.
const CONTACT_EMAIL = String(process.env.CONTACT_EMAIL || CLUB.email_contact || '').trim();

const errors = [];
const warnings = [];

// Horaires : le rendez-vous au local doit précéder l'entraînement de « avance_rdv_minutes »
{
  const min = t => { const m = /^(\d{2}):(\d{2})$/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : NaN; };
  const avance = +HOR.avance_rdv_minutes;
  if (!(avance > 0)) errors.push('data/horaires.json : « avance_rdv_minutes » manquant ou invalide');
  for (const j of HOR.jours) for (const c of j.creneaux) {
    const where = `data/horaires.json : ${j.jour} ${c.groupe}`;
    if ([c.debut, c.fin, c.rendez_vous_local].some(t => isNaN(min(t)))) { errors.push(`${where} : heure manquante ou mal écrite (format HH:MM)`); continue; }
    if (min(c.fin) <= min(c.debut)) errors.push(`${where} : la fin doit être après le début`);
    if (min(c.debut) - min(c.rendez_vous_local) !== avance) errors.push(`${where} : rendez-vous au local ${c.rendez_vous_local} ≠ début ${c.debut} − ${avance} min`);
  }
}
const todos = new Map(); // clé -> { label, bloquant, pages:Set }

/* =====================================================================
   [À COMPLÉTER]
   ===================================================================== */
const TODO = {
  email: ['Adresse e-mail publique du club (data/club.json, champ email_contact)', true],
  responsable_publication: ['Responsable de la publication (nom et fonction confirmés par le bureau)', true],
  hebergeur: ['Hébergeur du site', true],
  hebergeur_adresse: ["Adresse officielle de l'hébergeur", true],
  siege: ["Adresse publiable du siège social (jamais le domicile d'un particulier), à valider par le bureau", true],
  denomination_statuts: ["Dénomination exacte de la Compagnie dans ses statuts (le registre public indique « COMPAGNIE D'ARC DE CLICHY SOUS BOIS », sans « 1ère »), à valider par le bureau", true],
  // Points pour le bureau, sans ligne sur le site (listés dans references/a-completer.json, non bloquants)
  representant_legal: 'Représentant légal de la Compagnie',
  affiliation_ffta: "Numéro d'affiliation FFTA de la Compagnie",
  affiliation: "Fédération d'affiliation de la Compagnie",
  declaration: 'Déclaration en préfecture',
  regle_empereur: "Règle de l'Empereur (Roy trois années de suite, règle générale confirmée par la fiche du ministère de la Culture sur le Bouquet provincial) : s'applique-t-elle à la Compagnie ? À confirmer par le bureau",
  mot_vainqueuse: "Mot à employer si une archère abat l'oiseau (point pour le bureau)",
  siren: 'Numéro SIREN (deux enregistrements au registre public : à trancher par le bureau)',
  tarifs: 'Tarifs 2026-2027',
  essai_nombre_seances: "Nombre de séances d'essai",
  essai_creneaux: "Créneaux des séances d'essai",
  essai_inscription: "Inscription préalable aux séances d'essai",
  essai_dates: "Dates de la prochaine session d'essai",
  essai_en_cours_annee: "Possibilité de rejoindre la Compagnie en cours d'année",
  age_minimum: 'Âge minimum',
  documents: "Documents d'inscription",
  periode: "Période d'inscription",
  droit_image: "Autorisation de droit à l'image à signer par les parents",
  reductions_famille: 'Réductions famille',
  pret_materiel: 'Conditions de prêt du matériel',
  tenue: 'Tenue conseillée',
  dates_saison: 'Dates de la saison',
  nombre_licencies: 'Nombre de licenciés',
  titres_et_records: 'Titres et records de la Compagnie',
  encadrement: 'Encadrement (entraîneurs, diplômes)',
  valeurs: 'Valeurs de la Compagnie',
  slogan: 'Slogan',
  histoire_club: 'Histoire de la Compagnie',
  fondateur: 'Nom du fondateur de la Compagnie',
  lieu_origine: "Lieu d'origine de la Compagnie (1852)",
  siege_jeu_arc: "Histoire du siège et du jeu d'arc de la Compagnie",
  justificatif_fondation: 'Document justificatif de la date de fondation (1852)',
  histoire_evenements: "Événements, titres et anecdotes de l'histoire de la Compagnie",
  reseaux_sociaux: 'Réseaux sociaux',
  web3forms: 'Clé Web3Forms (formulaire de contact)',
  conservation_formulaire: ["Durée de conservation des messages reçus par le formulaire de contact", true],
  acces_local: 'Accès au local (comment le trouver)',
  trajet: 'Trajet du local au gymnase',
  retour_materiel: 'Retour du matériel après la séance',
  securite_transport: 'Sécurité du transport des arcs',
  accompagnement_enfants: 'Accompagnement des enfants',
  rna: 'Numéro RNA',
  siret: 'SIRET valide (les mandats du Prix général mélangent deux enregistrements : à trancher par le bureau)',
  agrement_ffta: "Numéro d'agrément FFTA",
  delai_resultats: ["Délai de traitement d'une demande de rectification ou de retrait d'un nom (résultats sportifs)", true],
  sous_titres_video: ["Sous-titres d'une vidéo dont une parole est audible", true],
  agenda: 'Agenda 2026-2027',
  medieval: 'Description du tir médiéval',
  bureau: 'Bureau : poste à confirmer',
  date: 'Date exacte',
  duree_trajet: 'Durée du trajet du local au gymnase',
  depart_seul: "Âge à partir duquel un archer peut repartir seul et autorisation parentale",
  modele_autorisation_sortie: "Modèle de la feuille d'autorisation parentale de sortie",
  selection_photos: ['Première sélection photo à valider (photos jamais publiées en production tant que non validée)', false],
  delai_retrait_photo: ["Délai de retrait d'une photo sur demande (droit à l'image)", true],
  generique: 'Information à compléter',
};
function todoInfo(key) {
  const t = TODO[key] || TODO.generique;
  return Array.isArray(t) ? { label: t[0], bloquant: !!t[1] } : { label: t, bloquant: false };
}
let currentPage = '/';
function tbd(key, label) {
  const info = todoInfo(key);
  const lab = label || info.label;
  const k = label ? `${key}:${label}` : key;
  if (!todos.has(k)) todos.set(k, { label: lab, bloquant: info.bloquant, pages: new Set() });
  todos.get(k).pages.add(currentPage);
  if (PROD && !info.bloquant) return '';
  return `<mark class="todo${info.bloquant ? ' todo-bloquant' : ''}">[À COMPLÉTER : ${esc(lab)}]</mark>`;
}
// Ligne de définition, omise en production quand vide et non bloquante
function row(label, v, key) {
  const has = v && String(v).trim();
  if (!has && PROD && !todoInfo(key).bloquant) return '';
  return `<div class="def-row"><dt>${label}</dt><dd>${has ? esc(v) : tbd(key)}</dd></div>`;
}
// Paragraphe facultatif : texte s'il existe, sinon « à compléter » (masqué en production si non bloquant)
function opt(v, key, tag = 'p') {
  if (v && String(v).trim()) return `<${tag}>${esc(v)}</${tag}>`;
  const t = tbd(key);
  return t ? `<${tag}>${t}</${tag}>` : '';
}
/* [À CONFIRMER] : information incertaine (fournie mais non confirmée). Décision du 2026-11-30 : AUCUN marqueur
   [À CONFIRMER] n'apparaît sur le site, ni dans l'aperçu ni en production. L'information incertaine est MASQUÉE
   partout (jamais présentée comme un fait) ; elle reste listée dans references/a-confirmer.json pour le suivi.
   Le contrôle final fait toujours échouer la production si un marqueur subsiste dans une page. */
const confirms = new Map(); // libellé -> Set(pages)
function aConfirmer(label) {
  if (!confirms.has(label)) confirms.set(label, new Set());
  confirms.get(label).add(currentPage);
  return '';
}
// Fragment incertain (HTML) : affiché avec sa mention dans l'aperçu, absent de la version publiée
const incertain = (html, label) => { aConfirmer(label); return ''; };
// « [À COMPLÉTER] » et « [À CONFIRMER] » écrits à la main dans les textes Markdown :
// paragraphe ou élément de liste visible (marqué) dans l'aperçu, retiré de la version publiée
function literalTodos(html) {
  return html.replace(/<(p|li)>([^]*?)<\/\1>/g, (m, tag, inner) => {
    if (!inner.includes('[À COMPLÉTER') && !inner.includes('[À CONFIRMER')) return m;
    if (inner.includes('[À CONFIRMER')) { inner.replace(/\[À CONFIRMER(?: : ([^\]]+))?\]/g, (_, l) => aConfirmer(l || 'information à confirmer')); return ''; }
    if (PROD) return '';
    return `<${tag}>${inner.replace(/\[À COMPLÉTER(?: : ([^\]]+))?\]/g, (_, l) => tbd('generique', l))}</${tag}>`;
  });
}
/* =====================================================================
   Fondation (data/club.json : annee_fondation). L'ancienneté est CALCULÉE (année courante moins l'année de
   fondation) : aucun nombre d'années n'est écrit en dur.
   ===================================================================== */
const ANNEE_COURANTE = new Date().getFullYear();
const FONDATION = Number(CLUB.annee_fondation);
if (!Number.isInteger(FONDATION) || FONDATION < 1000 || FONDATION > ANNEE_COURANTE) errors.push(`data/club.json : « annee_fondation » doit être une année (nombre, ex. 1852), trouvé « ${CLUB.annee_fondation} »`);
if ('date_fondation' in CLUB) errors.push('data/club.json : « date_fondation » est remplacé par « annee_fondation » (nombre) — supprimer l\'ancien champ');
const ANCIENNETE = ANNEE_COURANTE - FONDATION;
const fondeeEn = `fondée en ${FONDATION}`;
const HIST = CLUB.histoire || {};
/* =====================================================================
   Histoire et traditions (data/histoire.json) : SOURCE UNIQUE de la frise de /la-compagnie/, de la page
   /la-compagnie/traditions/ et de la rubrique « Dans la presse ». « valide: false » : jamais affiché (ni aperçu ni
   production), listé dans references/a-confirmer.json. Aucune image ni texte recopié d'un article.
   ===================================================================== */
const HISTOIRE = (() => {
  const f = path.join(DATA, 'histoire.json');
  if (!fs.existsSync(f)) { errors.push('data/histoire.json manquant (frise, traditions, presse)'); return { sources: {}, frise: [], traditions: [], presse: [] }; }
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { errors.push(`data/histoire.json illisible : ${e.message}`); return { sources: {}, frise: [], traditions: [], presse: [] }; }
})();
if (Array.isArray(HIST.reperes) && HIST.reperes.length) errors.push('data/club.json : « histoire.reperes » est remplacé par data/histoire.json (« frise ») : y déplacer les repères');
const SOURCES_HIST = HISTOIRE.sources || {};
// Validation commune d'une entrée (frise, détail de tradition) : source connue, « valide » booléen
function entreeHistoire(e, ou) {
  if (typeof e.valide !== 'boolean') errors.push(`${ou} : « valide » doit valoir true ou false`);
  if (!String(e.texte || '').trim()) errors.push(`${ou} : « texte » obligatoire`);
  const src = String(e.source || '').trim();
  if (!src) errors.push(`${ou} : « source » obligatoire (« interne » ou une clé de « sources »)`);
  else if (src !== 'interne' && !SOURCES_HIST[src]) errors.push(`${ou} : source « ${src} » inconnue (clés de « sources » : ${Object.keys(SOURCES_HIST).join(', ') || 'aucune'})`);
  return e.valide === true;
}
// Mention de source affichée après le texte (aucune pour « interne »)
const mentionSource = e => { const s = SOURCES_HIST[String(e.source || '').trim()]; if (!s || !s.mention) return ''; const t = esc(s.mention.charAt(0).toUpperCase() + s.mention.slice(1)); return ` <span class="muted small">${s.url && /^https:\/\//.test(s.url) ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${t}<span class="sr"> (nouvel onglet)</span></a>` : t}.</span>`; };
/* =====================================================================
   Bureau (data/club.json : bureau) — source unique de /la-compagnie/, des données structurées et du pied de page.
   Nom et fonction uniquement. « confirme: false » : [À CONFIRMER] dans l'aperçu, jamais publié.
   Version publiée : les membres confirmés ; moins de deux confirmés -> la capitaine seule (pas d'organigramme incomplet).
   ===================================================================== */
const CHAMPS_BUREAU = ['titre', 'civilite', 'nom', 'confirme'];
const BUREAU = (Array.isArray(CLUB.bureau) ? CLUB.bureau : []).map((m, i) => {
  const ou = `data/club.json : bureau[${i}]`;
  for (const k of Object.keys(m)) if (!CHAMPS_BUREAU.includes(k)) errors.push(`${ou} : champ « ${k} » interdit — seuls le nom et la fonction sont publiés (aucun téléphone, adresse ni e-mail personnel)`);
  if (!String(m.titre || '').trim() || !String(m.nom || '').trim()) errors.push(`${ou} : « titre » et « nom » obligatoires`);
  if (typeof m.confirme !== 'boolean') errors.push(`${ou} : « confirme » doit valoir true ou false`);
  return { titre: String(m.titre || '').trim(), civilite: String(m.civilite || '').trim(), nom: String(m.nom || '').trim(), confirme: m.confirme === true };
});
if (!Array.isArray(CLUB.bureau)) errors.push('data/club.json : liste « bureau » manquante');
if ('capitaine' in CLUB || 'bureau_a_confirmer' in CLUB) errors.push('data/club.json : « capitaine » et « bureau_a_confirmer » sont remplacés par la liste « bureau » — supprimer les anciens champs');
const estCapitaine = m => /^capitaine$/i.test(m.titre);
const CAPITAINE = BUREAU.find(m => estCapitaine(m) && m.confirme) || null;
const BUREAU_CONFIRME = BUREAU.filter(m => m.confirme);
const BUREAU_PUBLIC = BUREAU_CONFIRME.length >= 2 ? BUREAU_CONFIRME : CAPITAINE ? [CAPITAINE] : [];
const nomMembre = m => [m.civilite, m.nom].filter(Boolean).join(' ');
/* =====================================================================
   Séances d'essai (data/club.json, bloc « essai ») : offre SAISONNIÈRE, en septembre.
   Tant que « ouvert_maintenant » vaut false, aucune page ne promet un essai immédiat.
   ===================================================================== */
const ESSAI = CLUB.essai || {};
if (!CLUB.essai) errors.push('data/club.json : bloc « essai » manquant');
for (const k of ['gratuit', 'ouvert_maintenant']) if (typeof ESSAI[k] !== 'boolean') errors.push(`data/club.json : essai.${k} doit valoir true ou false`);
if (!String(ESSAI.periode || '').trim()) errors.push('data/club.json : essai.periode manquant (ex. « septembre, début de saison »)');
const ESSAI_OUVERT = ESSAI.ouvert_maintenant === true;
const ESSAI_GRATUIT = ESSAI.gratuit !== false;
// « septembre, début de saison » -> « septembre, au début de la saison » ; mois seul : « septembre »
const essaiQuand = String(ESSAI.periode || '').trim().replace(/,\s*début de saison$/i, ', au début de la saison');
const essaiMois = essaiQuand.split(',')[0];
const essaiPhrase = (maj = true) => `${maj ? 'S' : 's'}éances d'essai${ESSAI_GRATUIT ? ' gratuites' : ''} en ${essaiQuand}`;
// Séances datées (essai.seances) : une séance « confirmee: false » n'est jamais présentée comme un fait
const SEANCES = (Array.isArray(ESSAI.seances) ? ESSAI.seances : []).map((s, i) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s.date || '') || !/^\d{2}:\d{2}$/.test(s.debut || '') || !/^\d{2}:\d{2}$/.test(s.fin || ''))
    errors.push(`data/club.json : essai.seances[${i}] : « date » (AAAA-MM-JJ), « debut » et « fin » (HH:MM) obligatoires`);
  return { ...s, confirmee: s.confirmee === true };
}).sort((a, b) => String(a.date).localeCompare(String(b.date)));
if (!/^\d{2}:\d{2}$/.test(ESSAI.rendez_vous_local || '')) errors.push('data/club.json : essai.rendez_vous_local manquant (HH:MM)');
const h9 = t => String(t || '').replace(/^0(\d)/, '$1').replace(':', 'h');          // 09:00 -> 9h00
const JOURS_ESSAI = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MOIS_ESSAI = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const jourIso = iso => { const [y, m, d] = iso.split('-').map(Number); return { y, m, d, j: new Date(Date.UTC(y, m - 1, d)).getUTCDay() }; };
const jourFr = iso => { const x = jourIso(iso); return `${JOURS_ESSAI[x.j]} ${x.d === 1 ? '1er' : x.d} ${MOIS_ESSAI[x.m - 1]} ${x.y}`; };
// « samedi 18 septembre 2027 et le samedi suivant, de 9h00 à 12h00 » (2e séance non confirmée)
function essaiDates({ html = true, detail = false } = {}) {
  const [s1, s2] = SEANCES;
  if (!s1) return html ? tbd('essai_dates', "Dates de la prochaine session d'essai") || 'à préciser' : 'à préciser';
  const heures = `de ${h9(s1.debut)} à ${h9(s1.fin)}`;
  if (!s1.confirmee) { const x = jourIso(s1.date); return `en ${MOIS_ESSAI[x.m - 1]} ${x.y}` + (html && detail ? aConfirmer(`date de la 1re séance : ${jourFr(s1.date)}`) : ''); }
  if (!s2) return `${jourFr(s1.date)}, ${heures}`;
  const ecart = (Date.parse(s2.date) - Date.parse(s1.date)) / 864e5;
  const j1 = jourIso(s1.date), j2 = jourIso(s2.date);
  if (s2.confirmee) return j1.m === j2.m && ecart > 0 && ecart < 32 && j1.j === j2.j
    ? `${JOURS_ESSAI[j1.j]}s ${j1.d} et ${j2.d} ${MOIS_ESSAI[j1.m - 1]} ${j1.y}, ${heures}`
    : `${jourFr(s1.date)} et ${jourFr(s2.date)}, ${heures}`;
  // 2e séance non confirmée : masquée (seule la 1re séance, confirmée, est annoncée)
  aConfirmer(`2e séance le ${jourFr(s2.date)}`);
  return `${jourFr(s1.date)}, ${heures}`;
}
if (SEANCES.length && SEANCES.every(s => s.date < TODAY)) warnings.push('data/club.json : toutes les séances d\'essai sont passées — indiquer la prochaine session (essai.seances)');
const essaiSession = (html = true, detail = false) => `${ESSAI_OUVERT ? 'Session en cours' : 'Prochaine session'} : ${essaiDates({ html, detail })}`;
// Texte affiché au-dessus du bouton : toujours la période (septembre) et la prochaine session
const essaiNote = (maj = true) => `${essaiPhrase(maj)}. ${essaiSession()}.`;
const essaiRdv = () => `rendez-vous au local à ${h9(ESSAI.rendez_vous_local)}`;
// Fuseau Europe/Paris : heure d'été du dernier dimanche de mars au dernier dimanche d'octobre
function decalageParis(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const dernierDim = mo => { const t = new Date(Date.UTC(y, mo, 0)); return t.getUTCDate() - t.getUTCDay(); };
  const ete = (m > 3 && m < 10) || (m === 3 && d >= dernierDim(3)) || (m === 10 && d < dernierDim(10));
  return ete ? '+02:00' : '+01:00';
}
const lieuLD = (p, nom) => ({ '@type': 'Place', name: nom, address: { '@type': 'PostalAddress', streetAddress: p.rue, postalCode: p.code_postal, addressLocality: p.ville, addressRegion: 'Île-de-France', addressCountry: 'FR' }, geo: { '@type': 'GeoCoordinates', latitude: p.latitude, longitude: p.longitude } });
// Données structurées : un Event par séance CONFIRMÉE (lieu complet : le local, puis le gymnase)
const essaiEvents = () => SEANCES.filter(s => s.confirmee && s.date >= TODAY).map(s => ({
  '@context': 'https://schema.org', '@type': 'Event',
  name: `Séance d'essai${ESSAI_GRATUIT ? ' gratuite' : ''} de tir à l'arc — ${NAME}`,
  description: `${essaiPhrase()}. Rendez-vous au local de la Compagnie (Stade Roger Caltot) à ${h9(ESSAI.rendez_vous_local)}, puis tir au gymnase Paul-Vaillant-Couturier de ${h9(s.debut)} à ${h9(s.fin)}.`,
  startDate: `${s.date}T${s.debut}:00${decalageParis(s.date)}`, endDate: `${s.date}T${s.fin}:00${decalageParis(s.date)}`,
  eventStatus: 'https://schema.org/EventScheduled', eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
  isAccessibleForFree: ESSAI_GRATUIT,
  location: [lieuLD(CLUB.local, 'Local de la Compagnie — Stade Roger Caltot (rendez-vous)'), lieuLD(CLUB.gymnase, CLUB.gymnase.nom)],
  organizer: { '@type': 'SportsClub', '@id': SITE + '/#club', name: NAME, url: SITE + '/' },
  ...(ESSAI_GRATUIT ? { offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR', availability: 'https://schema.org/InStock', url: SITE + '/nous-rejoindre/#essai' } } : {}),
}));
const ESSAI_CONTACT = '/contact/?sujet=essai-septembre'; // sujet pré-rempli « Essai de septembre » (src/assets/js/site.js)
const ESSAI_LABEL = ESSAI_OUVERT ? (ESSAI_GRATUIT ? 'Venir essayer gratuitement' : 'Venir essayer') : 'Être prévenu de la prochaine session';
// Libellé COURT, réservé à l'en-tête et à la barre mobile (la phrase complète reste dans le corps des pages)
const ESSAI_LABEL_COURT = `Essai en ${essaiMois}`;
// Bouton principal : ouvert -> modalités de l'essai (/nous-rejoindre/#essai) ; fermé -> formulaire de contact
function essaiBtn(cls = 'btn btn-cta', href, court = false) {
  const h = href || (ESSAI_OUVERT ? U('/nous-rejoindre/#essai') : U(ESSAI_CONTACT));
  // libellé court : le nom accessible commence par le texte visible, puis précise l'action
  return court
    ? `<a class="${cls}" href="${h}" aria-label="${esc(`${ESSAI_LABEL_COURT} : ${ESSAI_LABEL.toLowerCase()}`)}">${esc(ESSAI_LABEL_COURT)}</a>`
    : `<a class="${cls}" href="${h}">${ESSAI_LABEL}</a>`;
}
const essaiVal = v => v === true ? 'oui' : v === false ? 'non' : String(v == null ? '' : v).trim();

const mailA = () => CONTACT_EMAIL ? `<a href="mailto:${esc(CONTACT_EMAIL)}">${esc(CONTACT_EMAIL)}</a>` : tbd('email');
const mailHref = subject => CONTACT_EMAIL ? `mailto:${esc(CONTACT_EMAIL)}${subject ? '?subject=' + encodeURIComponent(subject) : ''}` : U('/contact/');
// Droit à l'image : retrait d'une photo sur demande (délai : data/club.json, mentions_legales.delai_retrait_photo)
const delaiRetrait = () => String((CLUB.mentions_legales || {}).delai_retrait_photo || '').trim();
const delaiRetraitHtml = () => delaiRetrait() ? esc(delaiRetrait()) : tbd('delai_retrait_photo');
// « d'un mois », « de 15 jours » (élision devant une voyelle)
const deDelaiRetrait = () => delaiRetrait() ? (/^[aeiouyéèêàâîôûh]/i.test(delaiRetrait()) ? "d'" : 'de ') + esc(delaiRetrait()) : `de ${tbd('delai_retrait_photo')}`;
// Lien « Demander le retrait d'une photo » des galeries : e-mail pré-rempli (page concernée), sinon la section des mentions légales
const retraitHref = p => CONTACT_EMAIL
  ? `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`Demande de retrait d'une photo : ${p.titre}`)}&body=${encodeURIComponent(`Page : ${SITE}${p.url}\nPhoto(s) concernée(s) (numéro ou description) : \n`)}`
  : U('/mentions-legales/#droit-a-l-image');
// Résultats sportifs : rectification ou retrait d'un nom (délai : data/club.json, mentions_legales.delai_traitement_resultats)
// Valeur proposée « { valeur, valide } » : utilisée seulement si « valide » vaut true (sinon : à valider, production bloquée)
const valeurProposee = (champ, propose, label) => { const v = String(champ || '').trim(); if (v) return v; if (propose && propose.valide === true) return String(propose.valeur || '').trim(); if (propose) aConfirmer(`${label} proposé : ${propose.valeur} (à valider par le bureau)`); return ''; };
// Délais validés (data/club.json : mentions_legales.phrase_delai_demandes, phrase_conservation) : mêmes phrases partout
const phrasesDelais = () => { const ml = CLUB.mentions_legales || {}; return [ml.phrase_delai_demandes, ml.phrase_conservation].map(x => String(x || '').trim()).filter(Boolean); };
const delaiResultatsHtml = () => { const ml = CLUB.mentions_legales || {}; const d = valeurProposee(ml.delai_traitement_resultats, ml.delai_traitement_resultats_propose, 'délai de traitement (résultats sportifs)'); return d ? esc(d) : tbd('delai_resultats'); };
const rectifHref = (titre, url) => CONTACT_EMAIL
  ? `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`Rectification ou retrait d'un nom : ${titre}`)}&body=${encodeURIComponent(`Page : ${SITE}${url}\nNom concerné et demande (rectification ou retrait) : \n`)}`
  : U('/confidentialite/#resultats-sportifs');
// Lien des pages de résultats (saisons, palmarès)
const lienRectif = (titre, url) => `<p class="small muted">Vous êtes cité dans ces résultats ? <a href="${esc(rectifHref(titre, url))}">Demander la rectification ou le retrait</a> (voir la <a href="${U('/confidentialite/#resultats-sportifs')}">politique de confidentialité</a>).</p>`;
const droitImageTexte = () =>`Les photos sont publiées avec l'autorisation des personnes photographiées ou de leurs représentants légaux. Toute personne photographiée, ou ses représentants légaux, peut demander le retrait d'une photo à ${mailA()}. La photo est retirée dans un délai maximum ${deDelaiRetrait()}. Le retrait est possible à tout moment, même lorsque l'autorisation a été donnée sans limite de durée. Les parents d'un mineur peuvent retirer leur accord à tout moment, de même que le mineur devenu majeur. Le lien « Demander le retrait d'une photo », sous chaque galerie, prépare ce message en indiquant la page concernée.`;

/* =====================================================================
   Chargement et validation des contenus
   ===================================================================== */
const DISC_CODES = DISC.disciplines.map(d => d.code);
const discName = c => (DISC.disciplines.find(d => d.code === c) || {}).court || '';
const NIVEAUX = DISC.niveaux;
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

function parseDate(v, file) {
  const s = String(v == null ? '' : v).trim();
  let m;
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/))) {
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) { errors.push(`${file} : la date « ${s} » n'existe pas`); return null; }
    return { iso: s, y: +m[1], m: +m[2], d: +m[3], partial: false };
  }
  if ((m = s.match(/^(\d{4})-(\d{2})$/))) { warnings.push(`${file} : date incomplète (${s}) — jour à préciser`); return { iso: s, y: +m[1], m: +m[2], d: null, partial: true }; }
  if ((m = s.match(/^(\d{4})$/))) { warnings.push(`${file} : date incomplète (${s}) — mois et jour à préciser`); return { iso: s, y: +m[1], m: null, d: null, partial: true }; }
  errors.push(`${file} : champ « date » manquant ou invalide (« ${s} »). Format attendu : AAAA-MM-JJ, par ex. 2026-05-30`);
  return null;
}
function fmtDate(dt, { weekday = false } = {}) {
  if (!dt) return '';
  if (!dt.m) return String(dt.y);
  if (!dt.d) return `${MOIS[dt.m - 1]} ${dt.y}`;
  const w = weekday ? JOURS[new Date(Date.UTC(dt.y, dt.m - 1, dt.d)).getUTCDay()] + ' ' : '';
  return `${w}${dt.d === 1 ? '1er' : dt.d} ${MOIS[dt.m - 1]} ${dt.y}`;
}
const sortKey = dt => dt ? `${dt.y}-${String(dt.m || 12).padStart(2, '0')}-${String(dt.d || 31).padStart(2, '0')}` : '0000';
function season(dt) {
  if (!dt || !dt.m) return null;
  return dt.m >= 9 ? `${dt.y}-${dt.y + 1}` : `${dt.y - 1}-${dt.y}`;
}
const anchor = r => `${r.slug}-${r.dt ? r.dt.iso.replace(/-/g, '') : ''}`;

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : e.name.endsWith('.md') ? [p] : [];
  });
}
// En --production, les fichiers du dossier temporaire sont nommés comme leur futur emplacement dans docs/
const enDocs = p => (PROD && (p === OUT || p.startsWith(OUT + path.sep)) ? path.join(DOCS, path.relative(OUT, p)) : p);
const rel = p => path.relative(ROOT, enDocs(p)).replace(/\\/g, '/');

function loadCollection(sub, type, required) {
  const items = [];
  for (const file of walk(path.join(DATA, sub))) {
    if (path.basename(path.dirname(file)) === 'annuels') continue; // rendez-vous annuels sans date : chargés à part
    const r = rel(file);
    let fm;
    try { fm = parseFrontMatter(fs.readFileSync(file, 'utf8'), r); } catch (e) { errors.push(e.message); continue; }
    const d = fm.data;
    if (d.type && d.type !== type) errors.push(`${r} : « type: ${d.type} » mais le fichier est rangé dans data/${sub}/ (attendu : ${type})`);
    for (const k of required) if (d[k] === undefined || d[k] === '') errors.push(`${r} : champ obligatoire « ${k} » manquant`);
    const base = path.basename(file, '.md');
    const m = base.match(/^(\d{4})(?:-(\d{2})-(\d{2}))?-([a-z0-9-]+)$/);
    if (!m) { errors.push(`${r} : nom de fichier invalide. Forme attendue : AAAA-MM-JJ-nom-en-minuscules.md`); continue; }
    const dt = parseDate(d.date, r);
    if (dt && !dt.partial && !base.startsWith(dt.iso)) errors.push(`${r} : le nom du fichier doit commencer par la date ${dt.iso}`);
    const folderYear = path.basename(path.dirname(file));
    if (dt && folderYear !== String(dt.y)) errors.push(`${r} : rangé dans le dossier ${folderYear} mais daté de ${dt.y} (déplacer dans data/${sub}/${dt.y}/)`);
    if (d.discipline && d.discipline !== 'a-completer' && !DISC_CODES.includes(d.discipline)) errors.push(`${r} : discipline « ${d.discipline} » inconnue (valeurs possibles : ${DISC_CODES.join(', ')})`);
    if (d.discipline === 'a-completer') warnings.push(`${r} : discipline à préciser`);
    // L'année d'un contenu vient de la date de son en-tête (jamais de la saison).
    // Seul l'agenda (data/evenements/) peut porter une date future.
    if (dt && sub !== 'evenements' && `${dt.y}-${String(dt.m || 1).padStart(2, '0')}-${String(dt.d || 1).padStart(2, '0')}` > TODAY) warnings.push(`${r} : date ${d.date} postérieure à aujourd'hui (${TODAY}) — vérifier la date de l'en-tête`);
    if (dt) for (const ph of [].concat(d.photos || [], d.photos_en_attente || [], d.photos_hors_selection || [])) {
      const y = String(ph).replace(/^\/+/, '').replace(/^photos(-en-attente)?\//, '').split('/')[0];
      if (/^\d{4}$/.test(y) && y !== String(dt.y)) warnings.push(`${r} : photo ${ph} rangée en ${y} alors que le contenu est daté de ${dt.y}`);
    }
    items.push({ ...d, body: fm.body, dt, slug: m[4], year: dt ? dt.y : +m[1], file: r });
  }
  return items.sort((a, b) => sortKey(b.dt).localeCompare(sortKey(a.dt)));
}

const RESULTS = loadCollection('resultats', 'resultat', ['titre', 'date', 'discipline', 'niveau']);
const ALBUMS = loadCollection('albums', 'album', ['titre', 'date']);
const NEWS = loadCollection('actualites', 'actualite', ['titre', 'date']);
const EVENTS = loadCollection('evenements', 'evenement', ['titre', 'date']);
const POSTS = [...ALBUMS, ...NEWS].sort((a, b) => sortKey(b.dt).localeCompare(sortKey(a.dt)));
POSTS.forEach(p => { p.url = `/actualites/${p.year}/${p.slug}/`; });

const seen = new Map();
for (const p of POSTS) { if (seen.has(p.url)) errors.push(`${p.file} et ${seen.get(p.url)} : même adresse ${p.url} — renommer l'un des deux`); else seen.set(p.url, p.file); }

// Résultats : niveau, podiums, mineurs, album lié
const MINOR_CAT = /^U(11|13|15|18)/i;
// Noms marqués « = » dans data/local/noms-proteges.txt : nom complet décidé par l'administrateur du site
// (personne majeure aujourd'hui, y compris pour un résultat obtenu en catégorie jeune). Exception limitée à ces noms.
const NOMS_DECIDES = (() => { const f = path.join(DATA, 'local', 'noms-proteges.txt'); return fs.existsSync(f) ? new Set(fs.readFileSync(f, 'utf8').split(/\r?\n/).map(l => l.trim()).filter(l => l.startsWith('=')).map(l => l.replace(/^=\s*/, '').toLowerCase())) : new Set(); })();
const SHORT_NAME = /^[A-ZÀ-ÖØ-Ý][\p{L}'-]+(?: [A-ZÀ-ÖØ-Ý][\p{L}'-]+)* [A-ZÀ-ÖØ-Ý]\.$/u;
// Décision du responsable du 2026-12-06 : prénom seul, sans initiale (U11, feuille d'autorisation parentale signée,
// initiale inconnue), admis pour ces quatre prénoms dans cette seule fiche. Ailleurs, la règle prénom + initiale reste.
const PRENOM_SEUL = { 'data/resultats/2026/2026-12-05-esbly.md': new Set(['Joana', 'Dumitru', 'Kyran', 'Arthur']) };
const prenomSeulAdmis = (r, p) => Boolean(PRENOM_SEUL[r.file] && PRENOM_SEUL[r.file].has(String(p.archer).trim()));
for (const r of RESULTS) {
  if (r.niveau && !NIVEAUX[r.niveau]) errors.push(`${r.file} : niveau « ${r.niveau} » inconnu (valeurs possibles : ${Object.keys(NIVEAUX).join(', ')})`);
  r.podiums = Array.isArray(r.podiums) ? r.podiums : [];
  r.podiums.forEach((p, i) => {
    if (typeof p !== 'object' || !p.archer) { errors.push(`${r.file} : podium n°${i + 1} sans « archer: »`); return; }
    if (p.place === undefined || p.place === '') errors.push(`${r.file} : podium de ${p.archer} sans « place: »`);
    if (p.categorie && MINOR_CAT.test(p.categorie) && !SHORT_NAME.test(p.archer) && !NOMS_DECIDES.has(String(p.archer).trim().toLowerCase()) && !prenomSeulAdmis(r, p)) {
      errors.push(`${r.file} : ${p.archer} est en catégorie ${p.categorie} (mineur) — n'écrire que le prénom et l'initiale du nom, par ex. « Alexis S. »`);
    }
  });
  r.saison = season(r.dt);
  if (r.dt && !r.saison) {
    r.saison = `${r.dt.y - 1}-${r.dt.y}`;
    warnings.push(`${r.file} : saison supposée ${r.saison} (date incomplète)`);
  }
  if (r.album) {
    const a = POSTS.find(p => `${p.year}/${p.slug}` === r.album);
    if (!a) errors.push(`${r.file} : album « ${r.album} » introuvable (attendu : data/albums/AAAA/AAAA-MM-JJ-${String(r.album).split('/')[1]}.md)`);
    else { r.albumPost = a; (a.results = a.results || []).push(r); }
  }
}

/* =====================================================================
   Photos
   ===================================================================== */
const photoCache = new Map();
const copied = new Set();          // photos réellement utilisées par le site
const nonValidees = new Map();     // fichier -> références absentes de docs/assets/photos/ (pas encore floutées et validées)
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Une photo est TOUJOURS désignée par AAAA/album/NN (ou AAAA/album/fichier.webp) dans docs/assets/photos/ :
// jamais par un chemin absolu (lettre de lecteur, /home/…, \\serveur), une adresse file:, ni un chemin remontant avec « .. ».
function refInterdite(ref) {
  const s = String(ref).trim();
  return /^(?:[a-z]:|[\\/]{2}|file:|[a-z][\w+.-]*:\/\/)/i.test(s) || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(s) || s.includes('\\');
}
const PHOTOS_REEL = (() => { try { return fs.realpathSync(PHOTOS); } catch (e) { return PHOTOS; } })();
// Le fichier doit se trouver réellement sous docs/assets/photos/ (pas de lien symbolique ni de jonction vers l'extérieur)
function dansPhotos(p) {
  try { return (fs.realpathSync(p) + path.sep).toLowerCase().startsWith((PHOTOS_REEL + path.sep).toLowerCase()); } catch (e) { return false; }
}
function photoExists(ref, root = PHOTOS) {
  if (refInterdite(ref)) return false;
  const clean = String(ref).replace(/^\/+/, '').replace(/^photos(-en-attente)?\//, '');
  if (/\.(jpe?g|png|webp)$/i.test(clean)) return fs.existsSync(path.join(root, clean));
  const dir = path.join(root, path.dirname(clean));
  return fs.existsSync(dir) && fs.readdirSync(dir).some(f => new RegExp(`^${reEsc(path.basename(clean))}-\\d+\\.webp$`).test(f));
}
function resolvePhoto(ref, file) {
  if (photoCache.has(ref)) return photoCache.get(ref);
  if (refInterdite(ref)) {
    errors.push(`${file} : photo « ${ref} » désignée par un chemin interdit (chemin absolu, file: ou « .. ») — écrire AAAA/album/NN : la photo doit se trouver dans docs/assets/photos/`);
    photoCache.set(ref, null); return null;
  }
  let info = null;
  const clean = String(ref).replace(/^\/+/, '').replace(/^photos\//, '');
  if (/\.(jpe?g|png|webp)$/i.test(clean)) {
    const abs = path.join(PHOTOS, clean);
    if (fs.existsSync(abs)) {
      const { w, h } = imageSize(abs);
      const kb = fs.statSync(abs).size / 1024;
      if (kb > 900) warnings.push(`${file} : photo ${clean} lourde (${Math.round(kb)} Ko) — la réduire à 1600 px de large (voir le guide)`);
      info = { variants: [{ w, h, rel: clean }] };
    }
  } else {
    const dir = path.join(PHOTOS, path.dirname(clean));
    const base = path.basename(clean);
    if (fs.existsSync(dir)) {
      const re = new RegExp(`^${reEsc(base)}-(\\d+)\\.webp$`);
      const vs = fs.readdirSync(dir).filter(f => re.test(f))
        .map(f => { const r = path.posix.join(path.dirname(clean), f); const s = imageSize(path.join(PHOTOS, r)); return { w: s.w, h: s.h, rel: r }; })
        .sort((a, b) => a.w - b.w);
      if (vs.length) info = { variants: vs };
    }
  }
  if (!info) {
    // Pas encore floutée et validée : la photo n'est pas publiée (le reste de la page l'est)
    if (!nonValidees.has(file)) nonValidees.set(file, []);
    nonValidees.get(file).push(ref);
    photoCache.set(ref, null); return null;
  }
  const dehors = info.variants.filter(v => !dansPhotos(path.join(PHOTOS, v.rel)));
  if (dehors.length) {
    errors.push(`${file} : photo « ${ref} » : ${dehors.map(v => v.rel).join(', ')} pointe vers un fichier extérieur à docs/assets/photos/ (lien symbolique ou jonction) — refusé`);
    photoCache.set(ref, null); return null;
  }
  for (const v of info.variants) copied.add(v.rel);
  photoCache.set(ref, info);
  return info;
}
const pick = (info, w) => info.variants.find(v => v.w >= w) || info.variants[info.variants.length - 1];
const largest = info => info.variants[info.variants.length - 1];
// Petite image (côté le plus court < 480 px, la plus petite largeur produite) : vignettes et galeries uniquement,
// jamais en bandeau, en couverture (« à la une ») ni en grand format, pour ne pas l'agrandir artificiellement.
const PETITE = 480;
const estPetite = info => !!info && Math.min(largest(info).w, largest(info).h) < PETITE;
function grandFormat(ref, file, usage) {
  const info = resolvePhoto(ref, file);
  if (estPetite(info)) {
    errors.push(`${file} : « ${ref} » (${largest(info).w} × ${largest(info).h} px) est trop petite pour servir de ${usage} — la réserver aux galeries, choisir une autre photo`);
    return null;
  }
  return info;
}
const photoUrl = v => U('/assets/photos/' + v.rel);
function img(info, { alt = '', sizes = '100vw', target = 960, lazy = true, cls = '', priority = false }) {
  if (!info) return '';
  const main = pick(info, target);
  const srcset = info.variants.length > 1 ? ` srcset="${info.variants.map(v => `${photoUrl(v)} ${v.w}w`).join(', ')}" sizes="${sizes}"` : '';
  return `<img src="${photoUrl(main)}"${srcset} width="${main.w}" height="${main.h}" alt="${esc(alt)}"${lazy ? ' loading="lazy"' : ''} decoding="async"${priority ? ' fetchpriority="high"' : ''}${cls ? ` class="${cls}"` : ''}>`;
}
for (const p of POSTS) {
  // Chaque photo s'écrit AAAA/album/NN : une ligne « - <lecteur>:/… » ou « - file:///… » (lue comme « clé: valeur ») est refusée
  for (const cle of ['photos', 'photos_en_attente', 'photos_hors_selection']) {
    if (p[cle] !== undefined && p[cle] !== '' && !Array.isArray(p[cle])) errors.push(`${p.file} : « ${cle}: » doit être une liste (lignes « - AAAA/album/NN »)`);
    if (Array.isArray(p[cle])) p[cle] = p[cle].filter(ref => {
      if (typeof ref === 'string' && ref.trim()) return true;
      errors.push(`${p.file} : entrée « ${typeof ref === 'object' ? Object.entries(ref).map(([k, v]) => `${k}:${v}`).join(' ') : ref} » de « ${cle}: » invalide — une photo s'écrit AAAA/album/NN (jamais un chemin absolu, une adresse file: ou http:)`);
      return false;
    });
  }
  if (p.couverture !== undefined && typeof p.couverture !== 'string') errors.push(`${p.file} : « couverture: » invalide — écrire AAAA/album/NN`);
  const list = Array.isArray(p.photos) ? p.photos : [];
  const waiting = Array.isArray(p.photos_en_attente) ? p.photos_en_attente : [];
  // photos de l'ancien site non retenues dans la première sélection : listées, jamais publiées
  const horsSel = Array.isArray(p.photos_hors_selection) ? p.photos_hors_selection : [];
  p.photoInfos = list.map(ref => ({ ref, info: resolvePhoto(ref, p.file) })).filter(x => x.info);
  // photos en attente d'accord : simplement listées (les originaux sont archivés hors du projet), jamais publiées
  for (const [ref, cle] of [...waiting.map(r => [r, 'photos_en_attente']), ...horsSel.map(r => [r, 'photos_hors_selection'])]) {
    if (refInterdite(ref)) errors.push(`${p.file} : « ${ref} » (${cle}) désignée par un chemin interdit (chemin absolu, file: ou « .. »)`);
    if (photoExists(ref, PHOTOS)) errors.push(`${p.file} : la photo « ${ref} » (${cle}) se trouve dans docs/assets/photos/ — elle serait publiée : la retirer, ou la valider et la passer dans « photos: »`);
    if (list.includes(ref)) errors.push(`${p.file} : « ${ref} » est à la fois dans photos et ${cle}`);
  }
  p.waiting = waiting.length;
  p.horsSelection = horsSel.length;
  // Couverture (« à la une », grand format) : jamais une petite image
  p.cover = p.couverture ? grandFormat(p.couverture, p.file, 'couverture') : (p.photoInfos.find(x => !estPetite(x.info)) || {}).info;
  // Première sélection de l'ancien site : à valider par un responsable avant publication (selection_validee: true)
  if (p.selection_validee !== undefined && String(p.selection_validee).trim() !== 'true' && p.photoInfos.length) {
    currentPage = p.url;
    tbd('selection_photos', `Sélection photo à valider : ${p.titre} (${p.photoInfos.length} photo${p.photoInfos.length > 1 ? 's' : ''}, ${p.file})`);
    // Décision du 2026-12-01 : un album non validé ne bloque plus la production ; ses photos n'y sont JAMAIS publiées
    // (l'album reste, sans galerie ni couverture). Dans l'aperçu, rien ne change (la copie de relecture les retire déjà).
    if (PROD) { p.photoInfos = []; p.cover = null; }
  }
}
/* =====================================================================
   Vidéos d'un album (« videos: ») : balise <video> HTML5 servie par le site lui-même, JAMAIS de vidéo YouTube,
   Facebook ou autre intégrée (pas de cookies tiers). Une vidéo n'est publiée que si son fichier est dans
   docs/assets/videos/AAAA/album/nom.mp4, validé (tools/videos-validees.txt : contrôle BLOQUANT
   tools/verifier-videos.py --site), sous 20 Mo, avec une image d'aperçu VALIDÉE (photo sans visage reconnaissable).
     videos:
       - fichier: 2026/bal-des-debutants/bal-2026-extrait.mp4
         apercu: 2026/bal-des-debutants/bal-2026-extrait-apercu      (photo validée, AAAA/album/NN)
         legende: "…"                (affichée sous la vidéo)
         description: "…"            (alternative textuelle : ce que montre la vidéo)
         parole: false               (true si une parole est audible -> sous-titres obligatoires)
         sous_titres: 2026/bal-des-debutants/bal-2026-extrait.vtt     (WebVTT, dans docs/assets/videos/)
   ===================================================================== */
const VIDEOS_DIR = path.join(DOCS, 'assets', 'videos');
const VIDEO_MAX = 20 * 1000 * 1000;
const VIDEOS_REEL = (() => { try { return fs.realpathSync(VIDEOS_DIR); } catch (e) { return VIDEOS_DIR; } })();
const dansVideos = p => { try { return (fs.realpathSync(p) + path.sep).toLowerCase().startsWith((VIDEOS_REEL + path.sep).toLowerCase()); } catch (e) { return false; } };
for (const p of POSTS) {
  p.videoInfos = [];
  if (p.videos === undefined || p.videos === '') continue;
  // Décision du 2026-11-30 : AUCUNE vidéo n'est publiée sur le site (ni extrait, ni son retiré)
  errors.push(`${p.file} : « videos: » refusé — aucune vidéo n'est publiée sur le site (décision du 2026-11-30) : retirer ce champ`);
  continue;
  p.videos.forEach((v, i) => {
    const ou = `${p.file} : vidéo n°${i + 1}`;
    if (!v || typeof v !== 'object' || !v.fichier) { errors.push(`${ou} : « fichier: AAAA/album/nom.mp4 » obligatoire`); return; }
    const ref = String(v.fichier).trim();
    if (refInterdite(ref) || !/^\d{4}\/[a-z0-9-]+\/[a-z0-9-]+\.mp4$/.test(ref)) { errors.push(`${ou} : « ${ref} » invalide — écrire AAAA/album/nom.mp4 (fichier .mp4 dans docs/assets/videos/)`); return; }
    for (const k of ['legende', 'description']) if (!String(v[k] || '').trim()) errors.push(`${ou} : « ${k}: » obligatoire (légende et alternative textuelle)`);
    if (!['true', 'false'].includes(String(v.parole).trim())) errors.push(`${ou} : « parole: true|false » obligatoire (une parole est-elle audible ?)`);
    if (!v.apercu) errors.push(`${ou} : « apercu: AAAA/album/NN » obligatoire (image d'aperçu validée, sans visage reconnaissable)`);
    const abs = path.join(VIDEOS_DIR, ref);
    if (!fs.existsSync(abs)) {   // pas encore validée et déposée : la vidéo n'est pas publiée (le reste de la page l'est)
      if (!nonValidees.has(p.file)) nonValidees.set(p.file, []);
      nonValidees.get(p.file).push(ref); return;
    }
    if (!dansVideos(abs)) { errors.push(`${ou} : ${ref} pointe hors de docs/assets/videos/ (lien) — refusé`); return; }
    const octets = fs.statSync(abs).size;
    if (octets >= VIDEO_MAX) { errors.push(`${ou} : ${ref} pèse ${(octets / 1e6).toFixed(1)} Mo — moins de 20 Mo exigés`); return; }
    const apercu = v.apercu ? grandFormat(v.apercu, p.file, "image d'aperçu de vidéo") : null;
    if (!apercu) { warnings.push(`${ou} : image d'aperçu non validée — vidéo non publiée`); return; }
    let piste = null;
    if (v.sous_titres) {
      const st = String(v.sous_titres).trim();
      if (refInterdite(st) || !/^\d{4}\/[a-z0-9-]+\/[a-z0-9-]+\.vtt$/.test(st) || !fs.existsSync(path.join(VIDEOS_DIR, st)) || !dansVideos(path.join(VIDEOS_DIR, st))) errors.push(`${ou} : sous-titres « ${st} » introuvables (fichier .vtt dans docs/assets/videos/)`);
      else piste = st;
    }
    p.videoInfos.push({ ref, apercu, legende: String(v.legende || ''), description: String(v.description || ''), parole: String(v.parole).trim() === 'true', piste, octets });
  });
}
const VIDEOS_PUBLIEES = POSTS.some(p => p.videoInfos.length);
// Rendu : contrôles, aucune lecture automatique, preload="metadata", légende, alternative textuelle, sous-titres
function videoHtml(p) {
  if (!p.videoInfos.length) return '';
  return `<section class="video-wrap" aria-labelledby="video-${p.slug}"><h2 id="video-${p.slug}">Vidéo${p.videoInfos.length > 1 ? 's' : ''}</h2>
${p.videoInfos.map((v, i) => {
    const big = largest(v.apercu);
    const id = `video-desc-${p.slug}-${i + 1}`;
    const st = v.piste ? `<track kind="subtitles" srclang="fr" label="Français" src="${U('/assets/videos/' + v.piste)}" default>` : '';
    // parole audible sans sous-titres : [À COMPLÉTER] bloquant (la version publiée échoue)
    const manque = v.parole && !v.piste ? `<p class="small">${tbd('sous_titres_video', `Sous-titres de la vidéo ${v.ref} (une parole est audible)`)}</p>` : '';
    return `<figure class="video">
<video controls preload="metadata" playsinline width="${big.w}" height="${big.h}" poster="${photoUrl(big)}" aria-describedby="${id}">
<source src="${U('/assets/videos/' + v.ref)}" type="video/mp4">${st}
<p>Votre navigateur ne peut pas lire cette vidéo. Sa description figure ci-dessous.</p>
</video>
<figcaption class="small muted">${esc(v.legende)}</figcaption>
</figure>
<details class="small"><summary>Description de la vidéo</summary><p id="${id}">${esc(v.description)}</p></details>${manque}`;
  }).join('\n')}
</section>`;
}
currentPage = '/';
const HERO = CLUB.photo_accueil ? grandFormat(CLUB.photo_accueil, 'data/club.json', "photo d'accueil (bandeau)") : null;

/* =====================================================================
   Gabarit
   ===================================================================== */
const svg = (d, w = 1.8) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;
const I = {
  arrow: svg('<path d="M5 12h14M13 6l6 6-6 6"/>', 2),
  pin: svg('<path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="10" r="2.6"/>'),
  clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  mail: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>'),
  route: svg('<circle cx="6" cy="19" r="2"/><circle cx="18" cy="5" r="2"/><path d="M8 19h7a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h7"/>'),
  medal: svg('<circle cx="12" cy="15" r="5"/><path d="M8.5 11 6 3h4l2 5 2-5h4l-2.5 8"/>'),
  camera: svg('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>'),
  target: svg('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>'),
  menu: svg('<path d="M4 7h16M4 12h16M4 17h16"/>', 2),
  close: svg('<path d="M6 6l12 12M18 6 6 18"/>', 2),
  ext: svg('<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>'),
  flag: svg('<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>'),
};

const NAV = [
  ['/la-compagnie/', 'La Compagnie'],
  ['/pratiquer/', 'Pratiquer'],
  ['/nous-rejoindre/', 'Nous rejoindre'],
  ['/competitions/', 'Compétitions'],
  ['/actualites/', 'Actualités'],
  ['/contact/', 'Contact'],
];
function header(url) {
  const items = NAV.map(([h, l]) => {
    const active = url.startsWith(h);
    return `<li><a href="${U(h)}"${url === h ? ' aria-current="page"' : active ? ' class="is-active"' : ''}>${l}</a></li>`;
  }).join('');
  return `<a class="skip" href="#contenu">Aller au contenu</a>
<header class="header">
  <div class="wrap header-in">
    <a class="brand" href="${U('/')}"${url === '/' ? ' aria-current="page"' : ''}>
      <img src="${U('/assets/img/logo.webp')}" width="126" height="124" alt="">
      <span><span class="brand-name">1ère Compagnie d'Arc</span><span class="brand-sub">Clichy-sous-Bois</span></span>
    </a>
    <button type="button" class="nav-btn" aria-expanded="false" aria-controls="nav"><span class="nav-open">${I.menu}</span><span class="nav-close">${I.close}</span><span class="sr">Menu</span></button>
    <nav id="nav" class="nav" aria-label="Navigation principale">
      <ul>${items}</ul>
      ${essaiBtn('btn btn-cta nav-cta', undefined, true)}
    </nav>
  </div>
</header>`;
}

function footer() {
  const socials = (CLUB.reseaux_sociaux || []).filter(s => s && s.url);
  return `<footer class="footer">
  <div class="wrap footer-grid">
    <div class="footer-brand">
      <img src="${U('/assets/img/logo.webp')}" width="126" height="124" alt="" loading="lazy">
      <p><strong>${esc(NAME)}</strong><br>Compagnie de tir à l'arc à Clichy-sous-Bois (Seine-Saint-Denis), ${fondeeEn}.${CAPITAINE ? `<br>${esc(CAPITAINE.titre)} : ${esc(nomMembre(CAPITAINE))}` : ''}</p>
    </div>
    <div>
      <h2>Nous trouver</h2>
      <address>${CLUB.local.adresse.map(esc).join('<br>')}</address>
      <p><a href="${esc(CLUB.local.itineraire)}" rel="noopener">Itinéraire vers le local</a><br><a href="${esc(CLUB.gymnase.itineraire)}" rel="noopener">Itinéraire vers le gymnase</a></p>
    </div>
    <div>
      <h2>Contact</h2>
      <p>${mailA()}</p>
      <ul class="plain">
        <li><a href="${U('/nous-rejoindre/#horaires')}">Horaires d'entraînement</a></li>
        <li><a href="${U('/nous-rejoindre/#faq')}">Questions fréquentes</a></li>
        <li><a href="${U('/nous-rejoindre/#essai')}">${essaiPhrase().replace(essaiQuand, essaiMois)}</a></li>
        <li>${essaiSession()} (${essaiRdv()})</li>
        ${socials.length ? socials.map(s => `<li><a href="${esc(s.url)}" rel="noopener">${esc(s.nom)}</a></li>`).join('') : (PROD ? '' : `<li>${tbd('reseaux_sociaux')}</li>`)}
      </ul>
    </div>
    <div>
      <h2>Le site</h2>
      <ul class="plain">
        ${NAV.map(([h, l]) => `<li><a href="${U(h)}">${l}</a></li>`).join('')}
        <li><a href="${U('/actualites/agenda/')}">Agenda</a></li>
      </ul>
    </div>
  </div>
  <div class="wrap footer-bottom">
    <p>© ${new Date().getFullYear()} ${esc(NAME)}</p>
    <ul class="plain inline"><li><a href="${U('/mentions-legales/')}">Mentions légales</a></li><li><a href="${U('/confidentialite/')}">Confidentialité</a></li><li><a href="${U('/credits-images/')}">Crédits des images</a></li></ul>
  </div>
</footer>
<div class="mobile-cta">${essaiBtn('btn btn-cta', undefined, true)}<a class="btn btn-ghost" href="${U('/nous-rejoindre/')}">Nous rejoindre</a></div>`;
}

// « club de tir à l'arc » : UNE seule fois, à côté de « Compagnie d'Arc », dans la meta description, l'og:description
// et la description des données structurées de l'ACCUEIL (référencement). Partout ailleurs : « compagnie ».
const DESCRIPTION_LD = {
  accueil: `La 1ère Compagnie d'Arc, club de tir à l'arc de Clichy-sous-Bois (Seine-Saint-Denis), ${fondeeEn} : tir en salle, tir en extérieur (TAE), Beursault et tir médiéval, pour enfants et adultes. ${essaiPhrase()}.`,
  compagnie: `La 1ère Compagnie d'Arc de Clichy-sous-Bois (Seine-Saint-Denis), ${fondeeEn} : tir en salle, tir en extérieur (TAE), Beursault et tir médiéval, pour enfants et adultes. ${essaiPhrase()}.`,
};
function clubLD(quelle = 'compagnie') {
  const ld = {
    '@context': 'https://schema.org', '@type': 'SportsClub', '@id': SITE + '/#club',
    name: NAME, url: SITE + '/', logo: SITE + '/assets/img/logo.png', image: SITE + '/assets/img/og-image.jpg',
    sport: "Tir à l'arc",
    description: DESCRIPTION_LD[quelle],
    address: { '@type': 'PostalAddress', streetAddress: CLUB.local.rue, postalCode: CLUB.local.code_postal, addressLocality: CLUB.local.ville, addressRegion: 'Île-de-France', addressCountry: 'FR' },
    geo: { '@type': 'GeoCoordinates', latitude: CLUB.local.latitude, longitude: CLUB.local.longitude },
    hasMap: CLUB.local.itineraire,
    openingHours: HOR.jours.map(j => `${j.code} ${j.creneaux[0].debut}-${j.creneaux[j.creneaux.length - 1].fin}`),
    location: [{
      '@type': 'SportsActivityLocation', name: CLUB.gymnase.nom, description: "Lieu d'entraînement",
      address: { '@type': 'PostalAddress', streetAddress: CLUB.gymnase.rue, postalCode: CLUB.gymnase.code_postal, addressLocality: CLUB.gymnase.ville, addressCountry: 'FR' },
      geo: { '@type': 'GeoCoordinates', latitude: CLUB.gymnase.latitude, longitude: CLUB.gymnase.longitude },
    }],
    areaServed: ['Clichy-sous-Bois', 'Seine-Saint-Denis'],
  };
  if (CONTACT_EMAIL) ld.email = CONTACT_EMAIL;
  const socials = (CLUB.reseaux_sociaux || []).filter(s => s && s.url).map(s => s.url);
  if (socials.length) ld.sameAs = socials;
  if (FONDATION) ld.foundingDate = String(FONDATION);
  // Bureau : membres confirmés uniquement (même règle que la page /la-compagnie/), nom et fonction
  if (BUREAU_PUBLIC.length) ld.member = BUREAU_PUBLIC.map(m => ({ '@type': 'OrganizationRole', roleName: m.titre, member: { '@type': 'Person', name: m.nom } }));
  return ld;
}

// Version de site.css et site.js dans les adresses (?v=) : empreinte de leur CONTENU (fins de ligne normalisées), et
// non plus l'heure du build, qui changeait toutes les pages à chaque build. Même contenu = mêmes pages.
const ASSET_V = require('crypto').createHash('sha256')
  .update(['css/site.css', 'js/site.js'].map(f => fs.readFileSync(path.join(SRC, 'assets', ...f.split('/')), 'utf8').replace(/\r\n/g, '\n')).join('\0'))
  .digest('hex').slice(0, 10);
// Aperçu de relecture : e-mail pré-rempli « Relecture du site » (page, texte concerné, correction proposée)
const relectureHref = url => `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Relecture du site')}&body=${encodeURIComponent(`Page : ${SITE}${url}\nTexte concerné : \nCorrection ou information proposée : \n`)}`;
const pages = [];
function page({ url, title, description, body, crumbs = [], image, noindex = false, ld = [], bodyClass = '' }) {
  const full = url === '/' ? title : `${title} | Compagnie d'Arc de Clichy-sous-Bois`;
  const og = image ? SITE + '/assets/photos/' + largest(image).rel : SITE + '/assets/img/og-image.jpg';
  const allLD = [...ld];
  if (crumbs.length) allLD.push({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [['/', 'Accueil'], ...crumbs].map(([u, n], i) => ({ '@type': 'ListItem', position: i + 1, name: n, item: SITE + u })) });
  const crumbHtml = crumbs.length ? `<nav class="crumbs wrap" aria-label="Fil d'Ariane"><ol><li><a href="${U('/')}">Accueil</a></li>${crumbs.map(([u, n], i) => i === crumbs.length - 1 ? `<li><span aria-current="page">${esc(n)}</span></li>` : `<li><a href="${U(u)}">${esc(n)}</a></li>`).join('')}</ol></nav>` : '';
  const html = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(full)}</title>
<meta name="description" content="${esc(description)}">
${!PROD ? '<meta name="robots" content="noindex, nofollow">\n' : noindex ? '<meta name="robots" content="noindex">\n' : ''}${PROD ? `<link rel="canonical" href="${SITE}${url}">` : ''}
<meta property="og:type" content="${url === '/' ? 'website' : 'article'}">
<meta property="og:locale" content="fr_FR">
<meta property="og:site_name" content="${esc(NAME)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${SITE}${url}">
<meta property="og:image" content="${og}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#1d4634">
<link rel="icon" href="${U('/assets/img/favicon-32.png')}" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="${U('/assets/img/apple-touch-icon.png')}">
<link rel="stylesheet" href="${U('/assets/css/site.css')}?v=${ASSET_V}">
<script src="${U('/assets/js/site.js')}?v=${ASSET_V}" defer></script>
${allLD.map(o => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`).join('\n')}
</head>
<body${bodyClass ? ` class="${bodyClass}"` : ''}>
${PROD ? '' : `<div class="draft-banner" role="note">Aperçu de travail — les mentions <mark class="todo">[À COMPLÉTER]</mark> restent à renseigner avant publication (absentes de la version publiée). <a href="${relectureHref(url)}">Signaler une erreur ou une information manquante</a> · <a href="${U('/relire-le-site/')}">Comment relire</a></div>\n`}${header(url)}
${crumbHtml}
<main id="contenu" tabindex="-1">
${body}
</main>
${footer()}
</body>
</html>
`;
  pages.push({ url, noindex });
  write(url, html);
}
function write(url, html) {
  const f = url.endsWith('/') ? path.join(OUT, url, 'index.html') : path.join(OUT, url);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, html);
}

/* =====================================================================
   Composants
   ===================================================================== */
const hhmm = t => t.replace(':', 'h');
function horairesTable() {
  return `<div class="table-wrap"><table class="horaires">
  <caption class="sr">Horaires d'entraînement, saison ${esc(HOR.saison)}</caption>
  <thead><tr><th scope="col">Jour</th><th scope="col">1ère année</th><th scope="col">2ème année et plus</th></tr></thead>
  <tbody>${HOR.jours.map(j => {
    const g = n => j.creneaux.find(c => c.groupe === n);
    const cell = c => c ? `<td><span class="h-train">${hhmm(c.debut)} – ${hhmm(c.fin)}</span><span class="h-rdv">RDV au local à ${hhmm(c.rendez_vous_local)}</span></td>` : `<td class="muted">${esc(j.note || '—')}</td>`;
    return `<tr><th scope="row">${esc(j.jour)}</th>${cell(g('1ère année'))}${cell(g('2ème année et plus'))}</tr>`;
  }).join('')}</tbody>
</table></div>
<p class="note">Les horaires indiqués sont ceux de l'entraînement (début du tir au gymnase). Rendez-vous au local de la Compagnie ${HOR.avance_rdv_minutes} minutes avant pour récupérer le matériel, puis direction le gymnase.</p>`;
}
function placeCard(p, { title }) {
  return `<div class="place card">
  <h3>${I.pin} ${title}</h3>
  <address>${p.adresse.map(esc).join('<br>')}</address>
  <a class="btn btn-ghost" href="${esc(p.itineraire)}" rel="noopener">${I.route}<span>Itinéraire<span class="sr"> vers ${esc(p.nom)} (Google Maps)</span></span></a>
</div>`;
}
// Disciplines : période [À CONFIRMER] tant que « saison_confirmee » vaut false ; précisions à valider par le bureau
function discSaison(d) {
  if (!d.saison) return '';
  if (d.saison_confirmee !== false) return `<p class="kicker">${esc(d.saison)}</p>`;
  aConfirmer(`période « ${d.saison} » (${d.court || d.nom})`);
  return '';
}
// Groupes (data/disciplines.json « groupe ») : « compagnie » = pratiquée à la Compagnie ; « participation » = tirs
// auxquels participent certains archers (cartes sous le sous-titre, jamais présentées comme pratiquées sur place)
const DISC_VISIBLES = DISC.disciplines.filter(d => d.valide !== false);
for (const d of DISC.disciplines) if (!['compagnie', 'participation'].includes(d.groupe || 'compagnie')) errors.push(`data/disciplines.json : « groupe: ${d.groupe} » (${d.code}) inconnu (compagnie ou participation)`);
const DISC_CIE = DISC_VISIBLES.filter(d => (d.groupe || 'compagnie') === 'compagnie');
const DISC_PART = DISC_VISIBLES.filter(d => d.groupe === 'participation');
const SOUS_TITRE_PART = ((DISC.groupes || {}).participation || '').trim();
function discDesc(d) {
  if (!d.description) return opt('', 'medieval');
  if (d.a_confirmer) aConfirmer(`${d.court || d.nom} : ${d.a_confirmer} (à valider par le bureau)`);
  return `<p>${esc(d.description)}</p>`;
}
// Séance (data/club.json « seance », source unique) : durée du trajet, sortie des archers, autorisation parentale
const SEANCE = CLUB.seance || {};
const DUREE_TRAJET = +SEANCE.duree_trajet_minutes > 0 ? `Le trajet dure environ ${+SEANCE.duree_trajet_minutes} minute${+SEANCE.duree_trajet_minutes > 1 ? 's' : ''} à pied.` : '';
const AGE_SORTIE = +SEANCE.age_sortie_seul > 0 ? +SEANCE.age_sortie_seul : 0;
const AUTORISATION_SORTIE = AGE_SORTIE > 0 && SEANCE.autorisation_parentale_moins_de_15_ans === true;
// Avertissement non bloquant : un changement d'âge décidé par le bureau ne doit pas casser le build
if (AGE_SORTIE && AGE_SORTIE !== 15) warnings.push(`data/club.json : seance.age_sortie_seul vaut ${AGE_SORTIE} alors que le champ « autorisation_parentale_moins_de_15_ans » parle de 15 ans : vérifier et mettre les deux en accord (le texte affiché utilise ${AGE_SORTIE} ans)`);
const SORTIE_TEXTE = AUTORISATION_SORTIE ? `Les archers de moins de ${AGE_SORTIE} ans ne peuvent repartir seuls que si leurs parents ont signé une autorisation ; sinon, ils attendent leurs parents au local. À partir de ${AGE_SORTIE} ans, les archers peuvent repartir seuls.` : '';
const DOC_AUTORISATION_SORTIE = AUTORISATION_SORTIE ? `Autorisation parentale de sortie, pour les archers de moins de ${AGE_SORTIE} ans qui repartent seuls` : '';
function seanceSteps() {
  const S = SEANCE;
  const step = (n, title, inner) => `<li class="step"><span class="step-n" aria-hidden="true">${n}</span><div><h3>${title}</h3>${inner}</div></li>`;
  return `<ol class="steps plain">
  ${step(1, `Rendez-vous au local, ${HOR.avance_rdv_minutes} minutes avant`, `<p>Les archers arrivent au local de la Compagnie, au Stade Roger Caltot, ${HOR.avance_rdv_minutes} minutes avant l'heure d'entraînement indiquée dans les horaires.</p>
    ${opt(S.acces_local, 'acces_local')}
    <p><a class="btn btn-ghost btn-sm" href="${esc(CLUB.local.itineraire)}" rel="noopener">${I.route}<span>Itinéraire vers le local</span></a></p>`)}
  ${step(2, 'Récupération du matériel', `<p>Chacun récupère son arc, ses flèches et ses protections.</p>`)}
  ${step(3, 'Trajet vers le gymnase', `${opt(S.trajet_local_gymnase, 'trajet')}
    ${opt(DUREE_TRAJET, 'duree_trajet')}
    <p><a class="btn btn-ghost btn-sm" href="${esc(CLUB.gymnase.itineraire)}" rel="noopener">${I.route}<span>Itinéraire vers le gymnase</span></a></p>`)}
  ${step(4, 'Entraînement et retour', `<p>L'entraînement se déroule au gymnase, aux horaires indiqués.</p>
    ${opt(S.retour_materiel, 'retour_materiel')}
    ${opt(SORTIE_TEXTE, 'depart_seul')}`)}
</ol>`;
}
// Place en toutes lettres : « 1re » pour une catégorie féminine (code finissant par F : U18F, S3F…), « 1er » sinon
const placeTexte = (place, categorie) => +place === 1 ? (/F$/i.test(String(categorie || '').trim()) ? '1re' : '1er') : `${place}e`;
function podiumList(r, max = 99) {
  const pods = r.podiums.slice().sort((a, b) => (+a.place || 99) - (+b.place || 99)).slice(0, max);
  return pods.map(p => {
    const n = +p.place;
    const medal = n === 1 ? 'or' : n === 2 ? 'argent' : n === 3 ? 'bronze' : '';
    const place = n ? placeTexte(n, p.categorie) : esc(p.place);
    return `<li class="pod" data-cat="${esc(p.categorie || '')}"><span class="pod-place${medal ? ' pod-' + medal : ''}">${place}</span><span class="pod-main"><strong>${esc(p.archer)}</strong>${p.titre ? ` — ${esc(p.titre)}` : ''}<span class="pod-meta">${[p.categorie, p.arme, p.distance, p.score ? p.score + ' pts' : '', p.note].filter(Boolean).map(esc).join(' · ')}</span></span></li>`;
  }).join('');
}
function resultCard(r, { compact = false, headingLevel = 3 } = {}) {
  const h = `h${headingLevel}`;
  const cats = [...new Set(r.podiums.map(p => p.categorie).filter(Boolean))];
  const meta = [r.lieu, r.organisateur ? `organisé par ${r.organisateur}` : ''].filter(Boolean).map(esc).join(' — ');
  return `<article class="result card" id="${anchor(r)}" data-discipline="${esc(r.discipline)}" data-niveau="${esc(r.niveau)}" data-cats="${esc(cats.join('|'))}">
  <p class="kicker"><time${r.dt && !r.dt.partial ? ` datetime="${r.dt.iso}"` : ''}>${fmtDate(r.dt)}</time>${r.dt && r.dt.partial ? ' ' + tbd('date') : ''}<span class="tag">${esc(discName(r.discipline) || 'Discipline à préciser')}</span><span class="tag tag-soft">${esc(NIVEAUX[r.niveau] || '')}</span></p>
  <${h}>${esc(r.titre)}</${h}>
  ${meta ? `<p class="muted small">${meta}</p>` : ''}
  ${r.podiums.length ? `<ul class="pods plain">${podiumList(r, compact ? 3 : 99)}</ul>` : ''}
  ${!compact && r.body ? `<div class="prose small">${literalTodos(markdown(r.body))}</div>` : ''}
  <p class="result-links">${r.albumPost ? `<a class="link" href="${U(r.albumPost.url)}">${(r.albumPost.photoInfos || []).length ? `${I.camera} Photos et récit` : `Récit de l'événement ${I.arrow}`}</a>` : ''}${r.lien_resultats ? ` <a class="link" href="${esc(r.lien_resultats)}" rel="noopener">${I.ext} Classement complet</a>` : ''}${compact ? ` <a class="link" href="${U(`/competitions/${r.saison}/`)}#${anchor(r)}">Détails</a>` : ''}</p>
</article>`;
}
// Photos en attente de validation, aucune publiée : message discret « Photos à venir » (jamais les photos elles-mêmes)
const photosAVenir = p => !p.photoInfos.length && p.waiting > 0;
// Carte sans photo publiée : couverture neutre (blason de la Compagnie sur fond vert), sans aucune photo de personne
const couvertureNeutre = p => `<div class="post-ph"><img src="${U('/assets/img/logo.webp')}" width="126" height="124" alt="" loading="lazy">${photosAVenir(p) ? '<span>Photos à venir</span>' : ''}</div>`;
// Galerie d'un album (actualité, ou page permanente qui le reprend avec « album: ») : miniatures, légendes,
// lien « Demander le retrait d'une photo ». « page » = page où la galerie est affichée (objet du message de retrait).
function galerieHtml(p, { page = p, titre = 'Photos', id = `photos-${p.slug}`, intro = '' } = {}) {
  const legendes = Array.isArray(p.legendes) ? p.legendes : [];
  if (!p.photoInfos.length) return photosAVenir(p) ? `<section class="gallery-wrap" aria-labelledby="${id}"><h2 id="${id}">${esc(titre)}</h2><p class="small muted">${I.camera} Photos à venir.</p></section>` : '';
  return `<section class="gallery-wrap" aria-labelledby="${id}"><h2 id="${id}">${esc(titre)}</h2>${intro}
<ul class="gallery plain">${p.photoInfos.map(({ info, ref }, i) => {
    const big = largest(info);
    const L = legendes.find(l => typeof l === 'object' && l.photo === ref) || {};
    const leg = L.texte;
    const alt = L.alt || leg || `${p.titre} — photo ${i + 1} sur ${p.photoInfos.length}`;
    // Miniature : avec JavaScript, elle s'ouvre dans la visionneuse (dans la page) ; sans JavaScript, le lien ouvre
    // la grande photo dans un nouvel onglet (jamais d'attribut download : la photo s'affiche, elle n'est pas téléchargée)
    return `<li><a href="${photoUrl(big)}" target="_blank" rel="noopener" data-lightbox="${i}" aria-haspopup="dialog"${leg ? ` data-legende="${esc(leg)}"` : ''}>${img(info, { alt, sizes: '(min-width: 1100px) 260px, (min-width: 640px) 33vw, 50vw', target: 480 })}</a>${leg ? `<p class="small muted">${esc(leg)}</p>` : ''}</li>`;
  }).join('')}</ul>
${p.credit_photo ? `<p class="small muted">${esc(p.credit_photo)}</p>` : ''}<p class="small muted">Vous figurez sur une photo de cet album ? <a href="${esc(retraitHref(page))}">Demander le retrait d'une photo</a> (retrait dans un délai maximum ${deDelaiRetrait()}).</p></section>`;
}
// Page Pratiquer : lien vers l'album d'une discipline (data/disciplines.json « album: /actualites/AAAA/nom/ »),
// affiché seulement si l'album a des photos publiées ; une adresse inconnue fait échouer le build
const albumDisc = d => {
  if (!d.album) return '';
  const a = POSTS.find(x => x.url === String(d.album).trim());
  if (!a) { errors.push(`data/disciplines.json : « album: ${d.album} » (${d.code}) ne correspond à aucun album ni actualité`); return ''; }
  return a.photoInfos.length ? `<p><a class="link" href="${U(a.url)}">${I.camera} Photos : ${esc(a.titre)} ${I.arrow}</a></p>` : '';
};
// Visionneuse (flèches, clavier, balayage, compteur : assets/js/site.js) — une seule par page
const visionneuseHtml = p => p && p.photoInfos.length ? `<dialog class="lightbox" aria-modal="true" aria-label="Visionneuse photo">
<figure class="lb-figure"><img class="lb-img" alt=""><figcaption class="lb-caption"><span class="lb-legende" hidden></span><span class="lb-count" aria-hidden="true"></span></figcaption></figure>
<p class="sr lb-annonce" aria-live="polite" aria-atomic="true"></p>
<button type="button" class="lb-close" aria-label="Fermer la visionneuse">${I.close}</button><button type="button" class="lb-prev" aria-label="Photo précédente"><span aria-hidden="true">‹</span></button><button type="button" class="lb-next" aria-label="Photo suivante"><span aria-hidden="true">›</span></button>
</dialog>` : '';
function postCard(p, { headingLevel = 3 } = {}) {
  const h = `h${headingLevel}`;
  return `<article class="post card">
  <div class="post-img">${p.cover ? img(p.cover, { alt: '', sizes: '(min-width: 1000px) 360px, (min-width: 640px) 50vw, 100vw', target: 640 }) : couvertureNeutre(p)}</div>
  <div class="post-body">
    <p class="kicker"><time${p.dt && !p.dt.partial ? ` datetime="${p.dt.iso}"` : ''}>${fmtDate(p.dt)}</time>${p.discipline && discName(p.discipline) ? `<span class="tag">${esc(discName(p.discipline))}</span>` : ''}</p>
    <${h}><a class="stretched" href="${U(p.url)}">${esc(p.titre)}</a></${h}>
    <p class="muted small">${esc(p.description || plain(p.body).slice(0, 140))}</p>
    ${p.photoInfos.length ? `<p class="small muted">${I.camera} ${p.photoInfos.length} photo${p.photoInfos.length > 1 ? 's' : ''}</p>` : ''}
  </div>
</article>`;
}
function eventItem(e) {
  const date = e.dt.partial ? `${fmtDate(e.dt)} ${tbd('date')}` : fmtDate(e.dt, { weekday: true });
  return `<li class="event">
  <div class="event-date" aria-hidden="true"><span class="event-d">${e.dt.d || '?'}</span><span class="event-m">${e.dt.m ? MOIS[e.dt.m - 1].slice(0, 4) : ''}</span><span class="event-y">${e.dt.y}</span></div>
  <div><h3>${e.lien ? `<a href="${U(e.lien)}">${esc(e.titre)}</a>` : esc(e.titre)}</h3>
  <p class="muted small">${!e.dt.partial ? `<time datetime="${e.dt.iso}">${date}</time>` : date}${e.heure ? ` · ${esc(e.heure)}` : ''}${e.lieu ? ` · ${esc(e.lieu)}` : ''}</p>
  ${e.body ? `<div class="small">${literalTodos(markdown(e.body))}</div>` : ''}</div>
</li>`;
}
// Un événement à date incomplète dans le futur reste « à venir »
const upcoming = EVENTS.filter(e => sortKey(e.dt) >= TODAY).sort((a, b) => sortKey(a.dt).localeCompare(sortKey(b.dt)));
const pastEvents = EVENTS.filter(e => sortKey(e.dt) < TODAY);
// Rendez-vous annuels (data/evenements/annuels/*.md) : prochaine date facultative
const ANNUELS = walk(path.join(DATA, 'evenements', 'annuels')).map(f => {
  const r = rel(f);
  try {
    const fm = parseFrontMatter(fs.readFileSync(f, 'utf8'), r);
    if (!fm.data.titre) errors.push(`${r} : champ obligatoire « titre » manquant`);
    // « date_2027 » : date fournie par le responsable (prioritaire) ; « masque_sans_date: true » : entrée masquée en
    // production (et sans [À COMPLÉTER] dans l'aperçu) tant qu'aucune date n'est fournie.
    const brut = String(fm.data.date_2027 || '').trim() || fm.data.prochaine_date;
    const next = brut ? parseDate(brut, r) : null;
    const masque = String(fm.data.masque_sans_date).trim() === 'true' && !next;
    if (masque) aConfirmer(`rendez-vous annuel « ${fm.data.titre} » : date à fournir (${r})`);
    // « a_demander: mairie » : la date manquante rejoint la liste des questions pour la mairie (jamais affichée)
    if (masque && String(fm.data.a_demander || '').trim()) tbd('generique', `À demander à la ${String(fm.data.a_demander).trim()} : date du ${fm.data.titre} ${String(fm.data.annee_attendue || '').trim()}`.trim());
    return masque ? null : { ...fm.data, body: fm.body, file: r, next };
  } catch (e) { errors.push(e.message); return null; }
}).filter(Boolean);
function annualItem(a) {
  const when = a.next && !a.next.partial ? `<time datetime="${a.next.iso}">${fmtDate(a.next, { weekday: true })}</time>${a.prochaine_date_note ? ` (${esc(a.prochaine_date_note)})` : ''}` : `${a.next ? fmtDate(a.next) + ' ' : ''}${tbd('date', `prochaine date — ${a.titre}`) || 'à confirmer'}`;
  return `<li class="event event-annual">
  <div class="event-date" aria-hidden="true"><span class="event-d">${a.next && a.next.d ? a.next.d : '★'}</span><span class="event-m">${a.next && a.next.m ? MOIS[a.next.m - 1].slice(0, 4) : 'annuel'}</span></div>
  <div><h3>${a.lien ? `<a href="${U(a.lien)}">${esc(a.titre)}</a>` : esc(a.titre)}</h3>
  <p class="muted small">Rendez-vous annuel · prochaine date : ${when}${a.lieu ? ` · ${esc(a.lieu)}` : ''}</p>
  ${a.organisateur ? `<p class="small">Organisé par ${esc(a.organisateur)}.</p>` : ''}
  ${a.body ? `<div class="small">${literalTodos(markdown(a.body))}</div>` : ''}</div>
</li>`;
}

function hero({ eyebrow, title, lead, actions = '', small = false }) {
  return `<section class="page-hero${small ? ' page-hero-sm' : ''}"><div class="wrap">
  ${eyebrow ? `<p class="eyebrow">${eyebrow}</p>` : ''}
  <h1>${title}</h1>
  ${lead ? `<p class="lead">${lead}</p>` : ''}
  ${actions}
</div></section>`;
}
const ctaBand = () => `<section class="cta-band"><div class="wrap cta-in">
  <div><h2>Envie d'essayer ?</h2><p>Enfant ou adulte, débutant ou non : ${essaiNote(false)}</p></div>
  <div class="actions">${essaiBtn('btn btn-cta btn-lg')}<a class="btn btn-light btn-lg" href="${U('/nous-rejoindre/')}">Nous rejoindre</a></div>
</div></section>`;

/* =====================================================================
   Pages
   ===================================================================== */
// Nettoyage de docs/, SAUF docs/assets/photos/ (photos floutées validées : source, pas résultat du build).
// Sous Windows, un fichier ouvert par l'aperçu peut résister : on réessaie, puis on continue.
// En --production, rien à vider : OUT est le dossier temporaire, neuf.
fs.mkdirSync(OUT, { recursive: true });
if (!PROD) for (const e of fs.readdirSync(OUT)) {
  // docs/assets/photos/ et docs/assets/videos/ : fichiers validés un par un (source, pas résultat du build), conservés
  const kids = e === 'assets' ? fs.readdirSync(path.join(OUT, e)).filter(k => k !== 'photos' && k !== 'videos').map(k => path.join(OUT, e, k)) : [path.join(OUT, e)];
  for (const k of kids) {
    try { fs.rmSync(k, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (err) {
      warnings.push(`docs/ n'a pas pu être entièrement vidé (${err.code}) : fermez l'aperçu (tools/serve.js) puis relancez le build pour un nettoyage complet`);
    }
  }
}

const seasons = [...new Set(RESULTS.map(r => r.saison).filter(Boolean))].sort().reverse();
const latestResults = RESULTS.filter(r => r.podiums.length && r.dt && !r.dt.partial).slice(0, 3);
const pageModules = [];
// Pages permanentes rédigées en Markdown : data/pages/<chemin>.md (ex. competitions/bal-des-debutants.md)
const STATIC = walk(path.join(DATA, 'pages')).map(f => {
  const r = rel(f);
  try {
    const fm = parseFrontMatter(fs.readFileSync(f, 'utf8'), r);
    for (const k of ['titre', 'description', 'parent']) if (!fm.data[k]) errors.push(`${r} : champ obligatoire « ${k} » manquant`);
    const slug = path.basename(f, '.md');
    // « article: true » : données structurées Article ; « date: AAAA-MM-JJ » obligatoire (date de publication affichée)
    const article = String(fm.data.article).trim() === 'true';
    const dt = fm.data.date ? parseDate(fm.data.date, r) : null;
    if (article && (!dt || dt.partial)) errors.push(`${r} : « article: true » demande une date complète « date: AAAA-MM-JJ »`);
    const maj = fm.data.mise_a_jour ? parseDate(fm.data.mise_a_jour, r) : null;
    return { ...fm.data, body: fm.body, file: r, url: `/${fm.data.parent}/${slug}/`, article, dt, maj };
  } catch (e) { errors.push(e.message); return null; }
}).filter(Boolean);

// ---------- Accueil ----------
currentPage = '/';
page({
  url: '/',
  title: `Tir à l'arc à Clichy-sous-Bois — 1ère Compagnie d'Arc${CLUB.slogan ? ` · ${CLUB.slogan}` : ''}`,
  // « club de tir à l'arc » : une seule fois, à côté de « Compagnie d'Arc » (référencement ; reprise dans og:description)
  description: `${CLUB.slogan ? CLUB.slogan + ' ' : ''}La 1ère Compagnie d'Arc, club de tir à l'arc de Clichy-sous-Bois (93), ${fondeeEn}, accueille enfants et adultes le mercredi, vendredi et samedi ; salle, extérieur, Beursault, tir médiéval. ${essaiPhrase()}.`,
  ld: [clubLD('accueil')],
  bodyClass: 'home',
  body: `<section class="hero">
  ${HERO ? `<div class="hero-media">${img(HERO, { alt: CLUB.photo_accueil_alt || '', sizes: '100vw', target: 1600, lazy: false, priority: true })}</div>` : ''}
  <div class="wrap hero-in">
    <p class="eyebrow">1ère Compagnie d'Arc · Clichy-sous-Bois</p>
    <h1>Le tir à l'arc à Clichy-sous-Bois, <span>pour les enfants comme pour les adultes</span></h1>
    ${CLUB.slogan ? `<p class="hero-slogan">${esc(CLUB.slogan)}</p>` : opt('', 'slogan').replace('<p>', '<p class="hero-slogan">')}
    <p>${essaiNote()}</p>
    <div class="actions">
      ${essaiBtn('btn btn-cta btn-lg')}
      <a class="btn btn-light btn-lg" href="${U('/nous-rejoindre/')}">Nous rejoindre</a>
    </div>
    <ul class="hero-facts plain">
      <li>${I.flag}<span>Une compagnie d'arc ${fondeeEn}</span></li>
      <li>${I.clock}<span>Mercredi, vendredi et samedi</span></li>
      <li>${I.pin}<span>Stade Roger Caltot · Gymnase Paul-Vaillant-Couturier</span></li>
    </ul>
  </div>
</section>

<section class="section"><div class="wrap">
  <div class="section-head"><p class="eyebrow">Les disciplines</p><h2>Les façons de tirer à l'arc</h2></div>
  <div class="grid grid-4">${DISC_CIE.map(d => `<div class="disc card">
    <span class="disc-icon">${I.target}</span>
    <h3>${esc(d.nom)}</h3>
    ${discSaison(d)}
    ${discDesc(d)}
  </div>`).join('')}</div>
  ${DISC_PART.length ? `<h3 class="disc-groupe">${esc(SOUS_TITRE_PART)}</h3>
  <div class="grid grid-3">${DISC_PART.map(d => `<div class="disc card">
    <span class="disc-icon">${I.target}</span>
    <h4 class="h3">${esc(d.nom)}</h4>
    ${discDesc(d)}
  </div>`).join('')}</div>` : ''}
  <p class="center"><a class="link" href="${U('/pratiquer/')}">Découvrir les disciplines ${I.arrow}</a></p>
</div></section>

<section class="section section-tint" id="seance"><div class="wrap">
  <div class="section-head"><p class="eyebrow">Première fois ?</p><h2>Comment se passe une séance</h2></div>
  ${seanceSteps()}
</div></section>

<section class="section"><div class="wrap split">
  <div>
    <p class="eyebrow">Horaires ${esc(HOR.saison)}</p>
    <h2>Quand venir tirer</h2>
    ${horairesTable()}
    <p><a class="btn btn-primary" href="${U('/nous-rejoindre/')}">Horaires, tarifs et inscription</a></p>
  </div>
  <div>
    <p class="eyebrow">Agenda</p>
    <h2>Prochains événements</h2>
    ${upcoming.length || ANNUELS.length ? `<ul class="events plain">${upcoming.slice(0, 3).map(eventItem).join('')}${ANNUELS.map(annualItem).join('')}</ul>` : `<p class="muted">Aucun événement annoncé pour le moment.</p>`}
    ${opt('', 'agenda')}
    <p><a class="link" href="${U('/actualites/agenda/')}">Tout l'agenda ${I.arrow}</a></p>
  </div>
</div></section>

${latestResults.length ? `<section class="section section-dark"><div class="wrap">
  <div class="section-head"><p class="eyebrow">Compétitions</p><h2>Derniers résultats</h2></div>
  <div class="grid grid-3">${latestResults.map(r => resultCard(r, { compact: true })).join('')}</div>
  <p class="center"><a class="btn btn-light" href="${U('/competitions/')}">Tous les résultats</a></p>
</div></section>` : ''}

<section class="section"><div class="wrap">
  <div class="section-head"><p class="eyebrow">La vie de la Compagnie</p><h2>Dernières actualités</h2></div>
  <div class="grid grid-3">${POSTS.slice(0, 3).map(p => postCard(p)).join('')}</div>
  <p class="center"><a class="link" href="${U('/actualites/')}">Toutes les actualités ${I.arrow}</a></p>
</div></section>

<section class="section section-tint"><div class="wrap">
  <div class="section-head"><p class="eyebrow">Accès</p><h2>Où nous trouver</h2></div>
  <div class="grid grid-2">${placeCard(CLUB.local, { title: 'Le local de la Compagnie' })}${placeCard(CLUB.gymnase, { title: "Le gymnase d'entraînement" })}</div>
</div></section>
${ctaBand()}`,
});

// ---------- La Compagnie (ancienne adresse /le-club/, redirigée) ----------
currentPage = '/la-compagnie/';
// Historique : actualités marquées « historique: true » (rendez-vous organisés par la Compagnie)
const HISTORIQUE = NEWS.filter(n => String(n.historique).trim() === 'true' && n.dt).sort((a, b) => sortKey(a.dt).localeCompare(sortKey(b.dt)));
// Frise de l'histoire de la Compagnie : 1852 (fondation) en premier repère, puis les repères sourcés de data/club.json
// (histoire.reperes ; « confirme: false » = aperçu seulement), puis les rendez-vous organisés par la Compagnie
// Frise (data/histoire.json : frise) : entrées datées (« annee ») triées, puis les rendez-vous organisés par la
// Compagnie, puis les entrées sans année (« periode », ex. « Aujourd'hui ») dans l'ordre du fichier.
// Emplacement photo d'époque : affichée seulement si « photo » est renseignée ET « photo_accord_personnes » vaut true.
const photoFrise = (e, ou) => {
  if (!String(e.photo || '').trim()) return '';
  if (e.photo_valide === false) { aConfirmer(`frise « ${e.id} » : photo ${e.photo} en attente de validation`); return ''; }
  if (e.photo_accord_personnes !== true) { aConfirmer(`frise « ${e.id} » : photo d'époque ${e.photo} en attente de l'accord des personnes figurant dessus`); return ''; }
  if (!String(e.photo_alt || '').trim()) { errors.push(`${ou} : « photo_alt » obligatoire avec une photo`); return ''; }
  const info = resolvePhoto(String(e.photo).trim(), 'data/histoire.json');
  return info ? `<figure class="frise-photo">${img(info, { alt: e.photo_alt, sizes: '(min-width: 1000px) 480px, 100vw', target: 480 })}${e.photo_legende ? `<figcaption class="small muted">${esc(e.photo_legende)}</figcaption>` : ''}</figure>` : '';
};
// Adresse du local, écrite d'une seule façon partout (data/club.json : local.rue = « Stade …, Parc …, Avenue … »)
const [LOCAL_NOM, ...LOCAL_RESTE] = String(CLUB.local.rue || '').split(', ');
const LOCAL_PRECISION = LOCAL_RESTE.map(x => x.replace(/^Avenue\b/, 'avenue')).join(', ');
const FRISE = (Array.isArray(HISTOIRE.frise) ? HISTOIRE.frise : []).map((e, i) => {
  const ou = `data/histoire.json : frise[${i}]${e.id ? ` (${e.id})` : ''}`;
  const aAnnee = e.annee !== undefined && e.annee !== '';
  if (aAnnee && !Number.isInteger(+e.annee)) errors.push(`${ou} : « annee » doit être un nombre`);
  if (!aAnnee && !String(e.periode || '').trim()) errors.push(`${ou} : « annee » ou « periode » obligatoire`);
  if (e.id === 'fondation' && +e.annee !== FONDATION) errors.push(`${ou} : année ${e.annee} différente de data/club.json (annee_fondation : ${FONDATION})`);
  if (!entreeHistoire(e, ou)) { aConfirmer(`histoire (à valider par le bureau) : ${e.texte}`); return null; }
  if (e.lien && !String(e.lien).startsWith('/')) errors.push(`${ou} : « lien » doit être une adresse du site (/…/)`);
  const texte = esc(String(e.texte).replace(/\{\{adresse_local\}\}/g, () => `au ${LOCAL_NOM} (${LOCAL_PRECISION})`));
  const html = `${e.lien ? `<a href="${U(e.lien)}">${texte}</a>` : texte}${mentionSource(e)}${photoFrise(e, ou)}`;
  return { annee: aAnnee ? +e.annee : null, cle: aAnnee ? String(e.annee) : e.periode, html };
}).filter(Boolean);
if (!FRISE.some(r => r.annee === FONDATION)) errors.push('data/histoire.json : entrée « fondation » validée manquante dans « frise »');
const REPERES = [
  ...FRISE.filter(r => r.annee !== null),
  ...HISTORIQUE.map(n => ({ annee: n.dt.y, cle: String(n.dt.y), html: `<a href="${U(n.url)}">${esc(fmtDate(n.dt))} : ${esc(n.titre)}</a>` })),
].sort((a, b) => a.annee - b.annee).concat(FRISE.filter(r => r.annee === null));
// Dans la presse : seulement une adresse publique validée (le PDF n'est jamais hébergé ici)
const PRESSE = (Array.isArray(HISTOIRE.presse) ? HISTOIRE.presse : []).filter((p, i) => {
  const ou = `data/histoire.json : presse[${i}]`;
  if (typeof p.valide !== 'boolean') errors.push(`${ou} : « valide » doit valoir true ou false`);
  const url = String(p.url || '').trim();
  if (url && !/^https:\/\//.test(url)) errors.push(`${ou} : « url » doit être une adresse https://`);
  if (/\.pdf$/i.test(url) && /^\/|1erecompagnie|github\.io/i.test(url)) errors.push(`${ou} : le PDF ne doit pas être hébergé sur ce site`);
  if (p.valide === true && url) return true;
  aConfirmer(`dans la presse (adresse publique à valider) : ${p.media} ${p.numero}`);
  return false;
});
// Bureau : aperçu = tous les membres (un membre non confirmé y est marqué [À CONFIRMER]) ; publié = BUREAU_PUBLIC
const ligneMembre = m => `<div class="def-row"><dt>${esc(m.titre)}</dt><dd>${esc(nomMembre(m))}${m.confirme ? '' : aConfirmer(`bureau : ${m.titre} — ${nomMembre(m)} (à confirmer par le bureau)`)}</dd></div>`;
const bureauHtml = PROD
  ? (BUREAU_PUBLIC.length >= 2 ? `<h3>Le bureau</h3><dl class="defs">${BUREAU_PUBLIC.map(ligneMembre).join('')}</dl>`
    : CAPITAINE ? `<h3>${CAPITAINE.civilite === 'Mme' ? 'La' : 'Le'} ${esc(CAPITAINE.titre.toLowerCase())}</h3><dl class="defs">${ligneMembre(CAPITAINE)}</dl>` : '')
  : `<h3>Le bureau</h3><dl class="defs">${BUREAU.map(ligneMembre).join('')}</dl>`;
// Encadrement : rien sur l'ancien site ni dans les archives -> [À COMPLÉTER] dans l'aperçu ; sous-section absente de la version publiée
// Décision du 2026-11-30 : data/club.json « encadrement » { intro, accompagnement, membres[] } ; aperçu = tous les membres,
// version publiée = seulement ceux dont « accord_personnel » vaut « oui » (aucun : phrase sans nom).
const ENC = CLUB.encadrement && typeof CLUB.encadrement === 'object' ? CLUB.encadrement : null;
const listeNoms = l => l.length > 1 ? `${l.slice(0, -1).join(', ')} et ${l[l.length - 1]}` : l.join('');
const ENCADREMENT = (() => {
  if (!ENC) return String(CLUB.encadrement || '').trim() ? markdown(String(CLUB.encadrement)) : '';
  // Décision du 2026-11-30 : sans accord « oui », prénom + initiale partout (aperçu compris) ;
  // en production, la section Encadrement entière est masquée si aucun membre n'a d'accord « oui ».
  const accord = m => String(m.accord_personnel || '').trim().toLowerCase() === 'oui';
  // Décision du responsable (2026-11-30, option C) : dans l'aperçu, section Encadrement entière masquée
  // tant que TOUS les membres n'ont pas d'accord écrit « oui ».
  if (!PROD && !(ENC.membres || []).every(accord)) return '';
  const membres = (ENC.membres || []).filter(m => !PROD || accord(m));
  if (PROD && !membres.length) return '';
  const noms = membres.map(m => esc(accord(m) ? `${m.prenom} ${m.nom}` : `${m.prenom} ${String(m.nom || '').trim().charAt(0).toUpperCase()}.`));
  const phrase = `${esc(ENC.intro)}${noms.length ? ` : ${listeNoms(noms)}` : ''}`;
  return `<p>${phrase}${phrase.endsWith('.') ? '' : '.'} ${esc(ENC.accompagnement)}</p>`;
})();
// Valeurs (data/club.json : valeurs) : un élément « valide: false » n'est jamais affiché (listé pour validation)
const VALEURS = (Array.isArray(CLUB.valeurs) ? CLUB.valeurs : []).filter(v => {
  if (v.valide === false) { aConfirmer(`valeur « ${v.titre} » (à valider par le responsable) : ${v.texte}`); return false; }
  return true;
});
// Installations détaillées (ancien site, date inconnue) : affichées seulement si « valide: true »
const INST = CLUB.installations_detail && typeof CLUB.installations_detail === 'object' ? CLUB.installations_detail : null;
const installationsDetail = INST && INST.valide === true ? `<p>${esc(INST.texte)}</p>` : (INST ? (aConfirmer(`installations (à valider par le bureau, ${INST.source}) : ${INST.texte}`), '') : '');
// Déclaration en préfecture (data/club.json : mentions_legales.declaration) : « association déclarée depuis AAAA »
// seulement avec « valide » ET « phrase_accord » (accord du responsable sur la phrase)
const DECL = (CLUB.mentions_legales || {}).declaration || null;
const declareeDepuis = DECL && DECL.valide === true && DECL.phrase_accord === true && /^\d{4}/.test(DECL.date || '') ? `, association déclarée depuis ${String(DECL.date).slice(0, 4)}` : '';
const titreEquipe = ENCADREMENT ? 'Équipe et encadrement' : "L'équipe";
page({
  url: '/la-compagnie/',
  title: 'La Compagnie',
  description: `La 1ère Compagnie d'Arc de Clichy-sous-Bois, ${fondeeEn} : histoire, valeurs, équipe, installations et plan d'accès au local du Stade Roger Caltot et au gymnase Paul-Vaillant-Couturier.`,
  crumbs: [['/la-compagnie/', 'La Compagnie']],
  ld: [clubLD('compagnie')],
  body: `${hero({ eyebrow: 'La Compagnie', title: "La 1ère Compagnie d'Arc de Clichy-sous-Bois", lead: `Une compagnie d'arc de Clichy-sous-Bois ${fondeeEn}, entre traditions de l'archerie et compétition.` })}
<div class="wrap page-grid">
  <nav class="toc" aria-label="Sur cette page"><ul class="plain"><li><a href="#histoire">Histoire</a></li><li><a href="#valeurs">Valeurs</a></li><li><a href="#equipe">${titreEquipe}</a></li><li><a href="#installations">Installations</a></li><li><a href="#acces">Plan d'accès</a></li>${PRESSE.length ? '<li><a href="#presse">Dans la presse</a></li>' : ''}<li><a href="${U('/la-compagnie/traditions/')}">Nos traditions</a></li><li><a href="${U('/pratiquer/histoire-du-tir-a-l-arc/')}">Histoire du tir à l'arc</a></li></ul></nav>
  <div class="prose">
    <section id="histoire"><h2>Notre histoire</h2>
      <p>La ${esc(NAME)} a été ${fondeeEn}, il y a ${ANCIENNETE} ans${declareeDepuis}.</p>
      ${CLUB.histoire_club ? markdown(CLUB.histoire_club) : opt('', 'histoire_club')}
      <h3>Repères</h3>
      <dl class="defs frise">${REPERES.map(r => `<div class="def-row"><dt>${esc(r.cle)}</dt><dd>${r.html}</dd></div>`).join('')}</dl>
      <p><a class="link" href="${U('/la-compagnie/traditions/')}">Découvrir nos traditions : Saint-Sébastien, Abat l'oiseau et Bouquet provincial ${I.arrow}</a></p>
      <dl class="defs">${row('Fondateur', HIST.fondateur, 'fondateur')}${row("Lieu d'origine", HIST.lieu_origine, 'lieu_origine')}${row("Le siège et le jeu d'arc", HIST.siege_et_jeu_d_arc, 'siege_jeu_arc')}${row('Licenciés', CLUB.nombre_licencies, 'nombre_licencies')}</dl>
      ${opt('', 'histoire_evenements')}
      ${String(HIST.justificatif_fondation || '').trim() ? '' : opt('', 'justificatif_fondation')}
      <p>L'histoire générale du tir à l'arc, de la préhistoire à aujourd'hui, fait l'objet d'une page à part : <a href="${U('/pratiquer/histoire-du-tir-a-l-arc/')}">Histoire du tir à l'arc</a>.</p>
    </section>
    <section id="valeurs"><h2>Nos valeurs</h2>${Array.isArray(CLUB.valeurs) && CLUB.valeurs.length ? `<ul>${VALEURS.map(v => `<li><strong>${esc(v.titre)}.</strong> ${esc(v.texte)}</li>`).join('')}</ul>` : typeof CLUB.valeurs === 'string' && CLUB.valeurs ? markdown(CLUB.valeurs) : opt('', 'valeurs')}</section>
    <section id="equipe"><h2>${titreEquipe}</h2>
      ${bureauHtml}
      ${ENCADREMENT ? `<h3>Encadrement</h3>${ENCADREMENT}` : ''}
    </section>
    <section id="installations"><h2>Nos installations</h2>
      <p>La Compagnie dispose d'un <strong>local au ${esc(LOCAL_NOM)}</strong> (${esc(LOCAL_PRECISION)}), où sont rangés les arcs, les flèches et les protections. Les entraînements ont lieu au <strong>gymnase Paul-Vaillant-Couturier</strong>, allée Maurice Audin.</p>
      ${opt(SEANCE.acces_local, 'acces_local')}
      ${installationsDetail}
    </section>
    <section id="acces"><h2>Plan d'accès</h2>
      <div class="grid grid-2">${placeCard(CLUB.local, { title: 'Le local de la Compagnie' })}${placeCard(CLUB.gymnase, { title: "Le gymnase d'entraînement" })}</div>
      <p class="small muted">Les liens d'itinéraire ouvrent Google Maps ; aucune carte n'est chargée sur ce site.</p>
    </section>
    ${PRESSE.length ? `<section id="presse"><h2>Dans la presse</h2><ul>${PRESSE.map(p => `<li><a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.titre)}<span class="sr"> (nouvel onglet)</span></a>, ${esc(p.media)} (${esc(p.numero)})</li>`).join('')}</ul></section>` : ''}
  </div>
</div>
${ctaBand()}`,
});

// ---------- Nos traditions (data/histoire.json : traditions) ----------
currentPage = '/la-compagnie/traditions/';
const TRADITIONS = (Array.isArray(HISTOIRE.traditions) ? HISTOIRE.traditions : []).map((t, i) => {
  const ou = `data/histoire.json : traditions[${i}]${t.id ? ` (${t.id})` : ''}`;
  if (!t.id || !t.titre || !Array.isArray(t.texte) || !t.texte.length) errors.push(`${ou} : « id », « titre » et « texte » (liste de paragraphes) obligatoires`);
  const albums = (Array.isArray(t.albums) ? t.albums : []).map(u => {
    const a = POSTS.find(x => x.url === String(u).trim());
    if (!a) errors.push(`${ou} : album « ${u} » introuvable (adresse /actualites/AAAA/nom/)`);
    return a;
  }).filter(Boolean);
  const details = (Array.isArray(t.details) ? t.details : []).filter((d, j) => {
    if (entreeHistoire(d, `${ou}.details[${j}]`)) return true;
    aConfirmer(`tradition « ${t.titre} » (à valider par le bureau) : ${d.texte}`);
    return false;
  });
  // Sources de la section (clés de « sources » avec url https://) : lien au bas de la section
  const sources = (Array.isArray(t.sources) ? t.sources : []).map(k => String(k).trim()).filter(k => {
    const s = SOURCES_HIST[k];
    if (!s || !s.mention || !/^https:\/\//.test(String(s.url || ''))) { errors.push(`${ou} : source de section « ${k} » inconnue ou sans url https://`); return false; }
    return true;
  });
  return { ...t, albums, details, sources };
});
// Mention en ligne, sauf si la source est déjà citée au bas de la section
const mentionTradition = (t, e) => t.sources.includes(String(e.source || '').trim()) ? '' : mentionSource(e);
const sourcesSection = t => t.sources.length ? `<p class="small muted">Source : ${t.sources.map(k => { const s = SOURCES_HIST[k]; return `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.mention.charAt(0).toUpperCase() + s.mention.slice(1))}<span class="sr"> (nouvel onglet)</span></a>`; }).join(' ; ')}.</p>` : '';
tbd('regle_empereur'); tbd('mot_vainqueuse'); // questions au bureau, jamais affichées
const traditionsDesc = "Saint-Sébastien, Abat l'oiseau et Bouquet provincial : les fêtes traditionnelles de l'archerie que fait vivre la 1ère Compagnie d'Arc de Clichy-sous-Bois, expliquées simplement.";
page({
  url: '/la-compagnie/traditions/',
  title: 'Nos traditions',
  description: traditionsDesc,
  crumbs: [['/la-compagnie/', 'La Compagnie'], ['/la-compagnie/traditions/', 'Nos traditions']],
  ld: [{
    '@context': 'https://schema.org', '@type': 'WebPage', name: 'Nos traditions', description: traditionsDesc, inLanguage: 'fr', url: SITE + '/la-compagnie/traditions/',
    isPartOf: { '@type': 'WebSite', url: SITE + '/' }, publisher: { '@id': SITE + '/#club', '@type': 'SportsClub', name: NAME },
    mainEntity: { '@type': 'ItemList', itemListElement: TRADITIONS.map((t, i) => ({ '@type': 'ListItem', position: i + 1, name: t.titre, url: `${SITE}/la-compagnie/traditions/#${t.id}` })) },
  }],
  body: `${hero({ eyebrow: 'La Compagnie', title: 'Nos traditions', lead: `La ${esc(NAME)} est une compagnie d'arc ${fondeeEn}. Au fil de l'année, elle fait vivre les fêtes traditionnelles de l'archerie française. Voici, en quelques mots, à quoi elles ressemblent.`, actions: `<div class="actions"><a class="btn btn-cta btn-lg" href="${U('/nous-rejoindre/')}">Venir nous rencontrer</a></div>` })}
<div class="wrap page-grid">
  <nav class="toc" aria-label="Sur cette page"><ul class="plain">${TRADITIONS.map(t => `<li><a href="#${esc(t.id)}">${esc(t.titre)}</a></li>`).join('')}<li><a href="${U('/la-compagnie/#histoire')}">Notre histoire</a></li></ul></nav>
  <div class="prose">
    ${TRADITIONS.map(t => `<section id="${esc(t.id)}"><h2>${esc(t.titre)}</h2>
      ${t.texte.map(p => `<p>${esc(p)}</p>`).join('')}
      ${Array.isArray(t.etapes) && t.etapes.length ? `<ol>${t.etapes.map(e => `<li>${esc(e)}</li>`).join('')}</ol>${t.etapes_source && mentionTradition(t, { source: t.etapes_source }) ? `<p>${mentionTradition(t, { source: t.etapes_source }).trim()}</p>` : ''}` : ''}
      ${t.details.map(d => `<p>${esc(d.texte)}${mentionTradition(t, d)}</p>`).join('')}
      ${t.albums.length ? `<p><strong>En photos :</strong> ${t.albums.map(a => `<a href="${U(a.url)}">${esc(a.titre)}</a>`).join(', ')}.</p>` : ''}
      ${sourcesSection(t)}
    </section>`).join('\n    ')}
    <p><a class="btn btn-cta" href="${U('/nous-rejoindre/')}">Venir nous rencontrer</a></p>
  </div>
</div>
${ctaBand()}`,
});

// ---------- Pratiquer ----------
currentPage = '/pratiquer/';
page({
  url: '/pratiquer/',
  title: "Pratiquer le tir à l'arc",
  description: "Tir en salle, tir à l'arc extérieur (TAE), Beursault et tir médiéval : les disciplines pratiquées à la Compagnie d'Arc de Clichy-sous-Bois, pour enfants et adultes.",
  crumbs: [['/pratiquer/', 'Pratiquer']],
  body: `${hero({ eyebrow: 'Pratiquer', title: 'Les disciplines de la Compagnie', lead: "Du gymnase en hiver au pas de tir en plein air, en passant par le jeu d'arc traditionnel." })}
<section class="section"><div class="wrap">
  <div class="grid grid-2">${DISC_CIE.map(d => `<article class="disc card" id="${d.code}">
    <span class="disc-icon">${I.target}</span>
    <h2>${esc(d.nom)}</h2>
    ${discSaison(d)}
    ${discDesc(d)}
    ${RESULTS.some(r => r.discipline === d.code) ? `<p><a class="link" href="${U(`/competitions/${seasons[0]}/`)}?discipline=${d.code}">Nos résultats ${I.arrow}</a></p>` : ''}
    ${albumDisc(d)}
  </article>`).join('')}</div>
  ${DISC_PART.length ? `<h2 class="disc-groupe">${esc(SOUS_TITRE_PART)}</h2>
  <div class="grid grid-3">${DISC_PART.map(d => `<article class="disc card" id="${d.code}">
    <span class="disc-icon">${I.target}</span>
    <h3 class="h2">${esc(d.nom)}</h3>
    ${discDesc(d)}
    ${RESULTS.some(r => r.discipline === d.code) ? `<p><a class="link" href="${U(`/competitions/${seasons[0]}/`)}?discipline=${d.code}">Nos résultats ${I.arrow}</a></p>` : ''}
  </article>`).join('')}</div>` : ''}
  <p class="center"><a class="btn btn-ghost" href="${U('/pratiquer/histoire-du-tir-a-l-arc/')}">Histoire du tir à l'arc</a></p>
</div></section>
<section class="section section-tint"><div class="wrap">
  <div class="section-head"><h2>Pour qui ?</h2></div>
  <div class="grid grid-2">
    <div class="audience card"><h3><a class="stretched" href="${U('/pratiquer/enfants/')}">Enfants et jeunes</a></h3><p>Des créneaux dédiés à la 1ère année, puis des groupes de 2ème année et plus.</p><span class="link" aria-hidden="true">En savoir plus ${I.arrow}</span></div>
    <div class="audience card"><h3><a class="stretched" href="${U('/pratiquer/adultes/')}">Adultes</a></h3><p>En loisir ou en compétition, débutant ou confirmé.</p><span class="link" aria-hidden="true">En savoir plus ${I.arrow}</span></div>
  </div>
</div></section>
${ctaBand()}`,
});

function audiencePage({ url, title, desc, intro, extra }) {
  currentPage = url;
  const IN = CLUB.inscription;
  page({
    url, title, description: desc,
    crumbs: [['/pratiquer/', 'Pratiquer'], [url, title]],
    body: `${hero({ eyebrow: 'Pratiquer', title, lead: intro })}
<div class="wrap page-grid">
  <div class="prose">
    ${extra()}
    <h2>Les entraînements</h2>
    ${horairesTable()}
    <h2>Le matériel</h2>
    <p>Avant chaque séance, les archers récupèrent au local de la Compagnie leur arc, leurs flèches et leurs protections.</p>
    <dl class="defs">${row('Prêt du matériel', IN.pret_materiel, 'pret_materiel')}${row('Tenue', IN.tenue, 'tenue')}</dl>
    <h2>Comment se passe une séance</h2>
    ${seanceSteps()}
  </div>
  <aside class="aside card">
    <h2>Essayer</h2>
    <p>${essaiNote()}</p>
    ${essaiBtn()}
    <a class="btn btn-ghost" href="${U('/nous-rejoindre/')}">Tarifs et inscription</a>
  </aside>
</div>
${ctaBand()}`,
  });
}
audiencePage({
  url: '/pratiquer/enfants/', title: 'Enfants et jeunes',
  desc: "Tir à l'arc pour les enfants à Clichy-sous-Bois : créneaux 1ère année le mercredi et le samedi, groupes 2ème année et plus, Bal des débutants et compétitions jeunes.",
  intro: "Concentration, patience, confiance en soi : le tir à l'arc se découvre dès le plus jeune âge.",
  extra: () => `<h2>À partir de quel âge ?</h2>
    <dl class="defs">${row('Âge minimum', CLUB.inscription.age_minimum, 'age_minimum')}</dl>
    <h2>Après l'entraînement</h2>
    ${opt(SEANCE.retour_materiel, 'retour_materiel')}
    ${opt(SORTIE_TEXTE, 'depart_seul')}
    <h2>Loisir et compétition</h2>
    <p>Les archers de 1ère et de 2ème année de la Compagnie participent au <a href="${U('/competitions/bal-des-debutants/')}">Bal des débutants</a> de Seine-Saint-Denis. Les jeunes peuvent ensuite s'engager dans les championnats départementaux, régionaux et nationaux de leur catégorie.</p>
    <p><a class="link" href="${U('/competitions/')}">Voir les résultats ${I.arrow}</a></p>`,
});
audiencePage({
  url: '/pratiquer/adultes/', title: 'Adultes',
  desc: "Tir à l'arc pour adultes à Clichy-sous-Bois : loisir ou compétition, arc classique, arc à poulies et arc nu, tir en salle, extérieur et Beursault.",
  intro: 'Se détendre, se dépasser ou viser un podium : chacun avance à son rythme.',
  extra: () => `<h2>Loisir ou compétition</h2>
    <p>On peut tirer pour le plaisir, ou s'engager en compétition : concours, championnats départementaux, régionaux et nationaux, en arc classique, arc à poulies ou arc nu.</p>
    <p>La Compagnie participe aussi aux grands rendez-vous traditionnels de l'archerie : tirs du Roy, Abat l'oiseau, Saint-Sébastien et Bouquet provincial.</p>
    <p><a class="link" href="${U('/competitions/')}">Voir les résultats ${I.arrow}</a></p>`,
});

// ---------- Nous rejoindre ----------
currentPage = '/nous-rejoindre/';
const INS = CLUB.inscription;
// Ligne de définition dont la valeur est déjà du HTML
const rowHtml = (label, html) => html ? `<div class="def-row"><dt>${label}</dt><dd>${html}</dd></div>` : '';
// Paragraphe / élément incertain : affiché avec [À CONFIRMER] dans l'aperçu, absent de la version publiée
function blocIncertain(html, label, tag = 'p') { aConfirmer(label); return ''; }
const lcFirst = s => s ? s.charAt(0).toLowerCase() + s.slice(1) : s;
const ucFirst = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;

/* ---------- Tarifs : data/tarifs.json (source unique). Les montants sont recopiés tels qu'imprimés : le site
   n'affiche jamais un montant recalculé ; le build contrôle seulement les additions et signale un écart. ---------- */
const eur = n => n == null ? '' : `${Number.isInteger(n) ? n : n.toFixed(2).replace('.', ',')} €`;   // espace insécable avant €
for (const c of TARIFS.categories) {
  const L = c.licence || {}, eq = (x, y) => Math.abs(x - y) < 0.001;
  if (!eq(L.ffta + L.region_idf + L.departement, L.total)) warnings.push(`data/tarifs.json : catégorie ${c.code} : FFTA + Région + Département ≠ total licence — vérifier la feuille`);
  if (!eq(L.total + c.part_compagnie + c.droit_entree, c.prix_premiere_inscription)) warnings.push(`data/tarifs.json : catégorie ${c.code} : licence + part Compagnie + droit d'entrée ≠ prix 1ère inscription — vérifier la feuille`);
  if (!eq(c.prix_premiere_inscription + (c.kit_initiation || 0), c.total_premiere_annee)) warnings.push(`data/tarifs.json : catégorie ${c.code} : prix 1ère inscription + kit ≠ total 1ère année — vérifier la feuille`);
}
const TARIF_CATS = TARIFS.categories.filter(c => c.confirmee !== false);
const deuxiemeConfirmee = (TARIFS.deuxieme_annee || {}).confirme === true;
function tarifCarte(c) {
  const enAttente = c.confirmee === false;   // ex. Découverte : aperçu seulement, avec la mention « à confirmer »
  const L = c.licence;
  const deux = c.total_deuxieme_annee == null ? ''
    : deuxiemeConfirmee ? `Renouvellement ${eur(c.renouvellement_licence)} ; total 2ème année ${eur(c.total_deuxieme_annee)}`
    : (aConfirmer(`catégorie ${c.code}, 2ème année : renouvellement ${eur(c.renouvellement_licence)}, total ${eur(c.total_deuxieme_annee)} (dont ${eur(TARIFS.arc_competition.prix)} de mise à disposition d'un arc de compétition : prêt obligatoire ou facultatif ?)`), '');
  const qui = c.naissance ? `${ucFirst(c.naissance)}${c.precision ? ` (${c.precision})` : ''}` : ucFirst(c.condition || '');
  const card = `<article class="card">
      <h3>${esc(c.libelle)} <span class="muted small">(${esc(c.code)})</span>${enAttente ? aConfirmer(c.a_confirmer) : ''}</h3>
      <p class="small muted">${esc(qui)}${!enAttente && c.a_confirmer ? aConfirmer(`catégorie ${c.code} : ${c.a_confirmer}`) : ''}</p>
      <p><strong>Total 1ère année : ${eur(c.total_premiere_annee)}</strong></p>
      <dl class="defs">
        <div class="def-row"><dt>Licence FFTA</dt><dd>${eur(L.total)} (FFTA ${eur(L.ffta)}, Région Île-de-France ${eur(L.region_idf)}, Département ${eur(L.departement)})</dd></div>
        <div class="def-row"><dt>Part Compagnie</dt><dd>${eur(c.part_compagnie)}</dd></div>
        <div class="def-row"><dt>Droit d'entrée</dt><dd>${eur(c.droit_entree)}</dd></div>
        <div class="def-row"><dt>Prix 1ère inscription</dt><dd>${eur(c.prix_premiere_inscription)}</dd></div>
        <div class="def-row"><dt>Kit initiation</dt><dd>${c.kit_initiation != null ? eur(c.kit_initiation) : esc(c.kit_note || '—')}</dd></div>
        ${deux ? `<div class="def-row"><dt>2ème année</dt><dd>${deux}</dd></div>` : ''}
      </dl>
    </article>`;
  return enAttente ? '' : card;   // catégorie non confirmée (ex. Découverte) : masquée partout
}
// Aide au choix : les dates de naissance telles qu'imprimées, regroupées par libellé, sans interprétation
const groupesNaissance = [];
for (const c of TARIF_CATS) {
  const nom = c.code === 'J' || c.code === 'P' ? c.libelle : 'Adulte';
  const g = groupesNaissance.find(x => x.nom === nom && x.naissance === c.naissance);
  if (g) g.codes.push(c.code); else groupesNaissance.push({ nom, naissance: c.naissance, codes: [c.code] });
}
const compris = TARIFS.compris.map(x => x.confirme === false
  ? blocIncertain(esc(x.texte), x.question || `${lcFirst(x.texte)} : compris dans l'inscription ?`, 'li')
  : `<li>${esc(x.texte)}</li>`).join('');
const comprisTexte = TARIFS.compris.filter(x => x.confirme !== false).map(x => lcFirst(x.texte)).join(' ; ');
const RF = TARIFS.reduction_famille || {};
const reductionHtml = RF.montant ? `${esc(ucFirst(RF.libelle))}${RF.confirme === false ? aConfirmer(`réduction famille : ${RF.question}`) : ''}` : '';
const tarifsSection = `<section id="tarifs"><h2>Tarifs, saison ${esc(TARIFS.saison)}</h2>
      ${TARIFS.prochaine_saison && TARIFS.prochaine_saison.confirme === false ? blocIncertain(esc(TARIFS.prochaine_saison.texte), 'tarifs de la saison 2027-2028 communiqués à la rentrée') : TARIFS.prochaine_saison ? `<p>${esc(TARIFS.prochaine_saison.texte)}</p>` : ''}
      <h3>Quelle catégorie ?</h3>
      <ul>${groupesNaissance.map(g => `<li>${esc(g.nom)} (${g.codes.join(', ')}) : ${esc(g.naissance)}</li>`).join('')}</ul>
      <div class="grid">${TARIFS.categories.map(tarifCarte).join('')}</div>
      ${deuxiemeConfirmee ? '' : `<p>Renouvellement et inscription en cours d'année : <a href="${U('/contact/')}">nous contacter</a>.</p>`}
      <h3>Ce qui est compris</h3>
      <ul>${compris}</ul>
      <h3>Autres tarifs</h3>
      <dl class="defs">
        ${rowHtml('Kit initiation', `${eur(TARIFS.kit_initiation.prix)} (${esc(TARIFS.kit_initiation.contenu)} ; ${esc(TARIFS.kit_initiation.quand)})`)}
        ${deuxiemeConfirmee ? rowHtml(esc(TARIFS.arc_competition.libelle), eur(TARIFS.arc_competition.prix)) : ''}
        ${rowHtml('Réduction famille', reductionHtml)}
      </dl>
    </section>`;

// ---------- Séances d'essai ----------
const [S1, S2] = SEANCES;
const deuxSamedis = S1 && S2 && S1.confirmee && S2.confirmee && (Date.parse(S2.date) - Date.parse(S1.date)) / 864e5 === 7 ? `Deux ${JOURS_ESSAI[jourIso(S1.date).j]}s consécutifs` : '';
const essaiContexte = !ESSAI.contexte ? '' : ESSAI.contexte_confirme === false
  ? blocIncertain(esc(ESSAI.contexte), '« début de chaque année » = rentrée de septembre (journées des associations)')
  : `<p>${esc(ESSAI.contexte)}</p>`;
const essaiSection = `<section id="essai" class="card highlight"><h2>${esc(essaiPhrase().replace(essaiQuand, essaiMois))}</h2>
      <p>${esc(essaiPhrase())}, pour que les nouveaux archers vérifient qu'ils aiment le tir à l'arc.${ESSAI_OUVERT ? '' : ' En dehors de cette période, écrivez-nous pour être prévenu de la prochaine session.'}</p>
      ${essaiContexte}
      <dl class="defs">
        ${rowHtml('Prochaine session', essaiDates({ detail: true }))}
        ${S1 ? rowHtml('Horaires', `${deuxSamedis ? `${esc(deuxSamedis)}, d` : 'D'}e ${h9(S1.debut)} à ${h9(S1.fin)} (début du tir au gymnase)`) : ''}
        ${rowHtml('Rendez-vous', `au local de la Compagnie (Stade Roger Caltot) à ${h9(ESSAI.rendez_vous_local)}`)}
        ${rowHtml('Places', ESSAI.places_limitees === false ? 'pas de limite de places' : '')}
        ${row('Inscription préalable', ESSAI.inscription_prealable, 'essai_inscription')}
        ${rowHtml("Après l'essai", esc(INS.apres_essai))}
      </dl>
      <p>${essaiBtn('btn btn-cta', U(ESSAI_CONTACT))}</p>
    </section>`;

// Documents d'inscription : autorisation parentale de sortie (data/club.json « seance ») + reste de la liste à compléter.
// Le modèle de la feuille reste [À COMPLÉTER] ; les feuilles signées ne sont jamais publiées.
const docsItems = [INS.documents, DOC_AUTORISATION_SORTIE].map(d => String(d || '').trim()).filter(Boolean);
const docsHtml = () => {
  const todosDocs = [INS.documents ? '' : tbd('documents'), DOC_AUTORISATION_SORTIE && !String(INS.modele_autorisation_sortie || '').trim() ? tbd('modele_autorisation_sortie') : ''].filter(Boolean);
  const items = [...docsItems.map(esc), ...todosDocs];
  return items.length ? `<ul>${items.map(i => `<li>${i}</li>`).join('')}</ul>` : '';
};
// Données structurées : seulement une liste complète (sinon l'autorisation de sortie paraîtrait être le seul document)
const docsTexte = String(INS.documents || '').trim() ? `${docsItems.join(' ; ')}.` : '';
// ---------- Questions fréquentes : { q, text (texte simple repris dans les données structurées ; vide = absent), html (vide = non affichée) }
const faq = (q, text, html) => ({ q, text: text || '', html: html === undefined ? (text ? `<p>${esc(text)}</p>` : '') : html });
const quandTexte = `En ${essaiQuand}. ${essaiSession(false)} (début du tir au gymnase), avec ${essaiRdv()}. L'offre est saisonnière, pas permanente.`;
const coutTexte = `Saison ${TARIFS.saison}, total de la 1ère année (licence FFTA, part Compagnie, droit d'entrée et kit initiation) : ${TARIF_CATS.map(c => `${lcFirst(c.libelle)} ${eur(c.total_premiere_annee)}`).join(' ; ')}. Le détail figure dans la section Tarifs.`;
const FAQ = [
  faq('Quand puis-je essayer ?', quandTexte, `<p>En ${esc(essaiQuand)}. ${essaiSession(true, true)} (début du tir au gymnase), avec ${essaiRdv()}. L'offre est saisonnière, pas permanente.</p>`),
  ESSAI.inscription_prealable
    ? faq("Faut-il s'inscrire pour l'essai ?", `${ESSAI.inscription_prealable}${ESSAI.places_limitees === false ? " Il n'y a pas de limite de places." : ''}`)
    : faq("Faut-il s'inscrire pour l'essai ?", '', PROD ? '' : `${ESSAI.places_limitees === false ? "<p>Il n'y a pas de limite de places.</p>" : ''}${opt('', 'essai_inscription')}`),
  faq("Comment m'inscrire après l'essai ?", INS.apres_essai, `<p>${esc(INS.apres_essai)}</p>${docsItems.length ? `<p>Documents à apporter :</p>${docsHtml()}` : opt('', 'documents')}`),
  faq('À partir de quel âge ?', INS.age_minimum ? `À partir de ${INS.age_minimum}.` : '', INS.age_minimum ? undefined : opt('', 'age_minimum')),
  faq('Quelle tenue ?', [INS.tenue, INS.pret_materiel].filter(Boolean).join(' '), INS.tenue ? `<p>${esc([INS.tenue, INS.pret_materiel].filter(Boolean).join(' '))}</p>` : opt('', 'tenue')),
  faq('Puis-je rejoindre la Compagnie en cours d\'année ?', INS.rejoindre_en_cours_annee ? `Oui : ${lcFirst(INS.rejoindre_en_cours_annee)}` : '', INS.rejoindre_en_cours_annee ? undefined : opt('', 'essai_en_cours_annee')),
  faq('Combien ça coûte ?', coutTexte, `<p>${esc(coutTexte).replace('la section Tarifs', `la section <a href="#tarifs">Tarifs</a>`)}</p>${TARIFS.prochaine_saison && TARIFS.prochaine_saison.confirme === false ? blocIncertain(esc(TARIFS.prochaine_saison.texte), 'tarifs de la saison 2027-2028 communiqués à la rentrée') : ''}`),
  faq('Y a-t-il une réduction famille ?', RF.montant ? `Oui : ${RF.libelle}.` : '', RF.montant ? `<p>Oui : ${reductionHtml.replace(/^./, ch => ch.toLowerCase())}.</p>` : ''),
  faq("Que comprend l'inscription ?", `${ucFirst(comprisTexte)}.`, `<ul>${compris}</ul>`),
  faq('Où ont lieu les entraînements ?', "Les archers se retrouvent d'abord au local de la Compagnie (Stade Roger Caltot, Parc de la Mairie, avenue de Sévigné) pour récupérer le matériel, puis rejoignent à pied le gymnase Paul-Vaillant-Couturier, allée Maurice Audin, à Clichy-sous-Bois."),
  faq('Faut-il acheter son matériel ?', `${INS.pret_materiel} La 1ère année, le kit initiation (${TARIFS.kit_initiation.contenu}) fait partie du total de la 1ère année.`),
  faq('Quels documents fournir ?', docsTexte, docsItems.length ? docsHtml() : opt('', 'documents')),
];
page({
  url: '/nous-rejoindre/',
  title: 'Nous rejoindre',
  description: `Rejoindre la Compagnie d'Arc de Clichy-sous-Bois : horaires d'entraînement, tarifs ${TARIFS.saison}, inscription, ${essaiPhrase(false).replace(essaiQuand, essaiMois)} et questions fréquentes.`,
  crumbs: [['/nous-rejoindre/', 'Nous rejoindre']],
  ld: [{ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: FAQ.filter(f => f.text).map(({ q, text }) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text } })) }, ...essaiEvents()],
  body: `${hero({ eyebrow: 'Nous rejoindre', title: 'Rejoindre la Compagnie', lead: `Une compagnie d'arc ${fondeeEn}, ouverte aux enfants comme aux adultes. Horaires, tarifs, inscription : tout ce qu'il faut savoir pour commencer.`, actions: `<p>${essaiNote()}</p><div class="actions">${essaiBtn('btn btn-cta btn-lg', ESSAI_OUVERT ? '#essai' : '')}<a class="btn btn-light btn-lg" href="#inscription">S'inscrire</a></div>` })}
<div class="wrap page-grid">
  <nav class="toc" aria-label="Sur cette page"><ul class="plain"><li><a href="#horaires">Horaires</a></li><li><a href="#seance">Comment se passe une séance</a></li><li><a href="#tarifs">Tarifs</a></li><li><a href="#inscription">Inscription et documents</a></li><li><a href="#essai">Essais de ${esc(essaiMois)}</a></li><li><a href="#faq">Questions fréquentes</a></li></ul></nav>
  <div class="prose">
    <section id="horaires"><h2>Horaires d'entraînement ${esc(HOR.saison)}</h2>${horairesTable()}</section>
    <section id="seance"><h2>Comment se passe une séance</h2>${seanceSteps()}</section>
    ${tarifsSection}
    <section id="inscription"><h2>Inscription et documents</h2>
      <p>${esc(INS.apres_essai)}</p>
      <dl class="defs">${row("Rejoindre en cours d'année", INS.rejoindre_en_cours_annee, 'essai_en_cours_annee')}${row("Période d'inscription", INS.periode, 'periode')}${docsItems.length ? rowHtml('Documents à apporter', docsHtml()) : row('Documents à apporter', INS.documents, 'documents')}${row('Dates de la saison', INS.dates_saison, 'dates_saison')}${row("Autorisation de droit à l'image (parents)", INS.autorisation_droit_image, 'droit_image')}</dl>
      <p>Pour toute question : ${mailA()}.</p>
    </section>
    ${essaiSection}
    <section id="faq"><h2>Questions fréquentes</h2>
      ${FAQ.map(({ q, html }) => html ? `<details class="faq"><summary>${esc(q)}</summary><div>${html}</div></details>` : '').join('')}
    </section>
  </div>
</div>
${ctaBand()}`,
});

// ---------- Compétitions ----------
currentPage = '/competitions/';
page({
  url: '/competitions/',
  title: 'Compétitions et résultats',
  description: "Résultats des archers de la Compagnie d'Arc de Clichy-sous-Bois par saison : tir en salle, TAE, Beursault. Palmarès, Bal des débutants et Prix généraux.",
  crumbs: [['/competitions/', 'Compétitions']],
  body: `${hero({ eyebrow: 'Compétitions', title: 'Résultats et palmarès', lead: 'Championnats départementaux, régionaux, nationaux et concours : les performances de nos archers, saison par saison.' })}
<section class="section"><div class="wrap">
  <h2>Par saison</h2>
  <ul class="season-list plain">${seasons.map(s => {
    const rs = RESULTS.filter(r => r.saison === s);
    const pods = rs.reduce((n, r) => n + r.podiums.filter(p => +p.place >= 1 && +p.place <= 3).length, 0);
    return `<li><a class="season card" href="${U(`/competitions/${s}/`)}"><span class="season-name">Saison ${s}</span><span class="muted small">${rs.length} compétition${rs.length > 1 ? 's' : ''} · ${pods} podium${pods > 1 ? 's' : ''}</span>${I.arrow}</a></li>`;
  }).join('')}</ul>
  <div class="grid grid-3 mt">
    <div class="audience card"><h3>${I.medal} <a class="stretched" href="${U('/competitions/palmares/')}">Palmarès et records</a></h3><p>Les titres et podiums des archers de la Compagnie.</p></div>
    ${STATIC.filter(s => s.parent === 'competitions').map(s => `<div class="audience card"><h3>${I.target} <a class="stretched" href="${U(s.url)}">${esc(s.titre)}</a></h3><p>${esc(s.resume || s.description)}</p></div>`).join('')}
    <div class="audience card" id="prix-generaux"><h3>Prix généraux ${esc(CLUB.prix_generaux.saison)}</h3><p>Le classement des Prix généraux de la Famille de Noisy-le-Sec.</p><p><a class="link" href="${esc(CLUB.prix_generaux.url)}" rel="noopener">${I.ext} Consulter les Prix généraux</a></p></div>
  </div>
</div></section>
${ctaBand()}`,
});

for (const s of seasons) {
  const url = `/competitions/${s}/`;
  currentPage = url;
  const rs = RESULTS.filter(r => r.saison === s);
  const discs = [...new Set(rs.map(r => r.discipline))];
  const nivs = Object.keys(NIVEAUX).filter(n => rs.some(r => r.niveau === n));
  const cats = [...new Set(rs.flatMap(r => r.podiums.map(p => p.categorie)).filter(Boolean))].sort();
  const sel = (id, label, opts) => `<div class="field"><label for="${id}">${label}</label><select id="${id}" data-filter="${id.replace('f-', '')}"><option value="">Toutes</option>${opts.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select></div>`;
  page({
    url,
    title: `Résultats de la saison ${s}`,
    description: `Résultats ${s} des archers de la Compagnie d'Arc de Clichy-sous-Bois : ${rs.length} compétitions, à filtrer par discipline, catégorie et type de compétition.`,
    crumbs: [['/competitions/', 'Compétitions'], [url, `Saison ${s}`]],
    body: `${hero({ eyebrow: 'Compétitions', title: `Saison ${s}`, lead: `${rs.length} compétition${rs.length > 1 ? 's' : ''} avec des archers de la Compagnie.`, small: true })}
<section class="section"><div class="wrap">
  <form class="filters card" aria-label="Filtrer les résultats" data-filters hidden>
    ${sel('f-discipline', 'Discipline', discs.map(d => [d, discName(d) || 'À préciser']))}
    ${sel('f-categorie', 'Catégorie', cats.map(c => [c, c]))}
    ${sel('f-niveau', 'Compétition', nivs.map(n => [n, NIVEAUX[n]]))}
    <button type="reset" class="btn btn-ghost">Réinitialiser</button>
  </form>
  <p class="muted small" aria-live="polite" data-count></p>
  <div class="results">${rs.map(r => resultCard(r, { headingLevel: 2 })).join('')}</div>
  <p class="muted" data-empty hidden>Aucun résultat ne correspond à ces filtres.</p>
  <nav class="pager" aria-label="Autres saisons">${seasons.filter(x => x !== s).map(x => `<a class="btn btn-ghost" href="${U(`/competitions/${x}/`)}">Saison ${x}</a>`).join('')}</nav>
  <p class="small muted">Les jeunes archers (catégories U11 à U18), et tout archer dont l'âge n'est pas établi par une feuille de résultats officielle, sont cités par leur prénom, accompagné dans la plupart des cas de l'initiale de leur nom.</p>
  ${lienRectif(`Résultats de la saison ${s}`, url)}
</div></section>`,
  });
}

currentPage = '/competitions/palmares/';
const podiumsAll = RESULTS.flatMap(r => r.podiums.filter(p => +p.place >= 1 && +p.place <= 3).map(p => ({ ...p, r })));
page({
  url: '/competitions/palmares/',
  title: 'Palmarès et records',
  description: "Palmarès des archers de la Compagnie d'Arc de Clichy-sous-Bois : titres de champion, podiums nationaux, régionaux et départementaux.",
  crumbs: [['/competitions/', 'Compétitions'], ['/competitions/palmares/', 'Palmarès']],
  body: `${hero({ eyebrow: 'Compétitions', title: 'Palmarès et records', lead: 'Les podiums de nos archers, du département au championnat de France.', small: true })}
<section class="section"><div class="wrap prose-wide">
  ${CLUB.titres_et_records || !PROD ? `<h2>Records et titres historiques</h2>${CLUB.titres_et_records ? markdown(CLUB.titres_et_records) : opt('', 'titres_et_records')}` : ''}
  ${['national', 'regional', 'departemental', 'concours'].filter(l => podiumsAll.some(p => p.r.niveau === l)).map(l => `<h2>Podiums — ${esc(NIVEAUX[l])}</h2>
  <div class="table-wrap"><table class="palmares"><thead><tr><th scope="col">Saison</th><th scope="col">Compétition</th><th scope="col">Archer</th><th scope="col">Catégorie</th><th scope="col">Résultat</th></tr></thead><tbody>
  ${podiumsAll.filter(p => p.r.niveau === l).map(p => `<tr><td>${p.r.saison}</td><td><a href="${U(`/competitions/${p.r.saison}/`)}#${anchor(p.r)}">${esc(p.r.titre)}</a></td><td>${esc(p.archer)}</td><td>${esc(p.categorie || '—')}</td><td>${esc(p.titre || placeTexte(p.place, p.categorie))}</td></tr>`).join('')}
  </tbody></table></div>`).join('')}
  ${lienRectif('Palmarès et records', '/competitions/palmares/')}
</div></section>`,
});

/* =====================================================================
   Histoire du tir à l'arc (data/histoire-generale.json, source unique) et crédits des images
   (data/credits-images.json). Page affichée si « valide: true », ou dans l'aperçu si « relecture: true » (avec la
   bannière de relecture) ; sinon, en production, l'ancienne page data/pages/pratiquer/histoire-du-tir-a-l-arc.md.
   Images : hébergées dans le site (src/assets/img/histoire/), jamais de lien vers un fichier tiers, légende et crédit
   visibles sous chaque image. Contrôle des licences : tools/verifier-images.py (circuit C).
   ===================================================================== */
const HG_URL = '/pratiquer/histoire-du-tir-a-l-arc/';
const lireOpt = f => { const p = path.join(DATA, f); if (!fs.existsSync(p)) return null; try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { errors.push(`data/${f} illisible : ${e.message}`); return null; } };
const HG = lireOpt('histoire-generale.json');
const CREDITS = (lireOpt('credits-images.json') || {}).images || [];
const CREDIT = Object.fromEntries(CREDITS.map(c => [c.id, c]));
const HG_RELECTURE = !!HG && HG.valide !== true && HG.relecture === true && !PROD;
const HG_AFFICHEE = !!HG && (HG.valide === true || HG_RELECTURE);
for (const c of CREDITS) {
  const f = path.join(SRC, String(c.fichier || ''));
  if (!c.fichier || !fs.existsSync(f)) errors.push(`data/credits-images.json : ${c.id} : fichier « ${c.fichier} » introuvable dans src/`);
  for (const k of ['alt', 'legende', 'auteur', 'licence_nom', 'source']) if (!String(c[k] || '').trim()) errors.push(`data/credits-images.json : ${c.id} : « ${k} » manquant`);
}
const figureHist = id => {
  const c = CREDIT[id];
  if (!c) { errors.push(`data/histoire-generale.json : image « ${id} » absente de data/credits-images.json`); return ''; }
  let t = { w: 0, h: 0 };
  try { t = imageSize(path.join(SRC, c.fichier)); } catch (e) { errors.push(e.message); }
  const lic = c.licence_url ? `<a href="${esc(c.licence_url)}" rel="license noopener">${esc(c.licence_nom)}</a>` : esc(c.licence_nom);
  const adapt = /^cc-by/.test(c.licence) ? ` ${esc(c.modifications)}` : '';
  return `<figure class="hist-fig">
  <img src="${U('/' + c.fichier)}" alt="${esc(c.alt)}" width="${t.w}" height="${t.h}" loading="lazy" decoding="async">
  <figcaption>${esc(c.legende)}<span class="hist-credit">Crédit : ${esc(c.auteur)}, ${lic}, <a href="${esc(c.source)}" rel="noopener">source</a>.${adapt}</span></figcaption>
</figure>`;
};
// Schémas originaux (dessinés ici : aucun fichier SVG dans le dépôt) ; « valide: false » = jamais affiché
const SCHEMA_OK = id => ((HG && HG.schemas) || []).some(s => s.id === id && s.valide === true);
const coupe = (s, n) => { const out = []; let l = ''; for (const m of String(s).split(' ')) { if ((l + ' ' + m).trim().length > n && l) { out.push(l); l = m; } else l = (l + ' ' + m).trim(); } if (l) out.push(l); return out; };
function friseSvg(frise) {
  const L = 34, lignes = frise.map(f => coupe(f.libelle, L)), hs = lignes.map(l => 30 + l.length * 19);
  const H = hs.reduce((a, b) => a + b, 0) + 20;
  let y = 20;
  const items = frise.map((f, i) => {
    const y0 = y; y += hs[i];
    return `<a href="#${esc(f.ancre)}"><circle cx="20" cy="${y0 + 8}" r="7" fill="#b5462e"/><text x="42" y="${y0 + 14}" font-weight="700" fill="#1d4634">${esc(f.date)}</text>${lignes[i].map((l, j) => `<text x="42" y="${y0 + 34 + j * 19}" fill="#222">${esc(l)}</text>`).join('')}</a>`;
  }).join('');
  return `<svg class="schema schema-frise" viewBox="0 0 360 ${H}" width="360" height="${H}" role="img" aria-labelledby="frise-t frise-d" font-family="system-ui, sans-serif" font-size="15">
<title id="frise-t">Frise chronologique du tir à l'arc</title>
<desc id="frise-d">${esc(frise.map(f => `${f.date} : ${f.libelle}`).join(' ; '))}.</desc>
<rect width="360" height="${H}" fill="#fbf8f1"/><path d="M20 20 L 20 ${H - 20}" stroke="#7a4b24" stroke-width="4"/>${items}</svg>`;
}
const partiesArcSvg = () => `<svg class="schema schema-arc" viewBox="0 0 520 600" width="520" height="600" role="img" aria-labelledby="arc-t arc-d" font-family="system-ui, sans-serif" font-size="19">
<title id="arc-t">Parties d'un arc classique</title>
<desc id="arc-d">Schéma d'un arc classique vu de profil : branche supérieure, poignée, fenêtre et repose-flèche, branche inférieure, extrémités, corde et point d'encochage.</desc>
<rect width="520" height="600" fill="#fbf8f1"/>
<path d="M150 40 C 205 70, 230 150, 225 250 L 225 350 C 230 450, 205 530, 150 560" fill="none" stroke="#7a4b24" stroke-width="10" stroke-linecap="round"/>
<rect x="214" y="250" width="26" height="100" rx="8" fill="#3d2a1a"/><path d="M150 40 L 150 560" stroke="#333" stroke-width="2"/>
<rect x="144" y="292" width="12" height="8" fill="#c0392b"/><path d="M226 300 l 16 0" stroke="#555" stroke-width="4"/>
<circle cx="150" cy="40" r="6" fill="#7a4b24"/><circle cx="150" cy="560" r="6" fill="#7a4b24"/>
<g fill="#222">
<text x="262" y="122">Branche supérieure</text><path d="M257 116 L 222 140" stroke="#888"/>
<text x="275" y="345">Poignée</text><path d="M270 340 L 241 330" stroke="#888"/>
<text x="268" y="282">Fenêtre et</text><text x="268" y="304">repose-flèche</text><path d="M264 290 L 244 299" stroke="#888"/>
<text x="262" y="482">Branche inférieure</text><path d="M257 476 L 222 455" stroke="#888"/>
<text x="168" y="30">Extrémité</text>
<text x="20" y="190">Corde</text><path d="M80 186 L 148 200" stroke="#888"/>
<text x="10" y="380">Point</text><text x="10" y="402">d'encochage</text><path d="M60 365 L 144 300" stroke="#888"/>
</g>
<text x="20" y="588" font-size="13" fill="#555">Schéma original, Compagnie d'Arc de Clichy-sous-Bois. Proportions non contractuelles.</text>
</svg>`;
if (HG_AFFICHEE) {
  currentPage = HG_URL;
  const SRCS = HG.sources || {};
  const secs = (HG.sections || []).filter(s => s.valide !== false);
  const bloc = s => {
    const cles = [...new Set(s.paragraphes.flatMap(p => p.sources || []))];
    for (const k of cles) if (!SRCS[k]) errors.push(`data/histoire-generale.json : section ${s.id} : source « ${k} » inconnue`);
    const paras = s.paragraphes.filter(p => p.valide !== false).map(p => `${p.texte ? `<p>${esc(p.texte)}</p>` : ''}${p.image ? figureHist(p.image) : ''}`).join('\n');
    const schema = s.id === 'sport' && SCHEMA_OK('parties-de-l-arc') ? `<figure class="hist-fig hist-schema">${partiesArcSvg()}<figcaption>Les parties d'un arc classique, celui des Jeux olympiques. Schéma original de la Compagnie.</figcaption></figure>` : '';
    const sources = cles.filter(k => SRCS[k]).map(k => `<li><a href="${esc(SRCS[k].url)}" rel="noopener">${esc(SRCS[k].titre)}</a></li>`).join('');
    return `<section id="${esc(s.id)}"><h2>${esc(s.titre)}</h2>
${paras}
${schema}
${sources ? `<details class="hist-sources"><summary>Sources de cette partie</summary><ul>${sources}</ul></details>` : ''}
</section>`;
  };
  const C = HG.conclusion || {};
  const frise = SCHEMA_OK('frise-chronologique') && (HG.frise || []).length ? `<figure class="hist-fig hist-schema">${friseSvg(HG.frise)}<figcaption>Les grandes dates de cette page. Chaque date renvoie à sa partie.</figcaption></figure>` : '';
  page({
    url: HG_URL, title: HG.titre, description: HG.description,
    crumbs: [['/pratiquer/', 'Pratiquer'], [HG_URL, HG.titre]],
    body: `${HG_RELECTURE ? `<div class="relecture-banner" role="note"><div class="wrap">${esc(HG.banniere).replace(esc(CONTACT_EMAIL), `<a href="mailto:${esc(CONTACT_EMAIL)}?subject=${encodeURIComponent("Relecture : histoire du tir à l'arc")}">${esc(CONTACT_EMAIL)}</a>`)}</div></div>\n` : ''}${hero({ eyebrow: 'Pratiquer', title: esc(HG.titre), lead: esc(HG.chapo) })}
<div class="wrap page-grid">
  <nav class="toc" aria-label="Sur cette page"><ul class="plain">${secs.map(s => `<li><a href="#${esc(s.id)}">${esc(s.titre)}</a></li>`).join('')}<li><a href="#${esc(C.id || 'la-compagnie')}">${esc(C.titre || 'La Compagnie')}</a></li></ul></nav>
  <div class="prose hist">
${frise}
${secs.map(bloc).join('\n')}
<section id="${esc(C.id || 'la-compagnie')}"><h2>${esc(C.titre || '')}</h2>
<p>${esc(C.texte || '')} <a href="${U((C.lien || {}).url || '/la-compagnie/')}">${esc((C.lien || {}).texte || 'La Compagnie')}</a></p>
<p><a class="btn btn-cta btn-lg" href="${U((C.bouton || {}).url || '/nous-rejoindre/')}">${esc((C.bouton || {}).texte || 'Venir nous rencontrer')}</a></p>
</section>
<p class="small muted">Images : <a href="${U('/credits-images/')}">crédits et licences</a>. Rédigé le <time datetime="${esc(HG.date_redaction)}">${fmtDate(parseDate(HG.date_redaction, 'data/histoire-generale.json'))}</time>.</p>
  </div>
</div>`,
  });
}
// Crédits des images : publiée dès qu'une image sous licence est dans le site (copie de src/assets/)
if (CREDITS.length) {
  currentPage = '/credits-images/';
  page({
    url: '/credits-images/', title: 'Crédits des images',
    description: "Auteurs, licences et sources des images historiques publiées sur le site de la Compagnie d'Arc de Clichy-sous-Bois.",
    crumbs: [['/credits-images/', 'Crédits des images']],
    body: `${hero({ eyebrow: 'Informations', title: 'Crédits des images', lead: "Les images historiques du site sont dans le domaine public ou sous licence libre. Elles sont hébergées sur ce site, avec leur auteur, leur licence et leur source.", small: true })}
<div class="wrap prose prose-wide">
  <ul class="plain credits-list">${CREDITS.map(c => `<li class="card credit-item"><img src="${U('/' + c.fichier)}" alt="${esc(c.alt)}" width="160" height="${(() => { try { const t = imageSize(path.join(SRC, c.fichier)); return Math.round(160 * t.h / t.w); } catch (e) { return 120; } })()}" loading="lazy" decoding="async">
  <div><h2 class="h3">${esc(c.titre)}</h2>
  <dl class="defs"><div class="def-row"><dt>Auteur</dt><dd>${esc(c.auteur)}</dd></div><div class="def-row"><dt>Licence</dt><dd>${c.licence_url ? `<a href="${esc(c.licence_url)}" rel="license noopener">${esc(c.licence_nom)}</a>` : esc(c.licence_nom)}</dd></div><div class="def-row"><dt>Source</dt><dd><a href="${esc(c.source)}" rel="noopener">Wikimedia Commons</a> (consultée le <time datetime="${esc(c.recupere_le)}">${fmtDate(parseDate(c.recupere_le, 'data/credits-images.json'))}</time>)</dd></div><div class="def-row"><dt>Modifications</dt><dd>${esc(c.modifications)}</dd></div></dl></div></li>`).join('\n')}</ul>
  <p class="small muted">Les schémas de la page Histoire du tir à l'arc sont des dessins originaux de la Compagnie.</p>
</div>`,
  });
}

// ---------- Pages permanentes (data/pages) ----------
for (const s of STATIC) {
  if (s.url === HG_URL && HG_AFFICHEE) continue;   // remplacée par la page tirée de data/histoire-generale.json
  currentPage = s.url;
  const parentName = (NAV.find(([h]) => h === `/${s.parent}/`) || [, s.parent])[1];
  const cover = s.photo ? grandFormat(s.photo, s.file, 'photo de page') : null;
  const okDate = s.dt && !s.dt.partial;
  const articleLD = s.article && okDate ? [{ '@context': 'https://schema.org', '@type': 'Article', headline: s.titre, description: s.description, inLanguage: 'fr',
    datePublished: s.dt.iso, dateModified: (s.maj && !s.maj.partial ? s.maj : s.dt).iso, mainEntityOfPage: SITE + s.url,
    author: { '@id': SITE + '/#club', '@type': 'SportsClub', name: NAME }, publisher: { '@id': SITE + '/#club', '@type': 'SportsClub', name: NAME, logo: SITE + '/assets/img/logo.png' },
    ...(cover ? { image: SITE + '/assets/photos/' + largest(cover).rel } : {}) }] : [];
  // {{disciplines}} : disciplines de la Compagnie, lues dans data/disciplines.json (jamais recopiées à la main)
  const nomsDisc = DISC_CIE.map(d => (/^tir\b/i.test(d.nom) ? 'le ' : '') + d.nom.charAt(0).toLowerCase() + d.nom.slice(1));
  const listeDisc = nomsDisc.length > 1 ? `${nomsDisc.slice(0, -1).join(', ')} et ${nomsDisc[nomsDisc.length - 1]}` : nomsDisc.join('');
  // « album: /actualites/AAAA/nom/ » : la page reprend la galerie de cet album (mêmes photos validées, même visionneuse)
  const album = s.album ? POSTS.find(x => x.url === String(s.album).trim()) : null;
  if (s.album && !album) errors.push(`${s.file} : « album: ${s.album} » ne correspond à aucun album (adresse /actualites/AAAA/nom/)`);
  const galerie = album ? galerieHtml(album, { page: s, titre: `Photos : ${album.titre}`, id: `photos-${album.slug}`,
    intro: `<p class="small muted"><a class="link" href="${U(album.url)}">Lire l'actualité « ${esc(album.titre)} » ${I.arrow}</a></p>` }) : '';
  const corps = s.body.replace(/\{\{essai_session\}\}/g, () => `${essaiSession(false)}, ${essaiRdv()}`).replace(/\{\{disciplines\}\}/g, () => listeDisc).replace(/\{\{annee_fondation\}\}/g, () => String(FONDATION));
  page({
    url: s.url, title: s.titre, description: s.description, image: cover, ld: articleLD,
    crumbs: [[`/${s.parent}/`, parentName], [s.url, s.titre]],
    body: `${hero({ eyebrow: esc(parentName), title: esc(s.titre), lead: s.chapo ? esc(s.chapo) : '', actions: `<p>${essaiNote()}</p><div class="actions">${essaiBtn('btn btn-cta btn-lg')}<a class="btn btn-light btn-lg" href="${U('/nous-rejoindre/')}">Nous rejoindre</a></div>` })}
<div class="wrap page-grid">
  <div class="prose">${literalTodos(markdown(corps))}${s.article && okDate ? `<p class="small muted">Publié le <time datetime="${s.dt.iso}">${fmtDate(s.dt)}</time>${s.maj && !s.maj.partial && s.maj.iso !== s.dt.iso ? `, mis à jour le <time datetime="${s.maj.iso}">${fmtDate(s.maj)}</time>` : ''}.</p>` : ''}</div>
  <aside class="aside card">
    <h2>${esc(s.encart_titre || 'Envie de commencer ?')}</h2>
    <p>${esc(s.encart_texte || "Venez découvrir le tir à l'arc avec la Compagnie.")}</p>
    <p>${essaiNote()}</p>
    ${essaiBtn()}
    <a class="btn btn-ghost" href="${U('/nous-rejoindre/')}">Nous rejoindre</a>
  </aside>
</div>
${galerie ? `<div class="wrap">${galerie}</div>` : ''}
${ctaBand()}
${visionneuseHtml(album)}`,
  });
}

// ---------- Actualités ----------
// Source extérieure d'une actualité : simple lien (nouvel onglet, rel="noopener"), sans intégration ni contenu tiers.
// Le texte visible est seulement « source_texte » (ex. « d'après une publication sur Facebook ») : aucun nom de compte.
const sourceLien = p => {
  if (!p.source_url) return '';
  if (!/^https:\/\//.test(p.source_url)) { errors.push(`${p.file} : source_url doit être une adresse https://`); return ''; }
  const texte = String(p.source_texte || "d'après la publication d'origine").trim();
  return `<p class="small muted"><a href="${esc(p.source_url)}" target="_blank" rel="noopener">${esc(ucFirst(texte))}<span class="sr"> (s'ouvre dans un nouvel onglet)</span></a></p>`;
};
const years = [...new Set(POSTS.map(p => p.year))].sort().reverse();
const yearNav = cur => `<nav class="years" aria-label="Actualités par année"><ul class="plain inline">${years.map(y => `<li><a class="chip" href="${U(`/actualites/${y}/`)}"${y === cur ? ' aria-current="page"' : ''}>${y}</a></li>`).join('')}<li><a class="chip" href="${U('/actualites/agenda/')}"${cur === 'agenda' ? ' aria-current="page"' : ''}>Agenda</a></li></ul></nav>`;
currentPage = '/actualites/';
page({
  url: '/actualites/',
  title: 'Actualités et albums',
  description: "Actualités, récits de compétitions et albums photo de la Compagnie d'Arc de Clichy-sous-Bois, classés par année.",
  crumbs: [['/actualites/', 'Actualités']],
  body: `${hero({ eyebrow: 'Actualités', title: 'La vie de la Compagnie', lead: 'Récits de compétitions, traditions et albums photo.' })}
<section class="section"><div class="wrap">
  ${yearNav()}
  <div class="grid grid-3">${POSTS.slice(0, 9).map(p => postCard(p, { headingLevel: 2 })).join('')}</div>
  <p class="center"><a class="link" href="${U(`/actualites/${years[0]}/`)}">Toutes les actualités ${years[0]} ${I.arrow}</a></p>
</div></section>`,
});
for (const y of years) {
  const url = `/actualites/${y}/`;
  currentPage = url;
  const ps = POSTS.filter(p => p.year === y);
  page({
    url,
    title: `Actualités ${y}`,
    description: `Actualités et albums photo ${y} de la Compagnie d'Arc de Clichy-sous-Bois : ${ps.length} articles.`,
    crumbs: [['/actualites/', 'Actualités'], [url, String(y)]],
    body: `${hero({ eyebrow: 'Actualités', title: `Actualités ${y}`, small: true })}
<section class="section"><div class="wrap">${yearNav(y)}<div class="grid grid-3">${ps.map(p => postCard(p, { headingLevel: 2 })).join('')}</div></div></section>`,
  });
  for (const p of ps) {
    currentPage = p.url;
    const gallery = galerieHtml(p);
    const ld = { '@context': 'https://schema.org', '@type': 'Article', headline: p.titre, author: { '@id': SITE + '/#club' }, publisher: { '@id': SITE + '/#club' } };
    if (p.dt && !p.dt.partial) ld.datePublished = p.dt.iso;
    if (p.cover) ld.image = SITE + '/assets/photos/' + largest(p.cover).rel;
    page({
      url: p.url,
      title: p.titre,
      description: p.description || plain(p.body).slice(0, 155),
      image: p.cover,
      crumbs: [['/actualites/', 'Actualités'], [`/actualites/${p.year}/`, String(p.year)], [p.url, p.titre]],
      ld: [ld, ...(p.evenement && p.dt && !p.dt.partial ? [{ '@context': 'https://schema.org', '@type': 'Event', name: p.titre, startDate: p.dt.iso, eventStatus: 'https://schema.org/EventScheduled', eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
        location: { '@type': 'Place', name: p.lieu_nom || p.ville, address: { '@type': 'PostalAddress', ...(p.lieu_adresse ? { streetAddress: p.lieu_adresse } : {}), addressLocality: p.ville, ...(p.departement ? { addressRegion: p.departement } : {}), addressCountry: 'FR' } },
        ...(p.organisateur ? { organizer: { '@type': 'Organization', name: p.organisateur } } : {}), ...(p.cover ? { image: SITE + '/assets/photos/' + largest(p.cover).rel } : {}) }] : [])],
      body: `<article class="article">
<header class="article-head wrap">
  <p class="kicker"><time${p.dt && !p.dt.partial ? ` datetime="${p.dt.iso}"` : ''}>${fmtDate(p.dt, { weekday: !!(p.dt && p.dt.d) })}</time>${p.dt && p.dt.partial ? ' ' + tbd('date') : ''}${p.discipline && discName(p.discipline) ? `<span class="tag">${esc(discName(p.discipline))}</span>` : ''}</p>
  <h1>${esc(p.titre)}</h1>
</header>
${p.cover ? `<div class="article-cover wrap">${img(p.cover, { alt: '', sizes: '(min-width: 1100px) 1040px, 100vw', target: 1600, lazy: false })}</div>` : ''}
<div class="wrap article-body">
  <div class="prose">${literalTodos(markdown(p.body))}${p.voir_aussi ? `<p><a class="link" href="${U(p.voir_aussi)}">En savoir plus ${I.arrow}</a></p>` : ''}${sourceLien(p)}</div>
  ${(p.results || []).length ? `<aside class="aside card"><h2>Résultats</h2>${p.results.map(r => `<p><a class="link" href="${U(`/competitions/${r.saison}/`)}#${anchor(r)}">${esc(r.titre)} ${I.arrow}</a></p>`).join('')}</aside>` : ''}
</div>
${p.videoInfos.length ? `<div class="wrap">${videoHtml(p)}</div>` : ''}
<div class="wrap">${gallery}</div>
</article>
${visionneuseHtml(p)}`,
    });
  }
}

// Agenda
currentPage = '/actualites/agenda/';
page({
  url: '/actualites/agenda/',
  title: 'Agenda',
  description: "Agenda de la Compagnie d'Arc de Clichy-sous-Bois : forums, Bal des débutants, compétitions et grands rendez-vous de l'archerie.",
  crumbs: [['/actualites/', 'Actualités'], ['/actualites/agenda/', 'Agenda']],
  ld: upcoming.filter(e => !e.dt.partial).map(e => ({ '@context': 'https://schema.org', '@type': 'Event', name: e.titre, startDate: e.dt.iso, eventStatus: 'https://schema.org/EventScheduled', eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode', location: { '@type': 'Place', name: e.lieu || e.titre, address: { '@type': 'PostalAddress', addressLocality: e.lieu || '', addressCountry: 'FR' } }, organizer: e.organisateur ? { '@type': 'Organization', name: e.organisateur } : { '@id': SITE + '/#club' } })),
  body: `${hero({ eyebrow: 'Actualités', title: 'Agenda', lead: 'Les prochains rendez-vous de la Compagnie.', small: true })}
<section class="section"><div class="wrap prose-wide">
  ${yearNav('agenda')}
  <h2>À venir</h2>
  ${upcoming.length ? `<ul class="events plain">${upcoming.map(eventItem).join('')}</ul>` : '<p class="muted">Aucun événement daté pour le moment.</p>'}
  ${opt('', 'agenda')}
  ${ANNUELS.length ? `<h2>Rendez-vous annuels</h2><ul class="events plain">${ANNUELS.map(annualItem).join('')}</ul>` : ''}
  ${pastEvents.length ? `<h2>Passés</h2><ul class="events events-past plain">${pastEvents.map(eventItem).join('')}</ul>` : ''}
</div></section>`,
});

// ---------- Contact ----------
currentPage = '/contact/';
// Formulaire de contact (Web3Forms) : la clé, publique par conception (alias de l'adresse de la Compagnie), est dans
// data/club.json « web3forms_cle ». Fonctionne SANS JavaScript (envoi classique, puis /contact/merci/) ; avec JavaScript,
// messages d'erreur accessibles et, si l'envoi échoue, message d'erreur + adresse e-mail + bouton « Envoyer un e-mail ».
// Aucun captcha, aucun script tiers : seul un champ piège « botcheck » (masqué) filtre les robots.
if ('web3forms_access_key' in CLUB) errors.push('data/club.json : « web3forms_access_key » est remplacé par « web3forms_cle »');
const KEY = String(CLUB.web3forms_cle || '').trim();
if (KEY && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(KEY)) errors.push('data/club.json : « web3forms_cle » invalide (forme attendue : xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx)');
const SUJETS_CONTACT = ['Essai de septembre', 'Inscription', 'Tarifs', 'Autre'];
const champErr = (id, texte) => `<p class="field-err" id="${id}-err" hidden>${texte}</p>`;
const mailBtn = sujet => CONTACT_EMAIL ? `<a class="btn btn-ghost" href="${mailHref(sujet)}" data-sujet>${I.mail} Envoyer un e-mail</a>` : '';
const form = KEY && CONTACT_EMAIL ? `<form class="form card" id="contact-form" action="https://api.web3forms.com/submit" method="post" data-merci="${U('/contact/merci/')}">
  <h2>Écrire à la Compagnie</h2>
  <p class="small muted">Tous les champs sont obligatoires. Pour un enfant, merci que ce soit un parent qui écrive.</p>
  <input type="hidden" name="access_key" value="${esc(KEY)}">
  <input type="hidden" name="subject" value="Message depuis le site de la Compagnie">
  <input type="hidden" name="from_name" value="Site de la Compagnie">
  <input type="hidden" name="redirect" value="${SITE}/contact/merci/">
  <input type="checkbox" name="botcheck" class="botcheck" tabindex="-1" autocomplete="off" style="display:none">
  <div class="field"><label for="c-nom">Nom</label><input id="c-nom" name="name" autocomplete="name" maxlength="120" required aria-describedby="c-nom-err">${champErr('c-nom', 'Indiquez votre nom.')}</div>
  <div class="field"><label for="c-mail">E-mail</label><input id="c-mail" type="email" name="email" autocomplete="email" maxlength="200" required aria-describedby="c-mail-err">${champErr('c-mail', 'Indiquez une adresse e-mail complète et valide (avec un « @ »).')}</div>
  <div class="field"><label for="c-sujet">Sujet</label><select id="c-sujet" name="sujet" required aria-describedby="c-sujet-err"><option value="">Choisir un sujet</option>${SUJETS_CONTACT.map(x => `<option value="${esc(x)}">${esc(x)}</option>`).join('')}</select>${champErr('c-sujet', 'Choisissez un sujet.')}</div>
  <div class="field"><label for="c-msg">Message</label><textarea id="c-msg" name="message" rows="6" maxlength="5000" required aria-describedby="c-msg-err"></textarea>${champErr('c-msg', 'Écrivez votre message.')}</div>
  <button class="btn btn-cta" type="submit">Envoyer</button>
  <div class="form-echec" role="alert" hidden><p><strong>Le message n'a pas pu être envoyé.</strong> Vérifiez votre connexion et réessayez, ou écrivez-nous directement à ${mailA()}.</p><p>${mailBtn('Message depuis le site')}</p></div>
  <p class="small muted">Les informations saisies sont utilisées uniquement pour répondre à votre demande. Elles sont transmises par un prestataire de formulaire (Web3Forms) à la Compagnie. Pour en savoir plus ou demander la suppression, consultez la <a href="${U('/confidentialite/#formulaire-de-contact')}">politique de confidentialité</a> ou écrivez à ${mailA()}.</p>
  ${phrasesDelais().length ? `<p class="small muted">${phrasesDelais().map(esc).join(' ')}</p>` : ''}
  <p class="small muted">Un problème avec le formulaire ? Écrivez à ${mailA()}.</p>
</form>` : `<div class="card"><h2>Écrire à la Compagnie</h2><p>Le plus simple : un e-mail à ${mailA()}.</p>${CONTACT_EMAIL ? `<p><a class="btn btn-cta" href="${mailHref("Demande d'information")}" data-sujet>${I.mail} Envoyer un e-mail</a></p>` : ''}${opt('', 'web3forms').replace('<p>', '<p class="small">')}</div>`;
page({
  url: '/contact/',
  title: 'Contact',
  description: "Contacter la Compagnie d'Arc de Clichy-sous-Bois : e-mail, adresse du local au Stade Roger Caltot et du gymnase Paul-Vaillant-Couturier, itinéraires.",
  crumbs: [['/contact/', 'Contact']],
  body: `${hero({ eyebrow: 'Contact', title: 'Nous contacter', lead: "Une question sur les entraînements, l'inscription ou les essais de septembre ? Écrivez-nous.", small: true })}
<section class="section"><div class="wrap split">
  <div>${form}</div>
  <div class="stack">
    ${placeCard(CLUB.local, { title: 'Le local de la Compagnie' })}
    ${placeCard(CLUB.gymnase, { title: "Le gymnase d'entraînement" })}
  </div>
</div></section>`,
});

// Page de remerciement (redirection de Web3Forms après envoi) : hors plan du site et des moteurs de recherche
currentPage = '/contact/merci/';
page({
  url: '/contact/merci/', noindex: true,
  title: 'Message envoyé',
  description: "Votre message a bien été envoyé à la Compagnie d'Arc de Clichy-sous-Bois.",
  crumbs: [['/contact/', 'Contact'], ['/contact/merci/', 'Message envoyé']],
  body: `${hero({ eyebrow: 'Contact', title: 'Merci, votre message a bien été envoyé', lead: 'La Compagnie vous répondra par e-mail, à l\'adresse que vous avez indiquée.', small: true })}
<section class="section"><div class="wrap prose">
  <p>Pensez à vérifier votre dossier de courrier indésirable si vous ne voyez pas notre réponse.</p>
  <p>Si vous n'avez pas de réponse, écrivez-nous directement à ${mailA()}.</p>
  <p><a class="btn btn-cta" href="${U('/')}">Retour à l'accueil</a> <a class="btn btn-ghost" href="${U('/nous-rejoindre/')}">Nous rejoindre</a></p>
</div></section>`,
});

// ---------- Mentions légales ----------
currentPage = '/mentions-legales/';
const ML = CLUB.mentions_legales;
// Propositions en attente de validation (« valide: false ») : rien d'affiché, aucun marqueur ; la production reste
// bloquée tant que le champ définitif (siege_social_adresse_publiable, responsable_publication) est vide.
const proposition = (o, texte, label) => { if (!o) return ''; if (o.valide === true) return texte; aConfirmer(label); return ''; };
const SIEGE_P = ML.siege_social_propose, RESP_P = ML.responsable_publication_propose;
const siegeAff = String(ML.siege_social_adresse_publiable || '').trim() || proposition(SIEGE_P, SIEGE_P && `${SIEGE_P.libelle}, ${SIEGE_P.adresse}`, `siège social proposé : ${SIEGE_P && SIEGE_P.libelle}, ${SIEGE_P && SIEGE_P.adresse} (validation du responsable)`);
const respAff = String(ML.responsable_publication || '').trim() || proposition(RESP_P, RESP_P && `${RESP_P.nom}, ${RESP_P.fonction}`, `responsable de la publication proposé : ${RESP_P && RESP_P.nom}, ${RESP_P && RESP_P.fonction} (à confirmer par lui et par le bureau)`);
const denomAff = String(ML.denomination_statuts || '').trim() ? `${ML.denomination_statuts}${ML.nom_usage_accord === true ? `, connue sous le nom de ${NAME}` : ''}` : '';
const declAff = proposition(DECL, DECL && `préfecture de ${DECL.prefecture}, n° ${DECL.numero}, le ${fmtDate(parseDate(DECL.date, 'data/club.json'))} (Journal officiel du ${fmtDate(parseDate(DECL.journal_officiel, 'data/club.json'))})`, `déclaration : préfecture de ${DECL && DECL.prefecture}, n° ${DECL && DECL.numero}, ${DECL && DECL.date}, JO du ${DECL && DECL.journal_officiel} (validation du responsable)`);
page({
  url: '/mentions-legales/',
  title: 'Mentions légales',
  description: "Mentions légales du site de la 1ère Compagnie d'Arc de Clichy-sous-Bois.",
  crumbs: [['/mentions-legales/', 'Mentions légales']],
  body: `${hero({ title: 'Mentions légales', small: true })}
<section class="section"><div class="wrap prose">
  <h2>Éditeur du site</h2>
  <dl class="defs">
    <div class="def-row"><dt>Association</dt><dd>${esc(NAME)}</dd></div>
    <div class="def-row"><dt>Adresse de la Compagnie</dt><dd>${CLUB.local.adresse.map(esc).join(', ')}</dd></div>
    <div class="def-row"><dt>Contact</dt><dd>${mailA()}</dd></div>
    ${row('Dénomination (statuts)', denomAff, 'denomination_statuts')}${row('Siège social', siegeAff, 'siege')}${declAff ? row('Déclaration', declAff, 'declaration') : ''}${row('Représentant légal', ML.representant_legal_statuts, 'representant_legal')}${row('Affiliation', ML.affiliation, 'affiliation')}${row("Numéro d'affiliation FFTA", ML.affiliation_numero, 'affiliation_ffta')}${row('SIREN', ML.siren, 'siren')}${row('SIRET', ML.siret, 'siret')}${row('Numéro RNA', ML.rna, 'rna')}${row("Agrément FFTA", ML.agrement_ffta, 'agrement_ffta')}
    ${row('Responsable de la publication', respAff, 'responsable_publication')}
  </dl>
  ${phrasesDelais().length ? `<h2>Délais de réponse et de conservation</h2><ul>${phrasesDelais().map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
  <h2>Hébergement</h2>
  <dl class="defs">${row('Hébergeur', ML.hebergeur, 'hebergeur')}${row("Adresse de l'hébergeur", ML.hebergeur_adresse, 'hebergeur_adresse')}</dl>
  <h2>Propriété intellectuelle</h2>
  <p>Les textes, photos et logos de ce site appartiennent à la ${esc(NAME)} ou à leurs auteurs. Toute reproduction nécessite une autorisation préalable.</p>
  <h2 id="droit-a-l-image">Droit à l'image</h2>
  <p>Les jeunes archers sont cités uniquement par leur prénom, accompagné dans la plupart des cas de l'initiale de leur nom, jamais par leur nom complet.</p>
  <p>${droitImageTexte()} Pour faire rectifier ou retirer un nom cité dans les résultats, voir la section <a href="${U('/confidentialite/#resultats-sportifs')}">Résultats sportifs</a> de la politique de confidentialité.</p>
</div></section>`,
});

// ---------- Confidentialité ----------
currentPage = '/confidentialite/';
page({
  url: '/confidentialite/',
  title: 'Politique de confidentialité',
  description: "Politique de confidentialité du site de la Compagnie d'Arc de Clichy-sous-Bois : pas de cookies, pas de mesure d'audience, données de contact.",
  crumbs: [['/confidentialite/', 'Confidentialité']],
  body: `${hero({ title: 'Politique de confidentialité', small: true })}
<section class="section"><div class="wrap prose">
  <h2>En bref</h2>
  <ul><li>Ce site ne dépose <strong>aucun cookie</strong> et n'utilise <strong>aucun outil de mesure d'audience</strong> ni publicité.</li><li>Il ne charge aucun contenu tiers : pas de carte intégrée, aucune vidéo YouTube, Facebook ou d'une autre plateforme, pas de police externe.${VIDEOS_PUBLIEES ? ' Les vidéos éventuelles sont hébergées sur ce site.' : ''}</li><li>Les liens « Itinéraire » ouvrent Google Maps : la politique de Google s'applique alors sur son site.</li></ul>
  <h2>Responsable du traitement</h2>
  <p>${esc(NAME)}, joignable à ${mailA()}.</p>
  <h2>Données collectées</h2>
  <p>Si vous écrivez à la Compagnie par e-mail, votre adresse et votre message sont utilisés uniquement pour vous répondre.</p>
  ${KEY && CONTACT_EMAIL ? `<h2 id="formulaire-de-contact">Formulaire de contact</h2>
  <dl class="defs">
    <div class="def-row"><dt>Données collectées</dt><dd>Votre nom, votre adresse e-mail, le sujet choisi et votre message.</dd></div>
    <div class="def-row"><dt>Finalité</dt><dd>Répondre à votre demande, et rien d'autre : ces données ne sont ni revendues ni utilisées à d'autres fins.</dd></div>
    <div class="def-row"><dt>Prestataire</dt><dd>Web3Forms, service d'envoi de formulaires, qui transmet votre message à la Compagnie par e-mail. La transmission se fait de manière chiffrée (HTTPS).</dd></div>
    ${row('Durée de conservation', valeurProposee(ML.conservation_formulaire, ML.conservation_formulaire_propose, 'durée de conservation des messages'), 'conservation_formulaire')}
    <div class="def-row"><dt>Cookies</dt><dd>Le formulaire ne dépose aucun cookie.</dd></div>
    <div class="def-row"><dt>Vos droits</dt><dd>Accès, rectification et suppression de vos données : écrivez à ${mailA()}.</dd></div>
  </dl>` : ''}
  <h2 id="resultats-sportifs">Résultats sportifs</h2>
  <p>Les noms des archers figurent dans les comptes rendus de compétition publiés sur ce site (résultats, palmarès et récits d'événements). Les jeunes archers sont cités par leur prénom, accompagné dans la plupart des cas de l'initiale de leur nom ; aucun numéro de licence, date de naissance ni adresse n'est publié.</p>
  <p>Toute personne peut demander la rectification ou le retrait de son nom en écrivant à ${mailA()}, en indiquant la page concernée. Délai de traitement : ${delaiResultatsHtml()}. Le lien « Demander la rectification ou le retrait », sur les pages de résultats, prépare ce message.</p>
  ${phrasesDelais().length ? `<h2 id="delais">Délais</h2><ul>${phrasesDelais().map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
  <h2>Photos</h2>
  <p>Les albums photo publiés concernent la vie de la Compagnie. Les légendes citent les mineurs au plus par leur prénom et l'initiale de leur nom ; les textes alternatifs des photos ne contiennent aucun nom.</p>
  <h2 id="droit-a-l-image">Droit à l'image</h2>
  <p>${droitImageTexte()}</p>
  <h2>Vos droits</h2>
  <p>Vous disposez d'un droit d'accès, de rectification, d'effacement et d'opposition sur les données vous concernant, y compris votre image : écrivez à ${mailA()}. Vous pouvez aussi adresser une réclamation à la CNIL (<a href="https://www.cnil.fr" rel="noopener">cnil.fr</a>).</p>
</div></section>`,
});

// ---------- Relire le site (APERÇU uniquement, hors menu, hors plan du site) ----------
if (!PROD) {
  currentPage = '/relire-le-site/';
  page({
    url: '/relire-le-site/', noindex: true,
    title: 'Relire le site',
    description: "Comment relire l'aperçu de travail du site de la Compagnie et signaler une erreur ou une information manquante.",
    crumbs: [['/relire-le-site/', 'Relire le site']],
    body: `${hero({ eyebrow: 'Aperçu de travail', title: 'Relire le site', lead: "Merci de nous aider à corriger et compléter le site avant sa mise en ligne.", small: true })}
<section class="section"><div class="wrap prose">
  <ol>
    <li>Parcourez les pages que vous connaissez bien : horaires, tarifs, inscription, résultats, histoire de la Compagnie.</li>
    <li>Vérifiez les noms, les dates, les lieux, les catégories et les classements.</li>
    <li>Les mentions <mark class="todo">[À COMPLÉTER]</mark> signalent une information qui nous manque : si vous la connaissez, envoyez-la-nous.</li>
    <li>Pour signaler une erreur, utilisez le lien « Signaler une erreur ou une information manquante » en haut de chaque page.</li>
    <li>Dans l'e-mail, indiquez la page, le texte concerné et la correction proposée (avec votre source si possible).</li>
  </ol>
  <p><a class="btn btn-cta" href="${relectureHref('/relire-le-site/')}">Signaler une erreur ou une information manquante</a></p>
</div></section>`,
  });
}

// ---------- 404 ----------
currentPage = '/404.html';
page({
  url: '/404.html', noindex: true,
  title: 'Page introuvable',
  description: "Cette page n'existe pas ou a été déplacée.",
  body: hero({ title: 'Page introuvable', lead: "Cette page n'existe pas ou a été déplacée lors de la refonte du site.", actions: `<div class="actions"><a class="btn btn-cta" href="${U('/')}">Retour à l'accueil</a><a class="btn btn-light" href="${U('/competitions/')}">Résultats</a><a class="btn btn-light" href="${U('/actualites/')}">Actualités</a></div>` }),
});

/* =====================================================================
   Redirections des anciennes adresses
   ===================================================================== */
const OLD_ALBUMS = {
  'tae-france-2026': '2026/championnat-de-france-tae', 'championnat-regional-idf-tae-2026': '2026/championnat-regional-tae',
  'jean-valjean-2026': '2026/trophee-jean-valjean', 'tae-sevran-2026': '2026/departemental-tae-national-sevran',
  'challenge-prieur-2026': '2026/challenge-prieur', 'tae-aulnay-2026': '2026/tae-aulnay', 'bouquet-provincial-2026': '2026/bouquet-provincial',
  'championnat-regional-beursault-2026': '2026/championnat-regional-beursault', 'roy-de-france-2026': '2026/tir-du-roy-de-france',
  'roy-de-la-famille-2026': '2026/roy-de-la-famille', 'departemental-beursault-2026': '2026/departemental-beursault',
  'abat-l-oiseau-2026': '2026/abat-l-oiseau', 'st-sebastien-2026': '2026/saint-sebastien',
  'ceremonie-des-merites-sportifs': '2025/ceremonie-des-merites-sportifs', 'bal-des-debutants': '2025/bal-des-debutants',
  'tir-roy-de-france-2025-1-er-mai': '2025/tir-du-roy-de-france', 'bouquet-provincial-18-mai-2025': '2025/bouquet-provincial',
};
const REDIRECTS = {
  // /le-club/ (première version du nouveau site) est devenue /la-compagnie/ (adresse de l'ancien site, rétablie)
  '/le-club/': '/la-compagnie/',
  // Histoire générale du tir à l'arc (ancienne page du menu) : page à part, distincte de l'histoire de la Compagnie
  '/histoire-du-tir-a-l-arc/': '/pratiquer/histoire-du-tir-a-l-arc/',
  '/agenda/': '/actualites/agenda/',
  '/prix-generaux/': '/competitions/#prix-generaux',
  '/photos/': '/actualites/',
  '/photos/tremblay-en-france-22-23-nov/': '/actualites/',
  '/resultat/': '/competitions/',
  '/resultat/tir-campagne/': '/competitions/',
  '/resultat/tir-beursault/': `/competitions/${seasons[0]}/?discipline=beursault`,
  '/resultat/tir-en-salle/': `/competitions/${seasons[0]}/?discipline=salle`,
  '/resultat/tir-taed-taei/': '/competitions/2024-2025/?discipline=tae',
  '/resultat/tir-salle-challenge-michel-vicomte/': '/actualites/2025/challenge-michel-vicomte/',
};
for (const [o, n] of Object.entries(OLD_ALBUMS)) REDIRECTS[`/photos/${o}/`] = `/actualites/${n}/`;
for (const [from, to] of Object.entries(REDIRECTS)) {
  const target = to.split(/[?#]/)[0];
  if (!pages.some(p => p.url === target)) errors.push(`redirection ${from} -> ${to} : page cible inexistante`);
  write(from, `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><title>Page déplacée</title>
${PROD ? `<meta name="robots" content="noindex"><link rel="canonical" href="${SITE}${target}">` : '<meta name="robots" content="noindex, nofollow">'}
<meta http-equiv="refresh" content="0; url=${U(to)}">
</head><body><p>Cette page a déménagé : <a href="${U(to)}">${esc(SITE + target)}</a>.</p></body></html>
`);
}

/* =====================================================================
   Fichiers annexes, ressources, photos
   ===================================================================== */
const prio = u => u === '/' ? '1.0' : /^\/(nous-rejoindre|pratiquer|la-compagnie|contact)\//.test(u) ? '0.9' : /^\/competitions\//.test(u) ? '0.7' : '0.6';
// Plan du site : version de production uniquement (l'aperçu de relecture ne doit pas être indexé)
if (PROD) fs.writeFileSync(path.join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.filter(p => !p.noindex).map(p => `  <url><loc>${SITE}${p.url}</loc><priority>${prio(p.url)}</priority></url>`).join('\n')}
</urlset>
`);
// En aperçu, les moteurs de recherche sont tenus à l'écart
fs.writeFileSync(path.join(OUT, 'robots.txt'), PROD ? `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n` : 'User-agent: *\nDisallow: /\n');
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');

// Copie de src/assets/ vers docs/assets/. Un fichier déjà identique n'est pas recopié (un aperçu ouvert peut le
// verrouiller sous Windows) ; un échec de copie n'interrompt plus le build à mi-chemin (logo, site.js manquants) :
// chaque fichier est tenté, puis le build échoue en nommant les fichiers non copiés.
const memeContenu = (a, b) => { try { const x = fs.statSync(a), y = fs.statSync(b); return x.size === y.size && fs.readFileSync(a).equals(fs.readFileSync(b)); } catch (e) { return false; } };
function copyDir(from, to) {
  try { fs.mkdirSync(to, { recursive: true }); } catch (err) { errors.push(`copie impossible du dossier ${rel(to)} (${err.code})`); return; }
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) { copyDir(a, b); continue; }
    if (memeContenu(a, b)) continue;
    try { fs.copyFileSync(a, b); } catch (err) {
      errors.push(`${rel(a)} n'a pas pu être copié vers ${rel(b)} (${err.code}) : fermez l'aperçu local (tools/serve.js, serveur Python) qui garde ce fichier ouvert, puis relancez le build`);
    }
  }
}
copyDir(path.join(SRC, 'assets'), path.join(OUT, 'assets'));
// Le blason doit être présent dans le site généré (en-tête et pied de page de toutes les pages)
for (const f of ['logo.webp', 'logo.png']) if (!fs.existsSync(path.join(OUT, 'assets', 'img', f))) errors.push(`logo introuvable : docs/assets/img/${f} (en-tête et pied de page cassés)`);
// Les photos ne sont plus copiées : elles sont déjà en place dans docs/assets/photos/ (validées une par une).

/* =====================================================================
   Contrôle BLOQUANT des images : tools/verifier-images.py --site
   Toute image de docs/ et src/ doit figurer dans tools/images-validees.txt (même empreinte),
   ne correspondre à aucun original, et ne contenir aucune métadonnée (EXIF, GPS, miniature, XMP…).
   ===================================================================== */
{
  const { spawnSync } = require('child_process');
  const script = path.join(ROOT, 'tools', 'verifier-images.py');
  const candidats = [process.env.PYTHON, 'python', 'py', 'python3'].filter(Boolean);
  let r = null;
  for (const py of candidats) {
    r = spawnSync(py, [script, '--site'], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    if (!r.error) break;
  }
  if (!r || r.error) errors.push('Contrôle des images impossible : Python 3 introuvable (installer Python, ou indiquer son chemin dans la variable PYTHON). Le site n\'est pas validé.');
  else if (r.status !== 0) {
    console.log(r.stdout);
    errors.push(`Contrôle des images : image(s) non validée(s), originale(s) ou avec métadonnées dans le site (détail ci-dessus, tools/verifier-images.py --site).`);
  } else {
    const n = (r.stdout.match(/Images contrôlées : (\d+)/) || [])[1];
    console.log(`Contrôle des images : ${n || '?'} image(s) conformes (liste validée ou registre de l'ancien site, aucune métadonnée, aucun original).`);
  }
  // Même règle pour les vidéos : tools/verifier-videos.py --site (BLOQUANT) — liste validée, MP4 H.264 720p max,
  // moins de 20 Mo, aucune métadonnée, aucun son d'origine pour un extrait, jamais un original
  const scriptV = path.join(ROOT, 'tools', 'verifier-videos.py');
  let rv = null;
  for (const py of candidats) {
    rv = spawnSync(py, [scriptV, '--site'], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    if (!rv.error) break;
  }
  if (!rv || rv.error) errors.push('Contrôle des vidéos impossible : Python 3 introuvable. Le site n\'est pas validé.');
  else if (rv.status !== 0) {
    console.log(rv.stdout);
    errors.push('Contrôle des vidéos : vidéo(s) non validée(s), trop lourde(s), avec son d\'origine ou métadonnées dans le site (détail ci-dessus, tools/verifier-videos.py --site).');
  } else {
    const n = (rv.stdout.match(/Vidéos contrôlées : (\d+)/) || [])[1];
    console.log(`Contrôle des vidéos : ${n || '?'} vidéo(s) conformes.`);
  }
}

/* =====================================================================
   Contrôles finaux sur le site généré
   ===================================================================== */
function htmlFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? htmlFiles(p) : e.name.endsWith('.html') ? [p] : [];
  });
}
const outFiles = htmlFiles(OUT);
// 1. Noms complets protégés (liste locale, jamais publiée : data/local/noms-proteges.txt, un nom par ligne)
const protFile = path.join(DATA, 'local', 'noms-proteges.txt');
if (fs.existsSync(protFile)) {
  // Ligne « = Nom » : nom complet autorisé dans le texte (décision de l'administrateur), exclu ici ;
  // il reste interdit dans les textes alternatifs et légendes (contrôle plus bas).
  const names = fs.readFileSync(protFile, 'utf8').split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith('#') && !s.startsWith('='));
  for (const f of outFiles) {
    const t = fs.readFileSync(f, 'utf8').toLowerCase();
    for (const n of names) if (t.includes(n.toLowerCase())) errors.push(`${rel(f)} : contient un nom complet protégé (mineur) — écrire prénom + initiale`);
  }
}
// 2. Données sensibles : mot de passe, téléphone, n° de licence, date de naissance, e-mail autre que celui du club
const SENSIBLE = [[/mot de passe/i, 'mot de passe'], [/password\s*[:=]/i, 'mot de passe'], [/(?:\+33\s?|\b0)[1-9](?:[ .-]?\d{2}){4}\b/, 'numéro de téléphone'], [/\bn[°o]\s*de\s*licence\b/i, 'numéro de licence'], [/\bn[ée]e?\s+le\s+\d/i, 'date de naissance']];
for (const f of outFiles) {
  const t = fs.readFileSync(f, 'utf8');
  for (const [re, what] of SENSIBLE) if (re.test(t)) errors.push(`${rel(f)} : ${what} détecté — vérifier avant publication`);
  const mails = [...new Set((t.match(/[\w.+-]+@[\w-]+\.[a-z]{2,}/gi) || []).filter(m => m.toLowerCase() !== CONTACT_EMAIL.toLowerCase()))];
  if (mails.length) errors.push(`${rel(f)} : adresse e-mail autre que celle du club détectée (${mails.length})`);
}
// 2 quater. Albums : le compteur « N photos » des cartes = nombre de photos réellement affichées dans la galerie
//           de l'actualité (et de la page permanente qui la reprend) ; jamais « Photos à venir » avec un compteur positif
for (const p of POSTS) {
  const fPage = path.join(OUT, p.url, 'index.html');
  if (!fs.existsSync(fPage)) continue;
  const t = fs.readFileSync(fPage, 'utf8');
  const n = (t.match(/data-lightbox="/g) || []).length;
  if (n !== p.photoInfos.length) errors.push(`${rel(fPage)} : la galerie affiche ${n} photo(s) alors que le compteur en annonce ${p.photoInfos.length}`);
  if (p.photoInfos.length && t.includes('Photos à venir')) errors.push(`${rel(fPage)} : « Photos à venir » affiché alors que ${p.photoInfos.length} photo(s) sont publiées`);
}
for (const s of STATIC.filter(x => x.album)) {
  const al = POSTS.find(x => x.url === String(s.album).trim()); const fPage = path.join(OUT, s.url, 'index.html');
  if (!al || !fs.existsSync(fPage)) continue;
  const t = fs.readFileSync(fPage, 'utf8'); const n = (t.match(/data-lightbox="/g) || []).length;
  if (n !== al.photoInfos.length) errors.push(`${rel(fPage)} : la galerie reprise de ${al.url} affiche ${n} photo(s) au lieu de ${al.photoInfos.length}`);
  if (al.photoInfos.length && t.includes('Photos à venir')) errors.push(`${rel(fPage)} : « Photos à venir » affiché alors que ${al.photoInfos.length} photo(s) sont publiées`);
}
for (const f of outFiles) {   // cartes : « N photos » lu dans la page, comparé à la galerie de l'album visé
  const t = fs.readFileSync(f, 'utf8');
  for (const m of t.matchAll(/<article class="post card">([^]*?)<\/article>/g)) {
    const lien = (m[1].match(/class="stretched" href="([^"]+)"/) || [])[1]; const c = (m[1].match(/(\d+) photos?<\/p>/) || [])[1];
    const al = lien && POSTS.find(x => U(x.url) === lien);
    if (al && c !== undefined && +c !== al.photoInfos.length) errors.push(`${rel(f)} : carte « ${al.titre} » : ${c} photo(s) annoncée(s), ${al.photoInfos.length} publiée(s)`);
    if (al && al.photoInfos.length && m[1].includes('Photos à venir')) errors.push(`${rel(f)} : carte « ${al.titre} » : « Photos à venir » avec ${al.photoInfos.length} photo(s) publiée(s)`);
  }
}
// 2 ter. Version publiée : aucun marqueur [À COMPLÉTER] / [À CONFIRMER] ne doit rester en ligne
if (PROD) for (const f of outFiles) {
  const t = fs.readFileSync(f, 'utf8');
  const m = t.match(/\[À (?:COMPLÉTER|CONFIRMER)[^\]]*\]|class="todo/);
  if (m) errors.push(`${rel(f)} : marqueur resté dans la version publiée (${m[0]})`);
}
// 2 bis. Essais saisonniers : tant que essai.ouvert_maintenant vaut false, aucune page ne promet un essai immédiat
if (!ESSAI_OUVERT) {
  const PROMESSES = [/essai gratuit\b/i, /essai offert/i, /essayer gratuitement/i, /demander une séance d(?:'|&#39;|&#x27;)essai/i, /venez essayer\b/i];
  for (const f of outFiles) {
    const t = fs.readFileSync(f, 'utf8');
    for (const re of PROMESSES) { const m = t.match(re); if (m) errors.push(`${rel(f)} : « ${m[0]} » promet un essai immédiat alors que les essais n'ont lieu qu'en ${essaiMois} (data/club.json : essai.ouvert_maintenant = false)`); }
  }
}
// 3. Liens internes et images
const exists = u => {
  const p = decodeURI(u.split(/[?#]/)[0]).slice(BASE.length);
  // Photos et vidéos validées : jamais copiées, elles restent dans docs/assets/ (aussi en --production)
  const f = /^\/assets\/(?:photos|videos)\//.test(p) ? path.join(DOCS, p) : path.join(OUT, p);
  return fs.existsSync(p.endsWith('/') ? path.join(f, 'index.html') : f);
};
for (const f of outFiles) {
  const t = fs.readFileSync(f, 'utf8');
  for (const m of t.matchAll(/(?:href|src)="(\/[^"]*)"/g)) if (!exists(m[1])) errors.push(`${rel(f)} : lien interne cassé ${m[1]}`);
  for (const m of t.matchAll(/srcset="([^"]+)"/g)) for (const part of m[1].split(',')) { const u = part.trim().split(' ')[0]; if (u.startsWith('/') && !exists(u)) errors.push(`${rel(f)} : image manquante ${u}`); }
  for (const m of t.matchAll(/href="#([^"]+)"/g)) if (!t.includes(`id="${m[1]}"`)) errors.push(`${rel(f)} : ancre introuvable #${m[1]}`);
}
// 3 bis. Aucun lien ni aucune image vers un fichier extérieur au site : chemin absolu (lettre de lecteur, \\serveur, //…), file:, « .. ».
//        Les images ne viennent que du site lui-même (/assets/…).
for (const f of outFiles) {
  const t = fs.readFileSync(f, 'utf8');
  for (const m of t.matchAll(/\b(href|src|srcset|poster|data-src)="([^"]*)"/g)) {
    for (const part of (m[1] === 'srcset' ? m[2].split(',') : [m[2]])) {
      const u = part.trim().split(/\s+/)[0].replace(/&amp;/g, '&');
      if (!u || /^mailto:/i.test(u)) continue;
      if (/^(?:file:|[a-z]:[\\/]|\\\\|\/\/)/i.test(u) || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(u.split(/[?#]/)[0]) || u.split(/[?#]/)[0].includes('\\'))
        errors.push(`${rel(f)} : lien ou image vers un fichier extérieur au site (${u}) — refusé`);
    }
  }
  for (const m of t.matchAll(/<(?:img|source)\b[^>]*?\bsrc="([^"]*)"/g)) {
    if (!m[1].startsWith(`${BASE}/assets/`)) errors.push(`${rel(f)} : image qui ne provient pas du site (${m[1]}) — seules les images de docs/assets/ sont autorisées`);
  }
}

// 3 ter. APERÇU de relecture (GitHub Pages) : jamais indexé, aucune URL vers le domaine de production,
//        pas de plan du site, pas de lien canonique, pas de CNAME (le DNS reste sur la production).
if (!PROD) {
  for (const f of ['sitemap.xml', 'CNAME']) if (fs.existsSync(path.join(OUT, f))) errors.push(`aperçu : docs/${f} ne doit pas exister`);
  if (!/^User-agent: \*\nDisallow: \/\n$/.test(fs.readFileSync(path.join(OUT, 'robots.txt'), 'utf8'))) errors.push('aperçu : docs/robots.txt doit interdire tout le site');
  (function parcourir(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (p !== PHOTOS) parcourir(p); continue; }
      if (!/\.(html|xml|txt|json|js|css|webmanifest)$/i.test(e.name)) continue;
      const t = fs.readFileSync(p, 'utf8');
      if (t.toLowerCase().includes(DOMAINE_PROD)) errors.push(`aperçu : ${rel(p)} contient le domaine de production (${DOMAINE_PROD})`);
      if (/\.html$/i.test(e.name)) {
        if (!t.includes('<meta name="robots" content="noindex, nofollow">')) errors.push(`aperçu : ${rel(p)} sans <meta name="robots" content="noindex, nofollow">`);
        if (/rel="canonical"/.test(t)) errors.push(`aperçu : ${rel(p)} contient un lien canonique`);
      }
    }
  })(OUT);
}

/* =====================================================================
   Registre PRIVÉ des autorisations de droit à l'image (work/consentements.json) — BLOQUANT
   Jamais suivi par Git, toujours ignoré (.gitignore), jamais copié dans docs/.
   La feuille scannée reste hors du projet. Les textes alternatifs ne contiennent aucun nom.
   ===================================================================== */
{
  const { spawnSync } = require('child_process');
  const REG = path.join(ROOT, 'work', 'consentements.json');
  const gi = fs.existsSync(path.join(ROOT, '.gitignore')) ? fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8').split(/\r?\n/).map(s => s.trim()) : [];
  if (!gi.includes('/work/consentements.json')) errors.push(".gitignore : la ligne « /work/consentements.json » (registre privé des autorisations) est absente");
  const g = (...a) => spawnSync('git', ['-C', ROOT, ...a], { encoding: 'utf8' });
  const dansDepot = g('rev-parse', '--is-inside-work-tree');
  if (!dansDepot.error && dansDepot.status === 0 && dansDepot.stdout.trim() === 'true') {
    const suivis = g('ls-files', '--cached', '--', ':(glob)**/consentement*').stdout.split(/\r?\n/).filter(Boolean);
    if (suivis.length) errors.push(`registre privé des autorisations SUIVI PAR GIT (${suivis.join(', ')}) : git rm --cached, puis vérifier le .gitignore`);
    if (g('check-ignore', '-q', '--no-index', 'work/consentements.json').status !== 0) errors.push('work/consentements.json n\'est pas ignoré par Git (.gitignore)');
  }
  (function chercher(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) chercher(p);
      else if (/consentement/i.test(e.name)) errors.push(`registre des autorisations dans le site publié : ${rel(p)}`);
    }
  })(OUT);
  // Textes alternatifs : aucun nom (prénoms du registre, bureau, noms protégés)
  const noms = new Set();
  if (fs.existsSync(REG)) {
    // Prénoms et noms de famille (nom_prive) du registre : interdits dans les textes alternatifs et légendes,
    // sauf pour une personne dont l'accord personnel « oui » est enregistré (exception explicite)
    try { for (const pr of (JSON.parse(fs.readFileSync(REG, 'utf8')).personnes || [])) {
      if (String(pr.accord_personnel || '').trim().toLowerCase() === 'oui') continue;
      for (const k of ['prenom', 'nom_prive']) if (String(pr[k] || '').trim()) noms.add(String(pr[k]).trim());
    } }
    catch (e) { errors.push(`work/consentements.json illisible (${e.message})`); }
  }
  for (const b of (CLUB.bureau || [])) for (const mot of String(b.nom || '').split(/\s+/)) if (mot.length > 2) noms.add(mot);
  if (fs.existsSync(protFile)) for (const l of fs.readFileSync(protFile, 'utf8').split(/\r?\n/)) { const n = l.trim().replace(/^=\s*/, ''); if (n && !l.trim().startsWith('#')) noms.add(n); }
  const echap = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const motifs = [...noms].map(n => [n, new RegExp(`(^|[^\\p{L}])${echap(n)}($|[^\\p{L}])`, 'iu')]);
  for (const f of outFiles) {
    const t = fs.readFileSync(f, 'utf8');
    for (const m of t.matchAll(/<img\b[^>]*?\balt="([^"]*)"/g)) for (const [n, re] of motifs) if (re.test(m[1])) errors.push(`${rel(f)} : texte alternatif contenant un nom (« ${n} ») — l'alternative décrit la photo, sans nom`);
    for (const m of t.matchAll(/\bdata-legende="([^"]*)"/g)) for (const [n, re] of motifs) if (re.test(m[1])) errors.push(`${rel(f)} : légende de photo contenant un nom protégé (« ${n} ») — retirer le nom`);
  }
}

/* =====================================================================
   Bilan
   ===================================================================== */
const list = [...todos.values()].sort((a, b) => (b.bloquant - a.bloquant) || a.label.localeCompare(b.label));
const bloquants = list.filter(t => t.bloquant);
fs.mkdirSync(path.join(ROOT, 'references'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'references', 'a-completer.json'), JSON.stringify(list.map(t => ({ libelle: t.label, bloquant: t.bloquant, pages: [...t.pages] })), null, 1));

console.log(`\n${PROD ? 'Version de PRODUCTION générée dans un dossier temporaire (docs/ pas encore modifié)' : 'APERÇU généré dans docs/'} : ${pages.length} pages, ${Object.keys(REDIRECTS).length} redirections, ${copied.size} fichiers photo utilisés.`);
if (nonValidees.size) {
  const total = [...nonValidees.values()].reduce((n, l) => n + l.length, 0);
  console.log(`Photos non publiées (ni floutées et validées, ni reprises de l'ancien site) : ${total}, dans ${nonValidees.size} fichier(s) :`);
  for (const [f, l] of nonValidees) console.log(`  - ${f} : ${l.length}`);
}
console.log(`Contenus : ${RESULTS.length} résultats, ${ALBUMS.length} albums, ${NEWS.length} actualités, ${EVENTS.length} événements, ${STATIC.length} page(s) permanente(s).`);
const waitingTotal = POSTS.reduce((n, p) => n + p.waiting, 0);
if (waitingTotal) console.log(`Photos en attente d'accord (non publiées) : ${waitingTotal}`);
const horsSelTotal = POSTS.reduce((n, p) => n + p.horsSelection, 0);
if (horsSelTotal) console.log(`Photos de l'ancien site hors première sélection (non publiées) : ${horsSelTotal}`);
const petites = POSTS.flatMap(p => p.photoInfos.filter(x => estPetite(x.info)).map(x => `${x.ref} (${largest(x.info).w} × ${largest(x.info).h} px)`));
if (petites.length) console.log(`Petites images, en galerie uniquement (jamais en couverture ni en bandeau) : ${petites.join(', ')}`);
if (warnings.length) console.log(`\nÀ vérifier (${warnings.length}) :\n  - ${warnings.join('\n  - ')}`);
if (list.length) {
  console.log(`\n[À COMPLÉTER] : ${bloquants.length} bloquant(s) la publication, ${list.length - bloquants.length} pouvant attendre.`);
  for (const t of list) console.log(`  ${t.bloquant ? '■ BLOQUANT' : '□ attente '}  ${t.label}`);
}
const confList = [...confirms.entries()].map(([libelle, pg]) => ({ libelle, pages: [...pg] })).sort((x, y) => x.libelle.localeCompare(y.libelle));
fs.writeFileSync(path.join(ROOT, 'references', 'a-confirmer.json'), JSON.stringify(confList, null, 1));
if (confList.length) {
  console.log(`
[À CONFIRMER] : ${confList.length} information(s) incertaine(s) — MASQUÉES dans l'aperçu comme dans la version publiée (aucun marqueur affiché).`);
  for (const c of confList) console.log(`  ◇ ${c.libelle}  (${c.pages.join(', ')})`);
}
// Rappel NON bloquant : noms complets affichés sur décision de l'administrateur, confirmation écrite à obtenir
{
  const REGF = path.join(ROOT, 'work', 'consentements.json');
  let attente = [];
  try { if (fs.existsSync(REGF)) attente = (JSON.parse(fs.readFileSync(REGF, 'utf8')).personnes || []).filter(pr => String(pr.confirmation_ecrite_nom_complet || '').trim().toLowerCase() === 'à obtenir'); } catch (e) { /* signalé plus haut */ }
  if (attente.length) {
    console.log(`\nRappel (non bloquant) : accord personnel à obtenir ; affiché en initiale dans l'aperçu — ${attente.length} personne(s) :`);
    for (const pr of attente) console.log(`  ◇ ${pr.prenom} ${pr.initiale}.`);
  }
  console.log('Point à vérifier : « Vice-champion régional » (Anes, U21H, Beursault 2026), repris de l\'ancien site, non vérifié dans une fiche officielle.');
}
if (PROD && bloquants.length) errors.push(`${bloquants.length} information(s) bloquante(s) à compléter avant publication (liste ci-dessus).`);
if (errors.length) {
  console.error(`\n✗ ${errors.length} erreur(s) :\n  - ${errors.join('\n  - ')}`);
  process.exit(1);
}
console.log(PROD ? '\n✓ Validation réussie (remplacement de docs/ par le processus parent).' : '\n✓ Validation réussie.');
