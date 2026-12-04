// Aperçu : une image par scène à une ou plusieurs fractions de sa durée. Usage : node preview.mjs 0.5,0.95 [scène…]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const TL = JSON.parse(fs.readFileSync('build/timeline.json'));
const fracs = (process.argv[2] || '0.9').split(',').map(Number), only = process.argv.slice(3);
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] });
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text() + ' @ ' + (m.location()?.url || '')); });
await p.goto('http://127.0.0.1:8780/stage/index.html?v=' + Date.now()); await p.waitForFunction(() => window.ready, null, { timeout: 20000 });
fs.mkdirSync('build/preview', { recursive: true });
for (const s of TL.scenes) { if (only.length && !only.includes(s.id)) continue;
  for (const f of fracs) { await p.evaluate(t => window.seek(t), s.start + s.duration * f); await p.screenshot({ path: `build/preview/${s.id}_${Math.round(f * 100)}.jpg`, type: 'jpeg', quality: 80 }); } }
console.log('erreurs', [...new Set(errs)].slice(0, 8)); await b.close();
