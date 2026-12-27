// Prüft ohne Netz und Browser, ob Online-Werte zum Ort und zur Zeit eines Eintrags passen: node tools/gf-werte.mjs
import { readFileSync } from 'node:fs';
const lies = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const src = lies('app.js'), regionen = JSON.parse(lies('lawinenregionen.json'));
const teil = (von, bis) => { const a = src.indexOf(von), b = src.indexOf(bis, a); if (a < 0 || b < 0) throw new Error('nicht gefunden: ' + von); return src.slice(a, b); };
let online = true, stufen = {}, kaputt = null, urls = [], bremse = null;
const antwort = j => ({ ok: true, json: async () => structuredClone(j) });
const holen = async u => {
  u = String(u); urls.push(u);
  if (bremse && bremse.wo.test(u)) await bremse.los;
  if (kaputt && kaputt.test(u)) throw new Error('Netz');
  if (u.includes('lawinenregionen.json')) return antwort(regionen);
  if (u.includes('.ratings.json')) return antwort({ maxDangerRatings: stufen });
  if (u.includes('/v1/elevation')) return antwort({ elevation: [812] });
  if (u.includes('flood-api')) { const t = (u.match(/start_date=([\d-]+)/) || [])[1] || 'heute'; return antwort({ daily: { time: [t], river_discharge: [4.2] } }); }
  if (u.includes('api.open-meteo')) {
    const w = { temperature_2m: 5, wind_speed_10m: 1, wind_gusts_10m: 2, wind_direction_10m: 90, precipitation: 0, cloud_cover: 10, weather_code: 0, freezing_level_height: 2000 }, h = (u.match(/start_hour=([^&]+)/) || [])[1];
    return antwort(h ? { elevation: 800, hourly: Object.fromEntries([['time', [decodeURIComponent(h)]], ...Object.entries(w).map(([k, v]) => [k, [k === 'weather_code' ? 3 : v - 10]])]) } : { elevation: 800, current: { time: '2026-01-01T12:00', ...w } });
  }
  if (u.includes('nve.no')) return antwort([{ DangerLevel: '2', RegionName: 'Tromsø' }]);
  return { ok: false, status: 404, json: async () => ({}) };
};
const code = teil('const nowISO', '\n') + '\n' + teil('const num =', '\n') + '\n' + teil('const hatOrt', '\n') + '\n' + teil('const AVY_DANGER', '/* ---------- Tile-Layer') + teil('function blankAuto', 'function newDraft')
  + teil('const WX_WERTE', '/* -- Gebiet/Name') + teil('function haversine', 'async function reverseGeocode') + teil('/* -- Lawinen:', '// Je Entwurf läuft') + teil('const WMO =', 'const COMPASS')
  + ';return {enrichObj,blankAuto,WMO,regionAm,tagVon,wxOffen,ladeRegionen}';
const app = new Function('fetch', 'isOnline', code)(holen, () => online);
let rot = 0; const pruefe = (n, ok, i = '') => { if (!ok) rot++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${i ? '  — ' + i : ''}`); };
const eintrag = async (lat, lon, wann, a = app.blankAuto()) => { a.lat = lat; a.lon = lon; urls = []; await app.enrichObj(a, wann); return a; };
const alle = n => Object.fromEntries(regionen.regionen.map(r => [r[0], n]));
const kurz = a => `${a.avyLevel} ${a.avyStatus} ${a.avyRegion}`, vorTagen = n => new Date(Date.now() - n * 864e5);
const OBERSTDORF = [47.41, 10.28], ZERMATT = [46.02, 7.75];

// Kennungen aus den ungekürzten EAWS-Grenzen. Nur die gesuchte Region hat Stufe 2, alle anderen 4: Jede Verwechslung fällt auf.
const orte = {"Oberstdorf": [47.41, 10.28, "DE-BY-12"], "Lech": [47.21, 10.14, "AT-08-03-02"], "Chamonix": [45.92, 6.87, "FR-03"], "Courmayeur": [45.79, 6.97, "IT-23-AO-14"], "Livigno": [46.54, 10.13, "IT-25-SO-LI"], "Innsbruck Nordkette": [47.31, 11.38, "AT-07-04-01"], "Watzmann": [47.55, 12.92, "DE-BY-60"], "Cortina": [46.54, 12.13, "IT-34-BL-02"], "Hochschwab": [47.62, 15.14, "AT-06-10-02"], "Rax": [47.7, 15.72, "AT-03-04"], "Triglav": [46.38, 13.84, "SI-7"], "Macugnaga": [45.97, 7.95, "IT-21-VB-01"], "Zermatt": [46.02, 7.75, "CH-4222"], "Écrins": [44.92, 6.36, "FR-16"]};
for (const [n, [la, lo, id]] of Object.entries(orte)) {
  stufen = { ...alle(4), [id]: 2 };
  const a = await eintrag(la, lo); pruefe(`${n}: Stufe der eigenen Region`, a.avyLevel === 2 && a.avyPrecise && a.avyRegionId === id, `${a.avyRegionId} ${kurz(a)}`);
}
stufen = alle(4);
let a = await eintrag(48.14, 11.58); pruefe('München: außerhalb der Warnregionen keine Stufe', a.avyLevel == null && a.avyStatus === 'na', kurz(a));
a = await eintrag(48.1702, 15.7303); pruefe('167 m außerhalb des Wienerwalds: keine Stufe', a.avyLevel == null && a.avyStatus === 'na', kurz(a));
stufen = {}; a = await eintrag(...OBERSTDORF); pruefe('Heute noch kein Bulletin: keine Stufe, Verweis, später noch einmal', a.avyLevel == null && a.avyStatus === 'failed' && !!a.avyLink?.url, kurz(a));
a = await eintrag(...OBERSTDORF, vorTagen(3)); pruefe('Vergangener Tag ohne Bulletin: endgültig, mit Verweis', a.avyStatus === 'na' && !!a.avyLink?.url && !!a.avyRegion, kurz(a));
stufen = { 'DE-BY-12': 3 }; a = await eintrag(...OBERSTDORF); const vorher = a.avyLevel; stufen = { 'DE-BY-12': 9 }; a = await eintrag(...OBERSTDORF); pruefe('Unsinnige Stufe wird nicht übernommen', vorher === 3 && a.avyLevel == null, `${vorher} dann ${kurz(a)}`);
a = await eintrag(69.65, 18.95); pruefe('Norwegen weiter über Varsom', a.avyLevel === 2 && a.avyPrecise && a.avyRegion === 'Tromsø', kurz(a));
kaputt = /nve\.no/; a = await eintrag(69.65, 18.95); kaputt = null; pruefe('Varsom nicht erreichbar: Verweis bleibt', a.avyStatus === 'failed' && /varsom/.test(a.avyLink?.url), kurz(a));

// Nachgeladene Werte gehören zum Zeitpunkt des Eintrags
stufen = alle(3);
const vor = vorTagen(3), hat = s => urls.some(u => u.includes(s));
a = await eintrag(...OBERSTDORF, vor.toISOString());
pruefe('Alter Eintrag: Wetter der damaligen Stunde', a.temp === -5 && Math.abs(new Date(a.wxTs) - vor) <= 31 * 6e4, `${a.temp} °C, ${a.wxTs}`);
pruefe('Alter Eintrag: Abfluss des damaligen Tages', a.rivTs === vor.toISOString().slice(0, 10) && a.river === 4.2, a.rivTs);
a = await eintrag(...OBERSTDORF, new Date(Date.now() - 6e5).toISOString()); pruefe('Vor 10 Minuten: aktuelles Wetter', a.temp === 5);
a = await eintrag(...OBERSTDORF, new Date(Date.now() - 50 * 6e4).toISOString()); pruefe('Vor 50 Minuten: damalige Stunde', a.temp === -5);
pruefe('Bulletin-Tag gilt am Berg, nicht am Handy', app.tagVon('2026-01-01T23:30:00Z') === '2026-01-02' && app.tagVon('2026-07-01T21:30:00Z') === '2026-07-01' && app.tagVon('2026-07-01T22:30:00Z') === '2026-07-02');
a = await eintrag(69.65, 18.95, '2026-12-01T23:30:00Z'); pruefe('Norwegen, alter Eintrag: Stufe des damaligen Tages', hat('/2026-12-02/2026-12-02'));
a = await eintrag(...OBERSTDORF, vorTagen(120).toISOString()); pruefe('Über 90 Tage alt: Höhe kommt, Wetter endgültig leer', a.ele === 812 && a.eleStatus === 'live' && a.temp == null && a.wxStatus === 'na', `${a.ele} ${a.wxStatus}`);

// Werte eines früheren Orts oder Tags dürfen nicht stehen bleiben
const leer = a => a.temp == null && a.avyLevel == null && a.river == null && a.ele == null;
a = await eintrag(...OBERSTDORF); online = false; await eintrag(...ZERMATT, undefined, a); online = true;
pruefe('Ort offline verschoben: alte Werte weg, zum Nachladen vorgemerkt', leer(a) && ['wx', 'avy', 'riv', 'ele'].every(k => a[k + 'Status'] === 'pending'));
a = await eintrag(...OBERSTDORF); kaputt = /./; await eintrag(...ZERMATT, undefined, a); kaputt = null; pruefe('Ort verschoben, Dienste gestört: keine Werte vom alten Ort', leer(a) && a.avyStatus === 'failed');
a = await eintrag(...OBERSTDORF); online = false; await eintrag(47.4101, 10.2801, undefined, a); online = true; pruefe('Wenige Meter GPS-Schwankung löschen nichts', a.temp === 5 && a.wxStatus === 'live' && a.avyLevel === 3);
a = await eintrag(47.41, 10.236); const r1 = a.avyRegionId; online = false; await eintrag(47.41, 10.237, undefined, a); online = true; pruefe('75 m über die Regionsgrenze, offline: Lawinenstufe weg, Wetter bleibt', r1 === 'DE-BY-11' && a.avyLevel == null && a.avyStatus === 'pending' && a.temp === 5, `${r1} dann ${kurz(a)}`);
a = await eintrag(...OBERSTDORF, vorTagen(1).toISOString()); online = false; await eintrag(...OBERSTDORF, new Date().toISOString(), a); online = true; pruefe('Gleicher Ort am nächsten Morgen, offline: Werte von gestern weg', a.temp == null && a.avyLevel == null && a.river == null && a.ele === 800 && a.avyStatus === 'pending');
a = await eintrag(...OBERSTDORF); kaputt = /./; await eintrag(...OBERSTDORF, undefined, a); kaputt = null; pruefe('Kurzer Netzfehler löscht keine gültigen Werte', a.avyLevel === 3 && a.temp === 5 && a.river === 4.2 && a.avyStatus === 'live');
a = await eintrag(...OBERSTDORF); a.lat = a.lon = null; await app.enrichObj(a); pruefe('Ort gelöscht: automatische Werte weg', leer(a) && a.wxStatus === 'idle');

a = await eintrag(48.1702, 15.7303); const na = a.avyStatus; online = false; await eintrag(48.1686, 15.7303, undefined, a); online = true; pruefe('Offline in eine Warnregion hineingerückt: Stufe vorgemerkt', na === 'na' && a.avyStatus === 'pending', `${na} dann ${a.avyStatus}`);
const alt = vorTagen(120).toISOString(); a = Object.assign(app.blankAuto(), { temp: 5, wxStatus: 'live', wxTs: alt, avyStatus: 'failed' }); await eintrag(...OBERSTDORF, alt, a); pruefe('Alter Eintrag mit gültigem Wetter behält Wert, Status und Zeit', a.temp === 5 && a.wxStatus === 'live' && a.wxTs === alt, `${a.wxStatus} ${a.wxTs}`);
for (const tag of ['2026-10-30', '2026-10-31', '2026-11-01']) pruefe(`Nockberge am ${tag}: Region vorhanden`, !!app.regionAm(regionen.regionen, 46.9, 13.8, tag));

// Handwerte
a = await eintrag(...OBERSTDORF); Object.assign(a, { river: 777, rivStatus: 'manual', avyLevel: 5, avyStatus: 'manual', temp: -7, hand: { temp: true }, wxStatus: 'manual', freezing: 1234, wxTs: null });
stufen = {}; await eintrag(...ZERMATT, undefined, a); pruefe('Handwerte bleiben, das übrige Wetter kommt vom neuen Ort', a.river === 777 && a.avyLevel === 5 && a.temp === -7 && a.freezing === 2000 && !app.wxOffen(a), JSON.stringify([a.river, a.avyLevel, a.temp, a.freezing]));
stufen = alle(3); a = await eintrag(...OBERSTDORF); a.ele = 2450; a.eleStatus = 'manual'; await eintrag(...ZERMATT, undefined, a); pruefe('Höhe von Hand: Wetter wird trotzdem geholt', a.ele === 2450 && a.temp === 5 && a.wxStatus === 'live');
a = await eintrag(...OBERSTDORF); Object.assign(a, { temp: -7, wind: 33, wxStatus: 'manual', hand: null }); await eintrag(...OBERSTDORF, undefined, a); pruefe('Alter Eintrag mit Wetter von Hand: alles bleibt', a.temp === -7 && a.wind === 33);

// Während der Abruf läuft
let los; const bremsen = wo => { bremse = { wo, los: new Promise(f => { los = f; }) }; };
a = app.blankAuto(); [a.lat, a.lon] = OBERSTDORF; bremsen(/./); let lauf = app.enrichObj(a); pruefe('Beim Speichern während des Abrufs vorgemerkt', ['wx', 'avy', 'riv', 'ele'].every(k => a[k + 'Status'] === 'pending'));
[a.lat, a.lon] = ZERMATT; bremse = null; los(); await lauf; pruefe('Ortswechsel während des Abrufs: Antwort für den alten Ort verworfen', leer(a) && a.avyRegion == null, kurz(a));
a = app.blankAuto(); [a.lat, a.lon] = OBERSTDORF; bremsen(/ratings|flood/); lauf = app.enrichObj(a); a.avyLevel = 5; a.avyStatus = 'manual'; a.river = 9; a.rivStatus = 'manual'; bremse = null; los(); await lauf; pruefe('Handwert während des Abrufs gewinnt', a.avyLevel === 5 && a.avyStatus === 'manual' && a.river === 9);
pruefe('Wettercode 96 und 99 nach WMO-Tabelle', /Hagel/.test(app.WMO[96][0]) && /starke[rm]? Hagel/i.test(app.WMO[99][0]), app.WMO[99][0]);
console.log(rot ? `${rot} rot` : 'alles grün'); process.exit(rot ? 1 : 0);
