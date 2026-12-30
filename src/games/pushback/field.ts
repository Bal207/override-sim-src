// The Push Back field and its 88 blocks as a physics model. Every block is a free body; goals and loaders are open tubes.
import { ROBOTS, type ObjectProps } from '../../core/model.ts';
import type { MatchKind } from '../../core/field.ts';
import type { RobotPlacement } from '../../core/robot.ts';
import { LOOSE, STATIC, modelXml, num, nums } from '../xml.ts';
import { BLOCK_KG, BLOCK_POINTS, BLOCK_TURN, GOALS, LOADERS, PARK, layout, type BlockDef } from './facts.ts';
import { barrier, loaderHulls, plastic, posts, rails, type Hull } from './shape.ts';

/** ESTIMATE: how easily blocks slide on the clear plastic. The manual gives no friction; 0.25 is usual for hard plastic on polycarbonate. */
const SLIDE = 'friction=".25 .001 .0001"';
const deg = (a: number) => (a * 180) / Math.PI, point = (p: number[]) => p.map(v => (Math.abs(v) < 1e-9 ? '0' : v.toFixed(6))).join(' ');
/** Where the blocks begin. `bare` moves everything beside the field. */
export function blocks(kind: MatchKind, bare = false): BlockDef[] { const l = layout(kind); return bare ? l.map((b, i) => (b.role ? b : { ...b, p: [-1.4 + 0.12 * (i % 24), 2.4 + 0.12 * Math.floor(i / 24), b.p[2]], loader: undefined, role: undefined } as BlockDef)) : l; }
export function xml(kind: MatchKind, robots: RobotPlacement[], o: ObjectProps, bare: boolean): string {
  let shapes = ''; const mesh = (name: string, l: Hull[]) => { shapes += l.map((q, i) => `<mesh name="${name}_${i}" vertex="${q.map(point).join(' ')}"/>`).join(''); return (more: string) => l.map((_, i) => `<geom type="mesh" mesh="${name}_${i}" ${more}/>`).join(''); };
  // the two long goals are the same
  const kinds = [1, 2, 3].map(i => [mesh(`plastic${i}`, plastic(GOALS[i]))(`${STATIC} ${SLIDE}`), mesh(`post${i}`, posts(GOALS[i]))(STATIC)]), goals = GOALS.map(g => { const at = `pos="${nums(g.x, g.y, bare ? -2 : 0)}" euler="0 0 ${num(deg(g.a))}"`, [clear, metal] = kinds[Math.max(0, g.id - 1)]; return `<body name="goal${g.id}" ${at}>${clear}</body><body name="post${g.id}" ${at}>${metal}</body>`; }).join('');
  const tube = mesh('tube', loaderHulls())(`${STATIC} ${SLIDE}`), loaders = LOADERS.map(l => `<body name="loader${l.id}" pos="${nums(l.x, l.y, 0)}" ${l.out < 0 ? 'euler="0 0 180"' : ''}>${tube}</body>`).join('');
  // Wheels in this simulator are smooth balls that only meet group 4 and are pushed along the floor, so they cannot turn themselves up over an edge as rubber does. For robots the barrier
  // has a 45 degree side outside, which begins where a 3.25 in. wheel would touch the real edge. ESTIMATE: that a driven wheel gets over 1 in. at all; robots do it in every match video, the manual only allows it.
  // The solid barrier meets blocks alone, the one with slopes everything on a robot: the hulls of the wheels do not turn in the physics, and would hang on a sharp edge.
  const zones = (['red', 'blue'] as const).map(a => `<body name="park_${a}">${mesh(`rail_${a}`, barrier(a === 'red'))('contype="0" conaffinity="2"')}</body><body name="park_${a}_climb">${rails(a === 'red').map(b => `<geom type="mesh" mesh="${b.d[0] < b.d[1] ? 'climb0' : 'climb1'}" pos="${nums(b.p[0], b.p[1], 0)}" ${b.p[1] < 0 || (b.d[0] < b.d[1] && a === 'blue') ? 'euler="0 0 180"' : ''} contype="4" conaffinity="0" priority="5" condim="1"/>`).join('')}</body>`).join('');
  // Inside it is the real slope, drawn on down to the floor over the 5 mm step at its foot. Along the sides it begins in the middle of the barrier: a ball is wider than a tyre, and tyres of a robot in the zone run close beside it.
  const climb = [0, 1].map(k => { const b = rails(true)[k], [w, l] = k ? [b.d[1] / 2, b.d[0] / 2] : [b.d[0] / 2, b.d[1] / 2], z = PARK.tall + 0.0015, foot = (PARK.lip * (PARK.rail - PARK.top)) / (PARK.tall - PARK.lip), p = [-1, 1].flatMap(s => [[k ? -w + 0.026 : -w - foot, 0], [w + z, 0], [w - PARK.top, z], [w, z]].map(([u, v]) => (k ? [s * l, u, v] : [u, s * l, v]))); return `<mesh name="climb${k}" vertex="${p.map(q => nums(...q)).join(' ')}"/>`; }).join('');
  const kg = o.blockKg ?? BLOCK_KG, i = kg * BLOCK_TURN;
  const loose = blocks(kind, bare).map((b, k) => `<body name="block${k}" pos="${nums(...b.p)}"><freejoint/><inertial pos="0 0 0" mass="${kg}" diaginertia="${i.toExponential(3)} ${i.toExponential(3)} ${i.toExponential(3)}"/><geom type="mesh" ${LOOSE} mesh="block"/></body>`).join('');
  return modelXml(robots, o, { assets: `<mesh name="block" vertex="${BLOCK_POINTS.map(point).join(' ')}"/>${climb}${shapes}`, contact: (['red', 'blue'] as const).flatMap(a => blocks(kind, bare).map((_, k) => `<exclude body1="park_${a}_climb" body2="block${k}"/>`)).join(''), bodies: goals + loaders + zones + loose });
}
export { ROBOTS };
