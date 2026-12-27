// Prüft ohne Netz und Browser, ob Online-Werte zum Ort und zur Zeit eines Eintrags passen: node tools/gf-werte.mjs
import { readFileSync } from 'node:fs';
const lies = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const src = lies('app.js'), regionen = JSON.parse(lies('lawinenregionen.json'));
const teil = (von, bis) => { const a = src.indexOf(von), b = src.indexOf(bis, a); if (a < 0 || b < 0) throw new Error('nicht gefunden: ' + von); return src.slice(a, b); };
let online = true, stufen = {}, kaputt = null, urls = [];
const antwort = j => ({ ok: true, json: async () => structuredClone(j) });
const holen = async u => {
  u = String(u); urls.push(u);
  if (kaputt && kaputt.test(u)) throw new Error('Netz');
  if (u.includes('lawinenregionen.json')) return antwort(regionen);
  if (u.includes('.ratings.json')) return antwort({ maxDangerRatings: stufen });
  if (u.includes('flood-api')) { const t = (u.match(/start_date=([\d-]+)/) || [])[1] || 'heute'; return antwort({ daily: { time: [t], river_discharge: [4.2] } }); }
  if (u.includes('api.open-meteo')) {
    const w = { temperature_2m: 5, wind_speed_10m: 1, wind_gusts_10m: 2, wind_direction_10m: 90, precipitation: 0, cloud_cover: 10, weather_code: 0, freezing_level_height: 2000 }, h = (u.match(/start_hour=([^&]+)/) || [])[1];
    return antwort(h ? { elevation: 800, hourly: Object.fromEntries([['time', [decodeURIComponent(h)]], ...Object.entries(w).map(([k, v]) => [k, [v - 10]])]) } : { elevation: 800, current: { time: '2026-01-01T12:00', ...w } });
  }
  if (u.includes('nve.no')) return antwort([{ DangerLevel: '2', RegionName: 'Tromsø' }]);
  return { ok: false, status: 404, json: async () => ({}) };
};
const code = 'const nowISO=()=>new Date().toISOString();' + teil('const num =', '\n') + '\n' + teil('const hatOrt', '\n') + '\n' + teil('const AVY_DANGER', '/* ---------- Tile-Layer') + teil('function blankAuto', 'function newDraft')
  + teil('const WX_WERTE', '/* -- Gebiet/Name') + teil('function haversine', 'async function reverseGeocode') + teil('/* -- Lawinen:', '// Serialisiert') + teil('const WMO =', 'const COMPASS')
  + ';return {enrichObj,blankAuto,WMO}';
const app = new Function('fetch', 'isOnline', code)(holen, () => online);
let rot = 0; const pruefe = (n, ok, i = '') => { if (!ok) rot++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${i ? '  — ' + i : ''}`); };
const eintrag = async (lat, lon, wann, a = app.blankAuto()) => { a.lat = lat; a.lon = lon; urls = []; await app.enrichObj(a, false, wann); return a; };
const kurz = a => `${a.avyLevel} ${a.avyStatus} ${a.avyRegion}`;

// Jede Region bekommt Stufe 1, nur die gesuchte Stufe 4: So fällt auf, wenn eine andere Region oder ein Höchstwert gezeigt wird
const orte = { 'Oberstdorf': [47.41, 10.28, 'DE-BY'], 'Lech': [47.21, 10.14, 'AT-08'], 'Chamonix': [45.92, 6.87, 'FR'], 'Courmayeur': [45.79, 6.97, 'IT-23'], 'Livigno': [46.54, 10.13, 'IT-25'], 'Innsbruck Nordkette': [47.31, 11.38, 'AT-07'],
  'Watzmann': [47.55, 12.92, 'DE-BY'], 'Cortina': [46.54, 12.13, 'IT-34'], 'Hochschwab': [47.62, 15.14, 'AT-06'], 'Rax': [47.70, 15.72, 'AT-03'], 'Triglav': [46.38, 13.84, 'SI'], 'Macugnaga': [45.97, 7.95, 'IT-21'], 'Zermatt': [46.02, 7.75, 'CH'], 'Écrins': [44.92, 6.36, 'FR'] };
for (const [n, [la, lo, dienst]] of Object.entries(orte)) {
  stufen = Object.fromEntries(regionen.regionen.map(r => [r[0], r[0].startsWith(dienst) ? 2 : 4]));
  const a = await eintrag(la, lo); pruefe(`${n}: Stufe der eigenen Region, nicht der Nachbarn`, a.avyLevel === 2 && a.avyPrecise && !!a.avyRegion, kurz(a));
}
stufen = Object.fromEntries(regionen.regionen.map(r => [r[0], 4]));
let a = await eintrag(48.14, 11.58); pruefe('München: außerhalb der Warnregionen keine Stufe', a.avyLevel == null && a.avyStatus === 'na', kurz(a));
stufen = {}; a = await eintrag(47.41, 10.28); pruefe('Kein Bulletin für den Tag: keine Stufe, aber Verweis', a.avyLevel == null && a.avyStatus === 'failed' && !!a.avyLink?.url, kurz(a));
stufen = { 'DE-BY-10': 9 }; a = await eintrag(47.41, 10.28); pruefe('Unsinnige Stufe wird nicht übernommen', a.avyLevel == null, kurz(a));
a = await eintrag(69.65, 18.95); pruefe('Norwegen weiter über Varsom', a.avyLevel === 2 && a.avyPrecise && a.avyRegion === 'Tromsø', kurz(a));

// Nachgeladene Werte gehören zum Zeitpunkt des Eintrags
stufen = Object.fromEntries(regionen.regionen.map(r => [r[0], 3]));
const vor = new Date(Date.now() - 3 * 864e5), tag = vor.toLocaleDateString('sv');
a = await eintrag(47.41, 10.28, vor.toISOString());
pruefe('Alter Eintrag: Wetter der damaligen Stunde', a.temp === -5 && Math.abs(new Date(a.wxTs) - vor) <= 31 * 6e4, `${a.temp} °C, ${a.wxTs}`);
pruefe('Alter Eintrag: Lawinenstufe des damaligen Tages', urls.some(u => u.includes(`${tag}.ratings.json`)) && a.avyLevel === 3);
pruefe('Alter Eintrag: Abfluss des damaligen Tages', a.rivTs === tag && a.river === 4.2, a.rivTs);
a = await eintrag(69.65, 18.95, vor.toISOString()); pruefe('Alter Eintrag in Norwegen: Stufe des damaligen Tages', urls.some(u => u.includes('nve.no') && u.endsWith(`/${tag}/${tag}`)));
a = await eintrag(47.41, 10.28, new Date(Date.now() - 6e5).toISOString()); pruefe('Frischer Eintrag: aktuelles Wetter', a.temp === 5);

// Werte eines früheren Orts dürfen nicht am neuen hängen bleiben
a = await eintrag(47.41, 10.28); online = false; await eintrag(46.02, 7.75, undefined, a); online = true;
pruefe('Ort offline verschoben: alte Werte weg, zum Nachladen vorgemerkt', a.temp == null && a.avyLevel == null && a.river == null && a.ele == null && ['wx', 'avy', 'riv', 'ele'].every(k => a[k + 'Status'] === 'pending'), JSON.stringify([a.temp, a.avyLevel, a.river, a.ele, a.wxStatus]));
a = await eintrag(47.41, 10.28); kaputt = /ratings|open-meteo/; await eintrag(46.02, 7.75, undefined, a); kaputt = null;
pruefe('Ort verschoben, Dienste gestört: keine Werte vom alten Ort', a.temp == null && a.avyLevel == null && a.river == null, JSON.stringify([a.temp, a.avyLevel, a.river]));
a = await eintrag(47.41, 10.28); online = false; await eintrag(47.4101, 10.2801, undefined, a); online = true; pruefe('Wenige Meter GPS-Schwankung löschen nichts', a.temp === 5 && a.wxStatus === 'live');
a = await eintrag(47.41, 10.28); a.temp = -7; a.wxStatus = 'manual'; a.avyLevel = 5; a.avyStatus = 'manual'; await eintrag(46.02, 7.75, undefined, a); pruefe('Von Hand Eingetragenes bleibt', a.temp === -7 && a.avyLevel === 5);
pruefe('Wettercode 96 und 99 nach WMO-Tabelle', /Hagel/.test(app.WMO[96][0]) && /starke[rm]? Hagel/i.test(app.WMO[99][0]), app.WMO[99][0]);
console.log(rot ? `${rot} rot` : 'alles grün'); process.exit(rot ? 1 : 0);
