// Fixed parts that bring a robot in line with the end of a goal or with a loader by driving on, for the robots of designs.ts.
// Their places follow from the field and from where the conveyor lets blocks out. ESTIMATE: sizes; no team published drawings.
import { addMechType, mechsOf, type Side } from '../../../core/mechs.ts';
import type { Geom } from '../../../core/parts.ts';
import type { RobotConfig } from '../../../core/robot.ts';
import type { BuildKit, MechLive, MechPlugin } from '../../mech.ts';
import { TUBE } from '../facts.ts';
import { AHEAD, HIGH, MIDDLE, designOf, upperToo, type Design } from './designs.ts';

export const FUNNEL = 'pushback:funnel', BELL = 'pushback:bell', FOOT = 'pushback:foot', TUBE_V = 'pushback:tubev';
type V = [number, number, number]; type P = [number, number];
const D = Math.PI / 180, SLICK = 'friction=".12 .001 .0001"', T = 0.003, sides = [1, -1] as const;
const box = (p: V, d: V, look: Geom['look'], o: Partial<Geom> = {}): Geom => ({ s: 'box', p, d, look, ...o });
/** An upright plate between two points of the plan, its inner face on the line. */
const plate = (a: P, b: P, z: number, tall: number): Geom[] => { const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy), n = [-dy / L * T / 2, dx / L * T / 2]; return sides.map(s => box([(a[0] + b[0]) / 2 + n[0], s * ((a[1] + b[1]) / 2 + n[1]), z], [L, T, tall], 'clear', { r: [0, 0, (s * Math.atan2(dy, dx)) / D], hit: true, extra: SLICK })); };
const conveyor = (c: RobotConfig): Design | undefined => mechsOf(c).map(m => designOf(m.type)).find(d => d) ?? undefined, outAt = (c: RobotConfig): Side => conveyor(c)?.out ?? 'back';
/** How far any of them stands out: with the rollers at the other end the robot is 18 in. long, and no more. */ const REACH = 0.0335;
/** Half the space between two plates where the end of a goal comes to rest. */ const REST = 0.0535;
/** Whether an added aligner takes the place of the small plates that every conveyor has. */
export const ownPlates = (c: RobotConfig, d: Design) => mechsOf(c).some(m => (m.type === FUNNEL || m.type === BELL) && m.at === d.out);
/** Plates at the way out into a long goal, and at the one into the upper center goal when there is one. The line is given ahead of the edge that meets the goal. */
function around(k: BuildKit, line: P[]) {
  const d = conveyor(k.c), x0 = d?.out === 'front' && k.m.at === 'front' ? AHEAD : 0; for (const h of !d || upperToo(d) ? [HIGH, MIDDLE] : [HIGH]) { const z = h - 0.022;
    for (let i = 1; i < line.length; i++) k.fix(...plate([x0 + line[i - 1][0], line[i - 1][1]], [x0 + line[i][0], line[i][1]], z, 0.034));
    for (const s of sides) k.fix(box([x0 - 0.012, s * 0.064, z], [0.03, 0.009, 0.0127], 'beam')); }
}
const still: MechLive = { step() {}, word: 'fixed', loaded: () => [], act() {}, drive() {}, stop() {} };
const base = { games: ['pushback'], turns: ['none' as const], rubber: false, spreads: false, holds: false, power: [], ratio: 1, fields: [], acts: [], does: [''] as [string], out: 0, up: 5, say: () => 'Aligner', live: () => still };

const funnel: MechPlugin = {
  ...base, name: 'V goal aligner', aligner: 'goal', place: outAt, about: 'Two wide plates in a V at the way out, in place of the small ones every conveyor has. They catch the end of a goal from up to 1.8 in off to the side.', kg: () => 0.12, com: () => [0.01, 0, 0.33],
  fields: [{ key: 'angle', label: 'Angle between the plates', unit: '°', lo: 60, hi: 110, step: 5, def: 100, about: 'Wide catches a goal from further off to the side, narrow brings the robot to the middle more gently.' }],
  build(k) { around(k, [[0, REST], [REACH, REST + REACH * Math.tan((k.v('angle') / 2) * D)]]); },
};
const bell: MechPlugin = {
  ...base, name: 'Curved goal aligner', aligner: 'goal', place: outAt, about: 'Plates that open like a bell at the way out, in place of the small ones. The straight part inside holds the robot in line while it scores.', kg: () => 0.13, com: () => [0.01, 0, 0.33],
  build(k) { const l: P[] = [[0, REST]]; for (const [x, a] of [[0.013, 6], [0.0095, 35], [0.007, 55], [0.004, 68]]) { const [u, v] = l[l.length - 1]; l.push([u + x, v + x * Math.tan(a * D)]); } around(k, l); },
};
/** The orange foot of a long goal is a V that opens towards the robot: its plates run at 45 degrees, up to 73.5 mm to the side and 50 mm high. */
const foot: MechPlugin = {
  ...base, name: 'Goal foot aligner', aligner: 'goal', place: outAt, about: 'A wedge low down that fits into the orange foot of a long goal and turns the robot square to it. It needs the robot within 1 in, and does nothing at the center goals.', kg: () => 0.1, com: () => [0.01, 0, 0.05],
  build(k) { const x0 = k.m.at === 'front' ? AHEAD : 0, NEST = 0.0795, z = 0.041, tip = REACH - 0.0025, a: P = [x0 + tip, NEST - tip], b: P = [x0 + 0.006, NEST - 0.006]; k.fix(...plate(b, a, z, 0.018), ...sides.map(s => box([x0 + 0.004, s * 0.05, z + 0.016], [0.05, 0.0127, 0.0127], 'beam')), box([x0 + tip - 0.004, 0, z], [0.0064, 0.086, 0.0127], 'beam')); },
};
/** How far the plates slide out when the match starts, metres. */ const OUT = 0.056;
const tubev: MechPlugin = {
  ...base, name: 'Match loader aligner', aligner: 'loader', place: () => 'front', about: 'Two plates in a V above the intake. Rubber bands push them out when the match starts, because the robot would be too long for 18 in otherwise. The loader slides to the middle of them.', kg: () => 0.17, com: () => [0, 0, 0.19],
  build(k) {
    const /* well below the top of the wall, or they hook over it when the nose lifts; the tongue just clears them as it swings */ z = 0.2, r = TUBE.out + 0.0015, c = AHEAD + TUBE.out - OUT, q = Math.SQRT1_2, at = (e: number): P => [c - q * r + q * e, q * r + q * e], mid = 0.045, near = at(-0.024), bend = at(0.03), far: P = [bend[0] + 0.0186, bend[1] + 0.035]; // the plates touch the tube at 45 degrees; places as they are at the start, pulled in
    k.fix(...sides.flatMap(s => [box([-0.012, s * 0.08, (0.112 + z) / 2], [0.0127, 0.0127, z - 0.112], 'beam', { open: -s as 1 }), box([-0.02, s * 0.08, z], [0.07, 0.0127, 0.0127], 'beam')]));
    k.body('plates', [mid, 0, z], 0.1, [...[...plate(near, bend, 0, 0.02), ...plate(bend, far, 0, 0.02)].map((g): Geom => ({ ...g, p: [g.p[0] - mid, g.p[1], 0] })), ...sides.map(s => box([-0.035, s * 0.068, 0], [0.09, 0.0064, 0.01], 'steel'))], { type: 'slide', axis: [1, 0, 0], lo: 0, hi: OUT, damping: 6, armature: 0.05 });
  },
  live: s => { const j = s.r.sim.joint(`r${s.r.index}_m${s.k}_plates`), d = s.r.sim.data; return { ...still, get word() { return d.qpos[j.q] > OUT / 2 ? 'out' : 'in'; }, step(_t, qf) { qf[j.v] = Math.max(-120, Math.min(120, (OUT - d.qpos[j.q]) * 20000)) - 40 * d.qvel[j.v]; } }; }, // ESTIMATE: bands and a stop that hold against the push of the loader
};
addMechType(FUNNEL, funnel); addMechType(BELL, bell); addMechType(FOOT, foot); addMechType(TUBE_V, tubev);
