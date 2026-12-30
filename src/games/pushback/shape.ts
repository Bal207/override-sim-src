// The solid shapes of the field, written once, measured in the official CAD: the physics is made from these lists, and the scoring
// looks at the same inside surfaces. The picture is the CAD itself (public/models/pushback.glb).
import { HALF } from '../../core/field.ts';
import { ARM, BARE_END, CLOSED, FLAP, GOALS, LOADERS, PARK, PLASTIC, TUBE, U_BEND, U_FLOOR, U_GAP, U_IN, U_TALL, V_GAP, V_IN, V_SHUT, type Goal, type Loader } from './facts.ts';

/** A strip of the inside surface of a goal: from u0 to u1 along it, and from one point of the section to the other (across, up from its middle). */
export interface Slab { u0: number; u1: number; a: [number, number]; b: [number, number]; /** thickness to the outside */ t: number }
export interface Brick { p: [number, number, number]; /** full size */ d: [number, number, number] }
type P = [number, number, number];
/** A solid shape without hollows, given by its corners. */ export type Hull = P[];
/** A plate: a flat outline, and how far and which way it is thick. */
const plate = (face: P[], by: P): Hull => [...face, ...face.map((p): P => [p[0] + by[0], p[1] + by[1], p[2] + by[2]])];
const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): Hull => plate([[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], [0, 0, z1 - z0]);
const both = [1, -1], Q = Math.SQRT1_2, /** the fold of a V is this far below the middle of its section */ R = V_IN * Math.SQRT2, /** and the ridge of the closed roof this far above it */ ROOF = V_SHUT * Math.SQRT2 - R;
/** Where the closed roof of a long goal ends, where it begins to open, and half its slot there. */ const SHUT = 0.2, SHUT_GAP = 0.0221;

/** The clear plastic of a goal, in the goal's own frame with z from the floor. No joint runs across the way of a block: it slides on whole plates from end to end. */
export function plastic(g: Goal): Hull[] {
  const L = g.half, E = L - BARE_END, t = PLASTIC;
  return both.flatMap((s): Hull[] => {
    if (g.shape === 'v') {
      const low = (u: number, h: number): P => [u, s * h, g.mid - R + h], up = (u: number, y: number, top = R): P => [u, s * y, g.mid + top - y], down: P = [0, s * Q * t, -Q * t], out: P = [0, s * Q * t, Q * t], [tip, root] = ARM.v, { gap, run } = FLAP.v;
      const wall = [plate([low(-L, 0), low(L, 0), low(L, tip), low(E, root), low(-E, root), low(-L, tip)], down), plate([low(-E, root), low(E, root), low(E, R), low(-E, R)], down)];
      if (!g.long) return [...wall, plate([up(-E, R), up(E, R), up(E, gap), up(E - run, V_GAP), up(run - E, V_GAP), up(-E, gap)], out)];
      const side = (R + ROOF) / 2;
      return [...wall, ...both.map(e => plate([up(e * SHUT, R), up(e * E, R), up(e * E, gap), up(e * (E - run), V_GAP), up(e * SHUT, V_GAP)], out)), plate([up(-SHUT, side, ROOF), up(SHUT, side, ROOF), up(SHUT, SHUT_GAP, ROOF), up(CLOSED, 0, ROOF), up(-CLOSED, 0, ROOF), up(-SHUT, SHUT_GAP, ROOF)], out)];
    }
    const z = U_FLOOR, side = (u: number, h: number): P => [u, s * U_IN, z + h], flap = (u: number, y: number): P => [u, s * y, z + U_TALL - (y - U_GAP)], out: P = [0, s * t, 0], [tip, root] = ARM.u, { gap, run } = FLAP.u;
    return [...(s > 0 ? [box(-L, L, -U_IN, U_IN, z - t, z)] : []), plate([side(-L, -t), side(L, -t), side(L, tip), side(E, root), side(-E, root), side(-L, tip)], out), plate([side(-E, root), side(E, root), side(E, U_BEND), side(-E, U_BEND)], out),
      plate([flap(-E, U_IN), flap(E, U_IN), flap(E, gap), flap(E - run, U_GAP), flap(run - E, U_GAP), flap(-E, gap)], [0, s * Q * t, Q * t])];
  });
}
/** The inside surfaces of the same plates as strips, for the scoring. Slanted edges are stairs of a few millimetres. */
export function slabs(g: Goal): Slab[] {
  const out: Slab[] = [], L = g.half, E = L - BARE_END, t = PLASTIC, N = 6; type Two = [number, number];
  const add = (u0: number, u1: number, a: Two, b: Two) => { for (const s of both) out.push({ u0, u1, a: [s * a[0], a[1]], b: [s * b[0], b[1]], t }); }, ends = (u0: number, u1: number, a: Two, b: Two) => { add(u0, u1, a, b); add(-u1, -u0, a, b); };
  const steps = (u0: number, u1: number, h0: number, h1: number, f: (u0: number, u1: number, h: number) => void) => { for (let i = 0; i < N; i++) f(u0 + ((u1 - u0) * i) / N, u0 + ((u1 - u0) * (i + 1)) / N, h0 + ((h1 - h0) * (i + 0.5)) / N); };
  if (g.shape === 'v') {
    const fold: Two = [0, -R], up = (h: number): Two => [h, h - R], flap = (y: number): Two => [y, R - y], { gap, run } = FLAP.v;
    add(-E, E, fold, [R, 0]); steps(E, L, ARM.v[1], ARM.v[0], (a, b, h) => ends(a, b, fold, up(h)));
    if (g.long) { add(-CLOSED, CLOSED, [(R + ROOF) / 2, (ROOF - R) / 2], [0, ROOF]); ends(CLOSED, SHUT, [(R + ROOF) / 2, (ROOF - R) / 2], [SHUT_GAP / 2, ROOF - SHUT_GAP / 2]); }
    ends(g.long ? SHUT : 0, E - run, [R, 0], flap(V_GAP)); steps(E - run, E, V_GAP, gap, (a, b, y) => ends(a, b, [R, 0], flap(y)));
  } else {
    const z = U_FLOOR - g.mid, bend: Two = [U_IN, z + U_BEND], flap = (y: number): Two => [y, z + U_TALL - (y - U_GAP)], { gap, run } = FLAP.u;
    out.push({ u0: -L, u1: L, a: [-U_IN, z], b: [U_IN, z], t }); add(-E, E, [U_IN, z], bend); steps(E, L, ARM.u[1], ARM.u[0], (a, b, h) => ends(a, b, [U_IN, z], [U_IN, z + h]));
    add(run - E, E - run, bend, flap(U_GAP)); steps(E - run, E, U_GAP, gap, (a, b, y) => ends(a, b, bend, flap(y)));
  }
  return out;
}
/** The orange sheet metal, in the goal's own frame with z from the floor. Its windows are closed here. The upper center goal stands on the posts of the lower one, and they are listed there. */
export function posts(g: Goal): Hull[] {
  const f = 0.0018, lip = 0.0025; // thickness of a plate that stands at 45 degrees, along each axis; thickness of its foot
  if (g.long) return both.flatMap((s): Hull[] => {
    const q = (h: number): P => [0, s * h, g.low - 0.0016 + h], along = (h: number, u: number): P => [u, q(h)[1], q(h)[2]], B = 0.554;
    return [plate([along(0, -B), along(0, B), along(0.029, B), along(0.029, -B)], [0, s * f * 0.8, -f * 0.8]), box(-B, B, s * 0.029, s * 0.0376, 0.3465, 0.349), ...both.flatMap((e): Hull[] => {
      const w = (d: number, z: number): P => [e * (0.5252 + d), s * d, z], by: P = [e * f, -s * f, 0];
      return [plate([w(0, 0), w(0.0735, 0), w(0.0735, 0.05), w(0.0387, 0.155), w(0, 0.155)], by), plate([w(0, 0.155), w(0.0387, 0.155), w(0.0387, 0.318), w(0, 0.318)], by), plate([[e * 0.54, s * 0.015, 0], [e * 0.599, s * 0.0735, 0], [e * 0.609, s * 0.062, 0], [e * 0.551, s * 0.005, 0]], [0, 0, lip])];
    })];
  });
  if (g.shape === 'v') return [];
  return both.flatMap((s): Hull[] => [box(-0.0384, 0.0384, s * 0.053, s * 0.0555, 0, 0.202), ...both.flatMap((e): Hull[] => {
    const w = (k: number, z: number): P => [e * (0.0372 + k), s * (0.0555 + k), z], by: P = [e * f, -s * f, 0];
    return [plate([[e * 0.003, s * 0.053, 0.202], [e * 0.0384, s * 0.053, 0.202], [e * 0.0384, s * 0.053, 0.2395]], [0, s * lip, 0]), plate([w(0, 0), w(0.043, 0), w(0.043, 0.02), w(0.0056, 0.073), w(0, 0.073)], by), plate([w(0, 0.073), w(0.0056, 0.073), w(0.0056, 0.243), w(0, 0.243)], by), plate([[e * 0.0284, s * 0.0449, 0], [e * 0.082, s * 0.0985, 0], [e * 0.0927, s * 0.085, 0], [e * 0.041, s * 0.0334, 0]], [0, 0, lip])];
  })]);
}
/** A loader in its own frame: +x out into the field, the middle of the tube at 0, z from the floor. The round tube is eight flat walls here, three of them opened to the pocket at the back. */
export function loaderHulls(): Hull[] {
  const t = 0.003, D = Math.PI / 4, k8 = 1 / Math.cos(D / 2), at = (r: number, a: number): [number, number] => [r * k8 * Math.cos(a), r * k8 * Math.sin(a)], all = [0, 1, 2, 3, 4, 5, 6, 7];
  /** where the round part meets the pocket */ const jamb: [number, number] = [-0.0381, 0.0326], wall = (a: [number, number], b: [number, number], z0: number, z1: number): Hull => { let nx = b[1] - a[1], ny = a[0] - b[0]; const l = Math.hypot(nx, ny), s = nx * (a[0] + b[0]) + ny * (a[1] + b[1]) > 0 ? t / l : -t / l; nx *= s; ny *= s; return plate([[...a, z0], [...b, z0], [...b, z1], [...a, z1]], [nx, ny, 0]); };
  const front = (z0: number, z1: number): Hull[] => [-2, -1, 0, 1, 2].map(k => wall(at(TUBE.in, (k - 0.5) * D), at(TUBE.in, (k + 0.5) * D), z0, z1)).concat(both.map(s => { const c = at(TUBE.in, 2.5 * D); return wall([c[0], s * c[1]], [jamb[0], s * jamb[1]], z0, z1); }));
  const { back, flat, clear, pad } = TUBE;
  return [...front(0, TUBE.lip), ...front(TUBE.open, clear), wall([-back, flat], [-back, -flat], 0, clear), ...both.map(s => wall([jamb[0], s * jamb[1]], [-back, s * flat], 0, clear)), ...pad.z.map(([a, b]) => box(-back, -pad.x, -pad.half, pad.half, a, b)),
    ...all.map((k): Hull => { const c = [k - 0.5, k + 0.5].map(q => [at(TUBE.in, q * D), at(TUBE.funnel, q * D)]), n = [Math.cos(k * D) * t, Math.sin(k * D) * t]; return plate([[...c[0][0], clear], [...c[1][0], clear], [...c[1][1], TUBE.tall], [...c[0][1], TUBE.tall]], [n[0], n[1], 0]); })];
}
/** The barrier of a park zone as it is: a front, two sides, and round corners in three pieces each. */
export function barrier(red: boolean): Hull[] {
  const { deep, half, rail, tall, lip, top } = PARK, k = red ? 1 : -1, X = -HALF + deep - rail, Y = half - rail, at = (x: number, y: number, z: number): P => [k * x, y, z];
  /** its section: how far out from the inner edge, and how high */ const cut = [[0, 0], [0, lip], [rail - top, tall], [rail, tall], [rail, 0]];
  return [[-Y, Y].flatMap(y => cut.map(([r, z]) => at(X + r, y, z))), ...both.flatMap((s): Hull[] => [[-HALF, X].flatMap(x => cut.map(([r, z]) => at(x, s * (Y + r), z))),
    ...[0, 1, 2].map((i): Hull => [i, i + 1].flatMap(j => { const a = (j * Math.PI) / 6; return cut.map(([r, z]) => at(X + r * Math.cos(a), s * (Y + r * Math.sin(a)), z)); }))])];
}
/** The room the front and the two sides of a barrier take up. */
export const rails = (red: boolean): Brick[] => { const k = red ? 1 : -1, { deep, half, rail, tall } = PARK, x = -k * HALF; return [{ p: [x + k * (deep - rail / 2), 0, tall / 2], d: [rail, half * 2, tall] }, ...both.map((s): Brick => ({ p: [x + (k * (deep - rail)) / 2, s * (half - rail / 2), tall / 2], d: [deep - rail, rail, tall] }))]; };
export { GOALS, LOADERS, type Loader };
