// Air driven parts that most Push Back robots carried beside their conveyor: the tongue that empties a loader, the wing that
// drags blocks out of a long goal through the slot in its roof, and the hood that shuts the way out.
import { addMechType } from '../../../core/mechs.ts';
import type { Geom } from '../../../core/parts.ts';
import type { MechSim } from '../../../core/mechsim.ts';
import type { MechAct } from '../../../core/routine.ts';
import type { MechLive, MechPlugin } from '../../mech.ts';

export const TONGUE = 'pushback:tongue', WING = 'pushback:wing', HOOD = 'pushback:hood';
type V = [number, number, number];
const D = Math.PI / 180, SLICK = 'priority="2" friction=".1 .001 .0001"', box = (p: V, d: V, look: Geom['look'], o: Partial<Geom> = {}): Geom => ({ s: 'box', p, d, look, ...o }), bar = (p: V, r: number, len: number, look: Geom['look'] = 'steel'): Geom => ({ s: 'cyl', p, d: [r, len, 0], look });
const base = { games: ['pushback'], turns: ['none' as const], rubber: false, spreads: false, holds: false, power: ['piston' as const], ratio: 1, fields: [], acts: ['grip' as MechAct] };
/** A part on a hinge that a piston moves between the two ends of its travel. `on` is with air. */
export class PistonLive implements MechLive {
  private j: { q: number; v: number }; private s: MechSim; private a: number; private b: number; private force: number; private words: [string, string];
  constructor(s: MechSim, joint: string, off: number, on: number, force: number, words: [string, string]) { this.s = s; this.j = s.r.sim.joint(`r${s.r.index}_m${s.k}_${joint}`); this.a = off; this.b = on; this.force = force; this.words = words; }
  protected get key() { return this.s.m.keys.a; }
  get on() { return !!this.s.r.adi[this.s.m.adi]; }
  /** 0 to 1: how far it has moved. */ get part() { return (this.s.r.sim.data.qpos[this.j.q] - this.a) / (this.b - this.a); }
  set(on: boolean) { this.s.r.adi[this.s.m.adi] = on; }
  get word() { return this.words[this.on ? 1 : 0]; }
  loaded() { return []; } stop() {} act(a: MechAct, v: number) { if (a === 'grip') this.set(!!v); }
  drive(_d: unknown, hit: (k: never) => boolean) { if (hit(this.s.m.keys.a as never)) this.set(!this.on); }
  step(_t: unknown, qf: Float64Array) { const d = this.s.r.sim.data, e = (this.on ? this.b : this.a) - d.qpos[this.j.q]; qf[this.j.v] = Math.max(-this.force, Math.min(this.force, e * this.force * 12)) - d.qvel[this.j.v] * this.force * 0.05; }
}

// ---------- tongue ----------
/** Its hinge behind the front of the frame and over the floor; where the plate starts and ends when it is down, ahead of the frame. */
export const TONGUE_AT = { x: -0.06, z: 0.125, y: 0.1335, from: 0.012, to: 0.0765, up: 90 * D };
const tongue: MechPlugin = {
  ...base, name: 'Match loader tongue', about: 'A plate that air swings down into the opening of a loader. Blocks slide over it to the rollers.', does: ['Down or up'], out: 0, up: 5, kg: () => 0.22,
  names: { grip: ['Match loader tongue', 'Up', 'Down'] }, say: (_m, _a, v) => (v ? 'Match loader tongue down' : 'Match loader tongue up'), com: () => [-0.04, 0, 0.1],
  build(k) {
    const o = TONGUE_AT, mid = (o.from + o.to) / 2 - o.x, long = o.to - o.from, tip = Math.atan2(0.0235 - 0.009, long), z = 0.0165 - o.z, reach = o.to - o.x - 0.012, drop = Math.atan2(-z, reach), arm = Math.hypot(reach, z);
    k.fix(...[1, -1].map(s => box([o.x, s * 0.124, o.z - 0.02], [0.0254, 0.0127, 0.07], 'beam', { open: -s as 1 })), ...[1, -1].map((s): Geom => ({ s: 'box', p: [o.x - 0.055, s * 0.128, 0.105], d: [0, 0, 0], r: [0, 0, 0], look: 'part', part: 'cylinder', scale: [1, 0.55, 0.8] })));
    // Drawn and built as it stands at the start, folded up; the joint counts down from there.
    const turn = (g: Geom): Geom => { const c = Math.cos(o.up), s = Math.sin(o.up), [x, y, q] = g.p; return { ...g, p: [x * c - q * s, y, x * s + q * c], r: [0, (g.r?.[1] ?? 0) - o.up / D, 0] }; };
    k.body('tongue', [o.x, 0, o.z], 0.16, [box([mid, 0, z], [long, 0.094, 0.003], 'clear', { r: [0, -tip / D, 0], hit: true, extra: SLICK }), ...[1, -1].map(s => box([reach / 2, s * o.y, z / 2], [arm, 0.0064, 0.0127], 'beam', { r: [0, drop / D, 0] })), ...[0.3, 0.75].map(f => bar([mid + (f - 0.5) * long, 0, z - 0.006 + (f - 0.5) * long * Math.tan(tip)], 0.0032, o.y * 2)), ...[1, -1].map(s => bar([0, s * o.y, 0], 0.008, 0.012))].map(turn),
      { type: 'hinge', axis: [0, 1, 0], lo: 0, hi: o.up, damping: 0.02, armature: 0.002 }, { com: turn(box([mid, 0, z], [0, 0, 0], 'pad')).p as V, inertia: [4e-4, 3e-4, 4e-4] });
  },
  live: s => new PistonLive(s, 'tongue', 0, TONGUE_AT.up, 2.2, ['up', 'down']),
};

// ---------- wing ----------
/** Beside the robot: how far the finger is to the left of the robot's middle, metres, where it is along the robot, and how high its tip hangs when it is down. */
export const WING_AT = { side: 0.0835, x: 0.105, tip: 0.4035, high: 0.449, long: 0.155, up: 27 * D };
const wing: MechPlugin = {
  ...base, place: () => 'left', name: 'Descore wing', about: 'A finger that reaches into the slot in the roof of a long goal. Drive along the goal with it down to drag blocks out. The roof is closed in the middle, so it works on either half.', does: ['Down or up'], out: 0, up: 12, kg: () => 0.2,
  names: { grip: ['Descore wing', 'Up', 'Down'] }, say: (_m, _a, v) => (v ? 'Descore wing down' : 'Descore wing up'), com: () => [-0.03, 0, 0.3],
  build(k) { // laid out from the left edge of the robot: +x is to the left of it, +y to its back
    const o = WING_AT;
    k.fix(box([-0.028, -o.x, 0.3], [0.0127, 0.0254, 0.3], 'beam', { open: 1 }), box([-0.028, -o.x + 0.03, 0.39], [0.01, 0.01, 0.1], 'steel', { r: [25, 0, 0] }));
    // The hinge runs across the robot. It starts lowered, which keeps the robot inside 18 in., and lifts as soon as there is air.
    k.body('wing', [-0.014, -o.x, o.high], 0.11, [box([0, o.long / 2, 0], [0.0064, o.long, 0.0127], 'beam'), box([(o.side + 0.014) / 2, o.long, 0.0005], [o.side + 0.014, 0.0127, 0.0095], 'beam'), box([o.side + 0.014, o.long, (o.tip - o.high) / 2], [0.011, 0.014, o.high - o.tip], 'steel', { hit: true, extra: SLICK }), bar([0, 0, 0], 0.004, 0.02)], { type: 'hinge', axis: [1, 0, 0], lo: 0, hi: o.up, damping: 0.02, armature: 0.002 }, { com: [0.03, o.long * 0.75, -0.01], inertia: [3e-4, 1e-4, 3e-4] });
  },
  live: s => new PistonLive(s, 'wing', WING_AT.up, 0, 3, ['up', 'down']),
};

// ---------- hood ----------
/** The conveyor moves it; `open` is the driver holding it open. */
export class HoodLive extends PistonLive { open = false; act(a: MechAct, v: number) { if (a === 'grip') this.open = !!v; } drive(_d: unknown, hit: (k: never) => boolean) { if (hit(this.key as never)) this.open = !this.open; } }
/** The way out at the back that it shuts: height of a block's middle there. */ const OUT = 0.3845;
const hood: MechPlugin = {
  ...base, place: () => 'back', name: 'Hood', about: 'Keeps blocks inside until the conveyor scores in a long goal. A button holds it open.', does: ['Hold open or let go'], out: 0, up: 12, kg: () => 0.12, 
  names: { grip: ['Hood', 'Shut', 'Open'] }, say: (_m, _a, v) => (v ? 'Open the hood' : 'Shut the hood'), com: () => [-0.02, 0, 0.42],
  build(k) { // at the back edge: +x is out behind the robot
    k.body('hood', [-0.052, 0, OUT + 0.049], 0.08, [box([0.034, 0, 0.001], [0.062, 0.104, 0.003], 'clear'), box([0.066, 0, -0.016], [0.003, 0.104, 0.034], 'clear'), ...[1, -1].map(s => box([0.034, s * 0.0535, -0.004], [0.066, 0.003, 0.012], 'beam')), bar([0, 0, 0], 0.0032, 0.13)], { type: 'hinge', axis: [0, -1, 0], lo: 0, hi: 32 * D, damping: 0.01, armature: 1e-3 }, { com: [0.03, 0, 0], inertia: [1e-4, 1e-4, 1e-4] });
  },
  live: s => new HoodLive(s, 'hood', 0, 32 * D, 1.5, ['shut', 'open']),
};
addMechType(TONGUE, tongue); addMechType(WING, wing); addMechType(HOOD, hood);
