// A small bench for mechanisms: one robot, one piece, an empty floor and a goal ahead.
import type { MainModule } from '@mujoco/mujoco';
import { Sim } from '../src/core/sim.ts';
import { MechDriver } from '../src/core/mechsim.ts';
import { IN, GOALS } from '../src/core/field.ts';
import { driveRobot, setLift } from '../src/core/routine.ts';
import type { RobotConfig } from '../src/core/robot.ts';
export const BIT: Record<string, number> = { L1: 1, L2: 2, R1: 4, R2: 8, UP: 16, DOWN: 32, LEFT: 64, RIGHT: 128, X: 256, B: 512, Y: 1024, A: 2048 };
export class Rig {
  s: Sim; drivers: MechDriver[]; lift = 0; buttons = 0; private prev = 0; private heading: number; private line: number; t = 0; amps = 0;
  constructor(mj: MainModule, readonly c: RobotConfig, readonly goal = GOALS[1], away = 0.95) {
    this.s = new Sim(mj, { kind: 'skills-driver', robots: [{ config: c, alliance: 'red', x: goal.x + away, y: goal.y, heading: 270 }] }); this.heading = 270; this.line = goal.y;
    [...this.s.pins, ...this.s.cups].forEach((o, i) => this.s.place(o, [2.4 + 0.12 * (i % 6), -1.4 + 0.12 * Math.floor(i / 6), 0.0825]));
    this.drivers = this.r.mechs.map(m => new MechDriver(m)); this.go(0.2);
  }
  get r() { return this.s.robots[0]; }
  m(k = 0) { return this.r.mechs[k]; }
  put(what: 'pin' | 'cup', x: number, z = 0.0825, axis: [number, number, number] = [0, 0, 1], y = 0) { const o = what === 'pin' ? this.s.pins[0] : this.s.cups[0]; this.s.place(o, [x, this.line + y, z], axis); return o; }
  at(what: 'pin' | 'cup') { return this.s.state(what === 'pin' ? this.s.pins[0] : this.s.cups[0]); }
  /** Drives along the line for some seconds, in/s forward, until `stop`. */
  go(sec: number, speed = 0, stop: () => boolean = () => false) {
    for (let i = 0; i < sec * 100; i++) {
      if (stop()) return true; const r = this.r, e = ((r.heading - this.heading + 540) % 360) - 180, off = (r.pos[1] - this.line) / IN; driveRobot(r, speed, r.holonomic ? -off * 4 : 0, Math.max(-90, Math.min(90, -e * 6 + (r.holonomic ? 0 : -Math.sign(speed) * off * 6)))); setLift(r, this.lift);
      const press = this.buttons & ~this.prev; this.prev = this.buttons; for (const d of this.drivers) d.tick(this.buttons, press); this.s.tick(); this.t += 0.01;
    } return stop();
  }
  press(key: string, sec = 0.05) { this.buttons = BIT[key]; this.go(sec); this.buttons = 0; this.go(0.01); }
  /** Distance from mechanism k's hold point to the goal, along the drive, metres. */
  ahead(k = 0) { return this.m(k).mouth().x - this.goal.x; }
  /** Drives until the hold point, `more` metres off, is over the goal. */
  align(k = 0, more = 0, sec = 4) { for (let i = 0; i < sec * 100; i++) { const d = (this.ahead(k) - more) / IN; if (Math.abs(d) < 0.08 && this.r.speed < 0.02) return true; this.go(0.01, Math.max(-16, Math.min(16, d * 5))); } return false; }
  /** The piece stands on the goal: how far off its middle, and how upright. */
  scored(what: 'pin' | 'cup') { const a = this.at(what); return { off: Math.hypot(a.p[0] - this.goal.x, a.p[1] - this.goal.y), z: a.p[2] - this.goal.h, up: Math.abs(a.axis[2]) }; }
  end() { this.s.dispose(); }
}
