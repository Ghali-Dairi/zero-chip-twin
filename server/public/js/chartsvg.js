// Rendu SVG des graphiques générés par l'IA (même spécification que les rapports PDF).
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const fx = (v, d = 1) => (v === null || v === undefined ? '—' : Number(v).toFixed(d).replace('.', ','));
const num = v => (v >= 100 ? Math.round(v).toLocaleString('fr-FR') : fx(v, v < 1 ? 3 : 1));

export function chartSvg(spec, W = 520) {
  if (!spec) return '';
  let s = '', H;
  if (spec.type === 'bar') {
    const cats = spec.categories, S = spec.series, labW = Math.min(180, W * 0.38), bx = labW + 8, bw = W - bx - 58, rowH = S.length > 1 ? 22 : 18;
    H = cats.length * rowH + 26 + (S.length > 1 ? 16 : 0);
    const vals = S.flatMap(x => x.values).filter(v => v > 0), max = Math.max(...vals, 1e-9), min = spec.log ? Math.max(Math.min(...vals), max / 1e6) : 0;
    const sc = v => (v <= 0 ? 0 : spec.log ? Math.max(0.01, (Math.log10(v) - Math.log10(min / 2)) / (Math.log10(max) - Math.log10(min / 2))) : v / max);
    const bh = (rowH - 6) / S.length;
    cats.forEach((c, i) => {
      const y = i * rowH;
      if (spec.highlight === i) s += `<rect x="0" y="${y}" width="${W}" height="${rowH}" fill="#1f2a24"/>`;
      s += `<text x="${labW}" y="${y + rowH / 2 + 4}" text-anchor="end" fill="${spec.highlight === i ? '#e3e6ec' : '#aab1c0'}" font-weight="${spec.highlight === i ? 700 : 400}">${esc(String(c).length > 30 ? String(c).slice(0, 29) + '…' : c)}</text>`;
      S.forEach((x, k) => { const v = x.values[i], w = Math.max(1, sc(v) * bw), col = spec.colors?.[i] || x.color || '#6f9bd8', yy = y + 3 + k * bh;
        s += `<rect x="${bx}" y="${yy}" width="${w}" height="${bh - 1}" fill="${col}" rx="1"/><text x="${bx + w + 4}" y="${yy + bh - 2}" fill="#8f96a7" font-size="10">${v === null ? '—' : num(v)}</text>`; });
    });
    (spec.thresholds || []).forEach(t => { if (t.value > 0) { const x = bx + sc(t.value) * bw; s += `<line x1="${x}" x2="${x}" y1="0" y2="${cats.length * rowH}" stroke="${t.color}" stroke-dasharray="3 3"/><text x="${x + 3}" y="${cats.length * rowH + 11}" fill="${t.color}" font-size="9.5">${esc(t.label)}</text>`; } });
    if (S.length > 1) S.forEach((x, k) => { s += `<rect x="${bx + k * 130}" y="${cats.length * rowH + 16}" width="10" height="8" fill="${x.color}"/><text x="${bx + k * 130 + 14}" y="${cats.length * rowH + 24}" fill="#aab1c0" font-size="10">${esc(x.name)}</text>`; });
    if (spec.log) s += `<text x="${W - 4}" y="${cats.length * rowH + 11}" text-anchor="end" fill="#5d6475" font-size="9">échelle log</text>`;
  } else {
    H = 210; const X = spec.x, S = spec.series, px = 40, pw = W - 50, py = 18, ph = H - 50;
    const ys = S.flatMap(x => x.values).filter(v => v !== null && v !== undefined);
    const ymin = Math.min(0, ...ys), ymax = Math.max(...ys, ...(spec.thresholds || []).map(t => t.value)) * 1.08 || 1, xmin = Math.min(...X), xmax = Math.max(...X);
    const sx = v => px + (v - xmin) / ((xmax - xmin) || 1) * pw, sy = v => py + ph - (v - ymin) / ((ymax - ymin) || 1) * ph;
    for (let i = 0; i <= 4; i++) { const v = ymin + (ymax - ymin) * i / 4; s += `<line x1="${px}" x2="${px + pw}" y1="${sy(v)}" y2="${sy(v)}" stroke="#262a34"/><text x="${px - 4}" y="${sy(v) + 3}" text-anchor="end" fill="#8f96a7" font-size="9.5">${fx(v, Math.abs(ymax) < 2 ? 2 : 0)}</text>`; }
    for (let i = 0; i <= 5; i++) { const v = xmin + (xmax - xmin) * i / 5; s += `<text x="${sx(v)}" y="${py + ph + 13}" text-anchor="middle" fill="#8f96a7" font-size="9.5">${fx(v, Math.abs(xmax) < 2 ? 2 : 0)}</text>`; }
    if (spec.xLabel) s += `<text x="${px + pw / 2}" y="${H - 6}" text-anchor="middle" fill="#8f96a7" font-size="10">${esc(spec.xLabel)}</text>`;
    S.forEach((x, k) => {
      let d = ''; x.values.forEach((v, i) => { if (v === null || v === undefined) return; const a = sx(X[i]), b = sy(v);
        d += d ? (x.step ? ` L${a} ${sy(x.values[i - 1] ?? v)} L${a} ${b}` : ` L${a} ${b}`) : `M${a} ${b}`; });
      s += `<path d="${d}" fill="none" stroke="${x.color || '#6f9bd8'}" stroke-width="1.8" ${x.dash ? 'stroke-dasharray="5 4"' : ''}/>`;
      s += `<rect x="${px + k * 140}" y="2" width="12" height="3" fill="${x.color || '#6f9bd8'}"/><text x="${px + k * 140 + 16}" y="7" fill="#aab1c0" font-size="10">${esc(x.name)}</text>`;
    });
  }
  return `<figure class="ai-chart"><figcaption><b>${esc(spec.title)}</b>${spec.subtitle ? `<span>${esc(spec.subtitle)}</span>` : ''}</figcaption>
    <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;font:11px Inter,system-ui,sans-serif" role="img" aria-label="${esc(spec.title)}">${s}</svg></figure>`;
}
