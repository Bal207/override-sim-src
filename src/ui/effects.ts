// Short signs on the field when points are made: a ring that opens, a few sparks and the points. All of it is made once
// and used again, so a busy match costs nothing extra. Off for people who asked their computer for less motion.
import * as THREE from 'three';
import type { Cheer } from './cheer.ts';

const KEY = 'bsim-effects'; let on = (() => { try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; } })();
export const effectsOn = () => on;
export const setEffects = (v: boolean) => { on = v; try { if (v) localStorage.removeItem(KEY); else localStorage.setItem(KEY, 'off'); } catch { /* private window */ } };
const COLOR = { red: '#ff4a5c', blue: '#3aa5f5' }, POOL = 6, SPARKS = 12, LIFE = { ring: 0.45, spark: 0.5, text: 0.9 }, /** seconds before the same place may show again */ REST = 0.35;
interface Shot { ring: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>; sparks: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>; text: THREE.Sprite; go: Float32Array; at: number; big: boolean; key: string }
const out = (t: number) => 1 - (1 - t) ** 3;
export class Effects {
  readonly group = new THREE.Group(); private shots: Shot[] = []; private next = 0; private now = 0; private labels = new Map<string, THREE.CanvasTexture>(); private m = new THREE.Matrix4();
  constructor() {
    const ring = new THREE.RingGeometry(0.86, 1, 48), bit = new THREE.OctahedronGeometry(1);
    for (let i = 0; i < POOL; i++) {
      const mat = () => new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }), s: Shot = { ring: new THREE.Mesh(ring, mat()), sparks: new THREE.InstancedMesh(bit, mat(), SPARKS), text: new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false, depthWrite: false, toneMapped: false, sizeAttenuation: true })), go: new Float32Array(SPARKS * 3), at: -9, big: false, key: '' };
      s.sparks.frustumCulled = false; s.text.renderOrder = 9; for (const o of [s.ring, s.sparks, s.text]) { o.visible = false; this.group.add(o); } this.shots.push(s);
    }
  }
  private label(text: string, side: 'red' | 'blue') {
    const k = side + text; let t = this.labels.get(k); if (t) return t; const c = document.createElement('canvas'); c.width = 192; c.height = 96; const g = c.getContext('2d')!; g.font = '800 66px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 12; g.lineJoin = 'round'; g.strokeStyle = 'rgba(12,14,16,.85)'; g.strokeText(text, 96, 50); g.fillStyle = COLOR[side]; g.fillText(text, 96, 50);
    t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; this.labels.set(k, t); return t;
  }
  fire(c: Cheer) {
    const key = `${c.kind}${c.x.toFixed(1)},${c.y.toFixed(1)}${c.side}`; if (this.shots.some(s => s.key === key && this.now - s.at < REST)) return; const s = this.shots[this.next++ % POOL], big = c.kind === 'toggle';
    s.at = this.now; s.big = big; s.key = key; for (const o of [s.ring, s.sparks]) { o.position.set(c.x, c.y, c.z); o.material.color.set(COLOR[c.side]); o.visible = true; } s.text.visible = c.points > 0; if (c.points > 0) { s.text.material.map = this.label(`+${c.points}`, c.side); s.text.material.needsUpdate = true; s.text.position.set(c.x, c.y, c.z + 0.1); }
    for (let i = 0; i < SPARKS; i++) { const a = ((i + Math.random() * 0.7) / SPARKS) * Math.PI * 2, v = 0.35 + Math.random() * 0.35; s.go[i * 3] = Math.cos(a) * v; s.go[i * 3 + 1] = Math.sin(a) * v; s.go[i * 3 + 2] = 0.5 + Math.random() * 0.5; }
  }
  clear() { for (const s of this.shots) { s.at = -9; s.key = ''; s.ring.visible = s.sparks.visible = s.text.visible = false; } }
  /** Call before every picture. */
  tick(dt: number) {
    this.now += dt;
    for (const s of this.shots) {
      const t = this.now - s.at; if (s.ring.visible) { const k = t / LIFE.ring; if (k >= 1) s.ring.visible = false; else { s.ring.scale.setScalar((s.big ? 0.34 : 0.2) * (0.3 + 0.7 * out(k))); s.ring.material.opacity = 0.85 * (1 - k); } }
      if (s.sparks.visible) { const k = t / LIFE.spark; if (k >= 1) s.sparks.visible = false; else { const size = 0.011 * (1 - k); for (let i = 0; i < SPARKS; i++) s.sparks.setMatrixAt(i, this.m.makeScale(size, size, size).setPosition(s.go[i * 3] * t, s.go[i * 3 + 1] * t, s.go[i * 3 + 2] * t - 2.4 * t * t)); s.sparks.instanceMatrix.needsUpdate = true; } }
      if (s.text.visible) { const k = t / LIFE.text; if (k >= 1) s.text.visible = false; else { const w = 0.3 * (k < 0.15 ? 0.7 + 0.3 * out(k / 0.15) : 1); s.text.scale.set(w, w / 2, 1); s.text.position.z += dt * 0.12; s.text.material.opacity = k < 0.6 ? 1 : (1 - k) / 0.4; } }
    }
  }
}
