import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const BASE = 'https://alpinwelten.github.io/gefahren-feldbuch/';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9444;
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, '--disable-gpu', '--no-first-run', '--user-data-dir=/tmp/gf-live-prof', '--no-sandbox'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ws, id = 0; const pending = new Map(); const errs = [];
const rpc = (method, params = {}, sessionId) => new Promise((res, rej) => { const mid = ++id; pending.set(mid, { res, rej }); ws.send(JSON.stringify({ id: mid, method, params, ...(sessionId ? { sessionId } : {}) })); setTimeout(() => pending.has(mid) && (pending.delete(mid), rej(new Error('timeout ' + method))), 30000); });
const ev = async (e, sid) => { const r = await rpc('Runtime.evaluate', { expression: `(async()=>{${e}})()`, awaitPromise: true, returnByValue: true }, sid); return r.result?.result?.value; };
(async () => {
  try {
    let ver; for (let i = 0; i < 40; i++) { try { ver = await (await fetch(`http://localhost:${PORT}/json/version`)).json(); break; } catch { await sleep(250); } }
    ws = new WebSocket(ver.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m); } else if (m.method === 'Runtime.exceptionThrown') errs.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errs.push((m.params.args || []).map(a => a.value ?? a.description).join(' ')); };
    await rpc('Browser.grantPermissions', { permissions: ['geolocation'] });
    const t = await rpc('Target.createTarget', { url: 'about:blank' });
    const a = await rpc('Target.attachToTarget', { targetId: t.result.targetId, flatten: true }); const sid = a.result.sessionId;
    await rpc('Page.enable', {}, sid); await rpc('Runtime.enable', {}, sid);
    await rpc('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, sid);
    await rpc('Emulation.setGeolocationOverride', { latitude: 46.0207, longitude: 7.7491, accuracy: 18 }, sid);
    await rpc('Page.navigate', { url: BASE }, sid); await sleep(3500);
    await ev(`if(window.startGps)startGps();`, sid); await sleep(6000);
    const out = JSON.parse(await ev(`return JSON.stringify({title:document.title, map:!!window.map, hz:document.querySelectorAll('#hazard option').length, leaflet: typeof L, temp: draft&&draft.auto.temp, ele: draft&&draft.auto.ele, tiles: document.querySelectorAll('#map img.leaflet-tile').length, sw: (await navigator.serviceWorker.getRegistration())?(((await navigator.serviceWorker.getRegistration()).active)?'active':'reg'):'none', mani: !!document.querySelector('link[rel=manifest]')});`, sid));
    const ok = out.map && out.hz === 12 && out.leaflet === 'object' && out.tiles > 0 && out.sw !== 'none';
    console.log('LIVE @', BASE);
    console.log(JSON.stringify(out, null, 0));
    console.log('Konsolenfehler:', errs.length ? errs.slice(0, 5).join(' | ') : 'keine');
    console.log(ok && !errs.length ? '\n✅ LIVE OK — App lädt unter dem Pages-Unterpfad, Karte/Leaflet/SW/Auto-Werte funktionieren.' : '\n⚠️ Prüfen: ' + JSON.stringify(out));
    const shot = await rpc('Page.captureScreenshot', { format: 'png' }, sid); writeFileSync('/tmp/live-erfassen.png', Buffer.from(shot.result.data, 'base64'));
  } catch (e) { console.log('FATAL', e.message); } finally { try { chrome.kill('SIGKILL'); } catch {} process.exit(0); }
})();
