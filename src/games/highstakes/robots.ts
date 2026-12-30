// Ready-made robots for High Stakes, each after a well-known team's: from their videos. Where a video says nothing, from what teams ran late that season: their published code shows six blue 11 W motors on
// 3.25 in wheels at 450 rpm, one motor on the intake, one or two on the wall stake arm, and air for the clamp and the doinker
// (38535A and 1599V at Worlds, 295V, 9568Z, 1516X, 5150E, 1380A). Weights are ESTIMATES: such robots weigh 13 to 16 lb.
import { DEFAULT_ROBOT, newSensor, type DriveGroup, type MotorDef, type RobotConfig } from '../../core/robot.ts';
import { newMech, type Mechanism } from '../../core/mechs.ts';
import { ARM, CLAMP, CLIMB, DOINKER, HANG1, HOOKS } from './mechs.ts';

/** Three 11 W motors a side at 450 rpm on 3.25 in wheels: 66 of the 88 W. */
const side = (s: 1 | -1): DriveGroup => ({ name: s > 0 ? 'Left' : 'Right', motors: (s > 0 ? [-1, -2, -3] : [4, 5, 6]).map(port => ({ port, cartridge: 600 as const })), ratio: 0.75, wheels: ([[4.6, 'omni'], [0, 'traction'], [-4.6, 'omni']] as const).map(([x, type]) => ({ x, y: s * 5.8, angle: 0, type, dia: 3.25 })) });
const m = (port: number, cartridge: MotorDef['cartridge']): MotorDef => ({ port, cartridge }), KEYS = { a: '', b: '', turn: '', spread: '' } as const;
function robot(name: string, kg: number, mechs: Mechanism[]): RobotConfig {
  const c = structuredClone(DEFAULT_ROBOT); c.name = name; c.game = 'highstakes'; c.drive = { ...c.drive, preset: 'custom', groups: [side(1), side(-1)] }; c.claw.on = false; c.wrist.on = false; c.roller.on = false; c.lift.type = 'none'; c.lift.motors = [];
  c.frame.lengthIn = 14.5; c.frame.widthIn = 14; c.massKg = kg; c.mechs = mechs; c.sensors = [newSensor('imu', 20, '', ''), { ...newSensor('rotation', 12, '', ''), x: 0.5, y: 4, yaw: 0 }, { ...newSensor('rotation', 14, '', ''), x: -3.5, y: -4, yaw: 90 }, ...([1, -1] as const).map(s => ({ ...newSensor('distance', s > 0 ? 13 : 15, '', ''), x: 0, y: s * 6.4, z: 10, yaw: s * 90 }))]; return c; // two free wheels measure the way, because driven wheels slip, and two distance sensors look at the side walls
}
const hooks = () => newMech(HOOKS, 1, { name: 'Ring hooks', motors: [m(8, 600)], keys: { ...KEYS, a: 'R1', b: 'R2' }, set: { sort: 1 } }), clamp = () => newMech(CLAMP, 2, { name: 'Goal clamp', at: 'back', adi: 'A', keys: { ...KEYS, a: 'L1' } }), arm = () => newMech(ARM, 3, { name: 'Wall stake arm', motors: [m(9, 200)], keys: { ...KEYS, a: 'L2', b: 'Y' } });
const hang = () => newMech(HANG1, 4, { name: 'Level 1 hang', adi: 'B', keys: { ...KEYS, a: 'UP', b: 'DOWN' } }), doinker = (id = 5) => newMech(DOINKER, id, { name: 'Doinker', adi: 'C', keys: { ...KEYS, a: 'B' } }), climb = () => newMech(CLIMB, 4, { name: 'Climbing hooks', power: 'piston', adi: 'B', motors: [], ratio: 0.25, keys: { ...KEYS, a: 'UP', b: 'DOWN' }, set: { level: 3 } });
/** Other wheels: their size, and the speed they turn at. `small` puts a 5.5 W motor in the place of one 11 W motor on each side. */
const wheels = (c: RobotConfig, rpm: number, dia: number, o: { omni?: boolean; small?: boolean } = {}) => { for (const g of c.drive.groups) { g.ratio = +(rpm / 600).toFixed(4); for (const w of g.wheels) { w.dia = dia; if (o.omni) w.type = 'omni'; } if (o.small) g.motors[2] = { port: g.motors[2].port, cartridge: 200, half: true, ratio: +(rpm / 200).toFixed(4) }; } return c; };
/** 11211X Xelsius (video 3lwOvfAgw3Q): six motors at 450 rpm on 3.25 in. wheels, 11 W intake, 11 W wall stake arm at 66 rpm. Theirs has two doinkers. The small hang is a guess. */
export const LADY_BROWN: RobotConfig = robot('11211X Xelsius', 6.6, [hooks(), clamp(), arm(), hang(), doinker()]);
/** 1010W TenTon, a Worlds division winner (video e5hEgxMAVXs): takes rings, clamps goals and uses the wall stakes like the others, and climbs to the top with the drive motors on a 600 rpm winch. Its drive is not described. */
export const ALL_ROUND: RobotConfig = robot('1010W TenTon', 7, [hooks(), clamp(), arm(), climb()]);
/** 229V Ace (video cxpzO-LriDg): 66 W at 450 rpm on 2.75 in. wheels, 11 W intake at 600 rpm, 11 W arm at 66 rpm, and a 900 rpm winch off the drive for a climb of about seven seconds. How fast the climb is here comes from the simulator's own climbing hooks. */
export const ACE: RobotConfig = wheels(robot('229V Ace', 6.8, [hooks(), clamp(), arm(), climb()]), 450, 2.75);
/** 2654E Echo (video Wj1L_OZ68vs): 55 W at 360 rpm with traction wheels in the middle, a hook stage at 400 rpm, and a top level climb with the drive on a power take-off. Of the 22 W on its intake, the 5.5 W of the lowest roller are left out. Wheel size and the wall stake arm are guesses. */
export const ECHO: RobotConfig = wheels(robot('2654E Echo', 6.7, [newMech(HOOKS, 1, { name: 'Ring hooks', motors: [m(8, 200), { port: 11, cartridge: 200, half: true }], ratio: 2, keys: { ...KEYS, a: 'R1', b: 'R2' }, set: { sort: 1 } }), clamp(), arm(), climb()]), 360, 3.25, { small: true });
/** 11101B Barcbots Getting There, Worlds semifinalist (video Ry04jdjkQYI): 66 W at 450 rpm on 2.75 in. wheels, all omni; 11 W intake, 11 W wall stake arm, clamp and doinker on pistons, a climb to the lowest level only. */
export const GETTING_THERE: RobotConfig = wheels(robot('11101B Getting There', 6.4, [hooks(), clamp(), arm(), hang(), doinker()]), 450, 2.75, { omni: true });
/** A plain robot, for tests. */
export const HOOKS_ONLY: RobotConfig = robot('Hooks and clamp', 5.6, [hooks(), clamp()]);
export const TEAM_ROBOTS: RobotConfig[] = [LADY_BROWN, ECHO, ACE, ALL_ROUND, GETTING_THERE];
