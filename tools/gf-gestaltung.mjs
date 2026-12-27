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
  const BREITE = screen.width;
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
  // Gegen die eingestellte Breite messen: innerWidth wächst in der Handy-Ansicht mit dem Überlauf mit
  document.querySelectorAll('input, textarea').forEach(el => { if (!el.placeholder || !el.checkVisibility()) return;
    const a = hell(rgb(getComputedStyle(el, '::placeholder').color).c), b = hell(grund(el)), k = (Math.max(a, b) + .05) / (Math.min(a, b) + .05); if (k < 4.5) blass.add('Platzhalter ' + k.toFixed(1)); });
  let ueber = document.documentElement.scrollWidth - BREITE;
  document.querySelectorAll('.sheet, .card, .auto-item, .haz-cell, .map-tools button, .entry, .entry .body, .entry .meta').forEach(el => { if (el.checkVisibility()) ueber = Math.max(ueber, el.scrollWidth - el.clientWidth); });
  return { blass: [...blass], klein: [...klein], zoom: [...zoom], breiter: ueber };`;

async function lade(schema, breite = 390) {
  await rpc('Emulation.setDeviceMetricsOverride', { width: breite, height: 664, screenWidth: breite, screenHeight: 664, deviceScaleFactor: 2, mobile: true });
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
      const t = document.getElementById('toast').getBoundingClientRect(), s = document.getElementById('btnSave').getBoundingClientRect(), n = document.querySelector('.tabbar').getBoundingClientRect(), k = document.querySelector('.map-tools').getBoundingClientRect();
      const frei = b => t.bottom <= b.top || t.top >= b.bottom;
      return { sichtbar: getComputedStyle(document.getElementById('toast')).opacity === '1', frei: frei(s) && frei(k) && frei(n), knopf: s.bottom <= n.top, text: document.getElementById('toast').textContent, striche: [...document.querySelectorAll('.auto-item .val')].filter(e => e.checkVisibility() && e.textContent.trim() === '–').length };`);
    await bild(`${schema}-1-start`);
    check(`${schema}: Meldung sichtbar, verdeckt weder Speichern noch Kartenknöpfe noch Leiste`, m.sichtbar && m.frei);
    check(`${schema}: Speicherknopf beim ersten Start ganz sichtbar`, m.knopf);
    check(`${schema}: GPS-Meldung ganz deutsch`, /Standort nicht freigegeben/.test(m.text) && !/denied|User/.test(m.text), m.text);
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
    check(`${schema}: Detail`, !r.blass.length && !r.klein.length && r.breiter <= 0, JSON.stringify(r));
    await js(`closeDetail(); switchView('daten');`); await sleep(100);
    r = await js(MESSEN); await bild(`${schema}-6-daten`);
    check(`${schema}: Daten`, !r.blass.length && !r.klein.length && r.breiter <= 0, JSON.stringify(r));
    await js(`switchView('erfassen'); openHazardPicker(); await new Promise(r => setTimeout(r, 250));`);
    r = await js(MESSEN); await bild(`${schema}-7-auswahl`);
    check(`${schema}: Gefahrenauswahl`, !r.blass.length && !r.klein.length && r.breiter <= 0, JSON.stringify(r));
  }
  check('Dunkle Ansicht hat eigenen Grund', gruende.light !== gruende.dark, JSON.stringify(gruende));
  for (const breite of [360, 320]) {
    await lade('light', breite);
    await js(`${ORT} document.getElementById('privacy').hidden = true;`); let s = await js(MESSEN);
    check(`${breite} px breit: Werte ragen nicht hinaus`, s.breiter <= 0, `${s.breiter} px`); await bild(`schmal-${breite}-1-werte`);
    await js(`['wx', 'ele', 'riv', 'avy'].forEach(k => draft.auto[k + 'Status'] = 'failed'); renderAuto();`); s = await js(MESSEN);
    check(`${breite} px breit: „nachladen“ ragt nicht hinaus`, s.breiter <= 0, `${s.breiter} px`);
    await js(`openHazardPicker(); await new Promise(r => setTimeout(r, 250));`); s = await js(MESSEN);
    check(`${breite} px breit: Gefahrenauswahl ragt nicht hinaus`, s.breiter <= 0, `${s.breiter} px`); await bild(`schmal-${breite}-2-auswahl`);
  }
  for (const breite of [390, 320]) {
    await lade('light', breite);
    const s = await js(`switchView('verlauf'); await new Promise(r => setTimeout(r, 200)); _entries = HAZARDS.map((h, i) => ({ id: 'v' + i, hazard: h.id, region: 'Alpen', area: 'Oberer Grindelwaldgletscher, Zustieg Schreckhornhütte', createdAt: nowISO(), ampel: ['gruen', 'gelb', 'rot'][i % 3], auto: blankAuto() })); renderList();
      const karte = document.querySelector('.entry').getBoundingClientRect(); const raus = [...document.querySelectorAll('.entry')].filter(e => { const k = e.getBoundingClientRect(); return [...e.querySelectorAll('.hz, .meta, .chip')].some(x => { const q = x.getBoundingClientRect(); return q.right > k.right - 5 || q.bottom > k.bottom; }); }).length;
      const m = (() => { ${MESSEN} })(); return { breiter: m.breiter, raus, klein: m.klein };`);
    check(`${breite} px breit: langer Gebietsname bleibt in der Karte`, s.breiter <= 0 && !s.raus && !s.klein.length, JSON.stringify(s)); await bild(`verlauf-${breite}`);
  }
  // Von Hand eingetragene Werte ohne Ort, unvollständiger Ort
  await lade('light');
  const w = await js(`draft.auto.wind = 45; draft.auto.wxStatus = 'manual'; renderAuto(); return document.getElementById('wx-val').textContent;`);
  check('Wind ohne Temperatur wird angezeigt', /45/.test(w), w);
  const u = await js(`newDraft(); loadFormFromDraft(); draft.auto.lat = 47.5; renderAuto(); let n = 0; const alt = dbPut; dbPut = async () => { n++; }; confirm = () => true;
    try { await saveEntry(new Event('submit')); } finally { dbPut = alt; } return { gespeichert: n, text: document.getElementById('toast').textContent };`);
  check('Breite ohne Länge wird nicht gespeichert', u.gespeichert === 0 && /Länge/.test(u.text), JSON.stringify(u));
  const g = await js(`const alt = '2026-01-02T08:00:00.000Z', wo = { coords: { latitude: 52.5, longitude: 13.4, accuracy: 5 } };
    editEntry({ id: 'alt', createdAt: alt, hazard: 'lawinen', region: 'Alpen', measures: {}, tags: [], photos: [], auto: { ...blankAuto(), lat: 46, lon: 7 } });
    onGpsWatch(wo); const fest = [draft.auto.lat, draft.createdAt === alt];
    newDraft(); draft.createdAt = alt; loadFormFromDraft(); onGpsWatch(wo); const neu = [draft.auto.lat, Date.now() - new Date(draft.createdAt) < 5000];
    newDraft(); loadFormFromDraft(); return { fest, neu };`);
  check('Alter Eintrag in Bearbeitung: GPS verschiebt weder Ort noch Zeit', g.fest[0] === 46 && g.fest[1], JSON.stringify(g.fest));
  check('Neuer Eintrag: „Erfasst“ ist der Zeitpunkt des Orts', g.neu[0] === 52.5 && g.neu[1], JSON.stringify(g.neu));
  const sp = await js(`const echtGeo = navigator.geolocation.getCurrentPosition, wo = { coords: { latitude: 52.5, longitude: 13.4, accuracy: 5 } }; let antwort;
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: f => { antwort = f; }, watchPosition: () => 1 } });
    const alt = (id, auto) => ({ id, createdAt: '2026-11-02T08:00:00.000Z', updatedAt: 'x', hazard: 'lawinen', region: 'Alpen', measures: {}, tags: [], photos: [], auto: { ...blankAuto(), ...auto } });
    newDraft(); loadFormFromDraft(); startGps(); editEntry(alt('a', { lat: 46, lon: 7 })); antwort(wo); const spaet = draft.auto.lat;
    editEntry(alt('b', {})); onGpsWatch(wo); const ohne = draft.auto.lat;
    startGps(); antwort(wo); const gewollt = draft.auto.lat; onGpsWatch({ coords: { latitude: 10, longitude: 10, accuracy: 5 } }); const danach = draft.auto.lat;
    newDraft(); loadFormFromDraft(); startGps(); setLocation(46, 7, null, 'Karte', true); antwort(wo); const getippt = [draft.auto.lat, draft.auto.accuracy];
    newDraft(); loadFormFromDraft(); draft.createdAt = '2026-01-02T08:00:00.000Z'; $('btnAutoEdit').click();
    const setze = (k, v) => { const f = document.querySelector('#autoEditor [data-k=' + k + ']'); f.value = v; f.dispatchEvent(new Event('change')); }; setze('lat', 47.4); setze('lon', 10.3);
    const hand = [draft.auto.lat, draft.auto.locSource, Date.now() - new Date(draft.createdAt) < 5000];
    newDraft(); loadFormFromDraft(); return { spaet, ohne, gewollt, danach, getippt, hand };`);
  check('Verspätete GPS-Antwort trifft keinen anderen Eintrag', sp.spaet === 46, String(sp.spaet));
  check('Alter Eintrag ohne Ort: laufendes GPS trägt nichts ein', sp.ohne == null, String(sp.ohne));
  check('„Mein Ort“ setzt auch im alten Eintrag, danach steht er fest', sp.gewollt === 52.5 && sp.danach === 52.5, `${sp.gewollt} ${sp.danach}`);
  check('Tipp auf die Karte schlägt die spätere GPS-Antwort, ohne GPS-Genauigkeit', sp.getippt[0] === 46 && sp.getippt[1] == null, JSON.stringify(sp.getippt));
  check('Koordinaten von Hand: „Erfasst“ ist jetzt', sp.hand[0] === 47.4 && sp.hand[1] === 'manuell' && sp.hand[2], JSON.stringify(sp.hand));
  const hw = await js(`const echt = window.fetch; window.fetch = async u => /flood/.test(u) ? { ok: true, status: 200, json: async () => ({ daily: { river_discharge: [1.5] } }) } : /forecast/.test(u) ? { ok: true, status: 200, json: async () => ({ elevation: 900, current: { temperature_2m: 1, wind_speed_10m: 8 } }) } : { ok: false, status: 404, json: async () => ({}) };
    newDraft(); loadFormFromDraft(); setLocation(47.41, 10.28, null, 'Karte', true); $('btnAutoEdit').click(); const ruhe = async () => { for (let i = 0; i < 60; i++) { await new Promise(r => setTimeout(r, 50)); if (!['ele', 'wx', 'riv', 'avy'].some(g => draft.auto[g + 'Status'] === 'pending')) return; } }; await ruhe();
    const setze = async (k, v) => { const f = document.querySelector('#autoEditor [data-k=' + k + ']'); f.value = v; f.dispatchEvent(new Event('change')); await ruhe(); };
    await setze('river', '100'); await setze('temp', '-7'); const hand = [draft.auto.river, draft.auto.temp, draft.auto.wind]; await setze('river', ''); await setze('temp', ''); const zurueck = [draft.auto.river, draft.auto.temp, draft.auto.wxStatus];
    window.fetch = echt; newDraft(); loadFormFromDraft();
    const imp = saubererEintrag({ id: 'x1', hazard: 'lawinen', createdAt: 'quatsch', auto: { lat: 47, lon: 10, rivStatus: 'live', wxStatus: 'manual', temp: -7, hand: { temp: true, boese: true } } });
    editEntry(imp); let speicherbar = true; try { verwerfeFremdeWerte(draft.auto, draft.createdAt); } catch (e) { speicherbar = false; } newDraft(); loadFormFromDraft();
    return { hand, zurueck, imp: JSON.stringify(imp.auto.hand), speicherbar };`);
  check('Handwert gelöscht: wieder automatisch', hw.hand.join() === '100,-7,8' && hw.zurueck.join() === '1.5,1,live', JSON.stringify(hw));
  check('Import: Handmarke bleibt, ungültiges Datum sperrt das Speichern nicht', hw.imp === '{"temp":true}' && hw.speicherbar, hw.imp);
  const ed = await js(`const echt = window.fetch; let halt = null; window.fetch = async u => { if (halt) await halt; const j = /flood/.test(u) ? { daily: { river_discharge: [1.5] } } : /ratings/.test(u) ? { maxDangerRatings: { 'DE-BY-12': 3 } } : { elevation: 900, current: { temperature_2m: 1, wind_speed_10m: 8 } };
      return /flood|forecast|ratings/.test(u) ? { ok: true, status: 200, json: async () => j } : echt(u); };
    const pause = ms => new Promise(r => setTimeout(r, ms)), feld = k => document.querySelector('#autoEditor [data-' + (k === 'avy' ? 'avy' : 'k=' + k) + ']');
    const ruhe = async () => { for (let i = 0; i < 60; i++) { await pause(50); if (!['ele', 'wx', 'riv', 'avy'].some(g => draft.auto[g + 'Status'] === 'pending')) return; } };
    const setze = (k, v) => { const f = feld(k); f.value = v; f.dispatchEvent(new Event('change')); };
    newDraft(); loadFormFromDraft(); setLocation(47.41, 10.28, null, 'Karte', true); await ruhe(); $('btnAutoEdit').click(); const auto = [draft.auto.river, draft.auto.temp, draft.auto.avyLevel].join();
    setze('river', ''); setze('temp', ''); setze('avy', ''); await ruhe(); await enrichDraft(); const leer = [draft.auto.river, draft.auto.temp, draft.auto.avyLevel, draft.auto.wind].join();
    setze('wind', '50'); setze('wind', ''); await ruhe(); const rest = [draft.auto.temp, draft.auto.wind].join();
    setze('avy', '5'); setze('avy', ''); await ruhe(); const stufe = draft.auto.avyLevel;
    setze('ele', '1'); let los; halt = new Promise(f => { los = f; }); setze('ele', ''); const f = feld('river'); f.focus(); f.value = '12'; los(); await ruhe(); await pause(50);
    const tippen = [document.activeElement === feld('river'), feld('river').value, feld('ele').value].join(); f.dispatchEvent(new Event('change')); const danach = draft.auto.river;
    window.fetch = echt; newDraft(); loadFormFromDraft(); return { auto, leer, rest, stufe, tippen, danach };`);
  check('Automatischer Wert gelöscht: bleibt leer, auch nach erneutem Laden', ed.auto === '1.5,1,3' && ed.leer === ',,,8' && ed.rest === ',8' && ed.stufe === 3, JSON.stringify(ed));
  check('Nachladen löscht nicht, was gerade getippt wird', ed.tippen === 'true,12,900' && ed.danach === 12, JSON.stringify(ed));
  const od = await js(`const alt = dbPut, da = []; dbPut = async e => { da.push(e); }; const auto = { lat: 47.4, lon: 10.3, wxStatus: 'manual', hand: { temp: true }, temp: -7, rivStatus: 'failed', avyStatus: 'pending', eleStatus: 'idle' };
    try { await importJson(new File([JSON.stringify([{ id: 'ohne', hazard: 'lawinen', createdAt: 'quatsch', auto }, { id: 'mit', hazard: 'lawinen', createdAt: '2026-12-01T08:00:00.000Z', auto }])], 'b.json')); } finally { dbPut = alt; }
    const offen = e => wxOffen(e.auto) || ['wx', 'riv', 'avy', 'ele'].some(g => ['pending', 'failed'].includes(e.auto[g + 'Status'])); return { ohne: offen(da[0]), mit: offen(da[1]), temp: da[0].auto.temp, text: $('toast').textContent };`);
  check('Import ohne lesbares Datum: nichts wird nachgeladen, Meldung nennt es', !od.ohne && od.mit && od.temp === -7 && /1 ohne lesbares Datum/.test(od.text), JSON.stringify(od));
  const hg = await js(`const echt = window.fetch; let haengt = true, los; const warte = new Promise(f => { los = f; });
    window.fetch = async u => { const alt = haengt; if (alt) await warte; const j = /flood/.test(u) ? { daily: { river_discharge: [alt ? 9 : 1.5] } } : { elevation: alt ? 100 : 900, current: { temperature_2m: alt ? 20 : 1 } };
      return /flood|forecast/.test(u) ? { ok: true, status: 200, json: async () => j } : { ok: false, status: 404, json: async () => ({}) }; };
    const werte = () => [draft.auto.temp, draft.auto.river, draft.auto.ele].join();
    newDraft(); loadFormFromDraft(); setLocation(46, 7, null, 'Karte', true); await new Promise(r => setTimeout(r, 50));
    haengt = false; newDraft(); loadFormFromDraft(); setLocation(47.41, 10.28, null, 'Karte', true); for (let i = 0; i < 40 && draft.auto.temp == null; i++) await new Promise(r => setTimeout(r, 50));
    const waehrend = werte(); los(); await new Promise(r => setTimeout(r, 150)); const danach = werte();
    window.fetch = echt; newDraft(); loadFormFromDraft(); return { waehrend, danach };`);
  check('Neuer Entwurf wartet nicht auf den hängenden Abruf des vorigen', hg.waehrend === '1,1.5,900' && hg.danach === '1,1.5,900', JSON.stringify(hg));
  const sv = await js(`const echt = window.fetch; let los; const warte = new Promise(f => { los = f; });
    window.fetch = async u => { if (/ratings|flood|forecast/.test(u)) await warte; const j = /ratings/.test(u) ? { maxDangerRatings: { 'DE-BY-12': 3 } } : /flood/.test(u) ? { daily: { river_discharge: [1.5] } } : { elevation: 900, current: { temperature_2m: 1 } };
      return /ratings|flood|forecast/.test(u) ? { ok: true, status: 200, json: async () => j } : echt(u); };
    newDraft(); loadFormFromDraft(); setLocation(47.41, 10.28, null, 'Karte', true); const id = draft.id;
    await saveEntry({ preventDefault() {} }); const erst = (await dbGet(id)).auto; const vorher = [erst.avyStatus, erst.avyLevel]; los();
    let a; for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 100)); a = (await dbGet(id)).auto; if (a.avyLevel) break; }
    window.fetch = echt; await dbDel(id); await refreshList(); switchView('erfassen'); return { vorher, nachher: [a.avyLevel, a.temp, a.river, a.ele, a.avyRegion] };`);
  check('Speichern während des Ladens: Werte kommen nach', sv.vorher[0] === 'pending' && sv.vorher[1] == null && sv.nachher.slice(0, 4).join() === '3,1,1.5,900', JSON.stringify(sv));
  const v = await js(`_entries = [{ id: 'kaputt', hazard: HAZARDS[0].id, region: 'Alpen', createdAt: nowISO(), auto: { lat: 47.5, lon: null } }]; renderList(); renderEntriesOnMap(); openDetail('kaputt'); return document.querySelectorAll('.entry').length;`);
  check('Alter Eintrag mit halbem Ort bricht den Verlauf nicht ab', v === 1);
  const imp = await js(`const alt = dbPut, da = []; dbPut = async e => { da.push(JSON.parse(JSON.stringify(e))); }; window.boese = 0; const x = '"><img src=x onerror="window.boese=1">';
    const echt = { ...draft, id: 'abc-123', hazard: 'lawinen', area: 'Trift', ampel: 'rot', ampelValue: 90, zone: [[46, 7], [46.1, 7], [46.1, 7.1]], measures: { slope: 38 }, tags: ['a'], photos: [], auto: { ...blankAuto(), lat: 46, lon: 7, temp: -3, wxStatus: 'live', avyLink: { name: 'SLF', url: 'https://www.slf.ch/de/' } } };
    delete echt._regionTouched;
    const schlecht = { id: x, hazard: x, ampel: x, area: x, note: x, region: x, auto: { lat: 46, lon: 7, ele: x, temp: x, wind: x, river: x, avyLevel: x, avyLink: { name: x, url: 'javascript:alert(1)' } } };
    try { await importJson(new File([JSON.stringify([echt, schlecht, null])], 'b.json')); } finally { dbPut = alt; }
    _entries = da.map(e => ({ ...e, photos: [] })); renderList(); renderEntriesOnMap(); for (const e of _entries) { openDetail(e.id); await new Promise(r => setTimeout(r, 60)); editEntry(e); $('btnAutoEdit').click(); await new Promise(r => setTimeout(r, 60)); }
    const gleich = Object.keys(echt).filter(k => JSON.stringify(da[0][k]) !== JSON.stringify(JSON.parse(JSON.stringify(echt))[k]));
    return { n: da.length, boese: window.boese, bilder: document.querySelectorAll('img[src=x]').length, link: da[1].auto.avyLink, gleich };`);
  check('Import: präpariertes Backup führt nichts aus', imp.n === 2 && !imp.boese && !imp.bilder && imp.link === null, JSON.stringify(imp));
  check('Import: echter Eintrag bleibt unverändert', imp.gleich.length === 0, imp.gleich.join(', '));
  const htmlText = await fetch(BASE).then(r => r.text()), swText = await fetch(new URL('sw.js', BASE)).then(r => r.text()), ver = swText.match(/VERSION = '(v[^']+)'/)[1];
  check('Skript und Stil tragen die Version des Service Workers', ['app.js', 'styles.css'].every(f => htmlText.includes(`${f}?${ver}"`)), ver);
  check('Keine Laufzeitfehler', !fehler.length, fehler.join(' | '));
} catch (e) { rot++; console.log('ABBRUCH', e.message); }
finally { ws?.close(); chrome.kill(); await sleep(300); rmSync(profil, { recursive: true, force: true, maxRetries: 5 }); }
console.log(rot ? `${rot} rot` : 'alles grün'); process.exit(rot ? 1 : 0);
