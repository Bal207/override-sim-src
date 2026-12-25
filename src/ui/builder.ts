// The build view: a close-up of the robot, and a plan of the chassis where wheels and sensors can be dragged.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { IN } from '../core/field.ts';
import { mountOrigin } from '../core/parts.ts';
import { MECHS, mechBox, mechsOf, sideOf, sideYaw, startBox, val } from '../core/mechs.ts';
import { SENSORS, hasClaw, liftKin, outline, type RobotConfig, type WheelDef } from '../core/robot.ts';
import { check, h, svg } from './dom.ts';
import { poseAtRest, release, robotVisual, tileTexture } from './scene.ts';

export type Pick = { k: 'mech'; /** -1 the built-in claw, -2 the built-in roller */ i: number } | { k: 'wheel'; g: number; i: number } | { k: 'sensor'; i: number } | { k: 'cad'; i: number } | null;
export const same = (a: Pick, b: Pick) => JSON.stringify(a) === JSON.stringify(b);
export interface BuildHost { robot(): RobotConfig; alliance(): 'red' | 'blue'; pick(): Pick; select(p: Pick): void; matched(): boolean; /** `done` is false while a drag is still going on. */ changed(done: boolean): void; files(f: File[]): void }

const turn = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
/** The wheel on the other side that mirrors this one, if there is one. */
export function mirrorOf(c: RobotConfig, w: WheelDef): WheelDef | null {
  if (Math.abs(w.y) < 0.2) return null; const near = (a: number, b: number) => Math.abs(a - b) < 0.06;
  return c.drive.groups.flatMap(g => g.wheels).find(o => o !== w && o.type === w.type && near(o.x, w.x) && near(o.y, -w.y) && Math.abs(turn(o.angle + w.angle)) < 0.6) ?? null;
}
/** Changes a wheel, and its mirror image when `matched`. */
export function setWheel(c: RobotConfig, w: WheelDef, p: Partial<WheelDef>, matched: boolean) {
  const o = matched ? mirrorOf(c, w) : null; Object.assign(w, p); if (w.type !== 'mecanum') delete w.roller; else w.roller ??= w.x * w.y > 0 ? -45 : 45;
  if (o) { Object.assign(o, { x: w.x, y: -w.y, angle: turn(-w.angle), type: w.type, dia: w.dia }); if (w.roller) o.roller = -w.roller as 45; else delete o.roller; } c.drive.preset = 'custom';
}

export class Builder {
  readonly el: HTMLElement; private plan = svg('svg', { class: 'plan', viewBox: '-11 -11 22 22', role: 'group', 'aria-label': 'Chassis from above, front at the top' }) as SVGSVGElement;
  private r: THREE.WebGLRenderer | null = null; private scene = new THREE.Scene(); private cam = new THREE.PerspectiveCamera(32, 1, 0.02, 20); private orbit!: OrbitControls; private box3 = h('div', { class: 'bot3d' }); private live = new THREE.Group();
  private vis: ReturnType<typeof robotVisual> | null = null; private mark = new THREE.BoxHelper(new THREE.Object3D(), '#c40f28'); private cube = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(18 * IN, 18 * IN, 18 * IN)), new THREE.LineBasicMaterial({ color: '#58646b' }));
  private lift = 0; private wrist = 0; private bar = h('div', { class: 'posebar' }); private sig = '';
  constructor(private host: BuildHost) {
    const side = h('div', { class: 'plan-box' }, this.plan, h('p', {}, 'Drag a wheel or sensor to move it, and the knob to turn it. Arrow keys nudge. Hold Shift for fine steps.'));
    this.el = h('div', { class: 'build', hidden: true }, h('div', { class: 'bot-box' }, this.box3, this.bar), side);
    this.el.addEventListener('dragover', e => { e.preventDefault(); this.el.classList.add('drop'); }); this.el.addEventListener('dragleave', e => { if (e.target === this.el || !this.el.contains(e.relatedTarget as Node)) this.el.classList.remove('drop'); });
    this.el.addEventListener('drop', e => { e.preventDefault(); this.el.classList.remove('drop'); const f = [...(e.dataTransfer?.files ?? [])]; if (f.length) this.host.files(f); });
    this.plan.addEventListener('pointerdown', e => { if (e.target === this.plan) this.host.select(null); });
  }
  private start() {
    const r = (this.r = new THREE.WebGLRenderer({ antialias: true })); this.box3.append(r.domElement); r.domElement.setAttribute('aria-label', 'Robot in 3D. Drag to look around.'); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.toneMapping = THREE.NeutralToneMapping; r.setPixelRatio(Math.min(2, devicePixelRatio));
    const s = this.scene; s.background = this.back; s.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture; s.environmentIntensity = 0.75; s.environmentRotation.x = Math.PI / 2;
    const sun = new THREE.DirectionalLight('#fff', 2); sun.position.set(1.2, 1, 2.2); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.003; Object.assign(sun.shadow.camera, { left: -0.7, right: 0.7, top: 0.7, bottom: -0.7, near: 0.5, far: 5 });
    const tex = tileTexture(); tex.offset.set(0.5, 0.5); tex.repeat.set(2, 2); const floor = new THREE.Mesh(new THREE.PlaneGeometry(1.2192, 1.2192), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92 })); floor.receiveShadow = true;
    const c = document.createElement('canvas'); c.width = 256; c.height = 96; const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.font = '700 56px "Archivo Variable", sans-serif'; g.textAlign = 'center'; g.fillText('Front', 128, 66); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const word = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.06), new THREE.MeshBasicMaterial({ map: t, transparent: true })); word.position.set(0.4, 0, 0.0015); word.rotation.z = -Math.PI / 2;
    s.add(sun, new THREE.HemisphereLight('#fff', '#9aa0a3', 0.6), floor, word, this.live, this.mark, this.cube); this.cube.position.z = 9 * IN; this.cube.visible = false; (this.mark.material as THREE.LineBasicMaterial).depthTest = false; this.mark.renderOrder = 9;
    this.cam.up.set(0, 0, 1); this.cam.position.set(0.95, 0.8, 0.72); this.orbit = new OrbitControls(this.cam, r.domElement); this.orbit.target.set(0, 0, 0.17); Object.assign(this.orbit, { enableDamping: true, minDistance: 0.25, maxDistance: 3, maxPolarAngle: 1.56 }); this.orbit.update();
    new ResizeObserver(() => this.resize()).observe(this.box3); this.resize();
  }
  theme(dark: boolean) { this.back.set(dark ? '#1b2023' : '#d9dee0'); (this.cube.material as THREE.LineBasicMaterial).color.set(dark ? '#8b979e' : '#58646b'); }
  private back = new THREE.Color('#d9dee0');
  private resize() { const w = this.box3.clientWidth, y = this.box3.clientHeight; if (!w || !y || !this.r) return; this.r.setSize(w, y); this.cam.aspect = w / y; this.cam.fov = w < y ? 44 : 32; this.cam.updateProjectionMatrix(); }
  get shown() { return !this.el.hidden; }
  show(on: boolean) { this.el.hidden = !on; if (on) { if (!this.r) this.start(); this.resize(); this.draw(); } }
  render() { if (this.shown && this.r) { this.orbit.update(); this.r.render(this.scene, this.cam); } }
  /** Rebuilds the picture when the robot changed, and redraws the plan and the selection. */
  draw() {
    if (!this.shown) return; const c = this.host.robot(), a = this.host.alliance(), sig = a + JSON.stringify(c);
    if (sig !== this.sig) {
      this.sig = sig; release(this.live); this.live.clear(); const v = (this.vis = robotVisual(c, a, 0)); for (const g of v.bodies.values()) this.live.add(g); for (const g of v.ghosts) this.live.add(g.g);
      const o = outline(c); this.cube.position.x = mechsOf(c).length ? (startBox(c)[0][0] + startBox(c)[1][0]) / 2 : (Math.max(o.front, o.reach) + (c.roller.on ? o.tail - 0.013 : o.tail)) / 2; this.lift = Math.min(this.lift, liftKin(c).topIn); this.drawBar();
    }
    this.pose(); this.drawPlan();
  }
  /** How far each mechanism is moved for the picture, 0 to 1. */ private moved: Record<number, number> = {};
  private joints(c: RobotConfig) {
    const out: Record<string, number> = {}; mechsOf(c).forEach((m, k) => { const q = this.moved[m.id] ?? 0, n = `m${k}`, D = Math.PI / 180; if (m.turn !== 'none') out[n + '_turn'] = q * (m.turned - m.rest) * D; else if (m.spread) out[n + '_sL'] = out[n + '_sR'] = q * val(m, 'open') * IN; else if (m.type === 'pusher') out[n + '_out'] = q * val(m, 'stroke') * IN; else if (m.type === 'wing') out[n + '_out'] = q * val(m, 'angle') * D; else if (m.type === 'claw') out[n + '_fingerL'] = q * 0.026; }); return out;
  }
  private pose() {
    const c = this.host.robot(), v = this.vis; if (!v) return; poseAtRest(v, liftKin(c).coord(this.lift), (this.wrist * Math.PI) / 180, this.joints(c));
    const p = this.host.pick(), o = !p ? null : p.k === 'wheel' ? v.spin[c.drive.groups.slice(0, p.g).reduce((n, g) => n + g.wheels.length, 0) + p.i] : p.k === 'sensor' ? v.sensors[p.i] : p.k === 'mech' ? v.bodies.get(p.i >= 0 ? `m${p.i}` : p.i === -1 ? 'wrist' : 'roller') : v.cad[p.i];
    this.mark.visible = !!o; if (o) { this.live.updateMatrixWorld(true); this.mark.setFromObject(o); if (p?.k === 'mech' && p.i >= 0) { // all of its moving parts, not only the piece that is bolted on
      const all = new THREE.Box3(); for (const [n, g] of v.bodies) if (n === `m${p.i}` || n.startsWith(`m${p.i}_`)) all.expandByObject(g); const g = new THREE.Mesh(new THREE.BoxGeometry(...all.getSize(new THREE.Vector3()).toArray())); g.position.copy(all.getCenter(new THREE.Vector3())); g.updateMatrixWorld(); this.mark.setFromObject(g); g.geometry.dispose(); (g.material as THREE.Material).dispose(); } }
  }
  private drawBar() {
    const c = this.host.robot(), top = liftKin(c).topIn, slide = (label: string, v: number, min: number, max: number, unit: string, set: (n: number) => void) => { const out = h('output', {}, `${v.toFixed(0)}${unit}`); return h('label', {}, h('span', {}, label), h('input', { type: 'range', min, max, step: 0.5, value: String(v), oninput: (e: Event) => { const n = +(e.target as HTMLInputElement).value; out.textContent = `${n.toFixed(0)}${unit}`; set(n); this.pose(); } }), out); };
    this.bar.replaceChildren(...[top > 0 && slide('Lift', this.lift, 0, top, ' in', n => { this.lift = n; }), c.wrist.on && slide('Wrist', this.wrist, -180, 180, '°', n => { this.wrist = n; }), ...mechsOf(c).filter(m => m.turn !== 'none' || m.spread || ['pusher', 'wing', 'claw'].includes(m.type)).map(m => slide(m.name, (this.moved[m.id] ?? 0) * 100, 0, 100, '%', n => { this.moved[m.id] = n / 100; })), check(this.cube.visible, '18 in starting cube', v => { this.cube.visible = v; })].filter(x => x !== false));
  }
  // ---------- plan ----------
  private at(e: PointerEvent): [number, number] { const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(this.plan.getScreenCTM()!.inverse()); return [-p.y, -p.x]; } // plan up is forward, plan left is left
  private drag(e: PointerEvent, p: Pick, move: (x: number, y: number, fine: boolean) => void) {
    e.preventDefault(); e.stopPropagation(); if (!same(p, this.host.pick())) this.host.select(p); let moved = false; const from = [e.clientX, e.clientY];
    const on = (v: PointerEvent) => { if (!moved && Math.hypot(v.clientX - from[0], v.clientY - from[1]) < 3) return; moved = true; move(...this.at(v), v.shiftKey); this.host.changed(false); this.draw(); }, off = () => { removeEventListener('pointermove', on); removeEventListener('pointerup', off); removeEventListener('pointercancel', off); if (moved) this.host.changed(true); };
    addEventListener('pointermove', on); addEventListener('pointerup', off); addEventListener('pointercancel', off);
  }
  private drawPlan() {
    const c = this.host.robot(), o = outline(c), P = this.plan, focus = (document.activeElement as SVGElement | null)?.dataset?.key, L = c.frame.lengthIn, W = c.frame.widthIn, pick = this.host.pick(), pos = (x: number, y: number) => `translate(${(-y).toFixed(3)} ${(-x).toFixed(3)})`, snap = (v: number, fine: boolean, big = 0.25) => { const k = fine ? 0.05 : big; return +(Math.max(-9, Math.min(9, Math.round(v / k) * k))).toFixed(2); };
    const mechs = mechsOf(c), ends = startBox(c), mid = (mechs.length ? ends[0][0] + ends[1][0] : Math.max(o.front, o.reach) + (c.roller.on ? o.tail - 0.013 : o.tail)) / 2 / IN, bits: SVGElement[] = [svg('rect', { class: 'limit', x: -9, y: -mid - 9, width: 18, height: 18 }), svg('text', { class: 'note', x: -8.8, y: -mid - 9.25 }, '18 in starting size'), svg('rect', { class: 'frame', x: -W / 2, y: -L / 2, width: W, height: L, rx: 0.2 }), svg('path', { class: 'fwd', d: 'M0 -1.4V1.4M-0.7 -0.6 0 -1.4 0.7 -0.6' })];
    const gx = o.gripX / IN; if (hasClaw(c)) bits.push(svg('path', { class: 'claw', d: `M-2.4 ${-gx + 2.2}V${-gx - 1}M2.4 ${-gx + 2.2}V${-gx - 1}` })); if (c.roller.on) bits.push(svg('rect', { class: 'claw', x: -2, y: -(o.tail / IN) - 1.4, width: 4, height: 1.5, rx: 0.6 }));
    const item = (p: NonNullable<Pick>, name: string, x: number, y: number, a: number, shape: SVGElement[], reach: number, move: (x: number, y: number) => void, spin: ((a: number) => void) | null, fast = 0.25) => {
      const sel = same(p, pick), key = JSON.stringify(p), g = svg('g', { class: `item ${p.k}${sel ? ' sel' : ''}`, transform: `${pos(x, y)} rotate(${-a})`, tabindex: 0, role: 'button', 'aria-label': name, 'data-key': key, onpointerdown: (e: PointerEvent) => this.drag(e, p, (nx, ny, f) => move(snap(nx, f, fast), snap(ny, f, fast))),
        onkeydown: (e: KeyboardEvent) => { const k = e.shiftKey ? 0.05 : 0.25, d = ({ ArrowUp: [k, 0], ArrowDown: [-k, 0], ArrowLeft: [0, k], ArrowRight: [0, -k] } as Record<string, number[]>)[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); if (!sel) this.host.select(p); move(snap(x + d[0], true), snap(y + d[1], true)); this.host.changed(true); } else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); this.host.select(p); } } }, svg('title', {}, name), shape);
      if (sel && spin) g.append(svg('path', { class: 'stem', d: `M0 0V${-reach}` }), svg('circle', { class: 'knob', cx: 0, cy: -reach, r: 0.48, onpointerdown: (e: PointerEvent) => this.drag(e, p, (nx, ny, f) => { const q = f ? 1 : 15; spin(turn(Math.round((Math.atan2(ny - y, nx - x) * 180) / Math.PI / q) * q)); }) })); return g;
    };
    c.drive.groups.forEach((gr, g) => gr.wheels.forEach((w, i) => { const d = w.dia, set = (v: Partial<WheelDef>) => setWheel(c, w, v, this.host.matched()), marks = w.type === 'traction' ? '' : Array.from({ length: 5 }, (_, k) => { const z = (k - 2) * d * 0.19, t = w.type === 'mecanum' ? ((w.roller ?? 45) > 0 ? 0.4 : -0.4) : 0; return `M-0.5 ${(z + t).toFixed(2)}L0.5 ${(z - t).toFixed(2)}`; }).join('');
      bits.push(item({ k: 'wheel', g, i }, `${gr.name} wheel ${i + 1}, ${w.type}, ${d} in`, w.x, w.y, w.angle, [svg('rect', { class: `tyre ${w.type}${gr.motors.length ? '' : ' free'}`, x: -0.55, y: -d / 2, width: 1.1, height: d, rx: 0.28 }), svg('path', { class: 'rolls', d: marks || 'M0 0' })], d / 2 + 1.3, (x, y) => set({ x, y }), a => set({ angle: a }))); }));
    c.sensors.forEach((s, i) => { if (s.reads === 'lift' || s.reads === 'wrist' || s.reads === 'bottom' || s.reads === 'top') return; const m = mountOrigin(c, s.on), ox = m[0] / IN, wheel = s.reads === 'wheel', aimed = SENSORS[s.kind].aimed, d = s.dia ?? 2;
      bits.push(item({ k: 'sensor', i }, `${SENSORS[s.kind].name}${wheel ? ' wheel' : ''}`, ox + s.x, s.y, s.yaw, wheel ? [svg('rect', { class: 'track', x: -0.4, y: -d / 2, width: 0.8, height: d, rx: 0.2 })] : [...(aimed && Math.abs(s.pitch) < 80 ? [svg('path', { class: 'ray', d: 'M0 0L-0.7 -2.6H0.7Z' })] : []), svg('rect', { class: 'chip', x: -0.6, y: -0.45, width: 1.2, height: 0.9, rx: 0.2 })], wheel ? d / 2 + 1.1 : 2.2, (x, y) => { s.x = +(x - ox).toFixed(2); s.y = y; }, wheel || aimed ? a => { s.yaw = a; } : null)); });
    mechs.forEach((m, i) => { const [lo, hi] = mechBox(c, i).map(v => v.map(q => q / IN)), X = (lo[0] + hi[0]) / 2, Y = (lo[1] + hi[1]) / 2, a = (sideYaw[sideOf(c, m)] * Math.PI) / 180, w = hi[1] - lo[1], l = hi[0] - lo[0], s = MECHS[m.type], lim = (v: number, p: number, q: number) => +Math.max(p, Math.min(q, v)).toFixed(2);
      bits.push(item({ k: 'mech', i }, m.name, X, Y, 0, [svg('rect', { class: 'mech', x: -w / 2, y: -l / 2, width: w, height: l, rx: 0.3 })], 0, (x, y) => { const dx = x - X, dy = y - Y; m.out = lim(m.out + dx * Math.cos(a) + dy * Math.sin(a), s.outLo ?? 0, 8); m.side = lim(m.side - dx * Math.sin(a) + dy * Math.cos(a), -8, 8); }, null)); });
    bits.sort((a, b) => +a.classList.contains('sel') - +b.classList.contains('sel')); P.replaceChildren(...bits); if (focus) P.querySelector<SVGElement>(`[data-key='${focus}']`)?.focus({ preventScroll: true });
  }
}
