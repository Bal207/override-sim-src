// The conveyor that runs through a robot: blocks come in at the front, from the floor or out of a loader, climb a ramp between
// belts, and leave at the back, over the top into a long goal or through a door half way into the upper center goal. Run
// backwards it pushes them out in front, into the lower center goal. Everything is solid: rubber moves the blocks, nothing else.
import { addMechType } from '../../core/mechs.ts';
import type { Geom } from '../../core/parts.ts';
import type { V3 } from '../../core/sim.ts';
import type { MechLive, MechPlugin } from '../mech.ts';
import { BLOCK } from './facts.ts';

export const TOWER = 'pushback:tower';
type V = [number, number, number];
// The ramp rises to the back at 45 degrees, which is how the edges of a block are cut: it slides up without turning.
// Places on it are s, the way up from where it meets the floor, and d, square to it. x is measured from the robot's front edge.
const R2 = Math.SQRT1_2, SQUEEZE = 0.004, WIDE = BLOCK - SQUEEZE, r = 0.018, /** the level roller */ rn = 0.014, FOOT = -0.049, /** what touches a loader stands this far behind the front of the frame, so that the rollers reach round the block in it */ BAR = -0.004;
const at = (s: number, d: number): V => [FOOT + (d - s) * R2, 0, (s + d) * R2];
/** Length of robot it is made for: the way out at the back has to be flush with the frame. */ export const TOWER_LONG = 0.402;
const BACK = -TOWER_LONG;
/** Floor of the two ways out: a little above where a block lies in the goal. */ const TOP = 0.344, DECK = 0.2255, DOOR_END = 0.3145;
const S = (z: number) => z / R2, NIP = 0.046, CORNER = S(TOP + WIDE) - WIDE, SIDE = S(FOOT - BACK) - 0.002;
/** How far ahead of the frame the upright rollers stand, and half the gap between them. */ const AHEAD = 0.0355, NARROW = 0.037;
/** Where the long belt starts: high enough that a block on the lip of a loader does not run into its end. */ const LOWEST = 0.071;
/** How far the foot of a long goal stands inside the end of its plastic, and a little play. */ const POST_IN = 0.0212;
/** Every rubber surface: which motor turns it, and metres of surface per radian or metre of its joint. */
type Part = [name: string, motor: 0 | 1 | 2, k: number];
/** How far the plough stands out behind the frame. With the rollers in front the robot is 18 in. long at the start, and no more. */ const PROUD = 0.0018;
/** Width of the slanted part of the plough, between the wheels. The plate goes on behind them. */ const PLOUGH = 0.27;
const PARTS: Part[] = [['rollL', 0, -r], ['rollR', 0, r], ['nip', 1, rn], ['belt', 1, 1], ['doorbelt', 1, 1], ['over', 2, 1], ['under', 2, 1]];
/** Surface speed: metres per radian of each motor. The upright rollers; the level one and the long belt; the belts at the way out. */ const GEAR = [0.018 * 1.8, 0.015, 0.018 * 1.8];
const box = (p: V, d: V, look: Geom['look'], o: Partial<Geom> = {}): Geom => ({ s: 'box', p, d, look, hit: true, ...o });
/** Soft rubber: pressed in by 4 mm it pushes back with about 5 N (ESTIMATE). A block between two surfaces needs a low `solimp`, or the pinch would be a hundred newtons. */
/** The plough and the front lip: polished plastic, whatever the other side is made of. A lip that grips the floor holds the robot up on its nose when something pushes high at the back. */ const SLIP = 'priority="2" friction=".1 .001 .0001"';
const SLICK = 'friction=".15 .001 .0001"', rubber = (k: number) => `priority="2" friction="1.1 .004 .0004" solref="-${k} -${Math.round(1.6 * Math.sqrt(k))}" solimp=".5 .5 .001"`, RUB = rubber(15600), BELT = rubber(9000), W = 0.046, T = 0.004;
/** A plate on the ramp's line, `t` thick to below. */
const ramp = (s0: number, s1: number, d = 0): Geom => box(at((s0 + s1) / 2, d - T / 2), [s1 - s0, W * 2, T], 'clear', { r: [0, 45, 0], extra: SLICK });
/** ESTIMATE: masses of rubber, plates and axles; the manual has no robot parts in it. */ const KG = 0.9;

export const tower: MechPlugin = {
  name: 'Conveyor through the robot', about: 'Rollers take blocks in from the floor or a loader, belts carry them up through the robot, and they leave at the back into a long goal, through a door into the upper center goal, or backwards into the lower one. Made for a frame 15.9 in. long.',
  fields: [], power: ['motor'], turns: ['none'], rubber: false, spreads: true, holds: true, does: ['Take in', 'Push out at the top'], out: 0, up: 1.6, ratio: 1, games: ['pushback'], through: 0.056,
  buttons: [['a', 'Take in, on or off'], ['b', 'Out at the back, long goal'], ['spread', 'Out at the back, upper center goal'], ['turn', 'Out in front, lower center goal']],
  acts: ['run', 'grip', 'spread'], kg: () => KG + 0.58,
  say: (m, act, v) => act === 'spread' ? (v ? `Open the door of ${m.name} for the upper center goal` : `Close the door of ${m.name} for the long goals`) : act === 'grip' ? (v ? `Push blocks out at the back with ${m.name}` : `Stop ${m.name}`) : v > 0 ? `Take blocks in with ${m.name}` : v < 0 ? `Push blocks out in front with ${m.name}` : `Stop ${m.name}`,
  build(k) {
    const low = S(DECK), high = S(DOOR_END), end = S(TOP), sides = [1, -1], mid = (a: V, b: V): V => [(a[0] + b[0]) / 2, 0, (a[2] + b[2]) / 2];
    // ---- what stands still ----
    k.fix(box([(FOOT - 0.011) / 2, 0, 0.002], [-FOOT - 0.011, W * 2, 0.002], 'clear', { extra: SLIP }), ramp(0.0056, low - 0.001), ramp(high + 0.001, end, -0.0005), box([(FOOT - TOP + BACK) / 2, 0, TOP - 0.0015], [FOOT - TOP - BACK, 0.1, 0.003], 'clear', { extra: SLICK }));
    for (const s of sides) {
      const y = s * (W + T / 2); k.fix(box([(FOOT - 0.002) / 2, y, 0.04], [0.045, T, 0.06], 'clear', { extra: SLICK }), box([at((0.012 + SIDE) / 2, WIDE / 2)[0], y, at((0.012 + SIDE) / 2, WIDE / 2)[2]], [SIDE - 0.012, T, WIDE], 'clear', { r: [0, 45, 0], extra: SLICK }));
      k.fix(box([BACK + 0.028, s * 0.055, 0.265], [0.056, T, 0.078], 'clear', { extra: SLICK }), box([BACK + 0.028, s * 0.055, 0.386], [0.056, T, 0.082], 'clear', { extra: SLICK })); // wider at the ways out, so that a goal can centre the block
      // frame: two towers, and arms that hold the rollers
      k.fix(box([BACK + 0.07, s * 0.0635, 0.27], [0.0254, 0.0127, 0.32], 'beam', { open: -s as 1 }), box([-0.15, s * 0.0635, 0.2], [0.0254, 0.0127, 0.18], 'beam', { open: -s as 1 }), box([-0.02, s * 0.0635, 0.105], [0.05, 0.0127, 0.0127], 'beam'), box([(AHEAD + r - 0.02) / 2, s * (NARROW + r), 0.097], [AHEAD + r + 0.02, 0.0127, 0.008], 'steel'), { s: 'box', p: [BACK + 0.07, s * 0.088, 0.4], d: [0, 0, 0], r: [0, 0, 0], look: 'part', part: s > 0 ? 'half' : 'motor', rpm: 200 });
    }
    // Low guides under the rollers: they go to either side of the lower center goal and of a loader's lip, and keep the robot in line.
    for (const s of sides) k.fix(box([0.012, s * 0.0615, 0.012], [0.05, 0.005, 0.016], 'steel', { extra: SLIP }), box([0.0445, s * 0.0645, 0.012], [0.017, 0.005, 0.016], 'steel', { r: [0, 0, s * 25], extra: SLIP }));
    // Pads under both ways out: the point of a goal's V comes to rest against them, so the robot stops square and close.
    for (const z of [0.329, 0.207]) k.fix(box([BACK + 0.006, 0, z], [0.012, 0.09, 0.018], 'pad', { extra: SLICK }));
    k.fix(box([BAR - 0.0064, 0, 0.132], [0.0127, 0.14, 0.0127], 'beam')); // stops against the tube of a loader, above its opening
    k.fix(box([BACK + 0.07, 0, 0.44], [0.0254, 0.14, 0.0127], 'beam'), box([-0.15, 0, 0.295], [0.0254, 0.14, 0.0127], 'beam'));
    // ---- rollers in front ----
    const spin = (kg: number, L: number): V => { const J = 0.5 * kg * r * r; return [J + (kg * L * L) / 12, J, J + (kg * L * L) / 12]; }, free = { lo: 0, hi: 0, free: true, damping: 1e-4 }, up: [number, number, number, number] = [R2, R2, 0, 0];
    for (const s of sides) k.body(s > 0 ? 'rollL' : 'rollR', [AHEAD, s * (NARROW + r), 0.055], 0.05, [{ s: 'cyl', p: [0, 0, 0], d: [r, 0.062, 0], look: 'flex', wheels: 4, hit: true, extra: RUB }, { s: 'cyl', p: [0, 0, 0], d: [0.0125, 0.062, 0], hit: true, extra: SLICK }, { s: 'cyl', p: [0, 0, 0], d: [0.0032, 0.09, 0], look: 'steel' }], { type: 'hinge', axis: [0, 1, 0], ...free, armature: 1e-4 }, { quat: up, inertia: spin(0.05, 0.062) });
    // The level roller floats: a block that still lies on the lip of a loader is 20 mm higher than one on the floor.
    const float = k.body('float', at(NIP, WIDE + rn), 0.05, [], { type: 'slide', axis: [-0.3, 0, 0.954], lo: 0, hi: 0.03, damping: 3, armature: 0.03 });
    k.body('nip', [0, 0, 0], 0.05, [...sides.map((s): Geom => ({ s: 'cyl', p: [0, s * 0.0305, 0], d: [rn, 0.022, 0], look: 'flex', wheels: 1, hit: true, extra: RUB })), { s: 'cyl', p: [0, 0, 0], d: [0.0032, 0.13, 0], look: 'steel' }], { type: 'hinge', axis: [0, 1, 0], ...free, armature: 1e-4 }, { parent: float, inertia: spin(0.05, 0.07) });
    // ---- belts: flat rubber that is moved along itself, see `step` ----
    const run = { type: 'slide' as const, ...free, damping: 0.2, armature: 0.25 }, b0 = at(LOWEST, WIDE + 0.006), b1 = at(CORNER, WIDE + 0.006);
    k.body('belt', mid(b0, b1), 0.05, [box([0, 0, 0], [CORNER - LOWEST, 0.034, 0.012], 'pad', { r: [0, 45, 0], extra: BELT })], { ...run, axis: [-R2, 0, R2] });
    const x1 = at(CORNER, WIDE)[0] + 0.004; k.body('over', [(x1 + BACK) / 2, 0, TOP + WIDE + 0.006], 0.05, [box([0, 0, 0], [x1 - BACK, 0.07, 0.012], 'pad', { extra: BELT })], { ...run, axis: [-1, 0, 0] });
    k.body('under', [BACK + 0.013, 0, DECK + WIDE + 0.004], 0.05, [box([0, 0, 0], [0.026, 0.07, 0.007], 'pad', { extra: BELT })], { ...run, axis: [-1, 0, 0] });
    // ---- the aligner: a bumper that comes out of the back while there are blocks to score. It meets the feet of a long goal, low down, when the way out is flush with the plastic. Without it a hard push against the high goal lifts the driven wheels. It reaches down to the middle of a block, or it would slide onto one and lift the robot off its wheels.
    k.body('aligner', [BACK + 0.0062, 0, 0.0705], 0.1, [box([0, 0, 0], [0.012, 0.1, 0.069], 'pad', { extra: SLICK }), ...sides.map(s => box([0.03, s * 0.03, 0], [0.05, 0.008, 0.008], 'steel', { hit: false }))], { type: 'slide', axis: [-1, 0, 0], lo: 0, hi: POST_IN, damping: 4, armature: 0.05 });
    // ---- the plough: a plate across the back that hangs just over the floor. Its lower edge is slanted, so it slides up over the barrier of a park zone by itself; without it the back of the robot climbs onto the blocks in there.
    k.body('plough', [BACK - PROUD, 0, 0], 0.22, [box([0.005, 0, 0.06], [0.01, PLOUGH, 0.06], 'clear', { extra: SLIP }), ...sides.map(s => box([0.0035, s * (PLOUGH / 2 + 0.03), 0.06], [0.007, 0.06, 0.06], 'clear', { extra: SLIP })), box([0.0166, 0, 0.0188], [0.04, PLOUGH, 0.006], 'clear', { r: [0, 45, 0], extra: SLIP }), ...sides.map(s => box([0.016, s * 0.1, 0.1], [0.012, 0.012, 0.1], 'steel', { hit: false }))], { type: 'slide', axis: [0, 0, 1], lo: 0, hi: 0.05, damping: 3, armature: 0.02 });
    // ---- the door: part of the ramp. Swung down by a piston it is a level way out half way up ----
    const L = high - low, hinge: V = [at(low, 0)[0], 0, DECK], dir = (s: number, d: number): V => [(d - s) * R2, 0, (s + d) * R2];
    const door = k.body('door', hinge, 0.08, sides.map(s => box(dir(L / 2, 0.012), [L, 0.003, 0.03], 'clear', { r: [0, 45, 0], extra: SLICK, p: [dir(L / 2, 0.012)[0], s * 0.049, dir(L / 2, 0.012)[2]] })), { type: 'hinge', axis: [0, 1, 0], lo: -Math.PI / 4, hi: 0, damping: 0.02, armature: 4e-4 }, { com: dir(L / 2, -0.004), inertia: [2e-4, 2e-4, 2e-4] });
    k.body('doorbelt', dir(L / 2, -T), 0.03, [box([0, 0, 0], [L - 0.002, 0.07, 2 * T], 'pad', { r: [0, 45, 0], extra: BELT })], { ...run, axis: [-R2, 0, R2] }, { parent: door });
  },
  live(ms) {
    const { m } = ms, bot = ms.r, sim = bot.sim, p = `r${bot.index}_m${ms.k}_`, joint = PARTS.map(([n]) => sim.joint(p + n)), door = sim.joint(p + 'door'), float = sim.joint(p + 'float'), aligner = sim.joint(p + 'aligner'), plough = sim.joint(p + 'plough'), front = (bot.cfg.frame.lengthIn * 0.0254) / 2;
    const speed = [0, 0, 0], way = [0, 0, 0]; let mode: 'stop' | 'in' | 'back' | 'front' = 'stop', power = 100, count = 0, wait = 0, stuck = 0, last = 0, ahead = false, inside: { body: number; s: number; /** ahead of the frame */ x: number }[] = [], on = false, still = false, sprung = false, /** ms the bumper stays out after scoring */ out4 = 0, /** the bumper is kept in, to park */ tucked = false;
    /** Blocks between the belts, by how far up they are. */
    const look = () => { ahead = false;
      const o = bot.pos, R = bot.mat, d = sim.data.xpos; inside = [];
      for (const f of sim.loose) { const q = [d[f.body * 3] - o[0], d[f.body * 3 + 1] - o[1], d[f.body * 3 + 2] - o[2]]; if (Math.abs(q[0]) > 0.5 || Math.abs(q[1]) > 0.5) continue; const [x, y, z] = [0, 1, 2].map(n => q[0] * R[n] + q[1] * R[3 + n] + q[2] * R[6 + n]), X = x - front; if (Math.abs(y) < 0.07 && X > 0.024 && X < AHEAD + 0.036 && z < 0.09) ahead = true; if (Math.abs(y) < 0.062 && X < AHEAD - 0.005 && X > BACK - 0.012 && z > 0 && z < 0.45 && (X - FOOT + z) * R2 > 0) inside.push({ body: f.body, s: (z - X + FOOT) * R2, x: X }); }
      inside.sort((a, b) => b.s - a.s);
    };
    const [feed, belt, out] = m.motors, turn = (d: typeof feed | undefined, v: number) => { if (d) bot.command(d.port, v ? 'voltage' : 'hold', v * 120); };
    /** What its own code does every 10 ms. The long belt only moves while a block comes in, so that they are packed close, and never past the top. */
    let sink = 0; const think = () => {
      look(); if (mode === 'stop') { if (!still) for (const d of m.motors) turn(d, 0); still = true; return; } still = false; const full = (inside[0]?.s ?? 0) > S(TOP + BLOCK / 2) - BLOCK / 2 - 0.022;
      if (mode === 'in') {
        // What stayed behind after a push sits at the top. It goes back down first, or the conveyor would count as full.
        const low = inside[inside.length - 1]?.s ?? 0; if (low > 0.17 && !sink) sink = 120; if (sink) { sink = low > 0.1 ? sink - 1 : 0; if (sink) { turn(feed, 0); turn(belt, -power); turn(out, -power); return; } }
        // One at a time: the upright rollers stop while the belt takes a block from them, so that the next one does not lift the level roller off it.
        const due = inside.some(b => b.x < 0.004 && b.s < 0.088), taking = inside.some(b => b.x < 0 && b.s < 0.055), tail = inside[inside.length - 1]?.x ?? 9; stuck = full || tail > 0.04 || tail < -0.05 ? 0 : stuck < 0 ? stuck + 1 : Math.abs(tail - last) < 4e-4 ? stuck + 1 : Math.max(0, stuck - 1); last = tail; if (stuck > 30) stuck = -7;
        turn(feed, stuck < 0 ? -power : (full && tail < 0.03) || taking ? 0 : power); turn(belt, !full && due ? power : 0); turn(out, 0); }
      else { const open = !!bot.adi[m.spreadAdi], v = mode === 'back' ? power : -power, falls = mode === 'back' && open !== sim.data.qpos[door.q] < -0.6; if (falls) wait = 15; else if (wait) wait--; for (const d of m.motors) turn(d, wait || (mode === 'front' && d === belt && ahead) ? 0 : v); } // blocks first drop onto the door; in front they leave one at a time, or they press each other onto the floor
    };
    const set = (to: typeof mode, v = 100) => { mode = to; power = v; if (to !== 'stop') tucked = false; };
    const live: MechLive = {
      step(torque, qf) {
        if (count++ % 10 === 0) think(); const d = sim.data, load = [0, 0, 0];
        const quick = Math.abs(speed[0]) > Math.abs(speed[1]); // the level roller has a one-way clutch to both motors: the faster one turns it
        PARTS.forEach(([name, own, k], i) => { const j = joint[i], g = name === 'nip' && quick ? 0 : own, slide = k === 1, f = (slide ? 140 : 60) * (speed[g] - d.qvel[j.v] * k); qf[j.v] = f * k; load[g] += f; if (slide) d.qpos[j.q] = 0; }); // a belt has no end: it goes back to where it was and keeps its speed
        [feed, belt, out].forEach((def, g) => { if (!def) return; const f = torque([def], 1, GEAR[g], way[g], speed[g]) * 0.85; speed[g] += (0.001 * (f - load[g])) / 0.7; way[g] += 0.001 * speed[g]; });
        qf[float.v] = -5 - 150 * d.qpos[float.q]; // rubber bands, ESTIMATE
        if (mode === 'back') out4 = 400; else if (out4) out4--; sprung = !tucked && (inside.length > 0 || out4 > 0); qf[aligner.v] = sprung ? 90 : -60; // a small piston, ESTIMATE of its force
        qf[plough.v] = -8; // rubber bands, ESTIMATE
        qf[door.v] = m.spread && bot.adi[m.spreadAdi] ? -2.6 : 2.6; // 40 N on a 65 mm arm, ESTIMATE
      },
      get word() { const n = inside.length, hold = n ? `, ${n} block${n > 1 ? 's' : ''}` : ''; return { stop: 'stopped', in: 'taking in', back: bot.adi[m.spreadAdi] ? 'out at the middle' : 'out at the top', front: 'out in front' }[mode] + hold; },
      loaded: () => inside.map(b => b.body),
      act(act, v) { if (act === 'turn') tucked = !!v; else if (act === 'spread') bot.adi[m.spreadAdi] = !!v; else if (act === 'grip') set(v ? 'back' : 'stop'); else set(v > 0 ? 'in' : v < 0 ? 'front' : 'stop', Math.abs(v)); },
      drive(down, hit) {
        const k = m.keys; if (hit(k.a)) on = !on; const b = down(k.b), c = down(k.spread), f = down(k.turn); if (b || c || f) on = false; if (b) bot.adi[m.spreadAdi] = false; else if (c) bot.adi[m.spreadAdi] = true;
        set(b || c ? 'back' : f ? 'front' : on ? 'in' : 'stop');
      },
      stop() { on = false; set('stop'); },
      hold() { const o = bot.pos, R = bot.mat, q = at(0.1, BLOCK / 2), x = q[0] + front; return { p: [0, 1, 2].map(n => o[n] + R[n * 3] * x + R[n * 3 + 2] * q[2]) as V3, axis: [R[2], R[5], R[8]] }; },
    };
    look(); return live;
  },
};
addMechType(TOWER, tower);
