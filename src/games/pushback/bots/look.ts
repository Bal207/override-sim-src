// What the Push Back robots are made of: clear side plates cut along the way of the blocks, flex wheel and rubber band rollers,
// towers of C-channel, funnels at the intake, an aligner at the back, air tanks. Solid where blocks, goals or robots meet it.
import type { Geom } from '../../../core/parts.ts';
import type { BuildKit } from '../../mech.ts';
import { AHEAD, BACK, FRONT, HIGH, MIDDLE, upperToo, type Design } from './designs.ts';
import { ownPlates } from './aligners.ts';
import type { Track } from './track.ts';

type V = [number, number, number];
const D = Math.PI / 180, SLICK = 'friction=".12 .001 .0001"', sides = [1, -1] as const;
/** Half the space between the side plates. */ const GAP = 0.0475;
export function buildLook(k: BuildKit, d: Design) {
  /** an added aligner takes the place of the small plates */ const plain = !ownPlates(k.c, d);
  const at = (p: V): V => [p[0] - FRONT, p[1], p[2]], fix = (...g: Geom[]) => k.fix(...g.map(q => ({ ...q, p: at(q.p) })));
  const box = (p: V, size: V, look: Geom['look'], o: Partial<Geom> = {}): Geom => ({ s: 'box', p, d: size, look, ...o }), rod = (x: number, z: number, long: number, r = 0.0032): Geom => ({ s: 'cyl', p: [x, 0, z], d: [r, long, 0], look: 'steel' }), part = (name: string, p: V, r: V = [0, 0, 0], o: Partial<Geom> = {}): Geom => ({ s: 'box', p, d: [0, 0, 0], r, look: 'part', part: name, ...o });
  /** A channel in the plane of the side between two points. */ const strut = (a: [number, number], b: [number, number], y: number, w = 0.0127): Geom => { const dx = b[0] - a[0], dz = b[1] - a[1]; return box([(a[0] + b[0]) / 2, y, (a[1] + b[1]) / 2], [Math.hypot(dx, dz), 0.0127, w], 'beam', { r: [0, -Math.atan2(dz, dx) / D, 0], open: y > 0 ? -1 : 1 }); };
  // ---- side plates along the line, in pieces, with a bent edge strip on the outside of each bend ----
  const plate = (t: Track, from: number, to: number) => { const n = Math.max(1, Math.round((to - from) / 0.045)); for (let i = 0; i < n; i++) { const a = t.point(from + ((to - from) * i) / n), b = t.point(from + ((to - from) * (i + 1)) / n), dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz), r = -Math.atan2(dz, dx) / D, x = (a.x + b.x) / 2, z = (a.z + b.z) / 2; for (const s of sides) fix(box([x, s * (GAP + 0.0015), z], [L + 0.006, 0.003, 0.09], 'clear', { r: [0, r, 0] })); } };
  plate(d.line, 0.075, d.line.length); if (d.upper) plate(d.upper.line, 0.05, d.upper.line.length);
  /** A strip of plastic beside the line, `off` metres to its left. */
  const strip = (t: Track, from: number, to: number, off: number, look: Geom['look'] = 'clear') => { const n = Math.max(1, Math.round((to - from) / 0.025)); for (let i = 0; i < n; i++) { const a = t.point(from + ((to - from) * i) / n), b = t.point(from + ((to - from) * (i + 1)) / n), A = [a.x - a.tz * off, a.z + a.tx * off], B = [b.x - b.tz * off, b.z + b.tx * off], L = Math.hypot(B[0] - A[0], B[1] - A[1]); if (L < 0.002) continue; fix(box([(A[0] + B[0]) / 2, 0, (A[1] + B[1]) / 2], [L + 0.001, GAP * 2, 0.0024], look, { r: [0, -Math.atan2(B[1] - A[1], B[0] - A[0]) / D, 0] })); } };
  // ---- rollers: they turn as fast as their motor, blocks are moved by the conveyor itself ----
  d.rollers.forEach((q, i) => {
    const p = d.line.point(q.s), off = (0.041 + q.r - 0.004) * q.side, first = i === 0, x = p.x - p.tz * off, z = first ? 0.041 + 0.041 + q.r - 0.002 : p.z + p.tx * off, long = first ? 0.236 : 0.088, wheels = first ? 8 : 4, g: Geom[] = [rodAt(long + (first ? 0.02 : 0.03))];
    if (q.look === 'bands') { for (const y of [-0.038, 0.038]) g.push({ s: 'cyl', p: [0, y, 0], d: [q.r * 0.92, 0.006, 0], look: 'pad' }); for (let n = 0; n < 6; n++) { const a = (n * Math.PI) / 3; g.push(box([Math.cos(a) * q.r * 0.92, 0, Math.sin(a) * q.r * 0.92], [0.0035, 0.076, 0.0035], 'pad', { r: [0, -a / D, 0] })); } } else g.push({ s: 'cyl', p: [0, 0, 0], d: [q.r, long, 0], look: 'flex', wheels });
    k.body(`roll${i}`, at([x, 0, z]), 0.02, g, { type: 'hinge', axis: [0, 1, 0], lo: 0, hi: 0, free: true, damping: 0, armature: 1e-4 }, { inertia: [2e-5, 1e-5, 2e-5] });
    if (!first) for (const s of sides) fix(part('bearing', [x, s * 0.056, z]));
  });
  // ---- intake: arms, funnels and the bar that stops at a loader ----
  for (const s of sides) {
    fix(box([FRONT + 0.031, s * 0.0895, 0.052], [0.105, 0.003, 0.04], 'clear', { r: [0, 0, s * 47], hit: true, extra: SLICK })); // funnel
    fix(box([FRONT + 0.016, s * 0.127, 0.1], [0.098, 0.0064, 0.0254], 'beam', { open: -s as 1 }), box([FRONT - 0.03, s * 0.127, 0.085], [0.0127, 0.0127, 0.06], 'beam'));
  }
  fix(box([FRONT + AHEAD - 0.0064, 0, 0.1475], [0.0127, 0.262, 0.0127], 'beam', { hit: true, extra: SLICK }), ...sides.map(s => box([FRONT + 0.02, s * 0.127, 0.13], [0.0127, 0.0064, 0.045], 'beam')));
  // ---- towers: solid beside the line, so that robots and goals meet something ----
  const high = 0.43, short = d.id === 'ruiguan' || !!d.lever; for (const s of sides) {
    const y = s * (d.bin ? 0.103 : 0.0635); fix(box([-0.055, y, (0.09 + high) / 2], [0.0254, 0.0127, high - 0.09], 'beam', { open: s as 1, hit: true }), box([0.085, y, short ? 0.16 : 0.25], [0.0254, 0.0127, short ? 0.14 : 0.33], 'beam', { open: s as 1, hit: true }));
    if (d.out === 'back') fix(strut([-0.055, 0.42], [BACK + 0.004, 0.42], y), box([BACK + 0.03, y, HIGH - 0.052], [0.06, 0.0127, 0.0127], 'beam'));
    // Aligner: two plates that reach round the end of a long goal and turn the robot straight, and the same lower down for the upper center goal.
    if (d.out === 'back' && plain) for (const [z, tall] of upperToo(d) ? [[HIGH - 0.022, 0.036], [MIDDLE - 0.022, 0.036]] : [[HIGH - 0.022, 0.036]]) fix(box([BACK - 0.012, s * 0.0605, z], [0.03, 0.003, tall], 'clear', { r: [0, 0, s * -24], hit: true, extra: SLICK }), box([BACK + 0.012, s * 0.064, z], [0.026, 0.009, 0.0127], 'beam'));
  }
  if (d.out === 'front') for (const s of sides) for (const z of d.bin ? [HIGH, MIDDLE] : [HIGH]) // arms in front that carry the last roller and the pads that meet the arms of a goal
    fix(strut([0.085, z - 0.03], [FRONT + AHEAD - 0.01, z - 0.03], s * (d.bin ? 0.075 : 0.0635)), box([FRONT + AHEAD - 0.005, s * 0.0535, z - 0.0175], [0.01, 0.021, 0.024], 'pad', { hit: true, extra: SLICK }), ...(plain ? [box([FRONT + AHEAD + 0.01, s * 0.0605, z - 0.022], [0.03, 0.003, 0.036], 'clear', { r: [0, 0, s * 24], hit: true, extra: SLICK })] : []));
  if (d.out === 'front') fix(...(d.bin ? [HIGH, MIDDLE] : [HIGH]).map(z => box([FRONT + AHEAD - 0.005, 0, z - (d.bin && z === HIGH ? 0.0525 : 0.071)], [0.01, 0.12, d.bin && z === HIGH ? 0.025 : 0.047], 'pad', { hit: true, extra: z === HIGH ? 'priority="1" friction="1 .005 .0001"' : SLICK }))); // rubber under the way out, or the robot climbs when it drives into the goal
  // Pads on both sides of the ways out meet the arms of a goal's V and leave the way of the blocks free, and a bumper meets the post of a long goal at the same time: pushed high up only, the robot would tip.
  if (d.out === 'back') fix(box([BACK - 0.0105, 0, 0.085], [0.0213, 0.13, 0.03], 'pad', { hit: true, extra: SLICK }), ...(d.upper ? [HIGH, MIDDLE] : [HIGH]).flatMap(z => sides.map(s => box([BACK + 0.005, s * 0.0515, z - 0.0175], [0.01, 0.017, 0.024], 'pad', { hit: true, extra: SLICK }))), ...(d.id === 'ruiguan' ? [HIGH, MIDDLE] : [HIGH]).map(z => box([BACK + 0.005, 0, z - 0.0565], [0.01, 0.1, 0.018], 'pad', { hit: true, extra: SLICK })));
  fix(rod(-0.055, 0.425, d.bin ? 0.21 : 0.14), ...(d.bin ? [] : [rod(-0.055, 0.1, 0.14)]), rod(0.085, 0.1, 0.14), ...(d.out === 'back' ? [rod(BACK + 0.012, 0.425, 0.14)] : []));
  // ---- drive for the conveyor, air ----
  k.m.motors.slice(0, 2).forEach((q, i) => fix({ ...part(q.half ? 'half' : 'motor', i ? [-0.055, d.bin ? -0.112 : -0.071, 0.3] : [0.06, d.bin ? 0.112 : 0.071, 0.13], i ? [180, 0, 0] : [0, 0, 0]), rpm: q.cartridge })); fix(part('reservoir', [-0.01, 0.112, 0.15], [0, 0, 90]), part('reservoir', [-0.01, -0.112, 0.15], [0, 0, 90]));
  if (d.id === 'sbot') { // the two big round guides, one in front at the top and one behind at the bottom, and braces between the towers
    const t = d.line, a = t.find(-0.09, 0.118).s, b = d.upper!.from; strip(t, 0.12, a, -0.0435); strip(t, a, t.find(-0.132, 0.21).s, -0.0435); strip(t, b + 0.05, t.find(0.09, HIGH).s, -0.0435); strip(t, t.find(0.09, HIGH, t.length - 0.27).s, t.length - 0.02, 0.0415); for (const s of sides) fix(strut([-0.055, 0.12], [0.085, 0.3], s * 0.0765), strut([0.085, 0.41], [-0.055, 0.41], s * 0.0635));
  } else if (d.bin) { // the basket: walls of mesh, a floor that slopes to the column, and a divider with an opening at the bottom
    const b = d.bin, solid = { hit: true, extra: `priority="2" ${SLICK}` }, mid = (b.x0 + b.x1) / 2, long = b.x1 - b.x0, slope = Math.atan2(0.05, long), tall = b.z1 - 0.03; for (const s of sides) fix(box([mid, s * (b.y + 0.0015), 0.03 + tall / 2], [long, 0.003, tall], 'clear', solid), ...[0.15, 0.28, 0.41].map(z => box([mid, s * 0.098, z], [long, 0.006, 0.0127], 'beam')));
    fix(box([b.x0 - 0.0015, 0, 0.08 + (0.45 - 0.08) / 2], [0.003, b.y * 2, 0.45 - 0.08], 'clear', solid), box([mid, 0, b.z0 + 0.025], [long / Math.cos(slope), b.y * 2, 0.004], 'clear', { r: [0, slope / D, 0], ...solid }), box([b.x1 + 0.002, 0, 0.263], [0.003, b.y * 2, 0.234], 'clear', solid), ...[0.16, 0.41].map(z => box([b.x0 + 0.004, 0, z], [0.0064, 0.2, 0.0127], 'beam')));
  } else if (d.lever) { // the round scoop, and the arm that sweeps along it
    const e = d.lever, t = d.line; strip(t, 0.15, t.length - 0.02, -0.0435);
    k.body('lever', at([e.x, 0, e.z]), 0.18, [...sides.map(s => { const a = e.rest, L = e.long; return box([(Math.cos(a) * L) / 2, s * 0.03, (Math.sin(a) * L) / 2], [L, 0.0064, 0.0127], 'beam', { r: [0, -a / D, 0] }); }), box([Math.cos(e.rest) * (e.long - 0.012), 0, Math.sin(e.rest) * (e.long - 0.012)], [0.034, 0.075, 0.004], 'pad', { r: [0, -e.rest / D, 0] }), { s: 'cyl', p: [0, 0, 0], d: [0.0064, 0.15, 0], look: 'steel' }], { type: 'hinge', axis: [0, -1, 0], lo: 0, hi: 2.1, damping: 0, armature: 0.01 }, { com: [0.1, 0, -0.03], inertia: [1e-3, 1e-3, 1e-3] });
    for (const s of sides) fix(strut([-0.055, 0.12], [e.x, e.z], s * 0.0635), strut([0.135, 0.1], [0.085, 0.32], s * 0.0635));
  } else if (d.id === 'cbot') { strip(d.line, 0.12, d.line.length - 0.02, 0.0435); for (const s of sides) fix(strut([-0.055, 0.12], [0.085, 0.3], s * 0.0765), strut([0.085, 0.42], [-0.055, 0.42], s * 0.0635));
  } else { strip(d.line, 0.12, d.line.find(-0.02, 0.27).s, -0.0425); strip(d.line, d.line.find(-0.03, 0.29).s, d.line.length - 0.005, 0.0425); for (const s of sides) fix(strut([0.135, 0.07], [-0.055, 0.34], s * 0.0635)); }
}
/** The axle of a roller, at its own middle. */ const rodAt = (long: number): Geom => ({ s: 'cyl', p: [0, 0, 0], d: [0.0032, long, 0], look: 'steel' });
