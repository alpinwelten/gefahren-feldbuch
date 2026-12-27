// CDP-Verifikation für Gefahren-Feldbuch – ohne Puppeteer (Node 24 WebSocket)
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const BASE = 'http://localhost:8731/index.html';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9333;
const OUT = '/tmp';
const LAT = 46.0207, LON = 7.7491; // Zermatt / Matterhorn

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, '--disable-gpu', '--no-first-run',
  '--user-data-dir=/tmp/gf-chrome-prof', '--hide-scrollbars', '--no-sandbox',
], { stdio: 'ignore' });

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function getJson(path) { const r = await fetch(`http://localhost:${PORT}${path}`); return r.json(); }

let ws, id = 0; const pending = new Map(); const consoleErrors = []; const consoleAll = [];
function rpc(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const mid = ++id; pending.set(mid, { resolve, reject });
    ws.send(JSON.stringify({ id: mid, method, params, ...(sessionId ? { sessionId } : {}) }));
    setTimeout(() => { if (pending.has(mid)) { pending.delete(mid); reject(new Error('timeout ' + method)); } }, 30000);
  });
}

const results = [];
const check = (name, ok, info = '') => { results.push({ name, ok, info }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  — ' + info : ''}`); };

async function evalJs(expr, sessionId) {
  const r = await rpc('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true }, sessionId);
  if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
  if (r.result && r.result.result && r.result.result.subtype === 'error') throw new Error(r.result.result.description);
  return r.result ? (r.result.result ? r.result.result.value : undefined) : undefined;
}
async function shot(name, sessionId) { const r = await rpc('Page.captureScreenshot', { format: 'png' }, sessionId); writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.result.data, 'base64')); console.log('  · screenshot ' + name + '.png'); }

(async () => {
  try {
    // warte bis DevTools bereit
    let ver; for (let i = 0; i < 40; i++) { try { ver = await getJson('/json/version'); break; } catch { await sleep(250); } }
    if (!ver) throw new Error('DevTools nicht erreichbar');
    ws = new WebSocket(ver.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    ws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m); return; }
      if (m.method === 'Runtime.consoleAPICalled') { const t = (m.params.args || []).map(a => a.value ?? a.description ?? '').join(' '); consoleAll.push(t); if (m.params.type === 'error') consoleErrors.push(t); }
      if (m.method === 'Runtime.exceptionThrown') consoleErrors.push('EXC: ' + (m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text));
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') consoleErrors.push('LOG: ' + m.params.entry.text + ' :: ' + (m.params.entry.url || ''));
    };

    await rpc('Browser.grantPermissions', { permissions: ['geolocation'] });
    const tgt = await rpc('Target.createTarget', { url: 'about:blank' });
    const att = await rpc('Target.attachToTarget', { targetId: tgt.result.targetId, flatten: true });
    const sid = att.result.sessionId;
    await rpc('Page.enable', {}, sid);
    await rpc('Runtime.enable', {}, sid);
    await rpc('Log.enable', {}, sid);
    await rpc('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, sid);
    await rpc('Emulation.setGeolocationOverride', { latitude: LAT, longitude: LON, accuracy: 18 }, sid);

    const loaded = new Promise(res => { const h = m => { if (m.method === 'Page.loadEventFired') res(); }; const orig = ws.onmessage; ws.onmessage = e => { orig(e); const mm = JSON.parse(e.data); if (mm.method === 'Page.loadEventFired') res(); }; });
    await rpc('Page.navigate', { url: BASE }, sid);
    await loaded; await sleep(800);

    // 1) Grundgerüst
    const basics = await evalJs(`return JSON.stringify({map:!!map, draft: typeof draft, hz: (HAZARDS||[]).length, regions:(REGIONS||[]).length, tiles:Object.keys(TILES||{}).length, opts: document.querySelectorAll('#hazard option').length});`, sid);
    const b = JSON.parse(basics);
    check('App initialisiert (map, draft, globals)', b.map && b.draft === 'object', basics);
    check('Alle 12 Gefahren im Select', b.hz === 12 && b.opts === 12, `HAZARDS=${b.hz}, options=${b.opts}`);
    check('3 Regionen', b.regions === 3, 'regions=' + b.regions);
    check('4 Tile-Layer', b.tiles === 4, 'tiles=' + b.tiles);

    // 2) Geolocation + Auto-Abrufe (echtes Netz)
    await evalJs(`if(startGps)startGps();`, sid);
    let auto = {};
    for (let i = 0; i < 16; i++) { await sleep(1000); auto = JSON.parse(await evalJs(`const a=draft.auto; return JSON.stringify({lat:a.lat,lon:a.lon,ele:a.ele,temp:a.temp,freezing:a.freezing,river:a.river,wx:a.wxStatus,riv:a.rivStatus,avy:a.avyStatus,avyLvl:a.avyLevel,avySrc:a.avySrc});`, sid)); if (auto.lat != null && auto.wxStatus !== 'idle' && auto.wx !== 'idle' && auto.riv !== 'idle' && auto.avy !== 'idle') break; }
    check('GPS-Standort gesetzt', auto.lat != null, `lat=${auto.lat}, lon=${auto.lon}`);
    check('Höhe automatisch (Open-Meteo DEM)', auto.ele != null, 'ele=' + auto.ele + ' m');
    check('Wetter automatisch', auto.temp != null && auto.wx === 'live', `temp=${auto.temp}°C, status=${auto.wx}`);
    check('Nullgradgrenze automatisch', auto.freezing != null, 'freezing=' + auto.freezing + ' m');
    check('Abfluss-Proxy (GloFAS)', auto.river != null && auto.riv === 'live', `river=${auto.river} m³/s, status=${auto.riv}`);
    check('Lawine: Dienst bestimmt + sauber behandelt', !!auto.avySrc && ['live','failed','na'].includes(auto.avy), `src=${auto.avySrc}, status=${auto.avy}, level=${auto.avyLvl}`);
    let area = '';
    for (let i = 0; i < 8; i++) { area = await evalJs(`return (draft.area||'').trim();`, sid); if (area) break; await sleep(1000); }
    check('Gebiet/Name aus Standort (Reverse-Geocoding)', !!area, `area="${area}"`);
    await shot('01-erfassen', sid);

    // 3) Maßfelder folgen Gefahrentyp
    const measLaw = await evalJs(`draft.hazard='lawinen'; document.getElementById('hazard').value='lawinen'; renderMeasures(); return [...document.querySelectorAll('#measures input')].map(i=>i.id).join(',');`, sid);
    check('Maßfelder Lawine (Schneehöhe etc.)', measLaw.includes('m-snowDepth'), measLaw);
    const measRock = await evalJs(`draft.hazard='felssturz'; document.getElementById('hazard').value='felssturz'; renderMeasures(); return [...document.querySelectorAll('#measures input')].map(i=>i.id).join(',');`, sid);
    check('Maßfelder Felssturz (Volumen)', measRock.includes('m-volume'), measRock);

    // 4) Eintrag speichern → IndexedDB
    const saved = await evalJs(`
      document.getElementById('hazard').value='felssturz'; draft.hazard='felssturz'; renderMeasures();
      document.getElementById('area').value='Kleines Matterhorn (Test)';
      document.getElementById('note').value='Automatischer Verifikationslauf';
      document.getElementById('m-volume').value='1200';
      const _ar=document.getElementById('ampelRange'); _ar.value='60'; _ar.dispatchEvent(new Event('input'));
      document.getElementById('tags').value='test, vorlauf';
      document.getElementById('entryForm').requestSubmit();
      await new Promise(r=>setTimeout(r,400));
      const all = await dbGetAll();
      return JSON.stringify({n:all.length, first: all[0] && {hz:all[0].hazard, area:all[0].area, vol:all[0].measures.volume, amp:all[0].ampel, lat:all[0].auto.lat, temp:all[0].auto.temp}});
    `, sid);
    const sv = JSON.parse(saved);
    check('Eintrag in IndexedDB gespeichert', sv.n >= 1, `n=${sv.n}`);
    check('Eintrag enthält Maße + Auto-Werte', sv.first && sv.first.vol === 1200 && sv.first.lat != null, JSON.stringify(sv.first));

    // 5) Verlauf-Liste
    await evalJs(`switchView('verlauf'); await new Promise(r=>setTimeout(r,400));`, sid);
    const listCount = await evalJs(`return document.querySelectorAll('#entryList .entry').length;`, sid);
    check('Verlauf zeigt Eintrag', listCount >= 1, 'entries=' + listCount);
    await shot('02-verlauf', sid);

    // 6) Detail öffnen
    await evalJs(`document.querySelector('#entryList .entry').click(); await new Promise(r=>setTimeout(r,300));`, sid);
    const detailOpen = await evalJs(`return document.getElementById('overlay').classList.contains('open') && document.querySelectorAll('#detailSheet .kv dt').length;`, sid);
    check('Detail-Ansicht öffnet mit Feldern', !!detailOpen, 'kv-rows=' + detailOpen);
    await shot('03-detail', sid);
    await evalJs(`document.getElementById('btnCloseDetail').click();`, sid);

    // 7) Export CSV + JSON (Logik, ohne echten Download)
    const exp = await evalJs(`
      const rows = _entries.map(entryToRow);
      const csv = CSV_COLS.join(';') + '\\n' + rows.map(r=>CSV_COLS.map(c=>r[c]==null?'':String(r[c])).join(';')).join('\\n');
      const all = await dbGetAll();
      const j = {entries: all.map(e=>({...e, photos:(e.photos||[]).length}))};
      return JSON.stringify({csvLines: csv.split('\\n').length, csvHead: csv.split('\\n')[0].slice(0,40), jsonCount: j.entries.length});
    `, sid);
    const ex = JSON.parse(exp);
    check('CSV-Export baut Kopf + Zeilen', ex.csvLines >= 2 && ex.csvHead.startsWith('id;createdAt'), JSON.stringify(ex));
    check('JSON-Export erfasst Einträge', ex.jsonCount >= 1, 'count=' + ex.jsonCount);

    // 8) Import-Merge (Duplikat-Schutz über ID)
    const imp = await evalJs(`
      const all = await dbGetAll();
      const dup = {...all[0]}; // gleiche ID → soll übersprungen werden
      const neu = {...all[0], id:'imp-'+Date.now(), area:'Importiert'};
      const file = new File([JSON.stringify({entries:[dup, neu].map(e=>({...e, photos:[]}))})], 'b.json', {type:'application/json'});
      await importJson(file);
      const after = await dbGetAll();
      return JSON.stringify({before: all.length, after: after.length});
    `, sid);
    const im = JSON.parse(imp);
    check('Import fügt nur Neue hinzu (Merge ohne Duplikate)', im.after === im.before + 1, JSON.stringify(im));

    // 9) Layer-Wechsel (Satellit)
    await evalJs(`switchView('erfassen'); await new Promise(r=>setTimeout(r,300)); map.invalidateSize(); Object.values(baseLayers).forEach(l=>map.removeLayer(l)); baseLayers['Satellit (Esri)'].addTo(map); map.setView([${LAT},${LON}],14); await new Promise(r=>setTimeout(r,2500));`, sid);
    const tilesLoaded = await evalJs(`return document.querySelectorAll('#map img.leaflet-tile-loaded, #map img.leaflet-tile').length;`, sid);
    check('Karten-Kacheln laden (Layer-Wechsel)', tilesLoaded > 0, 'tiles=' + tilesLoaded);
    await shot('04-satellit', sid);

    // 10) Daten-Ansicht
    await evalJs(`switchView('daten'); await new Promise(r=>setTimeout(r,300));`, sid);
    await shot('05-daten', sid);

    // 11) Service Worker
    const sw = await evalJs(`const r = await navigator.serviceWorker.getRegistration(); return r ? (r.active?'active':(r.installing?'installing':'waiting')) : 'none';`, sid);
    check('Service Worker registriert', sw !== 'none', 'state=' + sw);

    // 12) Editierbarkeit der Auto-Werte + manuelle Lawinenstufe
    await evalJs(`switchView('erfassen'); await new Promise(r=>setTimeout(r,200));`, sid);
    const editor = await evalJs(`
      document.getElementById('btnAutoEdit').click(); await new Promise(r=>setTimeout(r,150));
      const box = document.getElementById('autoEditor');
      const inputs = box.querySelectorAll('input[data-k]').length;
      const hasAvy = !!box.querySelector('select[data-avy]');
      const t = box.querySelector('input[data-k=temp]'); t.value='-7'; t.dispatchEvent(new Event('change'));
      const s = box.querySelector('select[data-avy]'); s.value='3'; s.dispatchEvent(new Event('change'));
      return JSON.stringify({inputs, hasAvy, temp:draft.auto.temp, tempSt:draft.auto.wxStatus, avy:draft.auto.avyLevel, avySt:draft.auto.avyStatus});
    `, sid);
    const ed = JSON.parse(editor);
    check('Auto-Werte editierbar (Editor mit Feldern + Lawinen-Select)', ed.inputs >= 10 && ed.hasAvy, JSON.stringify({inputs:ed.inputs, avy:ed.hasAvy}));
    check('Manuelle Überschreibung übernommen + als „manuell" markiert', ed.temp === -7 && ed.tempSt === 'manual' && ed.avy === 3 && ed.avySt === 'manual', JSON.stringify(ed));
    await shot('06-editor', sid);

    // 13) Privacy-Hinweis: beim Start sichtbar, schließbar (gemerkt), per ℹ︎ toggelbar
    const priv = await evalJs(`
      const p = document.getElementById('privacy');
      const firstLoad = getComputedStyle(p).display;
      document.getElementById('privacyClose').click(); const closed = getComputedStyle(p).display;
      const seen = localStorage.getItem('gf-privacy-seen');
      document.getElementById('infoBtn').click(); const reopened = getComputedStyle(p).display;
      document.getElementById('infoBtn').click(); const reclosed = getComputedStyle(p).display;
      return JSON.stringify({firstLoad, closed, seen, reopened, reclosed});
    `, sid);
    const pv = JSON.parse(priv);
    check('Privacy-Hinweis: Start sichtbar, schließbar+gemerkt, ℹ︎-toggelbar ([hidden] wirkt)',
      pv.firstLoad !== 'none' && pv.closed === 'none' && pv.seen === '1' && pv.reopened !== 'none' && pv.reclosed === 'none', JSON.stringify(pv));

    // 14) Foto-Import via dataURL (lokaler atob-Pfad, offline-fest)
    const pimp = await evalJs(`
      const px='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
      const all=await dbGetAll();
      const e={...all[0], id:'photo-imp', area:'FotoImport', photos:[{id:'p1',w:1,h:1,type:'image/png',dataUrl:px}]};
      const file=new File([JSON.stringify({entries:[e]})],'p.json',{type:'application/json'});
      await importJson(file);
      const got=(await dbGetAll()).find(x=>x.id==='photo-imp');
      return JSON.stringify({hasPhoto: !!(got&&got.photos.length===1), isBlob: !!(got&&got.photos[0]&&got.photos[0].blob instanceof Blob), size: got&&got.photos[0]?got.photos[0].blob.size:0});
    `, sid);
    const pi = JSON.parse(pimp);
    check('Foto-Import dekodiert dataURL→Blob (ohne fetch, offline-fest)', pi.hasPhoto && pi.isBlob && pi.size > 0, JSON.stringify(pi));

    // 15) Service-Worker-Precache vollständig (App-Shell offline verfügbar)
    const cache = await evalJs(`
      const names = await caches.keys();
      const core = names.find(n=>n.startsWith('gf-core-'));
      const c = await caches.open(core);
      const want = ['index.html','app.js','styles.css','manifest.webmanifest','vendor/leaflet/leaflet.js','vendor/leaflet/leaflet.css','vendor/leaflet/images/marker-icon.png','icons/icon-192.png','icons/icon-maskable-512.png'];
      const have = {}; for (const w of want) have[w] = !!(await c.match('./'+w, { ignoreSearch: true }));
      return JSON.stringify({core, missing: want.filter(w=>!have[w])});
    `, sid);
    const ca = JSON.parse(cache);
    check('SW-Precache enthält komplette App-Shell', ca.missing.length === 0, 'cache=' + ca.core + (ca.missing.length ? ' MISSING ' + ca.missing.join(',') : ''));

    // 16) Offline → Online-Werte als „nachzuladen" markiert (keine Fehler)
    const off = await evalJs(`
      Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>false});
      window.dispatchEvent(new Event('offline'));
      newDraft(); draft.auto.lat=46.0; draft.auto.lon=7.75; draft.auto.locSource='manuell'; draft.auto.locTs=new Date().toISOString();
      await enrichObj(draft.auto, draft.createdAt);
      window.__offId = draft.id; await dbPut(draft);
      return JSON.stringify({wx:draft.auto.wxStatus, ele:draft.auto.eleStatus, riv:draft.auto.rivStatus, avy:draft.auto.avyStatus, badge: document.getElementById('netBadge').textContent.trim()});
    `, sid);
    const of = JSON.parse(off);
    check('Offline: Standort erfasst, Online-Werte „nachzuladen"', of.wx === 'pending' && of.ele === 'pending' && of.riv === 'pending' && /Offline/.test(of.badge), JSON.stringify(of));

    // 17) Reconnect → automatisch ergänzt
    await evalJs(`
      Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>true});
      window.dispatchEvent(new Event('online'));
    `, sid);
    let recon = {};
    for (let i = 0; i < 12; i++) { await sleep(1000); recon = JSON.parse(await evalJs(`const e=await dbGet(window.__offId); return JSON.stringify({wx:e&&e.auto.wxStatus, ele:e&&e.auto.eleStatus});`, sid)); if (recon.wx === 'live') break; }
    check('Reconnect: „nachzuladen"-Werte automatisch ergänzt', recon.wx === 'live' && recon.ele === 'live', JSON.stringify(recon));

    // 18) Beobachtungen als Marker auf der Karte
    const marks = await evalJs(`
      Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>true});
      switchView('erfassen'); await new Promise(r=>setTimeout(r,300));
      document.getElementById('btnFitEntries').click(); await new Promise(r=>setTimeout(r,700));
      const pins = document.querySelectorAll('#map .map-pin').length;
      // ersten Marker antippen -> Popup mit Datum + Detail-Button
      let popup=0, detail=0;
      const mk = document.querySelector('#map .leaflet-marker-icon .map-pin');
      if (mk) { mk.closest('.leaflet-marker-icon').click(); await new Promise(r=>setTimeout(r,300));
        popup = document.querySelectorAll('.leaflet-popup .map-pop').length;
        const ob = document.querySelector('.leaflet-popup .map-pop button');
        if (ob) { ob.click(); await new Promise(r=>setTimeout(r,250)); detail = document.getElementById('overlay').classList.contains('open')?1:0; document.getElementById('btnCloseDetail')?.click(); }
      }
      return JSON.stringify({pins, popup, detail});
    `, sid);
    const mk = JSON.parse(marks);
    check('Beobachtungen als Marker (Popup mit Datum → Detail)', mk.pins >= 1 && mk.popup >= 1 && mk.detail === 1, JSON.stringify(mk));
    await shot('07-karte-marker', sid);

    // 19) Amtliches Lawinen-Overlay (CH SilvaProtect) lädt Kacheln
    const ovl = await evalJs(`
      switchView('erfassen'); await new Promise(r=>setTimeout(r,200));
      const have = Object.keys(overlays);
      const k = have.find(x=>x.includes('SilvaProtect'));
      overlays[k].addTo(map); map.setView([46.8,9.83],13); await new Promise(r=>setTimeout(r,3000));
      const tiles = [...document.querySelectorAll('#map img.leaflet-tile')].filter(i=>i.src.includes('silvaprotect-lawinen')).length;
      const st = have.some(x=>x.includes('Südtirol'));
      return JSON.stringify({overlays: have.length, ch: tiles, southTyrol: st});
    `, sid);
    const ov = JSON.parse(ovl);
    check('Lawinen-Overlays vorhanden + CH-Kataster lädt Kacheln', ov.overlays >= 4 && ov.ch >= 1 && ov.southTyrol, JSON.stringify(ov));
    await shot('08-overlay', sid);

    // 20) Moderner Icon-Picker (12 SVG-Icons, Auswahl)
    await evalJs(`switchView('erfassen'); await new Promise(r=>setTimeout(r,150)); document.getElementById('hazardPick').click(); await new Promise(r=>setTimeout(r,200));`, sid);
    await shot('09-picker', sid);
    const pick = await evalJs(`
      const open = document.getElementById('hazardOverlay').classList.contains('open');
      const cells = document.querySelectorAll('#hazardGrid .haz-cell').length;
      const svgs = document.querySelectorAll('#hazardGrid .haz-svg').length;
      document.querySelector('#hazardGrid .haz-cell[data-id=glof]').click(); await new Promise(r=>setTimeout(r,200));
      return JSON.stringify({open, cells, svgs, hazard: draft.hazard, name: document.getElementById('hpName').textContent.trim(), closed: !document.getElementById('hazardOverlay').classList.contains('open')});
    `, sid);
    const pk = JSON.parse(pick);
    check('Icon-Picker: 12 SVG-Icons, Auswahl übernommen', pk.open && pk.cells === 12 && pk.svgs === 12 && pk.hazard === 'glof' && pk.closed, JSON.stringify(pk));

    // 21+22) Zone mit „Stift" zeichnen (synthetische Pointer-Events), Fläche, speichern
    const draw = await evalJs(`
      newDraft(); document.getElementById('hazard').value='lawinen'; draft.hazard='lawinen'; renderMeasures(); updateHazardPick();
      draft.auto.lat=46.8; draft.auto.lon=9.83; draft.auto.locSource='manuell'; draft.auto.locTs=new Date().toISOString();
      switchView('erfassen'); map.setView([46.8,9.83],14); await new Promise(r=>setTimeout(r,500));
      document.getElementById('btnDraw').click();
      const c=map.getContainer(); const r=c.getBoundingClientRect();
      const pe=(t,x,y)=>c.dispatchEvent(new PointerEvent(t,{bubbles:true,cancelable:true,pointerId:1,pointerType:'pen',clientX:r.left+x,clientY:r.top+y}));
      pe('pointerdown',70,60); pe('pointermove',150,72); pe('pointermove',162,150); pe('pointermove',72,140); pe('pointerup',72,140);
      await new Promise(r=>setTimeout(r,300));
      return JSON.stringify({pts: draft.zone?draft.zone.length:0, area: draft.zone?+polygonAreaHa(draft.zone).toFixed(2):0, bar: !document.getElementById('zoneBar').hidden, glyphs: document.querySelectorAll('.haz-svg').length, drawingOff: !document.getElementById('map').classList.contains('drawing')});
    `, sid);
    const dz = JSON.parse(draw);
    await shot('10-zone', sid);
    const savedZoneRes = await evalJs(`
      document.getElementById('entryForm').requestSubmit(); await new Promise(r=>setTimeout(r,500));
      const e=(await dbGetAll()).find(x=>x.zone&&x.zone.length>=3&&x.hazard==='lawinen');
      return JSON.stringify({savedZone: e?e.zone.length:0, savedArea: e?+polygonAreaHa(e.zone).toFixed(2):0});
    `, sid);
    const sv2 = JSON.parse(savedZoneRes);
    check('Moderne SVG-Icons aktiv (Picker + Marker)', dz.glyphs >= 12, 'haz-svg=' + dz.glyphs);
    check('Zone zeichnen (Stift): Polygon + Fläche + gespeichert', dz.pts >= 3 && dz.area > 0 && dz.bar && dz.drawingOff && sv2.savedZone >= 3, JSON.stringify({ ...dz, ...sv2 }));

    // 23) Einschätzungs-Schieber (Grün→Gelb→Rot, Feinwert + Reset)
    await evalJs(`newDraft(); switchView('erfassen'); await new Promise(r=>setTimeout(r,150)); const ar=document.getElementById('ampelRange'); ar.value='75'; ar.dispatchEvent(new Event('input'));`, sid);
    await shot('11-slider', sid);
    const slider = await evalJs(`
      const ar=document.getElementById('ampelRange');
      const set=v=>{ ar.value=String(v); ar.dispatchEvent(new Event('input')); };
      set(10); const a=ampelCat(draft.ampelValue);
      set(50); const b=ampelCat(draft.ampelValue);
      set(90); const c=ampelCat(draft.ampelValue); const lbl=document.getElementById('ampelLabel').textContent;
      const col=getComputedStyle(ar.closest('.ampel-slider')).getPropertyValue('--thumb').trim();
      document.getElementById('ampelClear').click();
      return JSON.stringify({a,b,c,lbl,col,cleared:draft.ampelValue,lbl2:document.getElementById('ampelLabel').textContent.trim()});
    `, sid);
    const sl = JSON.parse(slider);
    check('Einschätzungs-Schieber: Wort-Label „Nicht sicher", Farbe, Reset', sl.a === 'gruen' && sl.b === 'gelb' && sl.c === 'rot' && /Nicht sicher/.test(sl.lbl) && /^rgb/.test(sl.col) && sl.cleared === null && /Keine/.test(sl.lbl2), JSON.stringify(sl));

    // 24) Foto: Kamera + Galerie getrennt, Thumb antippen → Lightbox groß
    const photo = await evalJs(`
      switchView('erfassen'); await new Promise(r=>setTimeout(r,150));
      const cam = !!document.getElementById('cameraInput') && document.getElementById('cameraInput').hasAttribute('capture');
      const gal = !!document.getElementById('photoInput') && !document.getElementById('photoInput').hasAttribute('capture');
      const px='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
      const bin=atob(px); const bytes=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
      draft.photos=[{id:'p1',blob:new Blob([bytes],{type:'image/png'}),w:1,h:1,type:'image/png'}];
      renderPhotos();
      const thumb=document.querySelector('#photoRow .thumb img');
      if(thumb) thumb.click(); await new Promise(r=>setTimeout(r,150));
      const open=document.getElementById('lightbox').classList.contains('open');
      const hasSrc=(document.getElementById('lightboxImg').src||'').startsWith('blob:');
      document.getElementById('lightbox').click(); await new Promise(r=>setTimeout(r,100));
      const closed=!document.getElementById('lightbox').classList.contains('open');
      return JSON.stringify({cam,gal,thumb:!!thumb,open,hasSrc,closed});
    `, sid);
    const ph2 = JSON.parse(photo);
    check('Foto: Kamera+Galerie getrennt, Thumb→Lightbox (groß)', ph2.cam && ph2.gal && ph2.thumb && ph2.open && ph2.hasSrc && ph2.closed, JSON.stringify(ph2));
    await evalJs(`document.getElementById('photoRow').scrollIntoView({block:'center'}); await new Promise(r=>setTimeout(r,250));`, sid);
    await shot('12-photobuttons', sid);

    // Konsole
    const realErrors = consoleErrors.filter(e => !/Failed to load resource/.test(e));
    check('Keine JS-/Laufzeitfehler (benigne Tile-Ladefehler ignoriert)', realErrors.length === 0, realErrors.slice(0, 6).join(' | ') || `(${consoleErrors.length} benigne Tile-Fehler ignoriert)`);

    const passed = results.filter(r => r.ok).length;
    console.log(`\n==== ${passed}/${results.length} PASS ====`);
    if (consoleErrors.length) { console.log('CONSOLE ERRORS:'); consoleErrors.slice(0, 12).forEach(e => console.log('  ' + e)); }
  } catch (e) {
    console.log('FATAL', e.message); console.log(e.stack);
  } finally {
    try { chrome.kill('SIGKILL'); } catch {}
    process.exit(0);
  }
})();
