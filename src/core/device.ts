// Text protocol between the simulator and a running PROS program.
import type { Session } from './session.ts';
import type { RobotSim } from './sim.ts';
import type { MotorMode } from './motor.ts';
import { SENSORS } from './robot.ts';
export interface CodeOutput { logs: string[]; screen?: string[]; controller?: string[]; ready: boolean }
const MODES: MotorMode[] = ['coast', 'brake', 'hold', 'voltage', 'velocity', 'position'];
const n = (v: number) => (Math.abs(v) < 1e-6 ? '0' : v.toFixed(4));
export function encodeSensors(s: Session, i: number, ms: number): string {
  const r = s.sim.robots[i], ph = s.match.phase, mode = ph === 'auton' || (ph === 'driver' && s.o.practice === 'auton') ? 1 : ph === 'driver' ? 2 : 0, pad = s.pads[i];
  const o = [`S ${ms} ${mode} ${pad.axes.map(a => Math.round(a)).join(' ')} ${pad.buttons} ${n(r.battery.volts * 1000)} ${n(r.battery.charge * 100)}`];
  for (const [port, m] of r.motors) { const tick = (2 * Math.PI) / (180000 / m.ratedRpm); // encoder resolution
    o.push(`M ${port} ${m.ratedRpm} ${n((Math.round(m.pos / tick) * tick * 180) / Math.PI)} ${n(m.rpm)} ${n(m.current * 1000)} ${n(m.torque)} ${n(m.temp)} ${n(m.volts * 1000)}`); }
  r.rig.prime();
  for (const { s: q, r: g } of r.rig.list) {
    const v = g.v.map(n).join(' '), i3 = SENSORS[q.kind].wire !== 'smart'; if (!g.v.length) continue;
    if (i3) o.push(`A ${q.port || 22} ${'ABCDEFGH'.indexOf(q.adi ?? 'A') + 1} ${v}`);
    else if (g.blobs) { o.push(`V ${q.port} ${q.kind === 'aivision' ? 1 : 0} ${g.blobs.length}`); for (const b of g.blobs) o.push(`B ${b.kind} ${b.id} ${b.rgb.join(' ')} ${n(b.x)} ${n(b.y)} ${n(b.w)} ${n(b.h)}${b.tag ? ' ' + b.tag.map(n).join(' ') : ''}`); }
    else o.push(`${{ imu: 'I', rotation: 'R', distance: 'D', optical: 'O', gps: 'G' }[q.kind as 'imu']} ${q.port} ${v}`);
  }
  return o.join('\n') + '\nE\n';
}
export function applyCommands(s: Session, r: RobotSim, text: string): CodeOutput {
  const out: CodeOutput = { logs: [], ready: false }, on = s.match.phase === 'auton' || s.match.phase === 'driver';
  for (const l of text.split('\n')) {
    const a = l.split(' ');
    if (a[0] === 'm') { const m = r.motors.get(+a[1]); if (m) { m.command(on ? MODES[+a[2]] : 'coast', +a[3], a[2] === '5' ? +a[4] : undefined); m.currentLimit = Math.min(2.5, +a[5] / 1000); } }
    else if (a[0] === 'a') { if (a[1] === '22') r.adi['ABCDEFGH'[+a[2] - 1]] = +a[3] !== 0; }
    else if (a[0] === 't') (out.screen ??= [])[+a[1]] = a.slice(2).join(' ');
    else if (a[0] === 'c') (out.controller ??= [])[+a[1]] = a.slice(2).join(' ');
    else if (a[0] === 'l') out.logs.push(a.slice(1).join(' '));
    else if (a[0] === 'i') out.ready = a[1] === '1';
  }
  return out;
}
