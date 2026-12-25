// Ready-made robots to start from, one for each way of scoring. All are legal and all can turn toggles.
import { DEFAULT_ROBOT, driveGroups, type DrivePreset, type MotorDef, type RobotConfig } from './robot.ts';
import { newMech, type Mechanism, type MechType } from './mechs.ts';
const half = (port: number): MotorDef => ({ port, cartridge: 200, half: true });
function robot(name: string, o: { drive?: DrivePreset; claw?: boolean; lift?: boolean; long?: number; wide?: number }, mechs: Mechanism[]): RobotConfig {
  const c = structuredClone(DEFAULT_ROBOT); c.name = name; if (o.drive) { c.drive.preset = o.drive; c.drive.groups = driveGroups(o.drive); }
  if (!o.claw) { c.claw.on = false; c.wrist.on = false; } if (o.long) c.frame.lengthIn = o.long; if (o.wide) c.frame.widthIn = o.wide; if (o.long && o.drive === 'tank4') for (const g of c.drive.groups) for (const w of g.wheels) { w.x = Math.sign(w.x) * (o.long / 2 - 1.6); w.y = Math.sign(w.y) * ((o.wide ?? 13.4) / 2 - 1.3); } if (o.lift === false) c.lift.type = 'none'; c.mechs = mechs; return c;
}
const mech = (type: MechType, id: number, o: Partial<Mechanism>) => newMech(type, id, o);
export interface Preset { id: string; name: string; about: string; make(): RobotConfig }
export const PRESETS: Preset[] = [
  { id: 'claw', name: 'Claw on a lift', about: 'The robot you start with: a claw that turns over, on a cascade lift.', make: () => structuredClone(DEFAULT_ROBOT) },
  { id: 'rollers', name: 'Roller intake on a lift', about: 'Drive onto a pin or cup and the wheels pull it in. Lift, line up, push it out.', make: () => robot('Roller intake on a lift', {}, [mech('side', 1, { on: 'lift', motors: [half(7), half(8)], keys: { a: 'L1', b: 'L2', turn: '', spread: '' } })]) },
  { id: 'top', name: 'Intake that comes down from above', about: 'Folds up for the start, swings down over a standing piece and spits it out onto a goal.', make: () => robot('Top-down intake', { long: 11.2 }, [mech('intake', 1, { on: 'lift', out: 1.9, up: 7.4, motors: [half(7)], turn: 'pitch', turnMotor: half(8), turnRatio: 0.4, rest: -90, turned: 90, keys: { a: 'L1', b: 'L2', turn: 'X', spread: '' }, set: { reach: 4 } })]) },
  { id: 'conveyor', name: 'Conveyor, no lift', about: 'Two belts close on a standing piece by air and carry it up and out over a goal.', make: () => robot('Conveyor', { lift: false, drive: 'tank4', long: 10.8, wide: 15 }, [mech('conveyor', 1, { motors: [half(7), half(8)], spreadAdi: 'B', keys: { a: 'L1', b: 'L2', turn: '', spread: 'X' } })]) },
  { id: 'fork', name: 'Rollers that feed a fork', about: 'Rollers on the chassis pull a piece onto a fork, open by air, and the lift takes it up.', make: () => robot('Rollers and fork', { drive: 'tank4', long: 11.6, wide: 14.5 }, [mech('fork', 1, { on: 'lift', out: 1.6 }), mech('side', 2, { up: 2.1, out: 3.9, motors: [half(7), half(8)], spread: true, spreadAdi: 'B', keys: { a: 'L1', b: 'L2', turn: '', spread: 'X' }, set: { rows: 1, stop: 0, open: 2.1 } })]) },
  { id: 'flipper', name: 'Flipper on a lift', about: 'A clamp on a turning shaft puts the colour you want on top.', make: () => robot('Flipper', {}, [mech('flipper', 1, { on: 'lift', adi: 'B', turnMotor: half(8), keys: { a: 'L1', b: '', turn: 'L2', spread: '' } })]) },
  { id: 'wings', name: 'Claw with wings', about: 'The claw robot, with two wings at the sides to sweep pieces along.', make: () => robot('Claw with wings', { claw: true }, [mech('wing', 1, { name: 'Left wing', at: 'left', adi: 'B', set: { long: 4.5 }, keys: { a: 'B', b: '', turn: '', spread: '' } }), mech('wing', 2, { name: 'Right wing', at: 'right', adi: 'C', set: { hinge: -1, long: 4.5 }, keys: { a: 'B', b: '', turn: '', spread: '' } })]) },
];
