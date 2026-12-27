// Gestaltungsprüfung ohne Puppeteer: Kontrast, Bedienflächen, Meldung, Einstieg – hell und dunkel.
// Braucht: python3 -m http.server 8731   Aufruf: node tools/gf-gestaltung.mjs [Ordner für Bilder]
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = process.env.GF_URL || 'http://localhost:8731/index.html';
const PORT = 9344, BILDER = process.argv[2];
const profil = mkdtempSync(join(tmpdir(), 'gf-gestaltung-'));
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ['--headless=new', `--remote-debugging-port=${PORT}`, '--no-first-run', '--hide-scrollbars', `--user-data-dir=${profil}`, 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let rot = 0;
const check = (name, ok, info = '') => { if (!ok) rot++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  — ' + info : ''}`); };

let ws, id = 0; const offen = new Map(); const fehler = [];
const rpc = (method, params = {}) => new Promise((res, rej) => {
  const n = ++id; const t = setTimeout(() => rej(new Error('Zeit abgelaufen: ' + method)), 15000);
  offen.set(n, m => { clearTimeout(t); m.error ? rej(new Error(m.error.message)) : res(m.result); });
  ws.send(JSON.stringify({ id: n, method, params }));
});
async function js(ausdruck) {
  const r = await rpc('Runtime.evaluate', { expression: `(async()=>{${ausdruck}})()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
async function bild(name) { if (BILDER) writeFileSync(join(BILDER, name + '.png'), Buffer.from((await rpc('Page.captureScreenshot', { format: 'png' })).data, 'base64')); }

// Läuft in der Seite: Kontrast aller sichtbaren Texte und Größe aller Bedienelemente (Karte und Quellenlinks ausgenommen)
const MESSEN = `
  const rgb = s => { const m = s.match(/[\\d.]+/g).map(Number); return { c: m.slice(0, 3), a: m[3] ?? 1 }; };
  const hell = c => { const f = c.map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * f[0] + .7152 * f[1] + .0722 * f[2]; };
  const grund = el => { let lagen = []; for (let e = el; e; e = e.parentElement) { const b = rgb(getComputedStyle(e).backgroundColor); if (b.a > 0) { lagen.push(b); if (b.a === 1) break; } }
    let c = [255, 255, 255]; if (getComputedStyle(document.documentElement).colorScheme.includes('dark') && matchMedia('(prefers-color-scheme: dark)').matches) c = [18, 18, 18];
    lagen.reverse().forEach(l => c = c.map((v, i) => v * (1 - l.a) + l.c[i] * l.a)); return c; };
  const blass = new Set(), klein = new Set(), zoom = new Set();
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) { const t = w.currentNode.textContent.trim(), el = w.currentNode.parentElement;
    if (!t || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || el.closest('#map, script, style, option')) continue;
    const a = hell(rgb(getComputedStyle(el).color).c), b = hell(grund(el)); const k = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
    if (k < 4.5) blass.add(t.slice(0, 24) + ' ' + k.toFixed(1)); }
  document.querySelectorAll('button, select, input, textarea, .leaflet-bar a, .leaflet-control-layers-toggle').forEach(el => {
    if (!el.checkVisibility() || ['hidden', 'file'].includes(el.type) || el.closest('.leaflet-control-layers-list')) return;
    const r = el.getBoundingClientRect(); const n = el.id || el.className || el.dataset.k || el.tagName;
    if (r.height < 43.5 || r.width < 43.5) klein.add(n + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
    if (el.matches('select, textarea, input:not([type=range])') && parseFloat(getComputedStyle(el).fontSize) < 16) zoom.add(n); });
  return { blass: [...blass], klein: [...klein], zoom: [...zoom], breiter: document.documentElement.scrollWidth - innerWidth };`;

async function lade(schema, breite = 390) {
  await rpc('Emulation.setDeviceMetricsOverride', { width: breite, height: 664, deviceScaleFactor: 2, mobile: true });
  await rpc('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: schema }] });
  await rpc('Page.navigate', { url: BASE });
  for (let i = 0; i < 50; i++) { await sleep(100); if (await js(`return typeof draft !== 'undefined' && !!draft && !!map && document.getElementById('appMeta').textContent !== ''`).catch(() => false)) return; }
  throw new Error('App startet nicht');
}
const ORT = `Object.assign(draft.auto, { lat: 46.0207, lon: 7.7491, accuracy: 8, locSource: 'GPS', locTs: nowISO(), ele: 1613, eleStatus: 'live', temp: -10.3, wind: 33, gust: 58, windDir: 315,
  precip: 0.4, cloud: 80, wcode: 71, wxStatus: 'live', freezing: 1850, river: 2.2, rivStatus: 'live', avyLevel: 3, avySrc: 'SLF (CH)', avyRegion: 'Zermatt', avyStatus: 'live' }); renderAuto();`;

try {
  let ziel; for (let i = 0; i < 50 && !ziel; i++) { await sleep(100); ziel = await fetch(`http://localhost:${PORT}/json`).then(r => r.json()).then(l => l.find(t => t.type === 'page')).catch(() => null); }
  ws = new WebSocket(ziel.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { offen.get(m.id)?.(m); offen.delete(m.id); } else if (m.method === 'Runtime.exceptionThrown') fehler.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); };
  await rpc('Page.enable'); await rpc('Runtime.enable');
  await rpc('Emulation.setTouchEmulationEnabled', { enabled: true });
  await rpc('Browser.setPermission', { permission: { name: 'geolocation' }, setting: 'denied' });

  const gruende = {};
  for (const schema of ['light', 'dark']) {
    await lade(schema);
    gruende[schema] = await js(`return getComputedStyle(document.body).backgroundColor`);
    // Einstieg ohne Ort, Meldung nach verweigertem GPS
    const m = await js(`onGpsErr({ code: 1, message: 'User denied Geolocation' }); await new Promise(r => setTimeout(r, 350));
      const t = document.getElementById('toast').getBoundingClientRect(), s = document.getElementById('btnSave').getBoundingClientRect(), n = document.querySelector('.tabbar').getBoundingClientRect();
      return { frei: t.bottom <= s.top || t.top >= s.bottom, ueberNav: t.bottom <= n.top, text: document.getElementById('toast').textContent, striche: [...document.querySelectorAll('.auto-item .val')].filter(e => e.checkVisibility() && e.textContent.trim() === '–').length };`);
    await bild(`${schema}-1-start`);
    check(`${schema}: Meldung verdeckt weder Speichern noch Leiste`, m.frei && m.ueberNav);
    check(`${schema}: GPS-Meldung ganz deutsch`, !/denied|User/.test(m.text), m.text);
    check(`${schema}: ohne Ort keine leeren Kästen`, m.striche === 0, m.striche + ' Kästen mit Strich');
    let r = await js(MESSEN);
    check(`${schema}: Erfassen ohne Ort`, !r.blass.length && !r.klein.length && !r.zoom.length && r.breiter <= 0, JSON.stringify(r));
    // Mit Ort, Editor offen, ein Foto
    await js(`${ORT} document.getElementById('privacy').hidden = true; const c = document.createElement('canvas'); c.width = c.height = 40; c.getContext('2d').fillRect(0, 0, 40, 40);
      draft.photos.push({ id: 'p', blob: await new Promise(f => c.toBlob(f)) }); renderPhotos(); setAmpel(75); document.getElementById('area').value = 'Triftgletscher'; clearTimeout(toast._t); document.getElementById('toast').className = 'toast'; scrollTo(0, 330);`);
    await sleep(250); await bild(`${schema}-2-werte`);
    await js(`document.getElementById('btnAutoEdit').click();`);
    r = await js(MESSEN);
    check(`${schema}: Erfassen mit Werten, Editor und Foto`, !r.blass.length && !r.klein.length && !r.zoom.length && r.breiter <= 0, JSON.stringify(r));
    await js(`document.getElementById('btnAutoEdit').click(); scrollTo(0, document.body.scrollHeight);`); await sleep(150); await bild(`${schema}-3-unten`);
    // Verlauf, Detail, Auswahl, Daten – nur im Speicher, nichts wird gespeichert
    await js(`gatherForm(); switchView('verlauf'); await new Promise(r => setTimeout(r, 200)); _entries = ['gruen', 'gelb', 'rot'].map((a, i) => ({ ...draft, id: 'x' + i, hazard: HAZARDS[i * 3].id, ampel: a, ampelValue: [10, 50, 90][i], note: 'Riss oberhalb der Spur.', photos: [] })); renderList();`);
    r = await js(MESSEN); await bild(`${schema}-4-verlauf`);
    check(`${schema}: Verlauf`, !r.blass.length && !r.klein.length && !r.zoom.length && r.breiter <= 0, JSON.stringify(r));
    await js(`openDetail('x1'); await new Promise(r => setTimeout(r, 250));`);
    r = await js(MESSEN); await bild(`${schema}-5-detail`);
    check(`${schema}: Detail`, !r.blass.length && !r.klein.length, JSON.stringify(r));
    await js(`closeDetail(); switchView('daten');`); await sleep(100);
    r = await js(MESSEN); await bild(`${schema}-6-daten`);
    check(`${schema}: Daten`, !r.blass.length && !r.klein.length && r.breiter <= 0, JSON.stringify(r));
    await js(`switchView('erfassen'); openHazardPicker(); await new Promise(r => setTimeout(r, 250));`);
    r = await js(MESSEN); await bild(`${schema}-7-auswahl`);
    check(`${schema}: Gefahrenauswahl`, !r.blass.length && !r.klein.length, JSON.stringify(r));
  }
  check('Dunkle Ansicht hat eigenen Grund', gruende.light !== gruende.dark, JSON.stringify(gruende));
  await lade('light', 320);
  await js(`${ORT}`); const s = await js(MESSEN);
  check('320 px breit: nichts ragt hinaus', s.breiter <= 0, `${s.breiter} px`); await bild('schmal-320');
  check('Keine Laufzeitfehler', !fehler.length, fehler.join(' | '));
} catch (e) { rot++; console.log('ABBRUCH', e.message); }
finally { ws?.close(); chrome.kill(); await sleep(300); rmSync(profil, { recursive: true, force: true, maxRetries: 5 }); }
console.log(rot ? `${rot} rot` : 'alles grün'); process.exit(rot ? 1 : 0);
