// What a robot card shows: free speed, turn rate and lift time, plus the few words that describe the build.
import { DRIVE_NAMES, LIFT_NAMES, groupFree, hasClaw, holonomic, liftKin, ratioOf, ratedRpm, speedAlong, wheels, type DrivePreset, type LiftType, type RobotConfig } from '../core/robot.ts';
import { MECHS, aligner, mechsOf, type Mechanism } from '../core/mechs.ts';
import '../games/index.ts'; // registers the mechanisms the games bring along, so their tags have names

export interface RobotStats { /** ft/s forward */ speed: number; /** degrees per second turning on the spot */ turn: number; /** seconds from the lowest to the highest position, null without a lift that moves */ lift: number | null }

const safe = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0);

function turnRate(c: RobotConfig): number {
  let best = Infinity;
  for (const k of wheels(c)) {
    const g = c.drive.groups[k.group];
    if (!g.motors.length) continue; // unpowered wheels turn freely and limit nothing
    const lever = Math.abs(k.x * k.uy - k.y * k.ux); // how far the wheel rolls from the turning centre
    if (lever <= 1e-6) continue;
    const v = Math.abs(groupFree(g)) * k.r * k.gain / lever;
    if (v < best) best = v;
  }
  return Number.isFinite(best) ? (best * 180) / Math.PI : 0;
}

export function robotStats(c: RobotConfig): RobotStats {
  const k = liftKin(c), l = c.lift;
  let lift: number | null = null;
  if (l.type !== 'none' && l.motors.length && k.max > 0 && k.perRad > 0 && l.ratio > 0) {
    let qSpeed = Infinity; // lift coordinate per second, limited by the slowest motor on the shaft
    for (const d of l.motors) {
      const perRad = k.perRad * (ratioOf(l, d) / l.ratio); // the simulator's mech() scales each motor's gearing this way
      const v = perRad > 0 ? ratedRpm(d) * 1.1 * (Math.PI / 30) * perRad : 0;
      if (v < qSpeed) qSpeed = v;
    }
    if (qSpeed > 0 && Number.isFinite(qSpeed)) {
      const t = k.max / qSpeed;
      if (Number.isFinite(t) && t >= 0) lift = t;
    }
  }
  return { speed: safe(speedAlong(c, 1, 0) / 12), turn: safe(turnRate(c)), lift };
}

const DRIVE_TAG: Record<DrivePreset, string> = { x: DRIVE_NAMES.x, mecanum: DRIVE_NAMES.mecanum, tank4: 'Tank', tank6: 'Tank', tank8: 'Tank', h: DRIVE_NAMES.h, kiwi: 'Kiwi', x6: DRIVE_NAMES.x, custom: DRIVE_NAMES.custom };
const LIFT_TAG: Record<LiftType, string> = { none: LIFT_NAMES.none, elevator: 'Elevator', cascade: 'Cascade', arm: 'Arm', fourbar: LIFT_NAMES.fourbar, sixbar: LIFT_NAMES.sixbar, dr4b: LIFT_NAMES.dr4b };

function driveTag(c: RobotConfig): string {
  if (c.drive.preset !== 'custom') return DRIVE_TAG[c.drive.preset] ?? DRIVE_NAMES[c.drive.preset];
  const ws = wheels(c);
  if (holonomic(c)) return ws.some(w => w.type === 'mecanum') ? DRIVE_NAMES.mecanum : 'Holonomic';
  return ws.length > 0 && ws.every(w => w.angle === 0) ? 'Tank' : DRIVE_NAMES.custom;
}

function mechTag(m: Mechanism): string | null {
  if (m.type === 'highstakes:climb') return `Level ${m.set.level ?? 3} climb`; if (m.type === 'highstakes:doinker') return 'Doinker';
  const spec = MECHS[m.type] as { name: string; holds: boolean; aligner?: string } | undefined;
  if (aligner(m.type)) return m.type === 'guide' || spec?.aligner === 'loader' ? 'Loader aligner' : 'Goal aligner';
  if (!spec || !(spec.holds || m.type === 'toggle' || m.type === 'bar')) return null;
  switch (m.type) {
    case 'side': case 'intake': return 'Roller intake';
    case 'conveyor': return MECHS.conveyor.name;
    case 'fork': return MECHS.fork.name;
    case 'claw': return MECHS.claw.name;
    case 'flipper': return MECHS.flipper.name;
    case 'toggle': return MECHS.toggle.name;
    case 'bar': return 'Toggle bar';
  }
  if (/conveyor/i.test(spec.name)) return 'Conveyor';
  if (/hooks|ring intake/i.test(spec.name)) return 'Ring intake';
  return spec.name.split(/ and |,/)[0].trim().slice(0, 24);
}

export function robotTags(c: RobotConfig): string[] {
  const lift = LIFT_TAG[c.lift.type] ?? LIFT_NAMES[c.lift.type] ?? 'Lift', out = [driveTag(c), lift];
  const add = (t: string | null | undefined) => { if (t && out.length < 4 && !out.includes(t)) out.push(t); };
  if (hasClaw(c)) add(c.claw.drive === 'ratchet' ? 'Ratchet claw' : MECHS.claw.name);
  if (c.roller.on) add(MECHS.toggle.name);
  for (const m of mechsOf(c)) add(mechTag(m));
  return out;
}

export function statScale(all: RobotStats[]) {
  let maxSpeed = 0, maxTurn = 0, minLift = Infinity;
  for (const s of all) {
    if (Number.isFinite(s.speed) && s.speed > maxSpeed) maxSpeed = s.speed;
    if (Number.isFinite(s.turn) && s.turn > maxTurn) maxTurn = s.turn;
    if (s.lift !== null && Number.isFinite(s.lift) && s.lift >= 0 && s.lift < minLift) minLift = s.lift;
  }
  const bar = (v: number) => Math.max(0.08, Math.min(1, Number.isFinite(v) ? v : 0));
  return (s: RobotStats) => ({
    speed: maxSpeed > 0 ? bar((Number.isFinite(s.speed) ? s.speed : 0) / maxSpeed) : 0.08,
    turn: maxTurn > 0 ? bar((Number.isFinite(s.turn) ? s.turn : 0) / maxTurn) : 0.08,
    lift: s.lift === null || !Number.isFinite(s.lift) || s.lift < 0 ? 0 : s.lift === 0 ? 1 : minLift === Infinity ? 1 : bar(minLift / s.lift),
  });
}
