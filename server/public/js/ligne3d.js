// Jumeau numérique 3D de la LIGNE (OP20 → OP30 → OP40 + écran de la carte), scène Blender animée.
// Mode « direct » : chaque culasse qui sort d'OP20 parcourt la ligne avec sa vraie décision (lavage, comptage, recyclage, rétention).
// Mode « simulation » : relecture accélérée d'un échantillon Monte-Carlo d'un scénario.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const PORTS = [[-123, 64], [-123, -64], [-41, 64], [-41, -64], [41, 64], [41, -64], [123, 64], [123, -64]];
// axes de rotation locaux des articulations (glTF), complétés par blender/README.md ; angle ajouté à la pose de repos
// Axes locaux glTF documentés par blender/README.md : J1 vertical (+Y), J2…J6 autour de +X local ; rotation = repos × angle.
export const JOINT_AXES = { Robot_J1: [0, 1, 0], Robot_J2: [1, 0, 0], Robot_J3: [1, 0, 0], Robot_J4: [1, 0, 0], Robot_J5: [1, 0, 0], Robot_J6: [1, 0, 0] };
// Les 4 orientations des fiches (180° autour de X, 135°, 225°, 135° autour de Y) rendues par roulis de l'avant-bras et de la bride
const O4 = [{}, { Robot_J4: 0.79 }, { Robot_J4: -0.79 }, { Robot_J6: 1.57, Robot_J5: 0.2 }];
const WASH = {    // orientations (angles articulaires ajoutés, rad) et type d'impulsions
  actuel: { poses: [{}], pulse: 'continu', s: 8 }, debit_x3: { poses: [{}], pulse: 'fort', s: 8 },
  oriente: { poses: O4, pulse: 'continu', s: 20 }, oriente_x3: { poses: O4, pulse: 'fort', s: 20 },
  toux: { poses: O4, pulse: 'sym', s: 22 }, toux_asym: { poses: O4, pulse: 'asym', s: 22 },
  toux_guidee: { poses: [...O4, { Robot_J1: 0.18, Robot_J4: 0.5 }], pulse: 'asym', s: 26 },
};

export class LineTwin {
  constructor(el, { onStatus } = {}) {
    this.el = el; this.onStatus = onStatus;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio)); this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.05; this.renderer.shadowMap.enabled = false;
    el.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene(); this.scene.environment = new THREE.PMREMGenerator(this.renderer).fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.add(new THREE.HemisphereLight(0xe6ecff, 0x1c1f28, 0.55));
    const sun = new THREE.DirectionalLight(0xfff2e2, 1.5); sun.position.set(400, 900, 600); this.scene.add(sun);
    this.camera = new THREE.PerspectiveCamera(34, 1, 10, 50000);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement); this.controls.enableDamping = true;
    this.parts = []; this.snap = null; this.mode = 'live'; this.speed = 1; this.t = 0; this.counters = { out: 0, clean: 0, recycled: 0, retained: 0, dirty: 0 };
    this.config = { wash: 'toux_asym', control: 'rincage_traceurs' }; this.zones = []; this.live = []; this.station = { op30: null, op40: null };
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(el);
    this.loop = this.loop.bind(this); this.last = performance.now(); this.raf = requestAnimationFrame(this.loop);
    this.ready = this.load();
  }
  async load() {
    const gltf = await new GLTFLoader().loadAsync('/assets/ligne_scene.glb');
    this.model = gltf.scene; this.model.scale.setScalar(100); this.scene.add(this.model);
    this.n = {}; this.model.traverse(o => { if (o.name && !this.n[o.name]) this.n[o.name] = o; });
    this.model.updateMatrixWorld(true);
    // cadrage : toute la ligne
    // cadrage sur les postes (pas sur le sol ni les murs)
    const box = new THREE.Box3();
    for (const k of ['OP20', 'Convoyeur_1', 'Cabine_OP30', 'Robot_Base', 'Convoyeur_2', 'Tamis', 'Ecran_OP40', 'Ecran_Carte']) if (this.n[k]) box.expandByObject(this.n[k]);
    if (box.isEmpty()) box.setFromObject(this.model);
    const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3()), span = Math.max(s.x, s.z);
    this.home = { target: c.clone(), pos: c.clone().add(new THREE.Vector3(-span * 0.04, span * 0.5, span * 1.3)) };
    this.camera.position.copy(this.home.pos); this.controls.target.copy(this.home.target);
    // pose de repos du robot
    this.rest = {}; for (const j of Object.keys(JOINT_AXES)) if (this.n[j]) this.rest[j] = this.n[j].quaternion.clone();
    this.pose = {}; this.poseTarget = {};
    // modèles de culasse en transit
    this.tpl = this.n.Culasse_Transit; if (this.tpl) this.tpl.visible = false;
    for (const k of ['Culasse_OP30', 'Culasse_OP40']) if (this.n[k]) this.n[k].visible = false;
    for (const k of ['Jet_OP30_A', 'Jet_OP30_B', 'Jets_OP40']) if (this.n[k]) { this.n[k].visible = false; this.n[k].userData.s0 = this.n[k].scale.clone(); }
    if (this.n.Vitres_OP30) this.n.Vitres_OP30.traverse(o => { if (o.isMesh) { o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = 0.18; o.material.depthWrite = false; } });
    // chemins des convoyeurs (positions monde)
    const wp = name => this.n[name] ? this.n[name].getWorldPosition(new THREE.Vector3()) : null;
    this.path = { c1: [wp('Chemin_1'), wp('Chemin_1_fin')], c2: [wp('Chemin_2'), wp('Chemin_2_fin')], op30: wp('Culasse_OP30'), op40: wp('Culasse_OP40') };
    // jets du Bouclier 2.0 sur la culasse d'OP20 (repère local de la culasse : Y en haut, 1 unité = 100 mm)
    this.jets20 = new THREE.Group(); (this.n.Culasse_OP20 || this.model).add(this.jets20);
    this.jetPts = PORTS.map(([x, y]) => { const g = new THREE.BufferGeometry(); const N = 40, a = new Float32Array(N * 3), seed = Float32Array.from({ length: N }, (_, i) => (i * 0.6180339) % 1);
      g.setAttribute('position', new THREE.BufferAttribute(a, 3)); const p = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.035, color: 0x6fb4ff, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending }));
      p.frustumCulled = false; this.jets20.add(p); return { p, seed, x: x / 100, z: -y / 100 }; });
    // écrans dynamiques
    this.screens = {};
    for (const [k, w, h] of [['Ecran_OP40_Face', 512, 320], ['Ecran_Carte_Face', 1024, 576]]) {
      const node = this.n[k]; if (!node) continue;
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.flipY = false;
      node.traverse(o => { if (o.isMesh) o.material = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }); });
      this.screens[k] = { cv, ctx: cv.getContext('2d'), tex };
    }
    this.drawScreens(); return true;
  }
  resize() { const w = this.el.clientWidth, h = this.el.clientHeight; this.renderer.setSize(w, h, false); this.camera.aspect = w / Math.max(1, h); this.camera.updateProjectionMatrix(); }
  setConfig(c) { this.config = { ...this.config, ...c }; }
  setZones(zones, live) { this.zones = zones || []; this.live = live || []; this.drawScreens(); }
  update(snap) { this.snap = snap; }
  view(name) {
    const V = { ligne: this.home, op20: ['OP20'], op30: ['Cabine_OP30', 'Robot_Base'], op40: ['OP40', 'Tamis', 'Ecran_OP40'], carte: ['Ecran_Carte'] };
    const v = V[name]; if (!v) return;
    if (v === this.home) { this.focus = { ...this.home, t: 0 }; return; }
    const box = new THREE.Box3(); for (const k of v) if (this.n[k]) box.expandByObject(this.n[k]); if (box.isEmpty()) return;
    const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3()), d = Math.max(s.x, s.y, s.z) * (name === 'carte' ? 1.25 : 1.55);
    this.focus = { target: c, pos: c.clone().add(new THREE.Vector3(-d * 0.35, d * 0.45, d * 0.9)), t: 0 };
  }
  reset() { for (const p of this.parts) p.obj && this.scene.remove(p.obj); this.parts = []; this.counters = { out: 0, clean: 0, recycled: 0, retained: 0, dirty: 0 }; this.drawScreens(); }
  // Une culasse arrive en sortie d'OP20 : planning de son parcours (durées réelles, divisées par la vitesse en relecture)
  addPart(p) {
    const W = WASH[p.wash] || WASH.actuel, ctl = p.control || 'aucun';
    const steps = [['c1', 4], ['op30', W.s], ['c2', 4], ['op40', ctl === 'aucun' ? 3 : 10]];
    if (p.recycled) steps.push(['c2r', 4], ['op30', W.s * 0.6], ['c2', 4], ['op40', 10]);
    steps.push([p.retained ? 'rebut' : 'sortie', 3]);
    let t = this.t; const plan = steps.map(([k, d]) => { const s = { k, t0: t, t1: t + d }; t += d; return s; });
    const obj = this.tpl ? this.tpl.clone(true) : null;
    if (obj) { this.tpl.updateWorldMatrix(true, false); this.tpl.matrixWorld.decompose(obj.position, obj.quaternion, obj.scale); obj.visible = false; this.scene.add(obj); }
    this.parts.push({ ...p, plan, obj, W });
  }
  status() {
    const at = k => this.parts.find(p => { const s = this.stepOf(p); return s && s.k === k; });
    return { op30: at('op30'), op40: at('op40'), transit: this.parts.filter(p => ['c1', 'c2', 'c2r'].includes(this.stepOf(p)?.k)).length, counters: this.counters };
  }
  stepOf(p) { return p.plan.find(s => this.t >= s.t0 && this.t < s.t1); }
  drawScreens(op40part) {
    const S = this.screens.Ecran_OP40_Face;
    if (S) { const g = S.ctx, W = S.cv.width, H = S.cv.height, p = op40part;
      g.fillStyle = '#071a1c'; g.fillRect(0, 0, W, H); g.fillStyle = '#7fd6c8'; g.font = '600 26px Inter,Arial'; g.fillText('OP40 · comptage des copeaux', 26, 46);
      if (p) { const col = p.retained ? '#ff5a5a' : p.counted ? '#ffb347' : '#5ef0a8';
        g.fillStyle = col; g.font = '800 120px Inter,Arial'; g.fillText(String(p.retained ? '!' : p.counted), 26, 190);
        g.font = '700 38px Inter,Arial'; g.fillText(p.retained ? 'RETENUE' : p.counted ? (p.counted > 1 ? 'copeaux · recyclée' : 'copeau · recyclée') : 'copeau', 120, 180);
        g.fillStyle = '#b9e6dd'; g.font = '500 24px Menlo,monospace'; g.fillText(`${p.sn} · ${p.retained ? (p.sig === 'LEAK' ? 'fuite au pion' : 'passage bouché') : p.recycled ? 'renvoyée au lavage' : 'libérée'}`, 26, 260);
      } else { g.fillStyle = '#3f6f69'; g.font = '600 34px Inter,Arial'; g.fillText(this.config.control === 'aucun' ? 'sans comptage' : 'en attente de pièce', 26, 170); }
      S.tex.needsUpdate = true; }
    const M = this.screens.Ecran_Carte_Face;
    if (M) { const g = M.ctx, W = M.cv.width, H = M.cv.height, c = this.counters;
      g.fillStyle = '#0a0f1c'; g.fillRect(0, 0, W, H); g.fillStyle = '#e8ecf5'; g.font = '700 34px Inter,Arial'; g.fillText('Carte vivante des pièges', 32, 56);
      g.fillStyle = '#8f96a8'; g.font = '500 20px Inter,Arial'; g.fillText(this.config.wash === 'actuel' && this.config.control === 'aucun' ? 'carte non reliée à la ligne' : 'elle règle le lavage · le comptage la met à jour', 32, 88);
      const X0 = 60, Y0 = 120, SW = 600, SH = 340, sx = x => X0 + (x + 165) / 336 * SW, sy = y => Y0 + SH / 2 - y / 190 * SH;
      g.strokeStyle = '#5b6680'; g.lineWidth = 3; g.strokeRect(X0, Y0, SW, SH);
      PORTS.forEach(([x, y]) => { g.fillStyle = '#2b3550'; g.beginPath(); g.arc(sx(x), sy(y), 9, 0, 7); g.fill(); });
      const st = Object.fromEntries(this.live.map(l => [l.id, l.status]));
      for (const z of this.zones) { const n = st[z.id] === 'NEUTRALISÉE', col = n ? '#43c98a' : z.level === 'CRITIQUE' ? '#ff3b3b' : z.level === 'MAJEURE' ? '#ff9a1f' : '#f0d23a';
        const r = 10 + Math.sqrt(z.n) * 3.2; g.globalAlpha = 0.35; g.fillStyle = col; g.beginPath(); g.arc(sx(z.centroid[0]), sy(z.centroid[1]), r, 0, 7); g.fill(); g.globalAlpha = 1;
        g.strokeStyle = col; g.lineWidth = 2; g.stroke(); g.fillStyle = '#fff'; g.font = '700 16px Menlo,monospace'; g.fillText(z.id, sx(z.centroid[0]) - 12, sy(z.centroid[1]) + 5); }
      const L = [['pièces sorties', c.out, '#e8ecf5'], ['propres', c.clean, '#43c98a'], ['recyclées', c.recycled, '#ff9a1f'], ['retenues', c.retained, '#ff5a5a'], ['sales livrées', c.dirty, c.dirty ? '#ff3b3b' : '#43c98a']];
      L.forEach(([k, v, col], i) => { g.fillStyle = '#8f96a8'; g.font = '500 20px Inter,Arial'; g.fillText(k, 700, 150 + i * 72); g.fillStyle = col; g.font = '800 40px Menlo,monospace'; g.fillText(String(v), 700, 192 + i * 72); });
      M.tex.needsUpdate = true; }
  }
  jointPose(dt, target) {
    for (const j of Object.keys(JOINT_AXES)) { const n = this.n[j]; if (!n || !this.rest[j]) continue;
      const want = target?.[j] ?? 0; this.pose[j] = (this.pose[j] ?? 0) + (want - (this.pose[j] ?? 0)) * Math.min(1, dt * 2.5);
      n.quaternion.copy(this.rest[j]).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...JOINT_AXES[j]), this.pose[j])); }
  }
  loop(now) {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, Math.max(0, (now - this.last) / 1000)); this.last = now; this.t += dt * this.speed;
    if (!this.n) { this.renderer.render(this.scene, this.camera); return; }
    const T = this.t;
    // OP20 : fraise et jets (direct : télémétrie ; simulation : passage cyclique)
    let cut = -250, flow = 0;
    if (this.mode === 'live' && this.snap?.t) { const s = this.snap.t; cut = s.phase === 'MACHINING' ? s.cutter_x_mm : -250; flow = s.flow_lpm; }
    else if (this.mode === 'sim') { const ph = (T % 30) / 22; cut = ph <= 1 ? -230 + 450 * ph : -250; flow = ph <= 1 ? 22 : 0; }
    if (this.n.Fraise) {
      const f = this.n.Fraise; f.userData.x0 ??= f.position.x; f.position.x += (cut / 100 - f.position.x) * Math.min(1, dt * 8); if (cut > -240) f.rotation.y += dt * 25;
      const br = this.n.Broche_OP20; if (br) { br.userData.x0 ??= br.position.x; br.position.x = br.userData.x0 + (f.position.x - f.userData.x0); }   // la broche suit la fraise
    }
    const v = this.snap?.inst?.v_port;
    this.jetPts.forEach((j, k) => { const vv = this.mode === 'live' ? (v?.[k] ?? 0) : flow ? 0.3 + 0.2 * (k % 4) : 0; const a = j.p.geometry.attributes.position, Hh = 0.1 + Math.min(0.7, vv * 1.6);
      for (let i = 0; i < j.seed.length; i++) { const ph = (j.seed[i] + T * (0.6 + vv * 3)) % 1, r = 0.015 + ph * (0.03 + vv * 0.06), ang = j.seed[i] * 40; a.array[i * 3] = j.x + Math.cos(ang) * r; a.array[i * 3 + 1] = 1.28 + ph * Hh; a.array[i * 3 + 2] = j.z + Math.sin(ang) * r; }
      a.needsUpdate = true; j.p.material.opacity = vv > 0.01 ? 0.85 : 0; });
    // pièces sur la ligne
    let op30 = null, op40 = null;
    for (const p of this.parts) {
      const s = this.stepOf(p);
      if (!s) { if (!p.done && T >= p.plan.at(-1).t1) { p.done = true; if (p.obj) p.obj.visible = false; } continue; }
      const k = (T - s.t0) / (s.t1 - s.t0), lerp = (a, b) => a && b ? a.clone().lerp(b, k) : null;
      if (p.obj) p.obj.visible = ['c1', 'c2', 'c2r', 'sortie', 'rebut'].includes(s.k);
      if (s.k === 'c1') p.obj?.position.copy(lerp(...this.path.c1) || p.obj.position);
      if (s.k === 'c2') p.obj?.position.copy(lerp(...this.path.c2) || p.obj.position);
      if (s.k === 'c2r') p.obj?.position.copy(lerp(this.path.c2[1], this.path.c2[0]) || p.obj.position);
      if (s.k === 'sortie' && this.path.c2[1]) { p.obj.position.copy(this.path.c2[1]).add(new THREE.Vector3(160 * k, 0, 0)); }
      if (s.k === 'rebut' && this.path.c2[1]) { p.obj.position.copy(this.path.c2[1]).add(new THREE.Vector3(40, -80 * k * k, 160 * k)); }
      if (s.k === 'op30') op30 = { p, k, s }; if (s.k === 'op40') op40 = { p, k, s };
      if (s.k === 'op40' && !p.shown) { p.shown = true; this.drawScreens(p); }
      if (s.k === 'sortie' || s.k === 'rebut') { if (!p.counted_) { p.counted_ = true; const c = this.counters; c.out++; if (p.retained) c.retained++; else if (p.stuck > 0) c.dirty++; else c.clean++; if (p.recycled) c.recycled++; this.drawScreens(); } }
    }
    // OP30 : robot et impulsions
    if (this.n.Culasse_OP30) this.n.Culasse_OP30.visible = !!op30;
    const jA = this.n.Jet_OP30_A, jB = this.n.Jet_OP30_B;
    if (op30) { const W = op30.p.W, nP = W.poses.length, kk = op30.k * nP, i = Math.min(nP - 1, Math.floor(kk)); this.jointPose(dt, W.poses[i]);
      const ph = (T * 2) % 0.6, on = op30.k > 0.06 && op30.k < 0.94;
      let a = on, b = on, sa = 1;
      if (W.pulse === 'sym') { a = on && ph < 0.3; b = on && ph >= 0.3; } else if (W.pulse === 'asym') { a = on && ph < 0.5; b = on && ph >= 0.5; } else if (W.pulse === 'fort') sa = 1.5;
      if (jA) { jA.visible = a; jA.scale.copy(jA.userData.s0).multiplyScalar(sa * (0.9 + 0.1 * Math.sin(T * 40))); }
      if (jB) { jB.visible = b; jB.scale.copy(jB.userData.s0).multiplyScalar(sa * (0.9 + 0.1 * Math.sin(T * 37))); }
    } else { this.jointPose(dt, {}); if (jA) jA.visible = false; if (jB) jB.visible = false; }
    // OP40
    if (this.n.Culasse_OP40) this.n.Culasse_OP40.visible = !!op40;
    if (this.n.Jets_OP40) this.n.Jets_OP40.visible = !!op40 && op40.p.control !== 'aucun' && op40.k > 0.1 && op40.k < 0.85;
    if (!op40 && this.station.op40) this.drawScreens();
    this.station = { op30: op30?.p, op40: op40?.p };
    this.parts = this.parts.filter(p => !p.done || T - p.plan.at(-1).t1 < 2);
    if (this.focus) { this.focus.t += dt; const f = 1 - Math.exp(-dt * 3.5); this.controls.target.lerp(this.focus.target, f); this.camera.position.lerp(this.focus.pos, f); if (this.focus.t > 2.2) this.focus = null; }
    this.controls.update(); this.renderer.render(this.scene, this.camera);
    if (this.onStatus && (!this._st || now - this._st > 250)) { this._st = now; this.onStatus(this.status()); }
  }
  capture() { this.renderer.render(this.scene, this.camera); return this.renderer.domElement.toDataURL('image/png'); }
  dispose() { cancelAnimationFrame(this.raf); this.ro.disconnect(); this.controls.dispose(); this.renderer.dispose(); this.el.innerHTML = ''; }
}
