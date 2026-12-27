// Baut lawinenregionen.json: Grenzen der Lawinenwarnregionen im Alpenraum, vereinfacht für die App.
// Quelle: https://gitlab.com/eaws/eaws-regions (CC0). Vor jeder Wintersaison neu laufen lassen: node tools/lawinenregionen.mjs
// Mit Ordner als Argument liest es von dort statt aus dem Netz (Aufbau wie public/ der Quelle).
import { readFileSync, writeFileSync } from 'node:fs';
const BASIS = 'https://gitlab.com/eaws/eaws-regions/-/raw/master/public/';
const GEBIETE = ['AT-02','AT-03','AT-04','AT-05','AT-06','AT-07','AT-08','CH','DE-BY','FR','IT-21','IT-23','IT-25','IT-25-SO-LI','IT-32-BZ','IT-32-TN','IT-34','IT-36','SI'];
const TOLERANZ = 0.0012;               // Grad, rund 90 bis 130 m
const hole = async (p, noch = 4) => {
  if (process.argv[2]) return JSON.parse(readFileSync(`${process.argv[2]}/${p}`, 'utf8'));
  const r = await fetch(BASIS + p);
  if (r.status === 429 && noch) { await new Promise(f => setTimeout(f, 1000 * (Number(r.headers.get('retry-after')) || 8))); return hole(p, noch - 1); } // GitLab drosselt
  if (!r.ok) throw new Error(p + ' ' + r.status); return r.json();
};
const AB = '2026-06-01';                // Einträge gibt es erst seit dem Start der App: ältere Grenzen braucht niemand
const heute = new Date().toLocaleDateString('sv');
const namen = await hole('micro-regions_names/de.json'), dateien = [];
for (const g of GEBIETE) dateien.push(await hole(`micro-regions/${g}_micro-regions.geojson.json`)); // nacheinander, sonst drosselt GitLab

// Douglas-Peucker; Länge auf die Breite der Alpen gestaucht, damit die Toleranz in beide Richtungen gleich ist
function duenner(p) {
  const K = 0.69, behalten = new Uint8Array(p.length); behalten[0] = behalten[p.length - 1] = 1;
  const stapel = [[0, p.length - 1]];
  while (stapel.length) {
    const [a, b] = stapel.pop(); let weit = 0, wo = -1;
    const ax = p[a][0] * K, ay = p[a][1], dx = p[b][0] * K - ax, dy = p[b][1] - ay, q = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      const x = p[i][0] * K - ax, y = p[i][1] - ay, t = q ? Math.max(0, Math.min(1, (x * dx + y * dy) / q)) : 0;
      const d = Math.hypot(x - t * dx, y - t * dy); if (d > weit) { weit = d; wo = i; }
    }
    if (weit > TOLERANZ) { behalten[wo] = 1; stapel.push([a, wo], [wo, b]); }
  }
  return p.filter((_, i) => behalten[i]);
}
const ringe = g => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).flat();
const roh = dateien.flatMap(d => d.features).filter(f => AB < (f.properties.end_date || '9999'))
  .map(f => ({ id: f.properties.id, name: namen[f.properties.id] || f.properties.id, ringe: ringe(f.geometry), von: f.properties.start_date || '', bis: f.properties.end_date || '' }))
  // Kleine zuerst: Livigno liegt innerhalb einer größeren Region, die App nimmt den ersten Treffer
  .map(r => ({ ...r, flaeche: r.ringe.reduce((s, q) => s + Math.abs(q.reduce((f, [x, y], i) => { const [u, v] = q[(i + 1) % q.length]; return f + x * v - u * y; }, 0)), 0) }))
  .sort((a, b) => a.flaeche - b.flaeche);
// Laut Quelle ist end_date der erste ungültige Tag, einzelne Einträge nennen aber den letzten gültigen: dann schließt ein Nachfolger erst einen Tag später an
const plusTag = d => new Date(Date.parse(d) + 864e5).toISOString().slice(0, 10), anfaenge = new Set(roh.map(r => r.id.slice(0, 5) + r.von));
for (const r of roh) if (r.bis && !anfaenge.has(r.id.slice(0, 5) + r.bis) && anfaenge.has(r.id.slice(0, 5) + plusTag(r.bis))) r.bis = plusTag(r.bis);
// Ganzzahlen in 1/10000 Grad (rund 10 m), je Ring flach: Länge, Breite, Länge, Breite …
const regionen = roh.map(r => [r.id, r.name, r.ringe.map(duenner).filter(p => p.length > 3).map(p => p.flatMap(([x, y]) => [Math.round(x * 1e4), Math.round(y * 1e4)])), r.von, r.bis]);

// Gegenprobe: zufällige Orte in den Originalgrenzen und in den vereinfachten nachschlagen
const drin = (x, y, rs, n) => { let ja = false; for (const r of rs) for (let i = 0, l = n(r), j = l - 1; i < l; j = i++) { const [xi, yi] = r.p(i), [xj, yj] = r.p(j); if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) ja = !ja; } return ja; };
const kasten = rs => { let a = [1e9, 1e9, -1e9, -1e9]; for (const r of rs) for (let i = 0; i < r.n; i++) { const [x, y] = r.p(i); a = [Math.min(a[0], x), Math.min(a[1], y), Math.max(a[2], x), Math.max(a[3], y)]; } return a; };
const A = roh.map(r => { const rs = r.ringe.map(q => ({ n: q.length, p: i => q[i] })); return { id: r.id, rs, k: kasten(rs) }; });
const B = regionen.map(r => { const rs = r[2].map(q => ({ n: q.length / 2, p: i => [q[2 * i] / 1e4, q[2 * i + 1] / 1e4] })); return { id: r[0], rs, k: kasten(rs) }; });
const gilt = (i, tag) => roh[i].von <= tag && tag < (roh[i].bis || '9999');
const finde = (L, x, y, tag = heute) => (L.find((r, i) => gilt(i, tag) && x >= r.k[0] && x <= r.k[2] && y >= r.k[1] && y <= r.k[3] && drin(x, y, r.rs, q => q.n)) || {}).id;
let gleich = 0, n = 0, innen = 0;
for (let i = 0; i < 40000; i++) { const x = 5 + Math.random() * 11.5, y = 43.8 + Math.random() * 4.2, a = finde(A, x, y); n++; if (a) innen++; if (a === finde(B, x, y)) gleich++; }
const anteil = gleich / n;
// Grenzwechsel: An keinem Stichtag darf Fläche verschwinden, sonst zeigt die App dort „kein Dienst“
const orte = Array.from({ length: 4000 }, () => [5 + Math.random() * 11.5, 43.8 + Math.random() * 4.2]);
const deckung = tag => orte.filter(([x, y]) => finde(B, x, y, tag)).length, soll = deckung(heute);
const tage = [...new Set(roh.flatMap(r => [r.von, r.bis]).filter(d => d > AB).flatMap(d => [new Date(Date.parse(d) - 864e5).toISOString().slice(0, 10), d]))].sort();
const luecken = tage.map(d => [d, deckung(d)]).filter(([, k]) => k < soll * 0.995);
console.log(`Stichtage ${tage.join(' ')}; Lücken: ${luecken.map(l => l.join(': ')).join(', ') || 'keine'} (Soll ${soll})`);
const text = JSON.stringify({ quelle: 'EAWS Regions, CC0, gitlab.com/eaws/eaws-regions', stand: heute, regionen });
console.log(`${regionen.length} Regionen, ${(text.length / 1024).toFixed(0)} kB, gleiche Region an ${(anteil * 100).toFixed(2)} % von ${n} Orten, davon ${innen} in einer Region`);
if (!(anteil > 0.99 && innen > 10000) || luecken.length) { console.error('Zu ungenau, Datei nicht geschrieben'); process.exit(1); }
writeFileSync(new URL('../lawinenregionen.json', import.meta.url), text);
