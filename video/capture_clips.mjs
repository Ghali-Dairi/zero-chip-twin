// Tournage des séquences de démonstration sur le vrai SCADA (Chrome headless + GPU Metal, capture CDP 1920×1080).
// Chaque séquence : images JPEG horodatées + marqueurs (clics, saisies, zones à mettre en valeur) pour le montage.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.SCADA_URL || 'http://127.0.0.1:8095';
const OUT = path.resolve('build/clips');
const only = process.argv.slice(2);

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
await page.goto(BASE + '/#vue');
await page.evaluate(() => fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user: 'ingenieur', password: 'ing2026' }) }));
// voix coupée pendant le tournage (la narration est ajoutée au montage)
await page.evaluate(() => { try { localStorage.setItem('ai.voice', '0'); } catch {} });

async function record(name, fn) {
  if (only.length && !only.includes(name)) return;
  const dir = path.join(OUT, name); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const cdp = await ctx.newCDPSession(page);
  const frames = [], markers = []; let t0 = null, n = 0;
  cdp.on('Page.screencastFrame', async f => {
    const t = f.metadata.timestamp; if (t0 === null) t0 = t;
    const file = `f_${String(++n).padStart(5, '0')}.jpg`; fs.writeFileSync(path.join(dir, file), Buffer.from(f.data, 'base64'));
    frames.push({ file, t: +(t - t0).toFixed(3) });
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
  const start = Date.now();
  const now = () => (Date.now() - start) / 1000;
  const mark = async (type, sel, label) => {
    let rect = null;
    if (sel) { const b = await page.locator(sel).first().boundingBox().catch(() => null); if (b) rect = [b.x, b.y, b.width, b.height].map(Math.round); }
    markers.push({ t: +now().toFixed(2), type, rect, label });
  };
  const click = async (sel, label) => { await mark('click', sel, label); await page.waitForTimeout(450); await page.locator(sel).first().click({ timeout: 5000 }); };
  const wait = ms => page.waitForTimeout(ms);
  const scroll = (y, ms) => page.evaluate(([y, ms]) => new Promise(r => { const m = document.querySelector('#main'), el = document.scrollingElement, s = el.scrollTop, t0 = performance.now();
    const f = () => { const k = Math.min(1, (performance.now() - t0) / ms), e = k < .5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2; el.scrollTop = s + (y - s) * e; if (k < 1) requestAnimationFrame(f); else r(); }; f(); }), [y, ms]);
  try { await fn({ click, mark, wait, scroll, now }); } catch (e) { console.error(name, 'ERREUR', e.message); }
  await cdp.send('Page.stopScreencast'); await cdp.detach();
  fs.writeFileSync(path.join(dir, 'clip.json'), JSON.stringify({ name, duration: frames.at(-1)?.t ?? 0, frames, markers }, null, 1));
  console.log(name, frames.length, 'images', (frames.at(-1)?.t ?? 0).toFixed(1) + ' s', markers.length, 'marqueurs');
}
const go = async (hash, settle = 2500) => { await page.goto(BASE + '/?v=' + Date.now() + '#' + hash); await page.waitForTimeout(settle); };
const waitPhase = async (txt, max = 60000) => { await page.waitForFunction(t => document.querySelector('#st-phase b')?.textContent === t, txt, { timeout: max }); };
const waitCutter = async (xmin, max = 60000) => { await page.waitForFunction(x => { const c = document.querySelector('#tag-x .tv')?.textContent; return c && +c.replace(',', '.') > x && document.querySelector('#st-phase b')?.textContent === 'Surfaçage'; }, xmin, { timeout: max }); };

// 1. Vue d'ensemble : un passage de fraise complet sur le synoptique
await go('vue', 1500);
await record('vue', async ({ mark, wait }) => {
  await waitPhase('Attente', 60000).catch(() => {}); await waitPhase('Surfaçage', 60000);
  await mark('focus', '#pid', 'synoptique'); await wait(9000);
  await mark('focus', '#portbars', 'vitesses par orifice'); await wait(9000);
  await mark('focus', '#kpis', 'indicateurs'); await wait(5000);
});

// 2. Jumeau 3D pendant l'usinage, caméra qui se déplace
await go('jumeau', 1000);
await waitPhase('Attente', 60000).catch(() => {}); await waitPhase('Surfaçage', 60000);
await record('jumeau', async ({ wait, mark }) => {
  await page.evaluate(() => window.__viewer?.view('iso')); await wait(5500);
  await mark('focus', '#hud', 'télémétrie'); await page.evaluate(() => window.__viewer?.view('face')); await wait(6000);
  await page.evaluate(() => window.__viewer?.view('pion')); await mark('focus', null, 'pion creux'); await wait(6000);
  await page.evaluate(() => window.__viewer?.view('iso')); await wait(4000);
});

// 3. Carte vivante : balayage IA puis zone critique
await go('carte', 3500);
await record('carte', async ({ click, wait, mark }) => {
  await wait(1200); await click('#btn-scan', 'Lancer le balayage IA'); await wait(5600);
  await mark('focus', '#scan-sum', 'résultat'); await wait(2500);
  await click('[data-z="Z1"]', 'Zone Z1'); await wait(4500);
  await click('[data-z="Z1"]', 'refermer'); await wait(2500);
});

// 4. Bouclier 2.0 : optimisation, coupe du pion, envoi de la recette
await go('bouclier', 2500);
await record('bouclier', async ({ click, wait, scroll, mark }) => {
  await wait(1000); await click('#btn-opt', 'Optimiser'); await wait(3000);
  await mark('focus', '#opt-body .grid.g4', 'résultats'); await wait(2500);
  await scroll(560, 2200); await wait(2500);
  await scroll(1100, 2200); await wait(1500);
  await click('#btn-send', 'Envoyer à l\'ESP32'); await wait(3500);
});

// 5. Scénarios : défilement de la solution ultime au catalogue
await go('scenarios', 2500);
await record('scenarios', async ({ wait, scroll, mark }) => {
  await mark('focus', '#scen .grid.g2', 'les deux solutions'); await wait(4500);
  await scroll(640, 3000); await wait(3500);
  await scroll(1300, 3000); await wait(3000);
  await scroll(0, 2000); await wait(1000);
});

// 6. Assistant IA : question écrite, réponse avec graphiques, puis rapport PDF
await go('scenarios', 2500);
await record('assistant', async ({ click, wait, mark }) => {
  await click('#btn-ai', 'Assistant IA'); await wait(1200);
  await mark('type', '#ai-input', 'question'); await page.locator('#ai-input').type('Que donnent les deux solutions ensemble ?', { delay: 38 });
  await wait(400); await page.keyboard.press('Enter'); await wait(5500);
  await page.evaluate(() => { const l = document.querySelector('#ai-log'); l.scrollTo({ top: l.scrollHeight, behavior: 'smooth' }); }); await wait(3000);
  await mark('type', '#ai-input', 'pdf'); await page.locator('#ai-input').type('Fais le rapport PDF des deux solutions', { delay: 38 });
  await wait(400); await page.keyboard.press('Enter'); await wait(5000);
  await mark('focus', '.ai-pdf', 'rapport PDF'); await wait(3000);
});

// 7. Carte : demande vocale/écrite d'un scan avec rendu Blender
await go('carte', 3000);
await record('assistant_scan', async ({ click, wait, mark }) => {
  await click('#btn-ai', 'Assistant IA'); await wait(900);
  await mark('type', '#ai-input', 'scan'); await page.locator('#ai-input').type('Lance le scan avec une image', { delay: 40 });
  await page.keyboard.press('Enter'); await wait(19000);
  await page.evaluate(() => { const l = document.querySelector('#ai-log'); l.scrollTo({ top: l.scrollHeight, behavior: 'smooth' }); }); await wait(3500);
});

// 8. Pièces : une pièce « passage bouché » et sa signature
await go('pieces', 2500);
await record('pieces', async ({ click, wait, mark }) => {
  await wait(1500);
  const blocked = await page.locator('#plist tr.click', { hasText: 'BLOCKED' }).first().count();
  if (blocked) { await mark('click', '#plist tr.click:has-text("BLOCKED")', 'pièce BLOCKED'); await wait(400); await page.locator('#plist tr.click', { hasText: 'BLOCKED' }).first().click(); }
  await wait(2000); await mark('focus', '#sig', 'signature'); await wait(5000);
});

// 9. Jumeau de ligne 3D : simulation Monte-Carlo rejouée en accéléré, caméra qui suit la culasse
await go('ligne', 5000);
await record('ligne', async ({ click, wait, mark }) => {
  await page.evaluate(() => { document.querySelector('#s-sp').value = '10'; });
  await click('#s-run', 'Simuler et rejouer'); await wait(2500);
  await mark('focus', '#sres', 'résultats Monte-Carlo'); await wait(2500);
  await page.evaluate(() => window.__viewer.view('op30')); await wait(5500);
  await page.evaluate(() => window.__viewer.view('op40')); await wait(4500);
  await page.evaluate(() => window.__viewer.view('ligne')); await wait(5000);
});

await browser.close();
