// Synoptique (P&ID simplifié, repères ISA-5.1) : arrosage BP → filtre → V-101 → FT-101 → PT-102 → pion creux → culasse (vue de dessus)
// La culasse est dessinée à l'échelle : orifices colorés selon la vitesse de sortie locale, fraise Ø125 à sa position réelle.
import { fx } from './app.js';
import { PORTS } from './viewer3d.js';

const HX0 = 40, HY0 = 70, HW = 380, HH = 215;            // culasse x −165…171, y −95…95
const sx = x => HX0 + (x + 165) / 336 * HW, sy = y => HY0 + HH / 2 - y / 190 * HH, k = HW / 336;

export function pidSvg() {
  const ports = PORTS.map(([x, y], i) => `<g id="port${i}"><circle class="pring" cx="${sx(x)}" cy="${sy(y)}" r="${9.5 * k + 4}" fill="none" stroke="transparent" stroke-width="2"/>
    <circle class="pdot" cx="${sx(x)}" cy="${sy(y)}" r="${5.5 * k + 1.5}" fill="#3a4150" stroke="#6b7385"/><text x="${sx(x)}" y="${sy(y) + (y > 0 ? -12 : 21)}" text-anchor="middle" style="font:600 9.5px var(--mono)">${i + 1}</text>
    <text class="pv" x="${sx(x)}" y="${sy(y) + (y > 0 ? 24 : -14)}" text-anchor="middle" style="font:600 9.5px var(--mono);fill:var(--ink)">—</text></g>`).join('');
  const tag = (id, x, y, name, unit) => `<g class="tagbox" id="${id}" transform="translate(${x},${y})"><rect width="106" height="40" rx="2"/><text class="tn" x="7" y="14">${name}</text><text class="tv" x="7" y="32">—</text><text x="99" y="32" text-anchor="end" style="font-size:9.5px">${unit}</text></g>`;
  const iy = sy(-34);
  return `<svg class="pid" viewBox="0 0 1000 352" role="img" aria-label="Synoptique du Bouclier 2.0">
  <defs><clipPath id="hc"><rect x="${HX0}" y="${HY0}" width="${HW}" height="${HH}" rx="9"/></clipPath>
  <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="#3b4252" stroke-width="2"/></pattern></defs>
  <text x="${HX0}" y="${HY0 - 12}" style="font:600 10.5px var(--sans);letter-spacing:.08em;fill:var(--dim)">CULASSE · VUE DE DESSUS · PLAN DE JOINT</text>
  <rect x="${HX0}" y="${HY0}" width="${HW}" height="${HH}" rx="9" fill="#232731" stroke="#59627a" stroke-width="1.5"/>
  <g clip-path="url(#hc)"><circle id="cutter" cx="-200" cy="${sy(0)}" r="${62.5 * k}" fill="url(#hatch)" stroke="#c9ced8" stroke-dasharray="4 3" opacity="0"/>
  <line id="cutter-axis" x1="-200" x2="-200" y1="${HY0}" y2="${HY0 + HH}" stroke="#c9ced8" stroke-width="1" opacity="0"/></g>
  ${ports}
  <!-- ligne d'alimentation : de la droite vers l'entrée Ø28 de la culasse -->
  <path id="pipe-main" class="pipe" d="M 980 ${iy} H ${HX0 + HW + 34}"/>
  <path class="pipe" d="M ${HX0 + HW + 34} ${iy} H ${HX0 + HW + 2}" style="stroke-width:8;stroke:#8d96a8"/>
  <text x="${HX0 + HW + 6}" y="${iy - 12}" style="font-size:10px">pion creux</text>
  <rect x="930" y="${iy - 34}" width="58" height="68" class="equip"/><text x="959" y="${iy + 48}" text-anchor="middle" style="font-size:10px">arrosage BP</text>
  <g transform="translate(870,${iy})"><path d="M-12 -16 L12 -16 L0 0 Z M-12 16 L12 16 L0 0 Z" class="equip" transform="rotate(90)"/><text y="34" text-anchor="middle" style="font-size:10px">filtre 50 µm</text></g>
  <g transform="translate(780,${iy})" id="valve"><path d="M-18 -13 L-18 13 L18 -13 L18 13 Z" class="equip"/><rect x="-9" y="-36" width="18" height="16" class="equip"/><line x1="0" y1="-20" x2="0" y2="0" stroke="#5c6475"/><text y="34" text-anchor="middle" style="font-size:10px">V-101 prop.</text></g>
  <g transform="translate(680,${iy})"><circle r="16" class="equip"/><text y="4" text-anchor="middle" style="font:600 9px var(--mono);fill:var(--ink)">FT</text><text y="34" text-anchor="middle" style="font-size:10px">débitmètre</text></g>
  <g transform="translate(560,${iy})"><line y1="0" y2="-26" stroke="#5c6475" stroke-width="3"/><circle cy="-38" r="13" class="equip"/><text y="-34" text-anchor="middle" style="font:600 9px var(--mono);fill:var(--ink)">PT</text></g>
  <path id="pipe-drain" class="pipe" d="M ${HX0 + HW + 20} ${iy} V 320 H 640" style="stroke-width:4"/>
  <text x="${HX0 + HW + 30}" y="340" style="font-size:10px">vidange par le pion (débridage)</text>
  <g transform="translate(610,320)"><circle r="12" class="equip"/><text y="4" text-anchor="middle" style="font:600 8.5px var(--mono);fill:var(--ink)">AT</text></g>
  ${tag('tag-v', 742, iy - 104, 'V-101 OUVERTURE', '%')}
  ${tag('tag-f', 630, iy - 104, 'FT-101 DÉBIT', 'L/min')}
  ${tag('tag-sp', 630, iy - 58, 'FIC-101 CONSIGNE', 'L/min')}
  ${tag('tag-p', 506, iy - 104, 'PT-102 PRESSION', 'bar')}
  ${tag('tag-t', 864, iy - 104, 'TT-105 TEMP.', '°C')}
  ${tag('tag-a', 652, 300, 'AT-103 TURBIDITÉ', 'NTU')}
  ${tag('tag-c', 764, 300, 'CC-104 COPEAUX', 'pièce')}
  ${tag('tag-x', 876, 300, 'ZT-106 FRAISE X', 'mm')}
  <g transform="translate(${HX0},${HY0 + HH + 26})" style="font-size:10px">
    <circle cx="6" cy="-3" r="5" fill="#6f9bd8"/><text x="16" y="0">v ≥ 0,224 m/s (marge ×1,5)</text>
    <circle cx="176" cy="-3" r="5" fill="#ff9a1f"/><text x="186" y="0">0,149–0,224</text>
    <circle cx="276" cy="-3" r="5" fill="#ff3b3b"/><text x="286" y="0">&lt; 0,149 m/s : copeaux entrent</text>
  </g>
</svg>`;
}

const setTag = (svg, id, v, d = 1, cls = '') => { const t = svg.querySelector(`#${id} .tv`); if (t) { t.textContent = fx(v, d); t.style.fill = cls === 'bad' ? 'var(--p1)' : cls === 'warn' ? 'var(--p2)' : 'var(--ink)'; } };

export function updatePid(svg, snap) {
  const t = snap?.t, inst = snap?.inst, rec = snap?.recipe;
  if (!t) return;
  setTag(svg, 'tag-v', t.valve_pct, 1); setTag(svg, 'tag-f', t.flow_lpm, 2, t.q?.flow === 'BAD' ? 'bad' : ''); setTag(svg, 'tag-sp', t.flow_sp_lpm, 1);
  setTag(svg, 'tag-p', t.pressure_bar, 3, rec && t.pressure_bar > rec.p_max_bar ? 'bad' : ''); setTag(svg, 'tag-t', t.temp_c, 1);
  setTag(svg, 'tag-a', t.turbidity_ntu, 1, t.turbidity_ntu > 8 ? 'warn' : ''); setTag(svg, 'tag-c', t.chip_count, 0, t.chip_count > 0 ? 'bad' : ''); setTag(svg, 'tag-x', t.cutter_x_mm, 0);
  svg.querySelector('#pipe-main').classList.toggle('flow', t.flow_lpm > 0.3);
  svg.querySelector('#pipe-drain').classList.toggle('flow', t.phase === 'DRAIN');
  const m = t.phase === 'MACHINING', cx = sx(t.cutter_x_mm ?? -999);
  for (const id of ['cutter', 'cutter-axis']) { const e = svg.querySelector('#' + id); e.setAttribute(id === 'cutter' ? 'cx' : 'x1', cx); if (id !== 'cutter') e.setAttribute('x2', cx); e.setAttribute('opacity', m ? 0.8 : 0); }
  PORTS.forEach((_, i) => {
    const g = svg.querySelector('#port' + i), v = inst?.v_port?.[i] ?? 0, under = inst?.under?.[i] && m;
    const col = t.flow_lpm < 0.2 ? '#3a4150' : v < 0.149 ? '#ff3b3b' : v < 0.224 ? '#ff9a1f' : '#6f9bd8';
    g.querySelector('.pdot').setAttribute('fill', col);
    g.querySelector('.pring').setAttribute('stroke', under ? '#ffffff' : 'transparent');
    g.querySelector('.pv').textContent = t.flow_lpm < 0.2 ? '' : fx(v, 2);
  });
}
