// Baut lawinenregionen.json: Grenzen der Lawinenwarnregionen im Alpenraum, vereinfacht für die App.
// Quelle: https://gitlab.com/eaws/eaws-regions (CC0). Vor jeder Wintersaison neu laufen lassen: node tools/lawinenregionen.mjs
import { writeFileSync } from 'node:fs';
const BASIS = 'https://gitlab.com/eaws/eaws-regions/-/raw/master/public/';
const GEBIETE = ['AT-02','AT-03','AT-04','AT-05','AT-06','AT-07','AT-08','CH','DE-BY','FR','IT-21','IT-23','IT-25','IT-25-SO-LI','IT-32-BZ','IT-32-TN','IT-34','IT-36','SI'];
const TOLERANZ = 0.0012;               // Grad, rund 90 bis 130 m
const hole = async p => { const r = await fetch(BASIS + p); if (!r.ok) throw new Error(p + ' ' + r.status); return r.json(); };
const heute = new Date().toLocaleDateString('sv');
const [namen, ...dateien] = await Promise.all([hole('micro-regions_names/de.json'), ...GEBIETE.map(g => hole(`micro-regions/${g}_micro-regions.geojson.json`))]);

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
const roh = dateien.flatMap(d => d.features).filter(f => (f.properties.start_date || '') <= heute && heute < (f.properties.end_date || '9999'))
  .map(f => ({ id: f.properties.id, name: namen[f.properties.id] || f.properties.id, ringe: ringe(f.geometry) }));
// Ganzzahlen in 1/10000 Grad (rund 10 m), je Ring flach: Länge, Breite, Länge, Breite …
const regionen = roh.map(r => [r.id, r.name, r.ringe.map(duenner).filter(p => p.length > 3).map(p => p.flatMap(([x, y]) => [Math.round(x * 1e4), Math.round(y * 1e4)]))]);

// Gegenprobe: zufällige Orte in den Originalgrenzen und in den vereinfachten nachschlagen
const drin = (x, y, rs, n) => { let ja = false; for (const r of rs) for (let i = 0, l = n(r), j = l - 1; i < l; j = i++) { const [xi, yi] = r.p(i), [xj, yj] = r.p(j); if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) ja = !ja; } return ja; };
const kasten = rs => { let a = [1e9, 1e9, -1e9, -1e9]; for (const r of rs) for (let i = 0; i < r.n; i++) { const [x, y] = r.p(i); a = [Math.min(a[0], x), Math.min(a[1], y), Math.max(a[2], x), Math.max(a[3], y)]; } return a; };
const A = roh.map(r => { const rs = r.ringe.map(q => ({ n: q.length, p: i => q[i] })); return { id: r.id, rs, k: kasten(rs) }; });
const B = regionen.map(r => { const rs = r[2].map(q => ({ n: q.length / 2, p: i => [q[2 * i] / 1e4, q[2 * i + 1] / 1e4] })); return { id: r[0], rs, k: kasten(rs) }; });
const finde = (L, x, y) => L.filter(r => x >= r.k[0] && x <= r.k[2] && y >= r.k[1] && y <= r.k[3] && drin(x, y, r.rs, q => q.n)).map(r => r.id).sort().join();
let gleich = 0, n = 0;
for (let i = 0; i < 40000; i++) { const x = 5 + Math.random() * 11.5, y = 43.8 + Math.random() * 4.2, a = finde(A, x, y); if (!a) continue; n++; if (a === finde(B, x, y)) gleich++; }
const anteil = gleich / n;
const text = JSON.stringify({ quelle: 'EAWS Regions, CC0, gitlab.com/eaws/eaws-regions', stand: heute, regionen });
console.log(`${regionen.length} Regionen, ${(text.length / 1024).toFixed(0)} kB, gleiche Region an ${(anteil * 100).toFixed(2)} % von ${n} Orten`);
if (anteil < 0.98) { console.error('Zu ungenau, Datei nicht geschrieben'); process.exit(1); }
writeFileSync(new URL('../lawinenregionen.json', import.meta.url), text);
