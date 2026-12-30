// Ready-made Push Back robots. TEAM_ROBOTS at the end are the ones on offer; the plain types above them stay for tests and for robots people saved.
import { DEFAULT_ROBOT, newSensor, type DriveGroup, type RobotConfig } from '../../core/robot.ts';
import { newMech, type Mechanism } from '../../core/mechs.ts';
import { IN } from '../../core/field.ts';
import { TOWER, TOWER_LONG } from './tower.ts';
import { C_BOT, LEVER_BOT, LONG_IN, RUIGUAN, S_BOT, SNAIL, upperToo, WIDE_IN, type Design } from './bots/designs.ts';
import { HOOD, TONGUE, WING } from './bots/extras.ts';
import './bots/conveyor.ts';
import './bots/aligners.ts';

/** The conveyor with its three motors: rollers in front, long belt, belts at the way out. */
export const towerMech = (id: number, ports: [number, number, number]): Mechanism => newMech(TOWER, id, { name: 'Conveyor', motors: [200, 600, 200].map((cartridge, i) => ({ port: ports[i], cartridge: cartridge as 200 | 600 })), spread: true, spreadAdi: 'A', keys: { a: 'R1', b: 'L1', spread: 'L2', turn: 'R2' } });
/** The front wheels stand 5 in. ahead of the middle, so that they get over the barrier of a park zone when the robot backs in. Six wheels, 55 W on them, and 33 W on the conveyor: the 88 W that <R12> allows. Two free wheels measure the way, because leaning on goals makes driven wheels slip. */
const side = (s: 1 | -1): DriveGroup => ({ name: s > 0 ? 'Left' : 'Right', motors: [...(s > 0 ? [-3, -4] : [2, 1]).map(port => ({ port, cartridge: 600 as const })), { port: s > 0 ? -5 : 6, cartridge: 200 as const, half: true, ratio: 1.8 }], ratio: 0.5, wheels: ([[4.75, 'omni'], [-0.6, 'traction'], [-5.9, 'omni']] as const).map(([x, type]) => ({ x, y: s * 6.2, angle: 0, type, dia: 3.25 })) });
export const THROUGH_ROBOT: RobotConfig = (() => {
  const c = structuredClone(DEFAULT_ROBOT); c.game = 'pushback'; c.name = 'Tank with a through conveyor'; c.massKg = 8.33; c.comHeightIn = 4.2; c.frame = { lengthIn: +(TOWER_LONG / IN).toFixed(3), widthIn: 15.75, clearIn: 1.4 };
  c.drive = { ...c.drive, preset: 'custom', groups: [side(1), side(-1)] }; c.lift.type = 'none'; c.wrist.on = false; c.roller.on = false; c.claw.on = false; c.mechs = [towerMech(1, [8, 9, 11])];
  c.sensors = [{ kind: 'imu', port: 10, on: 'base', x: -3, y: 4, z: 5, yaw: 0, pitch: 0 }, { ...newSensor('distance', 13, '', ''), x: 7, y: 6, z: 6, yaw: 0 }, { ...newSensor('rotation', 12, '', ''), x: 0.5, y: 4, yaw: 0 }, { ...newSensor('rotation', 14, '', ''), x: -3.5, y: -4, yaw: 90 }]; return c;
})();

// ---------- what teams really ran, see bots/designs.ts ----------
/** Three 11 W motors a side at 450 rpm on 3.25 in. wheels, omni at the ends: 66 W, and 22 W for the conveyor. <R12> only limits the sum, to 88 W. */
const fast = (s: 1 | -1): DriveGroup => ({ name: s > 0 ? 'Left' : 'Right', motors: (s > 0 ? [-1, -2, -3] : [4, 5, 6]).map(port => ({ port, cartridge: 600 as const })), ratio: 0.75, wheels: ([[4.7, 'omni'], [0, 'traction'], [-4.7, 'omni']] as const).map(([x, type]) => ({ x, y: s * 5.8, angle: 0, type, dia: 3.25 })) });
/** Mass is an ESTIMATE: robots of this size weigh 13 to 17 lb. */
export function pushRobot(d: Design, massKg: number, comHeightIn: number): RobotConfig {
  const c = structuredClone(DEFAULT_ROBOT); c.game = 'pushback'; c.name = d.name; c.massKg = massKg; c.comHeightIn = comHeightIn; c.frame = { lengthIn: LONG_IN, widthIn: WIDE_IN, clearIn: 1.4 };
  c.drive = { ...c.drive, preset: 'custom', groups: [fast(1), fast(-1)] }; c.lift.type = 'none'; c.wrist.on = false; c.roller.on = false; c.claw.on = false;
  c.mechs = [newMech(`pushback:${d.id}`, 1, { motors: d.cartridge.map((cartridge, i) => ({ port: 8 + i, cartridge })), spread: upperToo(d), spreadAdi: 'A', keys: { a: 'R1', b: 'L1', spread: 'L2', turn: 'R2' } }), newMech(TONGUE, 2, { adi: 'B', keys: { a: 'RIGHT', b: '', turn: '', spread: '' } }), newMech(WING, 3, { adi: 'C', at: 'left', keys: { a: 'LEFT', b: '', turn: '', spread: '' } }), ...(d.hood ? [newMech(HOOD, 4, { adi: 'D', at: 'back', keys: { a: 'X', b: '', turn: '', spread: '' } })] : [])];
  c.sensors = [{ kind: 'imu', port: 10, on: 'base', x: -4.6, y: 4.6, z: 3.3, yaw: 0, pitch: 0 }, { ...newSensor('distance', 13, '', ''), x: 6, y: 6, z: 6, yaw: 0 }, { ...newSensor('rotation', 12, '', ''), x: 0.5, y: 4, yaw: 0 }, { ...newSensor('rotation', 14, '', ''), x: -3.5, y: -4, yaw: 90 }]; return c;
}
export const S_ROBOT = pushRobot(S_BOT, 7.3, 5), RUIGUAN_ROBOT = pushRobot(RUIGUAN, 6.4, 4.3), LEVER_ROBOT = pushRobot(LEVER_BOT, 6.6, 4.4), C_ROBOT = pushRobot(C_BOT, 7.2, 5), SNAIL_ROBOT = pushRobot(SNAIL, 7.6, 5.2);
export const BOTS: RobotConfig[] = [S_ROBOT, RUIGUAN_ROBOT, LEVER_ROBOT, C_ROBOT, SNAIL_ROBOT];

/** A type as a well-known team built it. */
const team = (base: RobotConfig, name: string, massKg: number, more?: (c: RobotConfig) => void): RobotConfig => { const c = structuredClone(base); c.name = name; c.massKg = massKg; more?.(c); return c; };
/** Robots after well-known teams. What their videos confirm is said here; weights are ESTIMATES unless noted, and the conveyors inside are the types of bots/designs.ts, not measured from the real robots. */
export const TEAM_ROBOTS: RobotConfig[] = [
  /* video k6ENT2IOwJY: six motors at 450 rpm on 3.25 in. wheels with traction wheels, an S-shaped intake for eight to nine blocks that reaches every goal, a hood, wings on pistons. Its device for parking on two robots is left out. */ team(S_ROBOT, '16610A Snacky Cakes', S_ROBOT.massKg),
  /* the robot the type is named after */ team(RUIGUAN_ROBOT, '9123X RuiGuan', RUIGUAN_ROBOT.massKg),
  /* video zYW1NMwwixA: 11 W intake, 11 W lever, a loader arm, a wing, a hood. Theirs drives with 77 W, because a power take-off shares a motor; here with 66 W. */ team(LEVER_ROBOT, '11101B Getting There', LEVER_ROBOT.massKg),
  /* video ar7gpD33tmI: takes in and scores in front along a C, and weighs 12.75 lb. Its top folds down to pass under a long goal, which is left out. */ team(C_ROBOT, '8889A 99%', 5.78),
  /* video 1ElFCs21rm8: an S, six motors at 450 rpm, and only omni wheels, so it turns more easily and is pushed aside more easily. */ team(S_ROBOT, '10012Y', 7, c => { for (const g of c.drive.groups) for (const w of g.wheels) w.type = 'omni'; }),
];
