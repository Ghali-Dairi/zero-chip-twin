// Visionneuse 3D du jumeau : scène Blender (GLB) animée par la télémétrie, jets aux orifices, copeaux, zones pièges et balayage IA.
// Repère : les données du SCADA sont en mm, Z en haut (machine). Le GLB est Y en haut, 1 unité = 100 mm → échelle ×100 à la racine.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export const PORTS = [[-123, 64], [-123, -64], [-41, 64], [-41, -64], [41, 64], [41, -64], [123, 64], [123, -64]];
const LEVEL_COL = { CRITIQUE: 0xff3b3b, MAJEURE: 0xff9a1f, MINEURE: 0xf0d23a };

// Fonte d'aluminium AlSi7Mg procédurale (le GLB n'a que des couleurs unies) : faces brutes de fonderie grenées et mates,
// faces usinées (plan de joint z = 128 mm et face de came z = 0) claires avec stries de surfaçage. Coordonnées en mm, sans UV.
const NOISE = `varying vec3 vMM;varying vec3 vNM;
float h3(vec3 p){p=fract(p*0.3183099+.1);p*=17.0;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float vn(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm(vec3 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vn(p);p*=2.03;a*=.5;}return s;}`;
function castAluminium(src) {
  const m = new THREE.MeshPhysicalMaterial({ color: 0xb6bac0, metalness: 0.55, roughness: 0.6, envMapIntensity: 0.9 });
  m.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vMM;varying vec3 vNM;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMM=vec3(position.x,-position.z,position.y)*100.0;vNM=vec3(normal.x,-normal.z,normal.y);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\n' + NOISE)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        float mach=step(0.9,abs(vNM.z))*max(step(127.4,vMM.z),step(vMM.z,0.6));
        float n1=fbm(vMM*0.08),n2=fbm(vMM*0.9);
        float rr=length(vec2(vMM.x-floor(vMM.x/90.+.5)*90.,vMM.y+75.));float arcs=0.5+0.5*sin(rr*2.4);
        roughnessFactor=mix(0.62+0.16*n1+0.1*n2,0.14+0.07*arcs,mach);
        diffuseColor.rgb*=mix(0.84+0.16*n1+0.06*n2,1.04+0.05*arcs,mach);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if(gl_FrontFacing){float hh=fbm(vMM*0.7)+0.35*fbm(vMM*2.3);vec3 sp=-vViewPosition,dx=dFdx(sp),dy=dFdy(sp);vec3 r1=cross(dy,normal),r2=cross(normal,dx);
        float det=dot(dx,r1)*faceDirection;vec3 gr=sign(det)*(dFdx(hh)*r1+dFdy(hh)*r2)*(0.09*(1.0-mach));normal=normalize(abs(det)*normal-gr);}`);
  };
  m.name = (src?.name || 'Culasse') + '_fonte';
  return m;
}

export class Viewer {
  constructor(el, { mode = 'process' } = {}) {
    this.el = el; this.mode = mode; this.layers = { coupe: false, verre: mode === 'map', circuit: true, jets: mode === 'process', copeaux: true, zones: mode === 'map', points: mode === 'map' };
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace; this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.0;
    this.renderer.localClippingEnabled = true;
    el.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.scene.environment = new THREE.PMREMGenerator(this.renderer).fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.add(new THREE.HemisphereLight(0xdfe6ff, 0x20232e, 0.6));
    const sun = new THREE.DirectionalLight(0xfff4e8, 1.6); sun.position.set(300, 600, 400); this.scene.add(sun);
    this.camera = new THREE.PerspectiveCamera(32, 1, 5, 20000);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true; this.controls.target.set(0, 70, 0);
    this.camera.position.set(mode === 'map' ? -420 : -560, mode === 'map' ? 420 : 560, mode === 'map' ? 560 : 820);
    if (mode !== 'map') this.controls.target.set(110, 40, 0);
    // Groupe « machine » : mm, Z en haut → monde Y en haut
    this.mm = new THREE.Group(); this.mm.rotation.x = -Math.PI / 2; this.scene.add(this.mm);
    this.cut = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);    // coupe : garde y_mm > 0
    this.labels = document.createElement('div'); this.labels.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden'; el.appendChild(this.labels);
    this.zoneObjs = []; this.portObjs = []; this.chips = []; this.snap = null; this.t = 0;
    this.buildPorts(); this.buildChips();
    this.resize = this.resize.bind(this); this.ro = new ResizeObserver(this.resize); this.ro.observe(el);
    this.loop = this.loop.bind(this); this.last = performance.now(); this.raf = requestAnimationFrame(this.loop);
    this.ready = this.load();
  }
  async load() {
    const loader = new GLTFLoader();
    let url = '/assets/twin_scene.glb';
    try { const r = await fetch(url, { method: 'HEAD' }); if (!r.ok) throw 0; } catch { url = '/assets/culasse_carte.glb'; }
    const gltf = await loader.loadAsync(url);
    this.model = gltf.scene; this.model.scale.setScalar(100); this.scene.add(this.model);
    this.isTwin = url.includes('twin');
    this.nodes = {};
    this.model.traverse(o => { if (o.name) this.nodes[o.name] = this.nodes[o.name] || o; });
    const head = this.nodes.Culasse;
    this.headMeshes = []; head?.traverse(o => o.isMesh && this.headMeshes.push(o));
    this.headOrig = this.headMeshes.map(m => castAluminium(m.material));
    this.glass = new THREE.MeshPhysicalMaterial({ color: 0xa9b8d2, metalness: 0.2, roughness: 0.2, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide });
    this.circuitMeshes = []; this.nodes.Circuit?.traverse(o => { if (o.isMesh) { this.circuitMeshes.push(o); o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = 0.55; o.material.depthWrite = false; o.renderOrder = 3; } });
    for (const n of Object.values(this.nodes)) n.traverse?.(o => { if (o.isMesh && o.material && !this.circuitMeshes.includes(o)) { o.material = o.material.clone(); o.material.clippingPlanes = null; } });
    this.fraise = this.nodes.Fraise || null; this.fraiseX0 = this.fraise?.position.x;
    this.applyLayers();
    return url;
  }
  buildPorts() {
    // Jets de liquide aux 8 orifices (particules), vitesse et couleur pilotées par le jumeau
    const N = 70; this.jetGeo = []; this.jets = new THREE.Group(); this.mm.add(this.jets);
    PORTS.forEach(([x, y], k) => {
      const g = new THREE.BufferGeometry(); const pos = new Float32Array(N * 3); const seed = new Float32Array(N);
      for (let i = 0; i < N; i++) { seed[i] = Math.random(); pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = 128; }
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const m = new THREE.PointsMaterial({ size: 3.2, color: 0x6fb4ff, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending });
      const p = new THREE.Points(g, m); p.frustumCulled = false; this.jets.add(p);
      const ring = new THREE.Mesh(new THREE.RingGeometry(6.5, 9, 28), new THREE.MeshBasicMaterial({ color: 0x6f9bd8, transparent: true, opacity: 0.0, side: THREE.DoubleSide, depthWrite: false }));
      ring.position.set(x, y, 128.6); this.mm.add(ring);
      this.portObjs.push({ k, x, y, pts: p, seed, ring });
    });
  }
  buildChips() {
    // Copeaux qui tombent sous la fraise : entrent dans l'orifice ou sont repoussés selon P(entrée) du jumeau
    const geo = new THREE.BoxGeometry(5, 2, 0.6); const mat = new THREE.MeshStandardMaterial({ color: 0xdfe3ea, metalness: 1, roughness: 0.25, emissive: 0x331111 });
    this.chipMesh = new THREE.InstancedMesh(geo, mat, 120); this.chipMesh.frustumCulled = false; this.mm.add(this.chipMesh);
    this.dummy = new THREE.Object3D();
  }
  setLayer(k, v) { this.layers[k] = v; this.applyLayers(); }
  applyLayers() {
    const L = this.layers;
    this.headMeshes?.forEach((m, i) => {
      const base = L.verre ? this.glass : this.headOrig[i];
      m.material = base;                     // pas de clone : le shader procédural (onBeforeCompile) ne serait pas copié
      m.material.clippingPlanes = L.coupe && !L.verre ? [this.cut] : null; m.material.side = L.coupe ? THREE.DoubleSide : m.material.side;
      m.renderOrder = L.verre ? 5 : 0;
    });
    this.circuitMeshes?.forEach(m => (m.visible = L.circuit));
    if (this.jets) this.jets.visible = L.jets;
    this.chipMesh.visible = L.copeaux;
    this.zoneObjs.forEach(z => { z.group.visible = L.zones; z.pts && (z.pts.visible = L.points); });
    // en mode carte, on masque l'équipement autour de la culasse pour lire le circuit
    if (this.nodes) for (const n of ['Montage', 'Flexible', 'Debitmetre', 'CapteurPression', 'Vanne', 'BoitierESP32', 'Fraise']) if (this.nodes[n]) this.nodes[n].visible = this.mode === 'process';
  }
  setZones(zones, live = []) {
    for (const z of this.zoneObjs) { this.mm.remove(z.group); z.pts && this.mm.remove(z.pts); z.label.remove(); }
    this.zoneObjs = [];
    const st = Object.fromEntries(live.map(l => [l.id, l]));
    for (const z of zones) {
      const g = new THREE.Group(); g.position.set(...z.centroid);
      const col = new THREE.Color(LEVEL_COL[z.level] ?? 0xffffff);
      const core = new THREE.Mesh(new THREE.SphereGeometry(z.radius, 28, 18), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.28, depthWrite: false, blending: THREE.AdditiveBlending }));
      const halo = new THREE.Mesh(new THREE.SphereGeometry(z.radius * 1.7, 28, 18), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.08, depthWrite: false, blending: THREE.AdditiveBlending }));
      const wire = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(z.radius * 1.05, 1)), new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.6 }));
      g.add(core, halo, wire); core.renderOrder = halo.renderOrder = 8; this.mm.add(g);
      const ig = new THREE.InstancedMesh(new THREE.BoxGeometry(5, 2, 0.6), new THREE.MeshStandardMaterial({ color: 0xe6e9ef, metalness: 1, roughness: 0.25, emissive: col, emissiveIntensity: 0.35 }), z.points.length);
      z.points.forEach((p, i) => { this.dummy.position.set(...p); this.dummy.rotation.set(i, i * 0.7, i * 2.1); this.dummy.scale.setScalar(1.4); this.dummy.updateMatrix(); ig.setMatrixAt(i, this.dummy.matrix); });
      this.mm.add(ig);
      const label = document.createElement('div'); label.className = 'vp-label ' + z.level; this.labels.appendChild(label);
      this.zoneObjs.push({ z, group: g, core, halo, wire, pts: ig, label, revealed: true, status: st[z.id]?.status });
    }
    this.updateZoneStatus(live); this.applyLayers();
  }
  updateZoneStatus(live = []) {
    this.lastLive = live;
    const st = Object.fromEntries(live.map(l => [l.id, l]));
    for (const o of this.zoneObjs) {
      const s = st[o.z.id]; o.status = s?.status;
      const done = s?.status === 'NEUTRALISÉE';
      o.label.className = 'vp-label ' + (done ? 'done' : o.z.level);
      o.label.textContent = o.z.level === 'MINEURE' && !o.selected ? o.z.id : `${o.z.id} · ${done ? 'NEUTRALISÉE' : o.z.level}`;
      const c = new THREE.Color(done ? 0x43c98a : LEVEL_COL[o.z.level]);
      o.core.material.color.copy(c); o.halo.material.color.copy(c); o.wire.material.color.copy(c);
    }
  }
  // Balayage IA : un plan parcourt la culasse selon X ; chaque zone apparaît quand le plan la franchit.
  scan(ms = 4200, onProgress) {
    this.zoneObjs.forEach(o => { o.revealed = false; o.group.scale.setScalar(0.001); o.pts.visible = false; o.label.style.display = 'none'; });
    if (!this.scanPlane) {
      const m = new THREE.MeshBasicMaterial({ color: 0x6fb4ff, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
      this.scanPlane = new THREE.Mesh(new THREE.PlaneGeometry(220, 160), m); this.scanPlane.rotation.y = Math.PI / 2; this.scanPlane.position.set(0, 0, 64);
      const edge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(220, 160)), new THREE.LineBasicMaterial({ color: 0x9fd0ff })); this.scanPlane.add(edge);
      this.mm.add(this.scanPlane);
    }
    this.scanPlane.visible = true;
    return new Promise(res => { this.scanning = { t0: performance.now(), ms, res, onProgress }; });
  }
  focusZone(id) {
    const o = this.zoneObjs.find(z => z.z.id === id); if (!o) return;
    const c = new THREE.Vector3(); o.group.getWorldPosition(c);
    this.focus = { target: c, pos: c.clone().add(new THREE.Vector3(-170, 150, 210)), t: 0 };
    this.zoneObjs.forEach(z => (z.selected = z === o));
    this.updateZoneStatus(this.lastLive || []);
  }
  view(name) {
    const V = this.mode === 'map'
      ? { iso: [[-420, 420, 560], [0, 70, 0]], dessus: [[0, 760, 1], [0, 0, 0]], face: [[0, 90, 700], [0, 70, 0]], pion: [[420, 220, 260], [171, 78, 34]] }
      : { iso: [[-560, 560, 820], [110, 40, 0]], dessus: [[150, 1100, 1], [150, 0, 0]], face: [[120, 120, 980], [120, 50, 0]], pion: [[420, 220, 260], [171, 78, 34]] };
    const [p, t] = V[name] || V.iso; this.focus = { target: new THREE.Vector3(...t), pos: new THREE.Vector3(...p), t: 0 };
  }
  update(snap) { this.snap = snap; }
  // Capture de la vue 3D pour l'assistant (rendu immédiat puis lecture du tampon, sans preserveDrawingBuffer)
  capture() { this.renderer.render(this.scene, this.camera); return this.renderer.domElement.toDataURL('image/png'); }
  // Colonne lumineuse du boîtier ESP32 : vert normal, orange alarme P2/P3, rouge alarme P1 (clignotante)
  setStack(level) {
    if (!this.nodes) return; this.stack = level;
    for (const [name, lv, col] of [['Voyant_Vert', 'vert', 0x2bff7a], ['Voyant_Orange', 'orange', 0xffa21a], ['Voyant_Rouge', 'rouge', 0xff2a2a]]) {
      const n = this.nodes[name]; if (!n) continue;
      n.traverse(o => { if (o.isMesh) { o.material.emissive = new THREE.Color(col); o.material.emissiveIntensity = lv === level ? 3 : 0.05; o.userData.blink = lv === 'rouge' && level === 'rouge'; } });
    }
  }
  resize() { const w = this.el.clientWidth, h = this.el.clientHeight; this.renderer.setSize(w, h, false); this.camera.aspect = w / Math.max(1, h); this.camera.updateProjectionMatrix(); }
  loop(now) {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, Math.max(0, (now - this.last) / 1000)); this.last = now; this.t += dt;
    const s = this.snap, t = s?.t, inst = s?.inst;
    // Fraise : position X issue de la CNC / ESP32
    if (this.fraise && t) {
      const x = t.phase === 'MACHINING' ? t.cutter_x_mm : -250;
      this.fraise.position.x += ((x / 100) - this.fraise.position.x) * Math.min(1, dt * 8);
      if (t.phase === 'MACHINING') this.fraise.rotation.y += dt * 25;
    }
    if (this.stack === 'rouge') this.nodes?.Voyant_Rouge?.traverse(o => { if (o.isMesh) o.material.emissiveIntensity = Math.sin(this.t * 8) > 0 ? 3 : 0.05; });
    // Jets
    const machining = t?.phase === 'MACHINING';
    this.portObjs.forEach(po => {
      const v = inst?.v_port?.[po.k] ?? 0, under = inst?.under?.[po.k];
      const a = po.pts.geometry.attributes.position, H = 8 + Math.min(70, v * 160);
      for (let i = 0; i < po.seed.length; i++) {
        const ph = (po.seed[i] + this.t * (0.6 + v * 3)) % 1, r = 1.5 + ph * (3 + v * 6), ang = po.seed[i] * 40;
        a.array[i * 3] = po.x + Math.cos(ang) * r; a.array[i * 3 + 1] = po.y + Math.sin(ang) * r; a.array[i * 3 + 2] = 128 + ph * H;
      }
      a.needsUpdate = true;
      const col = v < 0.149 ? 0xff4a4a : v < 0.224 ? 0xffa83a : 0x6fb4ff;
      po.pts.material.color.setHex(col); po.pts.material.opacity = v > 0.01 ? 0.85 : 0.0;
      po.ring.material.color.setHex(under ? (v < 0.149 ? 0xff3b3b : 0xffffff) : 0x6f9bd8); po.ring.material.opacity = under && machining ? 0.9 : 0.0;
    });
    // Copeaux
    if (machining && inst && this.layers.copeaux) {
      inst.under.forEach((u, k) => { if (u && Math.random() < dt * 9 && this.chips.length < 110) {
        const [x, y] = PORTS[k]; this.chips.push({ k, x: x + (Math.random() - 0.5) * 30, y: y + (Math.random() - 0.5) * 30, z: 150 + Math.random() * 25, vx: 0, vy: 0, vz: -60, enter: Math.random() < inst.p_enter[k], r: Math.random() * 6, life: 0 });
      } });
    }
    let n = 0;
    for (const c of this.chips) {
      c.life += dt; const [px, py] = PORTS[c.k];
      if (c.enter) { c.x += (px - c.x) * dt * 4; c.y += (py - c.y) * dt * 4; c.vz -= 400 * dt; }
      else { const v = inst?.v_port?.[c.k] ?? 0; const d = Math.hypot(c.x - px, c.y - py) + 1; c.vx += (c.x - px) / d * 220 * v * dt; c.vy += (c.y - py) / d * 220 * v * dt; c.vz += (c.z < 135 ? 900 * v : -400) * dt; }
      c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt; c.r += dt * 9;
      if (!c.enter && c.z < 129) { c.z = 129; c.vz = Math.abs(c.vz) * 0.3; }
      c.dead = c.life > 2.5 || c.z < 95 || Math.hypot(c.x - px, c.y - py) > 140;
      if (c.dead) continue;
      this.dummy.position.set(c.x, c.y, c.z); this.dummy.rotation.set(c.r, c.r * 0.7, c.r * 1.3); this.dummy.scale.setScalar(1.3); this.dummy.updateMatrix();
      this.chipMesh.setMatrixAt(n++, this.dummy.matrix);
    }
    this.chips = this.chips.filter(c => !c.dead); this.chipMesh.count = n; this.chipMesh.instanceMatrix.needsUpdate = true;
    // Balayage
    if (this.scanning) {
      const f = Math.min(1, (now - this.scanning.t0) / this.scanning.ms), x = -185 + 370 * f;
      this.scanPlane.position.x = x; this.scanning.onProgress?.(f);
      this.zoneObjs.forEach(o => { if (!o.revealed && o.z.centroid[0] <= x) { o.revealed = true; o.revealT = now; o.pts.visible = this.layers.points; o.label.style.display = ''; } });
      if (f >= 1) { this.scanPlane.visible = false; const r = this.scanning.res; this.scanning = null; r(); }
    }
    this.zoneObjs.forEach(o => {
      if (!o.revealed) return;
      const k = o.revealT ? Math.min(1, (now - o.revealT) / 500) : 1; const pulse = 1 + 0.06 * Math.sin(this.t * 4 + o.z.centroid[0]);
      o.group.scale.setScalar(Math.max(0.001, (k < 1 ? 1.6 - 0.6 * k : 1) * pulse * (o.selected ? 1.15 : 1)));
    });
    // Caméra
    if (this.focus) { this.focus.t += dt; const f = 1 - Math.exp(-dt * 4); this.controls.target.lerp(this.focus.target, f); this.camera.position.lerp(this.focus.pos, f); if (this.focus.t > 2) this.focus = null; }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    // Étiquettes
    // Étiquettes : projection écran puis désencombrement (les zones proches se décalent verticalement)
    const w = this.el.clientWidth, h = this.el.clientHeight, v = new THREE.Vector3(), placed = [];
    const order = [...this.zoneObjs].sort((a, b) => (b.selected - a.selected) || b.z.severity - a.z.severity);
    for (const o of order) {
      if (!o.revealed || !this.layers.zones) { o.label.style.display = 'none'; continue; }
      o.group.getWorldPosition(v); v.project(this.camera);
      if (v.z >= 1) { o.label.style.display = 'none'; continue; }
      let x = (v.x + 1) / 2 * w, y = (1 - v.y) / 2 * h; const lw = o.label.offsetWidth || 60;
      for (let i = 0; i < 12 && placed.some(p => Math.abs(p.x - x) < (p.w + lw) / 2 + 4 && Math.abs(p.y - y) < 19); i++) y -= 20;
      placed.push({ x, y, w: lw });
      o.label.style.display = ''; o.label.style.left = x + 'px'; o.label.style.top = y + 'px';
    }
  }
  dispose() { cancelAnimationFrame(this.raf); this.ro.disconnect(); this.controls.dispose(); this.renderer.dispose(); this.el.innerHTML = ''; }
}
