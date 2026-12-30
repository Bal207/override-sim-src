// Pictures of robots for cards and lists. One small renderer draws them all, one after the other, and each picture is kept.
import * as THREE from 'three';
import { IN } from '../core/field.ts';
import { liftKin, type RobotConfig } from '../core/robot.ts';
import { hall } from './look.ts';
import { poseAtRest, release, robotVisual } from './scene.ts';

const SIZE = 440, HOME = -0.62, KEEP = 60;
type Side = 'red' | 'blue';
interface Job { box: HTMLCanvasElement; c: RobotConfig; side: Side; key: string }
const done = new Map<string, HTMLCanvasElement>(), jobs: Job[] = [];
let r: THREE.WebGLRenderer | null = null, open = false, busy = false, up: { key: string; g: THREE.Group; far: number; mid: number } | null = null;
const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(24, 1, 0.05, 20), floor = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.ShadowMaterial({ opacity: 0.32 }));

function studio() {
  if (r) return r; r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }); r.setSize(SIZE, SIZE, false); r.setClearColor(0, 0); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.toneMapping = THREE.NeutralToneMapping; r.toneMappingExposure = 1.04;
  scene.environment = hall(r); scene.environmentIntensity = 0.9; const sun = new THREE.DirectionalLight('#fff', 2.35); sun.position.set(1.4, -0.9, 2.4); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.003; sun.shadow.radius = 3.5; Object.assign(sun.shadow.camera, { left: -0.7, right: 0.7, top: 0.7, bottom: -0.7, near: 0.5, far: 5 });
  const fill = new THREE.DirectionalLight('#c4ddff', 0.42); fill.position.set(-1.8, -0.8, 1.6); const rim = new THREE.DirectionalLight('#fff0d6', 0.55); rim.position.set(-0.6, 1.8, 2.2);
  floor.receiveShadow = true; cam.up.set(0, 0, 1); scene.add(sun, fill, rim, new THREE.HemisphereLight('#f7faff', '#8d9599', 0.65), floor); return r;
}
/** Puts this robot in the studio, unless it is there already. */
function stand(c: RobotConfig, side: Side, key: string) {
  if (up?.key === key) return up; if (up) { release(up.g); scene.remove(up.g); }
  const v = robotVisual(c, side, 0), g = new THREE.Group(); poseAtRest(v, liftKin(c).coord(Math.min(liftKin(c).topIn, 5))); for (const b of v.bodies.values()) g.add(b); for (const h of v.ghosts) g.add(h.g); scene.add(g); g.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(g), m = b.getCenter(new THREE.Vector3()), s = b.getSize(new THREE.Vector3()); if (b.isEmpty()) { m.set(0, 0, 0.15); s.set(0.4, 0.4, 0.4); }
  const wide = Math.hypot(s.x, s.y) / 2 + IN, tall = s.z / 2 + IN; for (const o of g.children) { o.position.x -= m.x; o.position.y -= m.y; } // turns about its own middle
  return (up = { key, g, mid: b.isEmpty() ? 0.15 : m.z, far: Math.max(wide * 0.8, Math.hypot(tall, wide * 0.42) * 0.88) / Math.sin((cam.fov * Math.PI) / 360) });
}
function shoot(j: Job, angle: number) {
  const q = studio(), u = stand(j.c, j.side, j.key), lean = 0.36; u.g.rotation.z = angle; cam.position.set(u.far * Math.cos(lean), 0, u.mid + u.far * Math.sin(lean)); cam.lookAt(0, 0, u.mid); q.render(scene, cam);
}
const paint = (box: HTMLCanvasElement, from: CanvasImageSource) => { const g = box.getContext('2d'); if (!g) return; g.clearRect(0, 0, SIZE, SIZE); g.drawImage(from, 0, 0); box.classList.add('there'); };
function next() {
  const j = jobs.shift(); if (!j) { busy = false; return; } busy = true;
  const had = done.get(j.key); if (had) paint(j.box, had); else if (j.box.isConnected) { try { shoot(j, HOME); const keep = document.createElement('canvas'); keep.width = keep.height = SIZE; keep.getContext('2d')!.drawImage(r!.domElement, 0, 0); done.set(j.key, keep); if (done.size > KEEP) done.delete(done.keys().next().value!); paint(j.box, keep); } catch (e) { console.warn('No picture of this robot:', (e as Error).message); } }
  setTimeout(next, had ? 0 : 12); // a gap between robots, so that a running match does not stutter
}
/** Call once the robot parts are loaded. Pictures asked for earlier are drawn then. */
export function openStudio() { open = true; if (!busy) next(); }
/** CAD arrived: pictures of robots that carry some are out of date. */
export function retake() { for (const k of done.keys()) if (k.includes('"hull"')) done.delete(k); }

const calm = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
/** A picture of the robot. With `spins` it turns while `over`, the element around it, is pointed at. */
export function portrait(c: RobotConfig, side: Side, over?: HTMLElement): HTMLCanvasElement {
  const box = document.createElement('canvas'); box.width = box.height = SIZE; box.className = 'portrait'; box.setAttribute('aria-hidden', 'true');
  const j: Job = { box, c, side, key: side + JSON.stringify(c) }, had = done.get(j.key); if (had) paint(box, had); else { jobs.push(j); if (open && !busy) { busy = true; setTimeout(next); } }
  if (over) { let at = 0, a = 0, raf = 0; const go = (now: number) => { if (!box.isConnected) { raf = 0; return; } a += Math.min(50, now - at) * 0.0011; at = now; shoot(j, HOME + a); paint(box, r!.domElement); raf = requestAnimationFrame(go); };
    const stop = () => { cancelAnimationFrame(raf); if (raf) { raf = 0; a = 0; const k = done.get(j.key); if (k) paint(box, k); } };
    over.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse' && open && !raf && !calm?.matches && done.has(j.key)) { at = performance.now(); raf = requestAnimationFrame(go); } }); over.addEventListener('pointerleave', stop); }
  return box;
}
