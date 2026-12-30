// The physics model around a game's own things: options, floor, walls and robots. The same settings as the Override model.
import { HALF, WALL_H } from '../core/field.ts';
import { ROBOTS, robotTail, robotXml, type ObjectProps } from '../core/model.ts';
import type { RobotPlacement } from '../core/robot.ts';

export const num = (v: number) => (Math.abs(v) < 1e-9 ? '0' : v.toFixed(5));
export const nums = (...v: number[]) => v.map(num).join(' ');
/** Collision groups. `STATIC`: fixed to the field. `LOOSE`: pieces with a free joint. `MOVING`: field parts on joints. A geom is hit when its group is in the other's mask. */
export const STATIC = 'contype="1" conaffinity="0"', LOOSE = `contype="2" conaffinity="${1 | 2 | 4 | 8 | ROBOTS}"`, MOVING = `contype="8" conaffinity="${2 | ROBOTS}"`;
export interface Parts { /** <mesh> and the like */ assets?: string; /** <body> and <geom> in the world */ bodies: string; /** <weld>, <connect>, <joint> */ equality?: string; /** <exclude body1 body2> */ contact?: string; sensors?: string; /** replaces the four plain walls */ walls?: string; /** <default class="..."> */ classes?: string }
export function modelXml(robots: RobotPlacement[], o: ObjectProps, p: Parts): string {
  const tails = robots.map(robotTail), walls = p.walls ?? [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([x, y]) => `<geom type="box" ${STATIC} friction=".3" pos="${nums(x * (HALF + 0.025), y * (HALF + 0.025), WALL_H / 2)}" size="${nums(x ? 0.025 : HALF + 0.05, y ? 0.025 : HALF + 0.05, WALL_H / 2)}"/>`).join('');
  return `<mujoco model="game"><compiler angle="degree" eulerseq="XYZ" inertiafromgeom="false"/>
  <option timestep="0.001" integrator="implicitfast" cone="elliptic" impratio="5" iterations="40" sleep_tolerance="2e-3"><flag sleep="enable"/></option>
  <size memory="96M"/>
  <default><geom condim="4" friction="${o.plasticMu} .002 .0002" solref=".003 1" solimp=".95 .99 .0005"/><mesh inertia="convex"/>${p.classes ?? ''}</default>
  <asset>${p.assets ?? ''}${tails.map(t => t.mesh).join('')}</asset>
  <worldbody><geom name="floor" type="plane" size="4 4 .1" contype="4" conaffinity="0" priority="1" friction="${o.tileMu} .006 .0008" solref=".004 1"/>
    ${walls}${p.bodies}${tails.map(t => t.fixed).join('')}${robots.map(robotXml).join('')}</worldbody>
  <contact>${p.contact ?? ''}</contact>
  <equality>${tails.map(t => t.eq).join('')}${p.equality ?? ''}</equality><sensor>${tails.map(t => t.sens).join('')}${p.sensors ?? ''}</sensor></mujoco>`;
}
