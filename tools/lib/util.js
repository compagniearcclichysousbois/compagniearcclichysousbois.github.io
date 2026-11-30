// Outils sans dépendance : en-tête Markdown, Markdown simple, dimensions d'images, échappement.
'use strict';
const fs = require('fs');

const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* ---------- En-tête (sous-ensemble YAML) ----------
   clé: valeur | clé: "valeur" | liste de valeurs ("  - x") | liste d'objets ("  - a: 1" puis "    b: 2") */
function scalar(v) {
  v = v.trim();
  if (v === '') return '';
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) return v.slice(1, -1).replace(/\\"/g, '"');
  if (/^-?\d+(\.\d+)?$/.test(v) && !/^\d{4}$/.test(v) && !/^0\d/.test(v)) return Number(v);
  return v;
}
function parseFrontMatter(text, file) {
  text = text.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) throw new Error(`${file} : en-tête manquant (le fichier doit commencer par une ligne « --- »)`);
  const data = {};
  const lines = m[1].split('\n');
  let key = null; let item = null;
  lines.forEach((raw, i) => {
    const n = i + 2;
    if (!raw.trim() || raw.trim().startsWith('#')) return;
    const indent = raw.match(/^ */)[0].length;
    const line = raw.trim();
    if (indent === 0) {
      const kv = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
      if (!kv) throw new Error(`${file} ligne ${n} : « ${line} » n'est pas de la forme « clé: valeur »`);
      key = kv[1]; item = null;
      data[key] = kv[2].trim() === '' ? null : scalar(kv[2]);
      return;
    }
    if (!key) throw new Error(`${file} ligne ${n} : ligne indentée sans clé au-dessus`);
    if (line.startsWith('- ')) {
      if (!Array.isArray(data[key])) data[key] = [];
      const rest = line.slice(2);
      const kv = rest.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
      if (kv && !/^https?:/.test(rest)) { item = { [kv[1]]: scalar(kv[2]) }; data[key].push(item); }
      else { item = null; data[key].push(scalar(rest)); }
      return;
    }
    const kv = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
    if (kv && item) { item[kv[1]] = scalar(kv[2]); return; }
    throw new Error(`${file} ligne ${n} : indentation inattendue « ${line} »`);
  });
  for (const k of Object.keys(data)) if (data[k] === null) data[k] = '';
  return { data, body: m[2].trim() };
}

/* ---------- Markdown simple ---------- */
function inline(s) {
  s = esc(s);
  s = s.replace(/\[([^\]]+)\]\(((?:https?:\/\/|\/|mailto:)[^)\s]+)\)/g, (_, t, h) => {
    const ext = /^https?:/.test(h);
    return `<a href="${h}"${ext ? ' rel="noopener"' : ''}>${t}</a>`;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  return s;
}
function markdown(src, { headingShift = 0 } = {}) {
  const out = []; let para = []; let list = null; let listTag = 'ul';
  const endList = () => { if (list) { out.push(`<${listTag}>${list.map(li => `<li>${inline(li)}</li>`).join('')}</${listTag}>`); list = null; } };
  const endPara = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };
  const flush = () => { endPara(); endList(); };
  for (const raw of src.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) { flush(); continue; }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) { flush(); const lv = Math.min(6, h[1].length + headingShift); out.push(`<h${lv}>${inline(h[2])}</h${lv}>`); continue; }
    const li = line.match(/^(?:([-*])|\d+[.)])\s+(.*)$/);
    if (li) {
      endPara();
      const tag = li[1] ? 'ul' : 'ol';
      if (list && tag !== listTag) endList();
      listTag = tag; (list = list || []).push(li[2]); continue;
    }
    endList();
    para.push(line);
  }
  flush();
  return out.join('\n');
}
const plain = s => String(s || '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[#*_>]/g, '').replace(/\s+/g, ' ').trim();

/* ---------- Dimensions d'images (WebP, JPEG, PNG) ---------- */
function imageSize(file) {
  const b = fs.readFileSync(file);
  if (b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP') {
    const kind = b.slice(12, 16).toString();
    if (kind === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
    if (kind === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    if (kind === 'VP8L') { const v = b.readUInt32LE(21); return { w: (v & 0x3fff) + 1, h: ((v >> 14) & 0x3fff) + 1 }; }
  }
  if (b[0] === 0x89 && b.slice(1, 4).toString() === 'PNG') return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const mk = b[i + 1];
      if (mk >= 0xc0 && mk <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mk)) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  throw new Error(`format d'image non reconnu : ${file}`);
}

module.exports = { esc, parseFrontMatter, markdown, inline, plain, imageSize };
