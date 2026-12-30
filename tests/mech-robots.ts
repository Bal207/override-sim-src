// One plain robot for each mechanism, for the tests. The page offers the robots in src/core/teambots.ts.
import { DEFAULT_ROBOT, driveGroups, type DrivePreset, type MotorDef, type RobotConfig } from '../src/core/robot.ts';
import { newMech, type Mechanism, type MechType } from '../src/core/mechs.ts';
const half = (port: number): MotorDef => ({ port, cartridge: 200, half: true });
function robot(name: string, o: { drive?: DrivePreset; claw?: boolean; lift?: boolean; long?: number; wide?: number }, mechs: Mechanism[]): RobotConfig {
  const c = structuredClone(DEFAULT_ROBOT); c.name = name; if (o.drive) { c.drive.preset = o.drive; c.drive.groups = driveGroups(o.drive); }
  if (!o.claw) { c.claw.on = false; c.wrist.on = false; } if (o.long) c.frame.lengthIn = o.long; if (o.wide) c.frame.widthIn = o.wide; if (o.long && o.drive === 'tank4') for (const g of c.drive.groups) for (const w of g.wheels) { w.x = Math.sign(w.x) * (o.long / 2 - 1.6); w.y = Math.sign(w.y) * ((o.wide ?? 13.4) / 2 - 1.3); } if (o.lift === false) c.lift.type = 'none'; c.mechs = mechs; return c;
}
const mech = (type: MechType, id: number, o: Partial<Mechanism>) => newMech(type, id, o);
import { SIX, big, build, half as small, tank, type Preset } from '../src/core/teambots.ts';
export const PRESETS: Preset[] = [
  { id: 'claw', name: 'Claw on a lift', about: 'The robot you start with: a claw that turns over, on a cascade lift.', make: () => structuredClone(DEFAULT_ROBOT) },
  { id: 'rollers', name: 'Roller intake on a lift', about: 'Drive onto a pin or cup and the wheels pull it in. Lift, line up, push it out.', make: () => robot('Roller intake on a lift', {}, [mech('side', 1, { on: 'lift', motors: [half(7), half(8)], keys: { a: 'L1', b: 'L2', turn: '', spread: '' } })]) },
  { id: 'top', name: 'Intake that comes down from above', about: 'Folds up for the start, swings down over a standing piece and spits it out onto a goal.', make: () => robot('Top-down intake', { long: 11.2 }, [mech('intake', 1, { on: 'lift', out: 1.9, up: 7.4, motors: [half(7)], turn: 'pitch', turnMotor: half(8), turnRatio: 0.4, rest: -90, turned: 90, keys: { a: 'L1', b: 'L2', turn: 'X', spread: '' }, set: { reach: 4 } })]) },
  { id: 'conveyor', name: 'Conveyor, no lift', about: 'Two belts close on a standing piece by air and carry it up and out over a goal.', make: () => robot('Conveyor', { lift: false, drive: 'tank4', long: 10.8, wide: 15 }, [mech('conveyor', 1, { motors: [half(7), half(8)], spreadAdi: 'B', keys: { a: 'L1', b: 'L2', turn: '', spread: 'X' } })]) },
  { id: 'fork', name: 'Rollers that feed a fork', about: 'Rollers on the chassis pull a piece onto a fork, open by air, and the lift takes it up.', make: () => robot('Rollers and fork', { drive: 'tank4', long: 11.6, wide: 14.5 }, [mech('fork', 1, { on: 'lift', out: 1.6 }), mech('side', 2, { up: 2.1, out: 3.9, motors: [half(7), half(8)], spread: true, spreadAdi: 'B', keys: { a: 'L1', b: 'L2', turn: '', spread: 'X' }, set: { rows: 1, stop: 0, open: 2.1 } })]) },
  { id: 'flipper', name: 'Flipper on a lift', about: 'A clamp on a turning shaft puts the colour you want on top.', make: () => robot('Flipper', {}, [mech('flipper', 1, { on: 'lift', adi: 'B', turnMotor: half(8), keys: { a: 'L1', b: '', turn: 'L2', spread: '' } })]) },
  { id: 'wings', name: 'Claw with wings', about: 'The claw robot, with two wings at the sides to sweep pieces along.', make: () => robot('Claw with wings', { claw: true }, [mech('wing', 1, { name: 'Left wing', at: 'left', adi: 'B', set: { long: 4.5 }, keys: { a: 'B', b: '', turn: '', spread: '' } }), mech('wing', 2, { name: 'Right wing', at: 'right', adi: 'C', set: { hinge: -1, long: 4.5 }, keys: { a: 'B', b: '', turn: '', spread: '' } })]) },
];

// Robots the page offered for a while. They stay here, because nothing on offer now has a tipping intake or a six-bar.
/** 8059Y Blank., Singapore (video xbqURp5oiAc). Confirmed: 333 rpm drive, 22 W double reverse four-bar at 14 rpm, 5.5 W intake at 200 rpm on a 5.5 W pivot at 200 rpm. Theirs has 55 W of drive and a toggler without a motor; here 11 W of that go to a toggle roller. */
export const blank = () => build({ name: '8059Y Blank.', kg: 6.6, com: 3.6, long: 11.9, wide: 14, drive: tank(333, 3.25, false, 5.7, SIX.map(([x, t]) => [x * 0.96, t])), lift: { type: 'dr4b', motors: [big(18, 100), big(19, 100)], ratio: 0.14 }, roller: small(9),
  mechs: [newMech('side', 1, { name: 'Band intake', on: 'lift', motors: [small(7)], turn: 'pitch', turnMotor: small(8), turnRatio: 1, rest: 0, turned: 90, keys: { a: 'L1', b: 'L2', turn: 'X', spread: '' } })] });
/** 471B Moonshot, champion of the Speedway signature event with 3946E (video 7TfWKYzZpNU). Confirmed: 44 W drive, 450 rpm on 2.75 in. wheels; 22 W six-bar at 25 rpm; 22 W intake at 800 to 1600 rpm; 22 W toggles at 150 rpm.
 * That adds up to 110 W, so the real robot must share motors, and how is not published. Here intake and toggles get 11 W each. That the intake rides on the lift and holds the piece itself is a guess. */
export const moonshot = () => build({ name: '471B Moonshot', kg: 6.9, com: 3.5, long: 11.8, wide: 14.6, drive: tank(450, 2.75, false, 6, SIX.map(([x, t]) => [x * 0.92, t])), lift: { type: 'sixbar', motors: [big(18, 100), big(19, 100)], ratio: 0.25, pivotXIn: -5.2 }, roller: { ...big(9, 200), ratio: 0.75 },
  mechs: [newMech('side', 1, { name: 'Fast intake', on: 'lift', motors: [big(7, 600)], ratio: 1.3333, keys: { a: 'L1', b: 'L2', turn: '', spread: '' }, set: { rows: 1, push: 20 } })] });
export const EARLIER: Preset[] = [{ id: '8059y', name: '8059Y Blank.', about: '', make: blank }, { id: '471b', name: '471B Moonshot', about: '', make: moonshot }];
