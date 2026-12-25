import { afterAll, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import load from '@mujoco/mujoco';
import { build } from '../server/build.ts';
import { Program } from '../server/program.ts';
import { Session } from '../src/core/session.ts';
import { applyCommands, encodeSensors } from '../src/core/device.ts';
import { exportCode } from '../src/core/routine.ts';
import { PRESETS } from '../src/core/presets.ts';
import { sample } from '../src/ui/store.ts';
import { DEFAULT_ROBOT, newSensor, type Sensor, type SensorKind } from '../src/core/robot.ts';

// PROS headers belong to the user's project, so these run only where one exists. Set PROS_PROJECT to use another.
const HOLO = process.env.PROS_PROJECT ?? path.join(homedir(), 'Desktop/Projects/HoloLib/HoloLib');
const temps: string[] = []; afterAll(() => temps.forEach(d => rmSync(d, { recursive: true, force: true })));
function project(code: string) {
  const d = mkdtempSync(path.join(tmpdir(), 'pros-')); temps.push(d); mkdirSync(path.join(d, 'src'));
  symlinkSync(path.join(HOLO, 'include'), path.join(d, 'include')); writeFileSync(path.join(d, 'project.pros'), '{}'); writeFileSync(path.join(d, 'src/main.cpp'), code); return d;
}
async function run(bin: string, seconds: number, kind: 'h2h' | 'skills-auton' = 'skills-auton', each?: (s: Session) => void, at = { x: -0.9 / 0.0254, y: -0.9 / 0.0254, heading: 0 }, config = DEFAULT_ROBOT) {
  const s = new Session(await load(), { kind, entries: [{ config, alliance: 'red', x: at.x * 0.0254, y: at.y * 0.0254, heading: at.heading, driver: 'none', code: true }], seed: 3 });
  const logs: string[] = [], p = new Program(bin, o => logs.push(...o.trim().split('\n'))); let screen: string[] = [], ms = 0, ready = false;
  const tick = async () => { const o = applyCommands(s, s.sim.robots[0], await p.exchange(encodeSensors(s, 0, ms))); ms += 10; logs.push(...o.logs); if (o.screen) screen = o.screen; ready = o.ready; s.tick(); };
  for (let i = 0; i < 500 && !ready && !p.exited; i++) await tick();
  s.match.start(); for (let i = 0; i < seconds * 100 && !p.exited; i++) { await tick(); each?.(s); }
  const r = { pos: [...s.sim.robots[0].pos], heading: s.sim.robots[0].heading, logs, screen, exited: p.exited, ready, motors: s.sim.robots[0].motors }; p.kill(); s.dispose(); return r;
}
describe.skipIf(!existsSync(path.join(HOLO, 'include/api.h')))('real PROS code', () => {
  it('builds HoloLib unmodified, and its first move goes where the code says', async () => {
    expect((await build(HOLO)).errors).toEqual([]);
    // Its example routine queues the moves, then turns avoidance on with an obstacle at (0, 0), where the robot stands.
    // Which way that pushes the robot depends on sensor noise, so the drive check leaves avoidance off.
    const d = mkdtempSync(path.join(tmpdir(), 'pros-')); temps.push(d); for (const f of ['include', 'src', 'project.pros', 'common.mk']) cpSync(path.join(HOLO, f), path.join(d, f), { recursive: true });
    const f = path.join(d, 'src/main.cpp'), src = readFileSync(f, 'utf8'), cut = src.replace('AvoidanceMode::On)', 'AvoidanceMode::Off)'); expect(cut).not.toBe(src); writeFileSync(f, cut);
    const b = await build(d); expect(b.errors).toEqual([]);
    let near = 1e9; const x0 = -0.9, y0 = -0.9;
    const r = await run(b.bin!, 8, 'skills-auton', s => { const p = s.sim.robots[0].pos; near = Math.min(near, Math.hypot((p[0] - x0) / 0.0254 - 24, (p[1] - y0) / 0.0254 - 24)); });
    console.log('closest to (24,24):', near.toFixed(2), 'in', r.pos, r.heading, r.screen, r.logs.slice(0, 10));
    expect(r.exited).toBeNull(); expect(near).toBeLessThan(2.5);
  }, 90000);
  it('exports a routine that builds in HoloLib, follows the path and scores the preload', async () => {
    const d = mkdtempSync(path.join(tmpdir(), 'pros-')), rt = structuredClone(sample.find(r => r.name === 'Three-piece stack')!); temps.push(d);
    for (const f of ['include', 'src', 'project.pros', 'common.mk']) cpSync(path.join(HOLO, f), path.join(d, f), { recursive: true });
    // Full speed slips the wheels, and HoloLib then drifts about an inch on motor encoders alone.
    for (const s of rt.steps) if (s.t === 'move') s.speed = Math.min(s.speed ?? 1, 0.45);
    const f = path.join(d, 'src/main.cpp'), m = readFileSync(f, 'utf8'), i = m.indexOf('void autonomous()'), j = m.indexOf('\n}', i) + 2;
    writeFileSync(f, m.slice(0, i) + exportCode(rt, DEFAULT_ROBOT) + '\nvoid autonomous() { Three_piece_stack(); }\n' + m.slice(j));
    const b = await build(d); expect(b.errors).toEqual([]); let pins = 0;
    const r = await run(b.bin!, 14, 'skills-auton', s => { if (s.sim.steps % 1000 === 0) pins = s.match.score().goals[1].pins.length; }, rt.start);
    expect(pins).toBeGreaterThanOrEqual(1); expect(Math.hypot(r.pos[0] / 0.0254 + 47.09, r.pos[1] / 0.0254 + 6)).toBeLessThan(2); expect(r.exited).toBeNull();
  }, 90000);
  it('reports a loop without a delay instead of freezing', async () => {
    const b = await build(project('#include "main.h"\nvolatile int x;\nvoid initialize(){}\nvoid disabled(){}\nvoid competition_initialize(){}\nvoid opcontrol(){}\nvoid autonomous(){ while(true) x = x + 1; }\n')); expect(b.errors).toEqual([]);
    const r = await run(b.bin!, 1); expect(r.logs.join('\n')).toContain('without calling pros::delay'); expect(r.exited).not.toBeNull();
  }, 60000);
  it('points at the file and line of a compile error', async () => {
    const b = await build(project('#include "main.h"\nvoid initialize(){\n  int a = missing_thing;\n}\n')); expect(b.ok).toBe(false); expect(b.errors[0]).toMatchObject({ file: 'src/main.cpp', line: 3 });
  }, 60000);
  it('runs tasks, mutexes, notifications, pistons and motor moves on virtual time', async () => {
    const b = await build(project(`#include "main.h"
pros::Mutex m; int n = 0; pros::Motor wrist(8, pros::MotorGears::green); pros::adi::DigitalOut claw('A');
void initialize(){ pros::lcd::initialize(); static pros::Task t([]{ while(true){ m.take(); n++; m.give(); pros::delay(20);} }); }
void disabled(){} void competition_initialize(){} void opcontrol(){}
void autonomous(){ int s=pros::millis(), a=n; pros::task_t me=pros::c::task_get_current(); pros::Task k([me]{ pros::delay(300); pros::c::task_notify(me); });
 pros::Task::notify_take(true, TIMEOUT_MAX); int dt=pros::millis()-s; wrist.tare_position(); wrist.move_absolute(180, 100); claw.set_value(true); pros::delay(1200);
 pros::lcd::print(0, "%d %d", dt, n-a); pros::lcd::print(1, "%.0f", wrist.get_position()); while(true) pros::delay(20); }
`)); expect(b.errors).toEqual([]);
    const r = await run(b.bin!, 2.5); expect(r.screen[0]).toMatch(/^300 7[4-6]$/); expect(Math.abs(+r.screen[1] - 180)).toBeLessThan(4);
  }, 60000);
  it('drives an intake through its own motor ports, and pushes the preload out', async () => {
    const b = await build(project(`#include "main.h"
pros::MotorGroup rollers({7, 8});
void initialize(){} void disabled(){} void competition_initialize(){} void opcontrol(){}
void autonomous(){ pros::delay(500); printf("before\\n"); rollers.move_voltage(-12000); pros::delay(900); rollers.move_voltage(12000); pros::delay(500); rollers.brake(); while(true) pros::delay(20); }
`)); expect(b.errors).toEqual([]);
    const had: number[] = [], rpm: number[] = [], r = await run(b.bin!, 2.2, 'h2h', s => { const m = s.sim.robots[0].mechs[0]; had.push(m.loaded().length); rpm.push(m.rpm); }, { x: -50, y: 0, heading: 90 }, PRESETS.find(p => p.id === 'rollers')!.make());
    expect(r.logs.filter(l => /not on the|not simulated|plugged/.test(l))).toEqual([]); expect(had[40]).toBe(1); expect(Math.min(...rpm.slice(50, 140))).toBeLessThan(-60); expect(had[139]).toBe(0); expect(Math.max(...rpm.slice(140, 195))).toBeGreaterThan(60); expect(Math.abs(rpm.at(-1)!)).toBeLessThan(15);
  }, 90000);
  it('reads every kind of sensor through the PROS classes', async () => {
    const c = structuredClone(DEFAULT_ROBOT), add = (k: SensorKind, port: number, a = '', b = '', o: Partial<Sensor> = {}) => c.sensors.push({ ...newSensor(k, port, a, b), ...o });
    add('rotation', 11); add('distance', 12); add('optical', 13); add('gps', 14); add('vision', 15); add('aivision', 16); add('encoder', 0, 'C', 'D'); add('pot', 0, 'E', '', { reads: 'lift' }); add('switch', 0, 'F', '', { reads: 'bottom' }); add('line', 0, 'G'); add('gyro', 0, 'H'); add('ultrasonic', 17, 'A', 'B'); add('accel', 17, 'C', '', { reads: 'z' });
    const b = await build(project(`#include "main.h"
#include "pros/ai_vision.hpp"
pros::Rotation rot(11); pros::Distance dist(12); pros::Optical opt(13); pros::Gps gps(14, 0, 0.14); pros::Vision vis(15); pros::AIVision ai(16);
pros::adi::Encoder enc('C', 'D'); pros::adi::Potentiometer pot('E'); pros::adi::DigitalIn sw('F'); pros::adi::AnalogIn line('G'); pros::adi::Gyro gy('H'); pros::adi::Ultrasonic us(pros::adi::ext_adi_port_tuple_t{17, 'A', 'B'}); pros::adi::AnalogIn acc(pros::adi::ext_adi_port_pair_t{17, 'C'});
void initialize(){ auto red = pros::Vision::signature_from_utility(1, 7935, 9111, 8523, -1077, -319, -698, 3.0, 0); vis.set_signature(1, &red); auto yel = pros::Vision::signature_from_utility(2, 1500, 2500, 2000, -5500, -4500, -5000, 3.0, 0); vis.set_signature(2, &yel); ai.set_color({1, 0, 134, 207, 20, 0.5}); opt.set_led_pwm(100); }
void disabled(){} void competition_initialize(){} void opcontrol(){}
void autonomous(){ pros::delay(300); auto p = gps.get_position(); int tags=0, objs=0, blue=0; for (auto& o : ai.get_all_objects()) { tags += pros::AIVision::is_type(o, pros::AivisionDetectType::tag); objs += pros::AIVision::is_type(o, pros::AivisionDetectType::object); blue += pros::AIVision::is_type(o, pros::AivisionDetectType::color); }
 auto code = vis.create_color_code(1, 2); auto pin = vis.get_by_code(0, code);
 printf("S %d %d %.0f %d %.3f %.3f %.1f %d %d %d %d %d\\n", (int)rot.get_position(), (int)dist.get(), opt.get_hue(), (int)opt.get_proximity(), p.x, p.y, gps.get_heading(), (int)vis.get_object_count(), objs, tags, blue, (int)pin.signature == code);
 printf("A %d %d %d %d %.1f %d %d %d\\n", (int)enc.get_value(), (int)pot.get_value(), (int)sw.get_value(), (int)line.get_value(), gy.get_value(), (int)us.get_value(), (int)acc.get_value(), (int)sw.get_new_press());
 while(true) pros::delay(20); }
`)); expect(b.errors).toEqual([]);
    const r = await run(b.bin!, 1, 'h2h', undefined, { x: -50, y: 0, heading: 90 }, c); const S = r.logs.find(l => l.startsWith('S '))!.split(' ').slice(1).map(Number), A = r.logs.find(l => l.startsWith('A '))!.split(' ').slice(1).map(Number); console.log(S.join(' '), '|', A.join(' '), r.logs);
    expect(r.logs.filter(l => /not on the|not simulated|plugged/.test(l))).toEqual([]); expect(S[1]).toBeGreaterThan(300); expect(S[1]).toBeLessThan(900); expect(Math.abs(S[2] - 49)).toBeLessThan(8); expect(S[3]).toBeGreaterThan(100); expect(Math.hypot(S[4] / 0.0254 + 50, S[5] / 0.0254)).toBeLessThan(2); expect(Math.abs(S[6] - 270)).toBeLessThan(3);
    expect(S[7]).toBeGreaterThan(2); expect(S[8]).toBeGreaterThan(2); expect(S[9]).toBeGreaterThan(0); expect(S[11]).toBe(1); expect(Math.abs(A[0])).toBeLessThan(5); expect(A[2]).toBe(1); expect(A[3]).toBeGreaterThan(1000); expect(A[5]).toBeGreaterThan(1000); expect(A[6]).toBeGreaterThan(2300); expect(A[7]).toBe(1);
  }, 90000);
});
