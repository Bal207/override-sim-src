// Builds the MuJoCo model for the field, all scoring objects and the robots.
import { GOALS, HALF, LOADERS, PIN_H, QUADS, TOGGLES, TOGGLE_LEN, TOGGLE_Z, WALL_H, IN, startLayout, type MatchKind } from './field.ts';
import shapes from './shapes.json' with { type: 'json' };
import { wheels, type CadPart, type RobotPlacement } from './robot.ts';
import { mountOrigin, robotTree, type Body, type Geom } from './parts.ts';
import { PLUGINS, mechsOf } from './mechs.ts';

export interface ObjectProps { pinKg: number; cupKg: number; plasticMu: number; tileMu: number; toggleDetent: number; /** things of other games, left out while nobody changed them */ blockKg?: number; ringKg?: number; mogoKg?: number }
/** Estimates: masses are CAD plastic volume times typical density. Friction and detent are typical values. */
export const DEFAULT_OBJECTS: ObjectProps = { pinKg: 0.071, cupKg: 0.078, plasticMu: 0.3, tileMu: 0.65, toggleDetent: 0.05 };

const N = 12;
const f = (v: number) => (Math.abs(v) < 1e-9 ? '0' : v.toFixed(5));
const vs = (...v: number[]) => v.map(f).join(' ');
/** One wedge of a hollow ring. Profile entries are [z, inner apothem, outer apothem]. */
function wedge(name: string, i: number, prof: [number, number, number][]) {
  const k = 1 / Math.cos(Math.PI / N), v: string[] = [];
  for (const [z, ri, ro] of prof) for (const r of [ri * k, ro * k]) for (const s of [-1, 1]) {
    const t = (2 * Math.PI * i) / N + (s * Math.PI) / N;
    v.push(vs(r * Math.cos(t), r * Math.sin(t), z));
  }
  return `<mesh name="${name}${i}" vertex="${v.join(' ')}"/>`;
}
/** Collision hulls taken from the CAD. The lower half of a pin is the upper half turned about y. */
const hullMesh = (name: string, pts: number[][], s = 1) => `<mesh name="${name}" vertex="${pts.map(([x, y, z]) => vs(s * x, y, s * z)).join(' ')}"/>`;
const ring = (fn: (i: number) => string) => Array.from({ length: N }, (_, i) => fn(i)).join('');
export const quatFromZ = (a: number[]): [number, number, number, number] => {
  const [x, y, z] = a;
  if (z < -0.99999) return [0, 1, 0, 0];
  const q = [1 + z, -y, x, 0], n = Math.hypot(...q);
  return [q[0] / n, q[1] / n, q[2] / n, 0];
};
// Collision bits: 1 static field, 2 objects, 4 floor, 8 toggles and loaders, 16+ one per robot. Two geoms meet when one's contype meets the other's conaffinity, either way round; a geom with noPieces carries no contype, so it meets the field and the other robots but never a piece.
export const ROBOTS = 16 | 32 | 64 | 128;

/** Collision shape of an imported part in its mount's frame, metres. */
export function cadPoints(c: CadPart): number[][] {
  let v = c.hull; if (v.length < 4) return [];
  if (c.collide === 'box') { const lo = [0, 1, 2].map(k => Math.min(...v.map(p => p[k]))), hi = [0, 1, 2].map(k => Math.max(...v.map(p => p[k]), lo[k] + 1e-3 / c.scale)); v = [0, 1, 2, 3, 4, 5, 6, 7].map(i => [0, 1, 2].map(k => (i >> k & 1 ? hi[k] : lo[k]))); }
  const [a, b, g] = c.rot.map(d => (d * Math.PI) / 180), ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cg = Math.cos(g), sg = Math.sin(g);
  return solid(v.map(([x, y, z]) => { x *= c.scale; y *= c.scale; z *= c.scale; const y1 = ca * y - sa * z, z1 = sa * y + ca * z, x2 = cb * x + sb * z1, z2 = -sb * x + cb * z1; return [cg * x2 - sg * y1 + c.pos[0] * IN, sg * x2 + cg * y1 + c.pos[1] * IN, z2 + c.pos[2] * IN]; }));
}
/** The physics cannot use a flat shape, so sheets get 1 mm of thickness. Lines and points become nothing. */
function solid(v: number[][]): number[][] {
  const far = (f: (p: number[]) => number) => v.reduce((a, p) => (f(p) > f(a) ? p : a)), sub = (a: number[], b: number[]) => a.map((x, k) => x - b[k]), cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const o = v[0], p = far(q => Math.hypot(...sub(q, o))), e = sub(p, o), L = Math.hypot(...e), area = (q: number[]) => Math.hypot(...cross(sub(q, o), e)); if (L < 1e-3) return []; const n = cross(sub(far(area), o), e), A = Math.hypot(...n); if (A / L < 1e-3) return [];
  const u = n.map(x => x / A), high = Math.max(...v.map(q => Math.abs(sub(q, o).reduce((s, x, k) => s + x * u[k], 0)))); return high > 5e-4 ? v : [...v, ...v.map(q => q.map((x, k) => x + u[k] * 1e-3))];
}
const solidCad = (r: RobotPlacement) => r.config.cad.map((c, k) => ({ c, k })).filter(({ c }) => c.collide !== 'none' && cadPoints(c).length >= 4);
export function robotXml(r: RobotPlacement, i: number) {
  const c = r.config, p = `r${i}_`, bit = 16 << i, mask = 1 | 2 | 4 | 8 | (ROBOTS & ~bit), tree = robotTree(c), yaw = ((90 - r.heading) * Math.PI) / 180;
  const geom = (g: Geom) => !g.hit ? '' : g.s === 'box' ? `<geom type="box" contype="${g.noPieces ? 0 : bit}" conaffinity="${g.noPieces ? mask & ~2 : mask}" pos="${vs(...g.p)}" size="${vs(...g.d.map(v => v / 2))}" ${g.r ? `euler="${vs(...g.r)}"` : ''} ${g.extra ?? ''}/>`
    : `<geom type="cylinder" contype="${g.noPieces ? 0 : bit}" conaffinity="${(g.wheel === undefined ? mask : mask & ~4) & ~(g.noPieces ? 2 : 0)}" pos="${vs(...g.p)}" size="${vs(g.d[0], g.d[1] / 2)}" euler="${vs(90, 0, g.r?.[2] ?? 0)}" ${g.extra ?? ''}/>`;
  const one = (b: Body): string => {
    const j = b.joint, deg = (v: number) => (j!.type === 'hinge' ? (v * 180) / Math.PI : v), root = !b.parent, t = b.tilt ?? 0;
    const cad = solidCad(r).filter(({ c: q }) => q.on === b.name).map(({ k }) => `<geom type="mesh" mesh="${p}cad${k}" contype="${bit}" conaffinity="${mask}" pos="${vs(...mountOrigin(c, b.name as 'base'))}"/>`).join('');
    return `<body name="${p}${b.name}" pos="${root ? vs(r.x, r.y, 0.0005) : vs(...b.p)}" quat="${root ? vs(Math.cos(yaw / 2), 0, 0, Math.sin(yaw / 2)) : b.quat ? vs(...b.quat) : vs(Math.cos(t / 2), 0, Math.sin(t / 2), 0)}" ${root ? 'sleep="never"' : ''}>
      ${root ? `<freejoint name="${p}free"/>` : ''}${j ? `<joint name="${p}${j.name}" type="${j.type}" axis="${vs(...j.axis)}" ${j.free ? '' : `range="${vs(deg(j.lo), deg(j.hi))}"`} damping="${j.damping}" armature="${j.armature}" ${j.stiffness ? `stiffness="${j.stiffness}"` : ''}/>` : ''}
      <inertial pos="${vs(...b.com)}" mass="${f(b.kg)}" diaginertia="${b.inertia.map(v => v.toExponential(3)).join(' ')}"/>${b.geoms.map(geom).join('')}${cad}
      ${root ? wheels(c).map((k, n) => `<geom type="sphere" size="${f(k.r)}" pos="${vs(k.x, k.y, k.r)}" contype="0" conaffinity="4" condim="1" priority="3" solref=".008 1"/><site name="${p}ws${n}" type="sphere" size="${f(k.r * 1.05)}" pos="${vs(k.x, k.y, k.r)}"/>`).join('') : ''}
      ${tree.bodies.filter(q => q.parent === b.name).map(one).join('')}</body>`;
  };
  return one(tree.bodies[0]);
}
export const robotTail = (r: RobotPlacement, i: number) => { const p = `r${i}_`; return {
  mesh: solidCad(r).map(({ c, k }) => `<mesh name="${p}cad${k}" vertex="${cadPoints(c).map(v => vs(...v)).join(' ')}"/>`).join(''),
  fixed: i ? '' : solidCad(r).filter(({ c }) => c.on === 'field').map(({ k }) => `<geom type="mesh" mesh="${p}cad${k}" contype="1" conaffinity="0"/>`).join(''),
  eq: robotTree(r.config).links.map(l => `<joint joint1="${p}${l.a}" joint2="${p}${l.b}" polycoef="0 ${l.k} 0 0 0" solref=".003 1"/>`).join('') + mechsOf(r.config).map((m, k) => PLUGINS[m.type]?.equality?.(m, k, p) ?? '').join(''),
  sens: wheels(r.config).map((_, n) => `<touch name="${p}n${n}" site="${p}ws${n}"/>`).join('') }; };

/** `bare` clears the floor: goals are gone, and pins and cups wait beside the field. */
export function buildModel(kind: MatchKind, robots: RobotPlacement[], o: ObjectProps = DEFAULT_OBJECTS, bare = false) {
  const lay = startLayout(kind), aside = <T extends { p: number[] }>(l: T[], x: number) => (bare ? l.map((d, i) => (Math.abs(d.p[0]) < HALF && Math.abs(d.p[1]) < HALF ? { ...d, p: [x + 0.11 * (i % 12), 2.5 + 0.11 * Math.floor(i / 12), 0.0825], q: [1, 0, 0, 0] } : d)) : l), pins = aside(lay.pins, -1.5), cups = aside(lay.cups, 0.2);
  const stat = 'contype="1" conaffinity="0"';
  const obj = `contype="2" conaffinity="${1 | 2 | 4 | 8 | ROBOTS}"`;
  const dyn = `contype="8" conaffinity="${2 | ROBOTS}"`;
  const ap = 0.0713;
  const goals = GOALS.map(g => {
    if (bare) return `<body name="goal${g.id}" pos="${vs(g.x, g.y, -1)}"/>`;
    const top = g.h, base = top - 0.0811;
    return `<body name="goal${g.id}" pos="${vs(g.x, g.y, 0)}"><geom type="cylinder" ${stat} size="${vs(ap, base / 2)}" pos="0 0 ${f(base / 2)}"/>
      ${ring(k => `<geom type="mesh" ${stat} mesh="goal${k}" pos="0 0 ${f(top - 0.0825)}"/>`)}</body>`;
  }).join('');
  const walls = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([x, y]) =>
    `<geom type="box" ${stat} friction=".3" pos="${vs(x * (HALF + 0.025), y * (HALF + 0.025), WALL_H / 2)}" size="${vs(x ? 0.025 : HALF + 0.05, y ? 0.025 : HALF + 0.05, WALL_H / 2)}"/>`).join('');
  const toggles = QUADS.map(q => { const t = TOGGLES[q];
    return `<body name="toggle${q}" pos="${vs(t.x, t.y, TOGGLE_Z)}" quat="${vs(Math.cos(t.yaw / 2), 0, 0, Math.sin(t.yaw / 2))}">
      <joint name="toggle${q}" type="hinge" axis="0 1 0" damping=".0015" armature="1e-4" frictionloss=".002"/>
      <inertial pos="0 0 0" mass=".35" diaginertia=".0126 1.2e-4 .0126"/>
      <geom type="mesh" mesh="toggle" ${dyn} friction=".5"/></body>`; }).join('');
  const loaders = LOADERS.map((l, i) => {
    const g = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, cl = dyn) =>
      `<geom type="box" ${cl} friction=".2" pos="${vs((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)}" size="${vs((x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2)}"/>`;
    // Sleeve: clear channel that slides up on the wall plate. Open below 82.5 mm at the front.
    return `<body name="loader${i}" pos="${vs(l.x, l.y, 0)}" quat="${vs(Math.cos(l.yaw / 2), 0, 0, Math.sin(l.yaw / 2))}">
      ${g(0, 0.004, -0.051, 0.051, 0, WALL_H, stat)}
      <body name="sleeve${i}"><joint name="sleeve${i}" type="slide" axis="0 0 1" range="0 .2185" damping="3" frictionloss=".5"/>
        <inertial pos=".05 0 .22" mass=".3" diaginertia=".004 .004 .0005"/>
        ${g(0.0955, 0.0985, -0.045, 0.045, 0.0825, 0.365)}${g(0.004, 0.0985, 0.0455, 0.0485, 0.0825, 0.365)}${g(0.004, 0.0985, -0.0485, -0.0455, 0.0825, 0.365)}</body></body>`;
  }).join('');
  const pinXml = pins.map((d, i) => `<body name="pin${i}" pos="${vs(...d.p)}" quat="${vs(...d.q)}"><freejoint/>
    <inertial pos="0 0 0" mass="${o.pinKg}" diaginertia="${o.pinKg * 0.0018} ${o.pinKg * 0.0018} ${o.pinKg * 0.00073}"/>
    <geom type="mesh" ${obj} mesh="flange"/><geom type="mesh" ${obj} mesh="pinU"/><geom type="mesh" ${obj} mesh="pinL"/></body>`).join('');
  const cupXml = cups.map((d, i) => `<body name="cup${i}" pos="${vs(...d.p)}" quat="${d.up === 'gray' ? '1 0 0 0' : '0 1 0 0'}"><freejoint/>
    <inertial pos="0 0 0" mass="${o.cupKg}" diaginertia="${o.cupKg * 0.0028} ${o.cupKg * 0.0028} ${o.cupKg * 0.00105}"/>
    ${ring(k => `<geom type="mesh" ${obj} mesh="cupU${k}"/><geom type="mesh" ${obj} mesh="cupL${k}"/>`)}</body>`).join('');
  const up: [number, number, number][] = [[0, 0.0179, 0.0290], [0.0748, 0.0303, 0.0378], [0.08225, 0.0397, 0.0400]];
  // Toggle prism: flat face on local -x (mount side), one edge pointing into the field.
  const tri = [0, 120, 240].flatMap(d => { const t = (d * Math.PI) / 180, e = 0.0115; // rounded edges
    return [-1, 1].map(s => [0.0302 * Math.cos(t) - s * e * Math.sin(t) * 0.5 - 0.001 * Math.cos(t), 0.0302 * Math.sin(t) + s * e * Math.cos(t) * 0.5 - 0.001 * Math.sin(t)]); });
  const togV = [-1, 1].flatMap(s => tri.map(([x, z]) => vs(x, (s * TOGGLE_LEN) / 2, z))).join(' ');
  const tails = robots.map(robotTail);
  return `<mujoco model="override"><compiler angle="degree" eulerseq="XYZ" inertiafromgeom="false"/>
  <option timestep="0.001" integrator="implicitfast" cone="elliptic" impratio="5" iterations="40" sleep_tolerance="2e-3"><flag sleep="enable"/></option>
  <size memory="96M"/>
  <default><geom condim="4" friction="${o.plasticMu} .002 .0002" solref=".003 1" solimp=".95 .99 .0005"/><mesh inertia="convex"/></default>
  <asset>${ring(k => wedge('cupU', k, up))}${ring(k => wedge('cupL', k, up.map(([z, a, b]) => [-z, a, b] as [number, number, number])))}
    ${ring(k => wedge('goal', k, [[0.0012, 0.0179, 0.0713], [0.0750, 0.0303, 0.0480], [0.0825, 0.0407, 0.0444]]))}
    ${hullMesh('flange', shapes.pinFlange)}${hullMesh('pinU', shapes.pinBody)}${hullMesh('pinL', shapes.pinBody, -1)}
    <mesh name="toggle" vertex="${togV}"/>${tails.map(t => t.mesh).join('')}</asset>
  <worldbody><geom name="floor" type="plane" size="4 4 .1" contype="4" conaffinity="0" priority="1" friction="${o.tileMu} .006 .0008" solref=".004 1"/>
    ${walls}${goals}${toggles}${loaders}${pinXml}${cupXml}${tails.map(t => t.fixed).join('')}${robots.map(robotXml).join('')}</worldbody>
  <equality>${tails.map(t => t.eq).join('')}</equality><sensor>${tails.map(t => t.sens).join('')}</sensor></mujoco>`;
}
export const PIN_HALF = PIN_H / 2;
