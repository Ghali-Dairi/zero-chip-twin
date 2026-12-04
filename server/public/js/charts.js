// Courbes uPlot (léger, rapide, hors ligne) avec le thème IHM.
const AX = { stroke: '#8f96a7', grid: { stroke: '#262a34', width: 1 }, ticks: { stroke: '#323744', width: 1 }, font: '11px "JetBrains Mono", monospace' };
export const COL = { flow: '#e3e6ec', sp: '#6f9bd8', p: '#f0d23a', valve: '#9aa3b5', turb: '#c08cff', chips: '#ff3b3b', v: '#43c98a', ingress: '#ff9a1f', x: '#5d6475' };

export function lineChart(el, series, { height = 220, time = true, xLabel, yRanges = {}, bands = [] } = {}) {
  const scales = { x: { time } };
  const axes = [{ ...AX, ...(xLabel ? { label: xLabel } : {}) }];
  const used = [...new Set(series.map(s => s.scale || 'y'))];
  used.forEach((sc, i) => { scales[sc] = yRanges[sc] ? { range: yRanges[sc] } : { auto: true }; axes.push({ ...AX, scale: sc, side: i ? 1 : 3, label: series.find(s => (s.scale || 'y') === sc)?.unit, size: 54 }); });
  const opts = {
    width: el.clientWidth || 600, height, scales, axes, legend: { live: true },
    cursor: { drag: { x: true, y: false } },
    series: [{ label: time ? 'heure' : xLabel || 'x', value: time ? (u, v) => (v == null ? '—' : new Date(v * 1000).toLocaleTimeString('fr-FR')) : undefined },
      ...series.map(s => ({ label: s.label, stroke: s.color, width: s.width ?? 1.6, scale: s.scale || 'y', dash: s.dash, points: { show: !!s.points }, paths: s.step ? uPlot.paths.stepped({ align: 1 }) : undefined, fill: s.fill }))],
    hooks: { draw: [u => bands.forEach(b => { const ctx = u.ctx, y0 = u.valToPos(b.from, b.scale || 'y', true), y1 = u.valToPos(b.to, b.scale || 'y', true); ctx.save(); ctx.fillStyle = b.color; ctx.fillRect(u.bbox.left, Math.min(y0, y1), u.bbox.width, Math.abs(y1 - y0)); ctx.restore(); })] },
  };
  const data = [[], ...series.map(() => [])];
  const u = new uPlot(opts, data, el);
  const ro = new ResizeObserver(() => u.setSize({ width: el.clientWidth, height }));
  ro.observe(el);
  return {
    u, data,
    set(d) { for (let i = 0; i < d.length; i++) this.data[i] = d[i]; u.setData(this.data); },
    push(x, ys, max = 600) { this.data[0].push(x); ys.forEach((y, i) => this.data[i + 1].push(y ?? null)); if (this.data[0].length > max) this.data.forEach(a => a.splice(0, a.length - max)); u.setData(this.data); },
    destroy() { ro.disconnect(); u.destroy(); },
  };
}
