// What a robot takes pieces with, whatever that is: a claw, a clamp, rollers, a fork behind rollers or an intake that comes
// down from above. The computer players use it, so they do not have to know which one they drive.
import { clawMotor, hasClaw } from './robot.ts';
import type { MechSim } from './mechsim.ts';
import { val } from './mechs.ts';
import { IN } from './field.ts';
import { setWrist } from './routine.ts';
import type { RobotSim } from './sim.ts';

export type HandKind = 'claw' | 'clamp' | 'rollers' | 'fork' | 'above';
export class Hand {
  readonly kind: HandKind | null; private m: MechSim | null = null; private feed: MechSim | null = null; private shut = false; /** its claw is moved by a motor, which takes a moment and only holds on while it is told to */ private geared = false;
  /** Where it holds a piece with the lift down: ahead of the robot's middle and above the floor, metres. */ readonly x: number; readonly z: number;
  constructor(readonly r: RobotSim) {
    const front = (k: MechSim) => Math.abs(k.side) < 0.1, lifted = r.mechs.filter(k => front(k) && k.m.on === 'lift' && r.cfg.lift.type !== 'none'), clamp = lifted.find(k => k.m.type === 'claw' || k.m.type === 'flipper'), side = lifted.find(k => k.m.type === 'side'), fork = lifted.find(k => k.m.type === 'fork'), feed = r.mechs.find(k => front(k) && k.m.type === 'side' && k !== side), above = lifted.find(k => k.m.type === 'intake' && k.m.turn === 'pitch' && [k.m.rest, k.m.turned].some(a => Math.abs(a - 90) < 15));
    this.kind = hasClaw(r.cfg) ? 'claw' : clamp ? 'clamp' : side ? 'rollers' : fork && feed ? 'fork' : above ? 'above' : null; this.m = this.kind === 'claw' ? null : clamp ?? side ?? (fork && feed ? fork : above) ?? null; this.feed = this.kind === 'fork' ? feed! : null;
    const [gx, gz] = r.kin.grip(0); if (!this.m) { this.x = gx; this.z = gz; const m = r.cfg.claw.motor; this.shut = this.kind === 'claw' && (this.geared = clawMotor(r.cfg)) && Math.sign(m.port) * r.motors.get(Math.abs(m.port))!.target > 0; return; } // a claw motor has been told to hold the preload, but has not turned yet
    const [lx, lz] = r.kin.grip(r.liftQ), q = this.m.mouth(), y = r.yaw, reach = this.kind === 'above' ? val(this.m.m, 'reach') * IN : 0; let ahead = (q.x - r.pos[0]) * Math.cos(y) + (q.y - r.pos[1]) * Math.sin(y), up = q.z - r.pos[2];
    if (reach) { const flat = q.dx * Math.cos(y) + q.dy * Math.sin(y); ahead -= flat * reach; up -= Math.sqrt(Math.max(0, 1 - flat * flat)) * reach * (this.m.deg < 0 ? 1 : -1) + reach; } // folded up at the start, hanging down at work
    this.x = ahead - (lx - gx); this.z = up - (lz - gz); this.shut = this.m.loaded().length > 0;
  }
  /** Farthest it sticks out in front, metres from the robot's middle. */ get reach() { return this.kind === 'above' ? this.x + 0.05 : this.x + 0.045; }
  /** Seconds longer than other claws that a ratchet claw takes to open or close. */ get lag() { return this.kind === 'claw' && this.r.cfg.claw.drive === 'ratchet' ? 0.1 : 0; }
  /** Takes a cup together with the pin in it. */ get cups() { return this.kind !== null; }
  /** Where it holds things at some height of the lift, ahead and up. */
  at(q: number): [number, number] { const a = this.r.kin.grip(q), b = this.r.kin.grip(0); return [this.x + a[0] - b[0], this.z + a[1] - b[1]]; }
  /** It has closed on something, or on nothing. */ get closed() { return this.kind === 'claw' ? this.r.clawClosed || this.shut : this.kind === 'clamp' ? this.m!.gripping : this.shut; }
  /** Something is in it. Only rollers know: a claw has to be told. */ get full() { return this.kind === 'rollers' || this.kind === 'above' || this.kind === 'fork' ? this.m!.loaded().length > 0 : false; }
  /** Opens, or starts to pull in. */
  ready() { this.shut = false; if (this.kind === 'claw') { this.r.setClaw(false); setWrist(this.r, Math.round(this.r.wristDeg / 180) * 180); } else if (this.kind === 'clamp') { this.m!.set(false); } else if (this.kind === 'fork') { this.feed!.spread(false); this.feed!.run(100); } else this.m?.run(100); }
  /** Closes on what is there. */
  take() { this.shut = this.kind !== 'claw' || this.geared; if (this.kind === 'claw') this.r.setClaw(true); else if (this.kind === 'clamp') this.m!.set(true); else if (this.kind === 'fork') this.feed!.run(0); else this.m?.run(0); }
  /** Lets go: opens, or pushes out. */
  drop() { this.shut = false; if (this.kind === 'claw') this.r.setClaw(false); else if (this.kind === 'clamp') this.m!.set(false); else if (this.kind !== 'fork') this.m?.run(-val(this.m.m, 'push')); }
  /** Opens the rollers in front of a fork, so that it can rise. */ clear(open: boolean) { if (this.kind === 'fork') { this.feed!.run(0); this.feed!.spread(open); } }
  /** Wheels stand still again. */ rest() { if (this.kind === 'rollers' || this.kind === 'above') this.m!.run(0); }
  /** Call all the time: an intake that folds has to be unfolded. */ tick() { if (this.geared && this.shut) this.r.setClaw(true); if (this.kind === 'above' && this.shut) this.m!.run(25); /* keeps pulling, or a pin slips out below when the lift jerks */ if (this.kind === 'above') this.m!.turnTo(Math.abs(this.m!.m.rest - 90) < 15 ? this.m!.m.rest : this.m!.m.turned); else if (this.kind === 'rollers' && this.m!.m.turn === 'pitch') this.m!.turnTo(this.m!.m.rest); /* or it sinks under its own weight */ }
}
const hands = new WeakMap<RobotSim, Hand>();
export const handOf = (r: RobotSim): Hand => { let h = hands.get(r); if (!h) hands.set(r, (h = new Hand(r))); return h; };
