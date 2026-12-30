// Robots of the Override season (2026-27), each after a well-known team's as it was in late November and December 2026: from the videos in which the teams explain them.
// The comments say what a source confirms. Everything else is an ESTIMATE: sizes, weights, arm lengths and where parts sit.
// Every one of them turns toggles with a roller of its own on the same two buttons, so a player and the computer can use the whole list.
import { DEFAULT_ROBOT, driveGroups, liftPreset, newSensor, type DriveGroup, type LiftType, type MotorDef, type RobotConfig, type WheelType } from './robot.ts';
import { newMech, type Mechanism } from './mechs.ts';
import type { Cartridge } from './motor.ts';
import { THROUGH } from '../games/override/through.ts';

export interface Preset { id: string; name: string; about: string; make(): RobotConfig }
export const big = (port: number, cartridge: Cartridge): MotorDef => ({ port, cartridge }), half = (port: number, ratio?: number): MotorDef => ({ port, cartridge: 200, half: true, ...(ratio ? { ratio } : {}) });
/** A tank of 11 W motors with the 600 rpm cartridge, two a side, with 5.5 W more on each side if asked for. `rpm` is the wheel's. */
export const tank = (rpm: number, dia: number, extra: boolean, y: number, xs: [number, WheelType][]): DriveGroup[] => ([1, -1] as const).map(s => ({ name: s > 0 ? 'Left' : 'Right', ratio: +(rpm / 600).toFixed(4), motors: [...(s > 0 ? [big(-3, 600), big(-4, 600)] : [big(2, 600), big(1, 600)]), ...(extra ? [half(s > 0 ? -5 : 6, +(rpm / 200).toFixed(4))] : [])], wheels: xs.map(([x, type]) => ({ x, y: s * y, angle: 0, type, dia })) }));
interface Plan { name: string; kg: number; com: number; long: number; wide: number; drive: DriveGroup[]; lift: { type: LiftType; motors: MotorDef[] } & Partial<RobotConfig['lift']>; roller?: MotorDef; mechs: Mechanism[] }
export function build(p: Plan): RobotConfig {
  const c = structuredClone(DEFAULT_ROBOT); c.name = p.name; c.massKg = p.kg; c.comHeightIn = p.com; c.frame = { lengthIn: p.long, widthIn: p.wide }; c.drive = { ...c.drive, preset: 'custom', groups: p.drive }; c.lift = { ...c.lift, ...liftPreset(p.lift.type), ...p.lift };
  c.claw.on = false; c.wrist.on = false; c.roller.on = !!p.roller; if (p.roller) c.roller.motor = p.roller; if (p.mechs.length) c.mechs = p.mechs; c.sensors = [{ ...newSensor('imu', 10, '', ''), z: 4 }]; return c;
}
/** Puts the built-in claw on. Written the way a robot looks after it went over the network, so both sides have the same one. */
const claw = (c: RobotConfig, o: Partial<RobotConfig['claw']> = {}) => { Object.assign(c.claw, o); delete c.claw.on; };
export const SIX: [number, WheelType][] = [[4.6, 'omni'], [0, 'traction'], [-4.6, 'omni']];

const OMNI: [number, WheelType][] = [[4.6, 'omni'], [0, 'omni'], [-4.6, 'omni']], NONE = { a: '', b: '', turn: '', spread: '' } as const;
/** An intake that runs through the robot from the back into the claw, on the ports 11 to 13. */
const floor = (id: number, motors: MotorDef[], set: Record<string, number> = {}, ratio = 2) => newMech(THROUGH, id, { at: 'back', motors, ratio, keys: { a: 'UP', b: 'DOWN', turn: 'B', spread: '' }, set });
const wide = (xs: [number, WheelType][], k: number): [number, WheelType][] => xs.map(([x, type]) => [+(x * k).toFixed(2), type]);

/** 1698Z No Way, Harbor Havoc champion with 10102Z (video ryB-CF9n6EE). Confirmed: 55 W drive at 360 rpm, kept short; a four-stage cascade on 27.5 W at 200 rpm, 1:1; a 5.5 W toggle roller through 12:24.
 * RoboSTEM's video BgNUWicZs74 confirms the air-driven claw. How wide the spool is, is not said. */
export const noWay = () => {
  const c = build({ name: '1698Z No Way', kg: 6.4, com: 3, long: 11.8, wide: 13.6, drive: tank(360, 3.25, true, 5.6, wide(SIX, 0.96)), lift: { type: 'cascade', motors: [big(18, 200), big(19, 200), half(20)], ratio: 1, spoolIn: 0.72, stages: 3 }, roller: half(9, 0.5), mechs: [] });
  claw(c); return c;
};
/** 16610A Snacky Cakes, back at the LAUNCH signature event in December with a rebuilt robot (videos K_NoWom_n2s, and 1CHDyUzr7wo for its first version). Confirmed: an intake with a colour sensor that turns pins and cups the right way up; before that all omni wheels, and an elevator on two motors whose strings also turn the claw.
 * Here the intake has 11 W and puts the own colour, and the clear end of a cup, on top. How it is driven, its speed, and drive power and speed are not said. */
export const snackyCakes = () => {
  const c = build({ name: '16610A Snacky Cakes', kg: 6.9, com: 3.7, long: 12.2, wide: 14, drive: tank(450, 2.75, false, 5.75, OMNI), lift: { type: 'cascade', motors: [big(18, 200), big(19, 200)], ratio: 0.45, stages: 2 }, roller: half(9), mechs: [floor(1, [half(11), half(-12)], { pin: 1, cup: 2 })] });
  claw(c); c.wrist = { ...c.wrist, on: true, motor: half(8), ratio: 0.6 }; return c;
};
/** 11101B Barcbots Getting There, champion of the One World signature event with 10B (video tt4QGpO8HrA). Confirmed: 55 W drive, 450 rpm on six 2.75 in. wheels, 11.4 in. apart; cascade with two 200 rpm motors that turn 1230 degrees for its whole height; a 5.5 W toggle roller; a claw of flex wheels on a 5.5 W motor, which opens through a ratchet when the motor turns the other way.
 * On the real robot those two small motors also help the cascade up, through ratchets of their own. That is left out: here it lifts with 22 W. */
export const gettingThere = () => build({ name: '11101B Getting There', kg: 6.8, com: 3.6, long: 12.2, wide: 13.8, drive: tank(450, 2.75, true, 5.7, SIX), lift: { type: 'cascade', motors: [big(18, 200), big(19, 200)], ratio: 0.42 }, roller: half(9),
  mechs: [newMech('side', 1, { name: 'Flex wheel claw', on: 'lift', ratchet: true, motors: [half(7)], keys: { ...NONE, a: 'L1', b: 'L2' }, set: { rows: 3, open: 0.8 } }), newMech('guide', 2, { on: 'lift' })] });
/** 11111Y Astraea, first in the world in Skills in December (video b1yvUAwLD_c). From that video: a chain lift with an arm on top, so quick because it scores backwards, underhand. From a model of such a robot: 55 W drive at 450 rpm on six 2.75 in. omni wheels; two chain stages, 12.5 in. each, on 11 + 5.5 W through 12:36; a piston claw at the end of the arm; 14.3 in. wide.
 * The simulator has no arm on a lift, so the claw turns over on its wrist instead. Its toggles are moved by air; here a roller does it. The floor intake has 5.5 W, as in the model. */
export const astraea = () => {
  const c = build({ name: '11111Y Astraea', kg: 7, com: 3.8, long: 12.2, wide: 14.3, drive: tank(450, 2.75, true, 5.85, OMNI), lift: { type: 'cascade', motors: [big(18, 200), half(19)], ratio: 1 / 3, travelIn: 25, stages: 2 }, roller: half(9), mechs: [floor(1, [half(11)])] });
  claw(c); c.wrist = { ...c.wrist, on: true, motor: half(8), ratio: 0.5 }; return c;
};
/** 10102Z Hard Drive, champion of the WPI signature event with a robot rebuilt within weeks (video 1C6MG2HQI-w). Confirmed: 360 rpm drive, changed from 450 for more push; a three-stage cascade instead of four, with a four-bar on top; one 5.5 W motor that helps the lift one way and turns the toggle roller the other way, through a ratchet; a light claw of plastic.
 * Here the claw reaches out on a wrist instead of a four-bar, and the 5.5 W only turn toggles. Drive power and wheel size are not said. */
export const hardDrive = () => {
  const c = build({ name: '10102Z Hard Drive', kg: 6, com: 3.3, long: 12, wide: 13.8, drive: tank(360, 3.25, false, 5.65, SIX), lift: { type: 'cascade', motors: [big(18, 200), big(19, 200)], ratio: 0.5, travelIn: 27, stages: 2 }, roller: half(9), mechs: [newMech('guide', 1, { on: 'lift' })] });
  claw(c); c.wrist = { ...c.wrist, on: true, motor: half(8), ratio: 0.5 }; return c;
};
/** 8501A Bullet, Singapore (video R37Ukuwezzw). Confirmed: 55 W drive, 450 rpm on 3.25 in. wheels; a double reverse four-bar; an 11 W toggle roller at 50 rpm on a 3 in. wheel; a piston claw with three layers of plastic; one air tank. The simulator's roller is thinner and needs 200 rpm to turn a toggle. The clamp that holds a toggle still is left out. Lift gearing is a guess. */
export const bullet = () => {
  const c = build({ name: '8501A Bullet', kg: 6.8, com: 3.2, long: 12.2, wide: 14.2, drive: tank(450, 3.25, true, 5.8, SIX), lift: { type: 'dr4b', motors: [big(18, 100), big(19, 100)], ratio: 0.14 }, roller: big(9, 200), mechs: [newMech('vee', 1, { out: 3.11 })] });
  claw(c, { forceN: 30 }); return c;
};
/** 76058A Why nOt (video ERuKDSdK45I). Confirmed: 44 W drive, 450 rpm on 2.75 in. wheels with traction wheels in the middle, 25 holes (12.5 in.) wide to fit between goals; a banded cascade with 33 W on the 200 rpm cartridge, up to about 46 in.; a claw that a motor opens through a ratchet; a powered toggle roller. The sled that makes it 24 in. long in front of a toggle is left out. */
export const whyNot = () => {
  const c = build({ name: '76058A Why nOt', kg: 6.3, com: 3.2, long: 12.4, wide: 12.5, drive: tank(450, 2.75, false, 5, SIX), lift: { type: 'cascade', motors: [big(18, 200), big(19, 200), big(20, 200)], ratio: 0.65, stages: 3 }, roller: half(9), mechs: [] });
  claw(c, { drive: 'ratchet', motor: half(7), forceN: 12 }); return c;
};
/** 2498B bummer. (video HBnBbtAAHuM). Confirmed: 55 W drive, 450 rpm on 2.75 in. omni wheels; 18 lb, heavy on purpose, to push others off toggles; one piston for the claw and one that tips it down to the intake behind it. The picture shows a double reverse four-bar.
 * They run the intake on 11 W at 200 rpm and mean to go down to 5.5 W, to have power for the toggles. That is what this one has: 5.5 W for the intake and 5.5 W for a toggle roller. The claw does not tip. Lift gearing is a guess. */
export const bummer = () => {
  const c = build({ name: '2498B bummer.', kg: 8.16, com: 3.2, long: 12.6, wide: 14.4, drive: tank(450, 2.75, true, 5.9, OMNI), lift: { type: 'dr4b', motors: [big(18, 200), big(19, 200)], ratio: 0.14 }, roller: half(9), mechs: [floor(1, [half(11)], {}, 1.5)] });
  claw(c); return c;
};
/** 474G Paragon (video -Ncm_hpZcfY). Confirmed: a cascade; a claw that swings from the intake behind it to the front on gears; a toggle roller on one 5.5 W motor that reaches both sides; an intake on three 5.5 W motors that knocks pins and cups over and sends them through the robot into the claw. Here it has two, or the robot would be over 88 W. Drive power and speed, and lift gearing, are not said. */
export const paragon = () => {
  const c = build({ name: '474G Paragon', kg: 7.1, com: 3.5, long: 12.6, wide: 14, drive: tank(450, 2.75, false, 5.75, SIX), lift: { type: 'cascade', motors: [big(18, 200), big(19, 200)], ratio: 0.45, stages: 2 }, roller: half(9), mechs: [floor(1, [half(11), half(-12)])] });
  claw(c); c.wrist = { ...c.wrist, on: true, motor: half(8), ratio: 0.7 }; return c;
};
/** 23851C (video wrFuxT-sjpo, "December robot explanation"). Confirmed: 55 W drive, 360 rpm on 3.25 in. wheels; a cascade at 200 rpm with 22 W, and 11 W more now and then; a 5.5 W claw; toggles turned without a motor; one piston. Here the 5.5 W of its indexer turn a toggle roller. */
export const r23851 = () => {
  const c = build({ name: '23851C', kg: 6.7, com: 3.3, long: 12.2, wide: 14, drive: tank(360, 3.25, true, 5.75, SIX), lift: { type: 'cascade', motors: [big(18, 200), big(19, 200)], ratio: 1, spoolIn: 0.66, stages: 3 }, roller: half(9), mechs: [] });
  claw(c, { drive: 'motor', motor: half(7) }); return c;
};

/** What the computer drives unless somebody gives it another robot: 2498B's lift, claw and floor intake on an X-drive. No team's robot. The computer can go sideways with it while it turns, and scores more with it than with any of the ten above: 28 and 29 points a match more than with the first of them, over 12 matches on Medium and 28 on Extreme. */
export const COMPUTER_BOT: RobotConfig = (() => { const c = bummer(); c.name = 'X-drive with floor intake'; c.drive = { ...c.drive, preset: 'x', groups: driveGroups('x') }; for (const g of c.drive.groups) for (const w of g.wheels) { w.x = Math.sign(w.x) * 4.6; w.y = Math.sign(w.y) * 5.5; } return c; })();

export const TEAM_BOTS: Preset[] = [
  { id: '1698z', name: '1698Z No Way', about: 'Harbor Havoc champion: short 360 rpm drive with 55 W, a tall and quick four-stage cascade.', make: noWay },
  { id: '11111y', name: '11111Y Astraea', about: 'First in the world in Skills in December: a chain lift, a claw that turns over and a floor intake.', make: astraea },
  { id: '16610a', name: '16610A Snacky Cakes', about: 'Rebuilt for LAUNCH: all omni wheels, an elevator, and an intake that turns pieces the right way up.', make: snackyCakes },
  { id: '11101b', name: '11101B Getting There', about: 'One World champion: 450 rpm drive with 55 W, a cascade, a claw of flex wheels that opens through a ratchet, a match loader aligner.', make: gettingThere },
  { id: '10102z', name: '10102Z Hard Drive', about: 'WPI champion: light, a 360 rpm drive, a three-stage cascade and a match loader aligner.', make: hardDrive },
  { id: '8501a', name: '8501A Bullet', about: 'Singapore: a very fast 55 W drive, a double reverse four-bar, an 11 W toggle roller, a goal aligner.', make: bullet },
  { id: '76058a', name: '76058A Why nOt', about: 'Only 12.5 in wide, with 33 W on its cascade and a ratchet claw.', make: whyNot },
  { id: '2498b', name: '2498B bummer.', about: '18 lb to push others off toggles, a double reverse four-bar and a floor intake.', make: bummer },
  { id: '474g', name: '474G Paragon', about: 'A cascade, a claw that swings over quickly, and a quick intake through the whole robot.', make: paragon },
  { id: '23851c', name: '23851C', about: '55 W drive on 3.25 in wheels, a cascade and a motor claw.', make: r23851 },
];
