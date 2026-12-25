import load from '@mujoco/mujoco';
import { describe, expect, it } from 'vitest';
import { Refused, parse, plain } from '../server/play/check.ts';
import { Lobby, WAIT, type Field, type FieldEvents, type Host, type Player } from '../server/play/lobby.ts';
import { IN, LOADERS } from '../src/core/field.ts';
import { MECHS, newMech } from '../src/core/mechs.ts';
import { DEFAULT_ROBOT, SENSORS, newSensor, type Sensor, type SensorKind } from '../src/core/robot.ts';
import { overlap, type Routine } from '../src/core/routine.ts';
import { BTN, Session } from '../src/core/session.ts';
import { Clock } from '../src/net/client.ts';
import { Packer, ROUTINE, SENSOR, Teller, Unpacker, heed, slim, tooLong, tooManySensors, type FromServer, type Plan, type ToServer } from '../src/net/messages.ts';
import type { Setup, Status } from '../src/worker/protocol.ts';

const robot = DEFAULT_ROBOT;
function hall(fields = 2) {
  let now = 0, n = 0; const got = new Map<Player, FromServer[]>(), opened: { setup: Setup; on: FieldEvents; calls: string[]; ended: boolean }[] = [];
  const host: Host = { now: () => now, fields, random: () => ((n = (n * 1103515245 + 12345) % 2147483648) / 2147483648), links: () => [], send: (p, m) => { got.set(p, [...(got.get(p) ?? []), m]); },
    open: (setup, _seats, on): Field => { const f = { setup, on, calls: [] as string[], ended: false }; opened.push(f); return { sit: (r, p) => f.calls.push(`sit ${r} ${p?.name ?? null}`), input: (r, m) => f.calls.push(`input ${r} ${m.t}`), hand: (r, l) => f.calls.push(`hand ${r} ${l}`), greet: r => f.calls.push(`greet ${r}`), end: () => { f.ended = true; } }; } };
  const l = new Lobby(host), go = (s: number) => { for (let t = 0; t < s - 1e-9; t += 0.2) { now += 0.2; l.tick(); } }, say = (p: Player, m: ToServer) => l.handle(p, m), ready = (...ps: Player[]) => ps.forEach(p => say(p, { t: 'ready', on: true, robot }));
  const notes = (p: Player) => (got.get(p) ?? []).flatMap(m => (m.t === 'note' ? [m.text] : [])), kinds = (p: Player) => (got.get(p) ?? []).map(m => m.t), queue = (p: Player, size: 1 | 2 = 1, fill: 'easy' | null = null) => say(p, { t: 'queue', size, fill, robot });
  const start = (k = opened.length - 1) => opened[k].on.ready({ t: 'ready', nbody: 1, kinds: [], pins: [], cups: [] }); return { l, go, say, ready, notes, kinds, queue, opened, start, got };
}
describe('queue', () => {
  it('pairs people in the order they came and tells the rest their place', () => {
    const { l, go, queue } = hall(), [a, b, c, d] = ['A', 'B', 'C', 'D'].map(n => l.add(n)); queue(a); expect(l.view(a).queue).toMatchObject({ place: 1, waiting: 1 }); queue(b); queue(c); expect(l.view(c).queue!.place).toBe(3);
    go(0.2); expect(a.room).toBe(b.room); expect(a.room).not.toBeNull(); expect(c.room).toBeNull(); expect(l.view(c).queue).toMatchObject({ place: 1, waiting: 1 }); expect(new Set(l.view(a).room!.seats.map(s => s.side)).size).toBe(2); queue(d); go(0.2); expect(d.room).toBe(c.room);
  });
  it('makes even teams for 2 v 2', () => { const { l, go, queue } = hall(), ps = ['A', 'B', 'C', 'D'].map(n => l.add(n)); ps.forEach(p => queue(p, 2)); go(0.2); expect(l.view(ps[0]).room!.seats.filter(s => s.name).map(s => s.side).sort()).toEqual(['blue', 'blue', 'red', 'red']); });
  it('fills empty places with the computer only for those who want that', () => {
    const { l, go, queue, ready, opened } = hall(), a = l.add('A'), b = l.add('B'); queue(a, 2, 'easy'); queue(b, 2); go(WAIT.fill + 0.4); expect(a.room).not.toBeNull(); expect(b.room).toBeNull(); expect(b.wait).not.toBeNull(); ready(a); expect(opened[0].setup.robots.filter(r => r.ai === 'easy')).toHaveLength(3); expect(opened[0].setup.robots.filter(r => r.driver === 'human')).toHaveLength(1);
  });
  it('drops who does not press Ready and keeps the place of who did', () => {
    const { l, go, queue, ready, notes } = hall(), [a, b, c] = ['A', 'B', 'C'].map(n => l.add(n)); [a, b, c].forEach(p => queue(p)); go(0.2); ready(b); go(WAIT.ready + 0.4); expect(a.room).toBeNull(); expect(a.wait).toBeNull(); expect(notes(a).join()).toMatch(/did not press Ready/); expect(b.room).toBe(c.room); expect(b.room).not.toBeNull();
  });
  it('waits when every field is taken', () => { const { l, go, queue, ready, opened, start } = hall(1), ps = ['A', 'B', 'C', 'D'].map(n => l.add(n)); ps.forEach(p => queue(p)); go(0.2); ready(...ps); expect(opened).toHaveLength(1); expect(l.view(ps[2]).room!.busy).toBe(true); go(60); expect(ps[2].room).not.toBeNull(); start(); l.handle(ps[0], { t: 'leave' }); l.handle(ps[1], { t: 'leave' }); go(0.4); expect(opened).toHaveLength(2); });
  it('does not leave the others stuck when somebody goes before the match', () => {
    const { l, go, queue, ready, say, notes } = hall(), [a, b, c] = ['A', 'B', 'C'].map(n => l.add(n)); queue(a); queue(b); go(0.2); ready(b); say(a, { t: 'leave' }); expect(b.room).toBeNull(); expect(l.view(b).queue).toMatchObject({ place: 1 }); expect(notes(b).join()).toMatch(/A left.*first in the queue/); queue(c); go(0.2); expect(b.room).toBe(c.room); expect(b.room).not.toBeNull();
  });
  it('asks again when a match that waited for a free field loses somebody', () => {
    const { l, go, queue, ready, start } = hall(1), ps = ['A', 'B', 'C', 'D'].map(n => l.add(n)); ps.forEach(p => queue(p)); go(0.2); ready(...ps); start(); expect(l.view(ps[2]).room!.busy).toBe(true); l.handle(ps[3], { t: 'ready', on: false, robot }); go(0.4); expect(l.view(ps[2]).room).toMatchObject({ busy: false }); expect(l.view(ps[2]).room!.left).toBeGreaterThan(20); go(WAIT.ready + 1); expect(ps[2].room).toBeNull(); expect(l.view(ps[2]).queue).toMatchObject({ place: 1 }); expect(ps[3].wait).toBeNull();
  });
  it('gives equal names a number', () => { const { l } = hall(); expect([l.add('Sam').name, l.add('sam').name, l.add('').name]).toEqual(['Sam', 'sam 2', 'Player']); });
});
describe('rooms', () => {
  it('opens with a code, takes sides and starts when all are ready', () => {
    const { l, say, ready, opened, notes, go } = hall(), a = l.add('A'), b = l.add('B'), c = l.add('C'); say(a, { t: 'create', size: 1, fill: null, robot }); const code = l.view(a).room!.code; expect(code).toMatch(/^[A-Z]{5}$/);
    say(b, { t: 'join', code: code === 'QQQQQ' ? 'WWWWW' : 'QQQQQ', robot }); expect(b.room).toBeNull(); expect(notes(b)).toHaveLength(1); say(b, { t: 'join', code, robot }); say(c, { t: 'join', code, robot }); expect(notes(c).join()).toMatch(/full/); ready(a); expect(opened).toHaveLength(0); go(100); expect(a.room).not.toBeNull(); ready(b); expect(opened).toHaveLength(1);
  });
  it('begins with the computer when the only one who was not ready leaves or stays away', () => {
    for (const how of ['leave', 'lost'] as const) { const { l, say, ready, opened, go } = hall(), a = l.add('A'), b = l.add('B'); say(a, { t: 'create', size: 1, fill: 'easy', robot }); say(b, { t: 'join', code: l.view(a).room!.code, robot }); ready(a); expect(opened).toHaveLength(0); if (how === 'leave') say(b, { t: 'leave' }); else { l.drop(b); go(WAIT.gone + 0.6); } expect(opened, how).toHaveLength(1); expect(opened[0].setup.robots.filter(r => r.ai === 'easy')).toHaveLength(1); }
  });
  it('gives the place of somebody long gone to a friend before the match can begin', () => {
    const { l, say, ready, opened, go } = hall(), a = l.add('A'), b = l.add('B'), c = l.add('C'); say(a, { t: 'create', size: 1, fill: 'easy', robot }); const code = l.view(a).room!.code; say(b, { t: 'join', code, robot }); ready(a); l.drop(b); go(WAIT.free + 0.4); say(c, { t: 'join', code, robot });
    expect(c.room).toBe(a.room); expect(opened).toHaveLength(0); ready(c); expect(opened).toHaveLength(1); expect(opened[0].setup.robots.every(r => r.driver === 'human' && !r.ai)).toBe(true);
  });
  it('stops people who guess codes', () => { const { l, say, notes } = hall(), a = l.add('A'), b = l.add('B'); say(a, { t: 'create', size: 1, fill: null, robot }); const code = l.view(a).room!.code; for (let i = 0; i < 9; i++) say(b, { t: 'join', code: 'ZZZZZ', robot }); say(b, { t: 'join', code, robot }); expect(b.room).toBeNull(); expect(notes(b).at(-1)).toMatch(/Wait a minute/); });
  it('does not let a queue match be joined or changed by code', () => { const { l, go, queue, say } = hall(), [a, b, c] = ['A', 'B', 'C'].map(n => l.add(n)); queue(a); queue(b); go(0.2); say(c, { t: 'join', code: a.room!.code, robot }); expect(c.room).toBeNull(); expect(l.view(a).room!.code).toBe(''); say(a, { t: 'fill', fill: 'easy' }); expect(a.room!.fill).toBeNull(); });
  it('keeps a joiner out of a full queue room instead of seating them in a room that is gone', () => {
    const { l, go, queue, say, notes } = hall(), [a, b] = ['A', 'B'].map(n => l.add(n)); queue(a); queue(b); go(0.2);
    const code = a.room!.code; // the code of the queue room, which the view hides
    l.drop(a); go(WAIT.free + 0.4); // A is away long enough for somebody else to take the seat
    const c = l.add('C'); say(c, { t: 'join', code, robot });
    expect(c.room).toBeNull(); expect(notes(c).at(-1)).toMatch(/no room/);
    expect(l.rooms.size).toBe(1); expect(a.room).toBe(b.room); expect(a.room).not.toBeNull(); // the room went on; nobody sits in a ghost
    expect(c.wait).toBeNull();
  });
  it('seats a joiner in a full room without beginning the match under them', () => {
    const { l, say, ready, opened, go } = hall(), a = l.add('A'), b = l.add('B');
    say(a, { t: 'create', size: 1, fill: 'easy', robot }); const code = l.view(a).room!.code;
    say(b, { t: 'join', code, robot });
    ready(a); l.drop(b); go(WAIT.free + 0.4); // B is away long enough to be taken over, and A is ready
    const c = l.add('C'); say(c, { t: 'join', code, robot });
    expect(c.room).toBe(a.room); expect(l.rooms.get(code) === a.room).toBe(true); // a live room, not a ghost
    expect(l.players.has(b)).toBe(false);
    expect(opened).toHaveLength(0); expect(c.room!.phase).toBe('wait'); // the match waits for the joiner
    ready(c); expect(opened).toHaveLength(1); // and begins once everybody readies
    expect(opened[0].setup.robots.filter(r => r.driver === 'human')).toHaveLength(2);
  });
});
describe('host and computers', () => {
  const pair = (size: 1 | 2 = 2) => { const x = hall(), a = x.l.add('A'), b = x.l.add('B'); x.say(a, { t: 'create', size, fill: null, robot }); const code = x.l.view(a).room!.code; x.say(b, { t: 'join', code, robot }); return { ...x, a, b, code, free: x.l.view(a).room!.seats.map((s, i) => ({ s, i })).filter(q => !q.s.name).map(q => q.i) }; };
  it('lets only the host set the match, and says who does', () => {
    const { l, say, notes, a, b, free } = pair();
    say(b, { t: 'size', size: 1 }); say(b, { t: 'fill', fill: 'easy' }); say(b, { t: 'auton', on: true }); say(b, { t: 'bot', seat: free[0], level: 'hard' });
    expect(l.view(b).room!.size).toBe(2); expect(l.view(b).room!.fill).toBeNull(); expect(l.view(b).room!.auton).toBe(false); expect(l.view(b).room!.seats.every(s => s.bot === null)).toBe(true);
    expect(notes(b)).toHaveLength(4); expect(notes(b)[0]).toMatch(/^Only A can set the match\.$/);
    say(a, { t: 'size', size: 1 }); expect(l.view(a).room!.size).toBe(1);
  });
  it('puts computers on empty seats and starts the match with them', () => {
    const { l, say, ready, opened, a, b, free } = pair();
    expect(free).toHaveLength(2);
    say(a, { t: 'bot', seat: free[0], level: 'hard' });
    expect(l.view(a).room!.seats[free[0]]).toMatchObject({ bot: 'hard', ai: 'hard', ready: true });
    ready(a); ready(b); expect(opened).toHaveLength(0); // one seat still waits for a person
    say(a, { t: 'bot', seat: free[1], level: 'easy' });
    expect(opened).toHaveLength(1); // every seat has a driver now
    const r = opened[0].setup.robots;
    expect(r.filter(q => q.ai === 'hard')).toHaveLength(1); expect(r.filter(q => q.ai === 'easy')).toHaveLength(1); expect(r.filter(q => q.driver === 'human')).toHaveLength(2);
  });
  it('takes a computer away again, and lets a person take its seat', () => {
    const { l, say, a, free, code } = pair();
    say(a, { t: 'bot', seat: free[0], level: 'hard' });
    expect(l.view(a).room!.seats[free[0]]).toMatchObject({ bot: 'hard', ready: true });
    const c = l.add('C'); say(c, { t: 'join', code, robot });
    expect(l.view(a).room!.seats[free[0]]).toMatchObject({ name: 'C', bot: null });
    say(a, { t: 'bot', seat: free[1], level: 'easy' });
    say(a, { t: 'bot', seat: free[1], level: null });
    expect(l.view(a).room!.seats[free[1]]).toMatchObject({ bot: null, ready: false });
  });
  it('hands the room on when the host goes', () => {
    for (const how of ['leave', 'lost'] as const) {
      const { l, go, say, notes, a, b } = pair();
      if (how === 'leave') say(a, { t: 'leave' }); else { l.drop(a); go(WAIT.gone + 0.6); }
      expect(b.room).not.toBeNull();
      expect(l.view(b).room!.seats.some(s => s.you && s.host)).toBe(true);
      expect(notes(b).join()).toMatch(/is the host now/);
      say(b, { t: 'size', size: 1 }); expect(l.view(b).room!.size).toBe(1);
    }
  });
  it('keeps computers out of queue matches', () => {
    const { l, go, say, queue } = hall(), a = l.add('A'), b = l.add('B'); queue(a); queue(b); go(0.2);
    say(a, { t: 'bot', seat: 0, level: 'hard' });
    expect(l.view(a).room!.seats.every(s => s.bot === null)).toBe(true);
  });
});
describe('match', () => {
  const playing = () => { const x = hall(), a = x.l.add('A'), b = x.l.add('B'); x.queue(a); x.queue(b); x.go(0.2); x.ready(a, b); x.start(); return { ...x, a, b, f: x.opened[0], ia: a.room!.seats.findIndex(s => s.player === a) }; };
  it('gives each person their own robot', () => { const { a, b, got, say, f, ia } = playing(), you = (p: Player) => (got.get(p)!.find(m => m.t === 'match') as { setup: Setup }).setup.you; expect([you(a), you(b)].sort()).toEqual([0, 1]); say(a, { t: 'sleeve', loader: 0, up: true }); expect(f.calls).toContain(`input ${ia} sleeve`); });
  it('lets the computer drive for somebody who is gone, and gives the robot back', () => {
    const { l, a, f, ia, go, kinds } = playing(); l.drop(a); expect(f.calls).toContain(`hand ${ia} medium`); go(60); expect(a.room).not.toBeNull(); expect(l.view(a).room!.seats[ia].ai).toBe('medium'); l.back(a); expect(f.calls.slice(-2)).toEqual([`hand ${ia} null`, `greet ${ia}`]); expect(kinds(a).filter(k => k === 'match')).toHaveLength(2); expect(l.view(a).room!.seats[ia].ai).toBeNull();
  });
  it('ends a match that nobody plays any more', () => { const { l, a, b, f, go } = playing(); l.drop(a); l.drop(b); go(WAIT.empty - 1); expect(f.ended).toBe(false); go(2); expect(f.ended).toBe(true); go(WAIT.gone); expect(l.players.size).toBe(0); expect(l.rooms.size).toBe(0); });
  it('offers a rematch or the queue afterwards', () => { const { l, a, b, f, ready, opened, queue, go } = playing(); f.on.done(); expect(l.view(a).room!.phase).toBe('over'); ready(a, b); expect(opened).toHaveLength(2); expect(f.ended).toBe(true); opened[1].on.done(); queue(a); go(0.2); expect(a.room).toBeNull(); expect(a.wait).not.toBeNull(); expect(b.room).not.toBeNull(); });
  it('lets go of the thread soon after the end, and says when there cannot be a rematch', () => { const { l, a, b, f, go, say, opened, ready } = playing(); f.on.done(); go(WAIT.after - 1); expect(f.ended).toBe(false); go(1.4); expect(f.ended).toBe(true); expect(l.view(a).room!.phase).toBe('over'); say(b, { t: 'leave' }); ready(a); expect(opened).toHaveLength(1); expect(l.view(a).room!.phase).toBe('over'); });
  it('asks the players of a queue match again when the simulation fails', () => { const { l, a, b, f, go, ready } = playing(); f.on.failed('test'); expect(l.view(a).room!.left).toBeGreaterThan(20); ready(a); expect(l.view(a).room!.left).toBeGreaterThan(20); go(WAIT.ready + 1); expect(a.wait).not.toBeNull(); expect(b.wait).toBeNull(); });
  it('sends everybody back when the simulation fails', () => { const { a, l, f, notes } = playing(); f.on.failed('test'); expect(l.view(a).room!.phase).toBe('wait'); expect(notes(a).at(-1)).toMatch(/stopped/); });
});
describe('autonomous', () => {
  const rt = (x = -60, y = -6, heading = 90): Routine => ({ name: 'mine', start: { x, y, heading }, steps: [{ t: 'move', x: -40, y: -20, heading: 90 }] }), run = (r = rt()): Plan => ({ by: 'routine', routine: r });
  const room = (size: 1 | 2, n: number, fill: 'easy' | null = null) => { const x = hall(), ps = Array.from({ length: n }, (_, i) => x.l.add('ABCD'[i])); x.say(ps[0], { t: 'create', size, fill, auton: true, robot }); const code = x.l.view(ps[0]).room!.code; for (const p of ps.slice(1)) x.say(p, { t: 'join', code, robot }); const go = (p: Player, plan?: Plan) => x.say(p, { t: 'ready', on: true, robot, plan }), at = (p: Player) => p.room!.seats.findIndex(s => s.player === p); return { ...x, ps, ready2: go, at }; };
  it('happens in a queue match only when everybody in it wants it', () => {
    for (const [one, two] of [[true, true], [true, false], [false, false]]) { const { l, go, say, ready, opened } = hall(), a = l.add('A'), b = l.add('B'); say(a, { t: 'queue', size: 1, fill: null, auton: one, robot }); say(b, { t: 'queue', size: 1, fill: null, auton: two, robot }); go(0.2); expect(l.view(a).room!.auton).toBe(one && two); say(a, { t: 'auton', on: true }); expect(l.view(a).room!.auton).toBe(one && two); ready(a, b); expect(opened[0].setup.skipAuton).toBe(!(one && two)); expect(opened[0].setup.robots.map(r => r.autonAi)).toEqual(one && two ? ['medium', 'medium'] : [null, null]); }
  });
  it('can be switched in a private room, and then everybody confirms again', () => { const { l, ps: [a, b], say, ready2, opened, notes } = room(1, 2); ready2(a); say(a, { t: 'auton', on: false }); expect(l.view(a).room).toMatchObject({ auton: false }); expect(l.view(a).room!.seats.some(s => s.ready)).toBe(false); expect(notes(b).at(-1)).toMatch(/turned autonomous off/); ready2(a, run()); ready2(b); expect(opened[0].setup).toMatchObject({ skipAuton: true }); expect(opened[0].setup.robots.every(r => !r.routine && !r.autonAi)).toBe(true); });
  it('runs each routine on its own side and shows it to nobody else', () => {
    const { ps: [a, b], ready2, opened, start, got, at } = room(1, 2); ready2(a, run(rt(-60, -20))); ready2(b, run(rt(-50, -40, 0))); const r = opened[0].setup.robots, red = at(a) === 0 ? r[0] : r[1], blue = red === r[0] ? r[1] : r[0]; expect(red.alliance).toBe('red'); expect(red.start).toEqual({ x: -60, y: -20, heading: 90 }); expect(blue.start).toEqual({ x: 50, y: 40, heading: 180 }); expect(blue.routine!.steps[0]).toMatchObject({ x: 40, y: 20, heading: 270 });
    start(); const seen = (p: Player) => (got.get(p)!.find(m => m.t === 'match') as { setup: Setup }).setup.robots.map(q => !!q.routine); expect(seen(a)[at(a)]).toBe(true); expect(seen(a)[at(b)]).toBe(false); expect(seen(b)[at(a)]).toBe(false);
  });
  it('lets the computer drive at the level of the match, or stand still', () => { const { ps: [a, b], ready2, opened, at } = room(2, 2, 'easy'); ready2(a); ready2(b, { by: 'still' }); const r = opened[0].setup.robots; expect(r[at(a)].autonAi).toBe('easy'); expect(r[at(b)].autonAi).toBeNull(); expect(r.filter(q => q.ai === 'easy')).toHaveLength(2); });
  it('keeps partners out of each other', () => {
    const { ps, ready2, opened, notes, at } = room(2, 4), mates = ps.filter(p => at(p) < 2), rest = ps.filter(p => at(p) >= 2); ready2(mates[0], run()); ready2(mates[1], run(rt(-58, -14))); expect(notes(mates[1]).at(-1)).toMatch(/starts where/); expect(mates[1].room!.seats[at(mates[1])].ready).toBe(false); ready2(mates[1]); rest.forEach(p => ready2(p)); const r = opened[0].setup.robots; expect(r[at(mates[0])].start).toMatchObject({ x: -60, y: -6 }); expect(r[at(mates[1])].start).toMatchObject({ x: -6, y: -60 });
  });
  it('checks the usual places against the poses the robots really take', () => {
    const { ps, ready2, opened, at } = room(2, 4); // A and C sit red, B and D blue
    ready2(ps[0], run(rt(-30, -30))); ready2(ps[1], run(rt(-6, -60))); ready2(ps[2]); ready2(ps[3]);
    const r = opened[0].setup.robots;
    expect(r[at(ps[0])].start).toEqual({ x: -30, y: -30, heading: 90 }); // a red routine keeps its start
    expect(r[at(ps[1])].start).toEqual({ x: 6, y: 60, heading: 270 }); // a blue routine's start is turned, as begin() seats it
    expect(r[at(ps[2])].start).toMatchObject({ x: -60, y: -6 }); // the other red took the first usual place, free of the routine
    expect(r[at(ps[3])].start).toMatchObject({ x: 60, y: 6 }); // the other blue took the turned one
    for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) expect(overlap(r[i].start, r[i].config, r[j].start, r[j].config), `${i}/${j}`).toBe(false); // nobody stands on anybody, red or blue
  });
  it('refuses a start on the other side, in the wall or in a goal', () => { const { ps: [a], ready2, notes } = room(1, 1); for (const [q, why] of [[rt(60, 6), /Autonomous Line/], [rt(-70, -6), /wall/], [rt(-47.09, -23.55), /goal/]] as const) { ready2(a, run(q)); expect(notes(a).at(-1)).toMatch(why); expect(a.room!.seats.some(s => s.ready)).toBe(false); } });
});
describe('messages', () => {
  it('rebuilds routines from checked numbers', () => {
    const go = (steps: unknown[], start: unknown = { x: -60, y: -6, heading: 90 }) => (parse(JSON.stringify({ t: 'ready', on: true, robot, plan: { by: 'routine', routine: { name: 'x', start, steps, evil: 1 } } })) as { plan: { routine: Routine } }).plan.routine, path = (n: number) => ({ t: 'path', mode: 'profile', points: Array(n).fill({ x: 1, y: 2, z: 3 }), x: 0, y: 0 });
    const all = [{ t: 'move', x: 1, y: 2, heading: 3, speed: 0.4, through: true, wait: false, timeout: 2, dir: 'back' }, { t: 'turn', heading: -90 }, { t: 'path', mode: 'drift', points: [{ x: 1, y: 2 }], x: 5, y: 6, accel: 90, look: 9, slip: 30 }, { t: 'until', inches: 9 }, { t: 'lift', height: 5, wait: false }, { t: 'claw', closed: true }, { t: 'wrist', deg: 90 }, { t: 'roller', power: -50 }, { t: 'mech', id: 1, act: 'run', v: 100 }, { t: 'wait', ms: 200 }]; expect(go(all).steps).toEqual(all); expect(go([])).not.toHaveProperty('evil'); expect((go([path(1)]).steps[0] as { points: object[] }).points[0]).toEqual({ x: 1, y: 2 });
    for (const s of [{ t: 'code' }, { t: 'move', x: 1e9, y: 0 }, { t: 'move', x: null, y: 0 }, { t: 'move', x: 1, y: 0, speed: 0 }, { t: 'move', x: 1, y: 0, timeout: 1e9 }, { t: 'path', mode: 'x', points: [], x: 0, y: 0 }, { ...path(1), accel: 0 }, path(ROUTINE.points + 1), { t: 'wait', ms: -1 }, 5]) expect(() => go([s]), JSON.stringify(s).slice(0, 60)).toThrow(Refused); expect(() => go(Array(ROUTINE.steps + 1).fill({ t: 'claw', closed: true }))).toThrow(Refused); expect(() => go(Array(ROUTINE.steps).fill(path(ROUTINE.points)))).toThrow(Refused); expect(() => go([], { x: 'a', y: 0, heading: 0 })).toThrow(Refused);
    const long: Routine = { name: 'n', start: { x: 0, y: 0, heading: 0 }, steps: [{ t: 'claw', closed: true, off: true, note: 'x'.repeat(99999) }, { t: 'claw', closed: false, note: 'y'.repeat(99999) }] }; expect(slim(long).steps).toEqual([{ t: 'claw', closed: false }]); expect(tooLong(long)).toBe(true); expect(tooLong(slim(long))).toBe(false);
    expect(parse(JSON.stringify({ t: 'ready', on: true, robot }))).toMatchObject({ plan: { by: 'computer' } }); expect(() => parse(JSON.stringify({ t: 'ready', on: true, robot, plan: { by: 'code' } }))).toThrow(Refused);
  });
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const bad = (m: unknown) => expect(() => parse(typeof m === 'string' ? m : JSON.stringify(m)), JSON.stringify(m).slice(0, 80)).toThrow(Refused), withRobot = (f: (r: any) => void) => { const r = structuredClone(robot); f(r); return { t: 'queue', size: 1, fill: null, robot: r }; };
  it('takes what the page sends', () => { expect(parse(JSON.stringify({ t: 'queue', size: 2, fill: 'hard', robot }))).toMatchObject({ size: 2, fill: 'hard' }); expect(parse('{"t":"pad","pad":{"axes":[0,127,-127,0],"buttons":3,"face":90}}')).toEqual({ t: 'pad', pad: { axes: [0, 127, -127, 0], buttons: 3, face: 90 } }); expect(parse(JSON.stringify({ t: 'bot', seat: 3, level: 'hard' }))).toEqual({ t: 'bot', seat: 3, level: 'hard' }); expect(parse(JSON.stringify({ t: 'bot', seat: 0, level: null }))).toEqual({ t: 'bot', seat: 0, level: null }); });
  it('takes the robot’s own front as the driving direction, and no other word', () => { const face = (f: unknown) => (parse(JSON.stringify({ t: 'pad', pad: { axes: [0, 127, 0, 0], buttons: 0, face: f } })) as { pad: { face: unknown } }).pad.face; expect(face('robot')).toBe('robot'); for (const f of ['field', '', {}, ['robot'], true, null]) expect(face(f)).toBeNull(); expect(() => face(1e4)).toThrow(); });
  it('refuses everything else', () => {
    for (const m of ['', '[]', 'null', '{', '1', { t: 'new' }, { t: 'pause', on: true }, { t: 'speed', v: 4 }, { t: 'queue', size: 3, robot }, { t: 'queue', size: 1, fill: 'god', robot }, { t: 'queue', size: 1 }, { t: 'pad', pad: { axes: [1, 2, 3], buttons: 0 } }, { t: 'pad', pad: { axes: [1e9, 0, 0, 0], buttons: 0 } }, { t: 'pad', pad: { axes: ['1', 0, 0, 0], buttons: 0 } }, { t: 'load', loader: 99, item: 'pin', color: 'any' }, { t: 'load', loader: 0, item: 'bomb', color: 'any' }, { t: 'bot', seat: 4, level: 'hard' }, { t: 'bot', seat: -1, level: null }, { t: 'bot', seat: 1.5, level: 'hard' }, { t: 'bot', seat: 0, level: 'god' }, { t: 'bot', level: 'hard' }]) bad(m);
  });
  it('refuses robots that are not fair or would break the simulation', () => { for (const f of [(r: any) => { r.drive.mu = 9; }, (r: any) => { r.massKg = 0.001; }, (r: any) => { r.drive.efficiency = 5; }, (r: any) => { r.massKg = null; }, (r: any) => { r.drive.groups = Array(500).fill(r.drive.groups[0]); }, (r: any) => { delete r.drive; }, (r: any) => { r.drive.groups[0].motors = Array(8).fill(r.drive.groups[0].motors[0]); }, (r: any) => { r.v = 99; }]) bad(withRobot(f)); });
  it('keeps intakes and other mechanisms, inside their limits', () => {
    const add = (m: object) => parse(JSON.stringify(withRobot(r => { r.mechs = [m]; r.claw.on = false; r.wrist.on = false; }))) as { robot: typeof robot }, type = Object.keys(MECHS)[0] as keyof typeof MECHS, m = newMech(type, 1); bad(withRobot(r => { r.mechs = Array(9).fill(m); })); bad(withRobot(r => { r.mechs = [m, m]; })); bad(withRobot(r => { r.mechs = [{ type: '__proto__' }]; }));
    const k = add({ ...m, motors: [{ port: 15, cartridge: 200 }], evil: 1, ratio: 1e9 }).robot; expect(k.claw.on).toBe(false); expect(k.mechs).toHaveLength(1); expect(k.mechs![0].type).toBe(type); expect(k.mechs![0].ratio).toBeLessThanOrEqual(5); expect(k.mechs![0]).not.toHaveProperty('evil');
  });
  it('drops unknown fields and CAD', () => { const m = parse(JSON.stringify(withRobot(r => { r.evil = 1; r.cad = [{ id: 'x' }]; }))) as { robot: object }; expect(m.robot).not.toHaveProperty('evil'); expect(m.robot).toMatchObject({ cad: [], sensors: robot.sensors }); });
  it('keeps sensors as they are placed, and nothing else about them', () => {
    const all = (Object.keys(SENSORS) as SensorKind[]).filter(k => k !== 'imu').map((k, i): Sensor => ({ ...newSensor(k, SENSORS[k].wire === 'smart' ? i + 1 : 20, 'A', 'B') })), go = (l: unknown[]) => (parse(JSON.stringify(withRobot(r => { r.sensors = l; }))) as { robot: typeof robot }).robot.sensors;
    for (const s of all) { const free = { ...s, ...(SENSORS[s.kind].wire === 'smart' ? { port: 21 } : { port: 0, adi: 'C', ...(s.adi2 ? { adi2: 'D' } : {}) }) }; expect(go([{ ...free, evil: 'x'.repeat(50) }]), s.kind).toEqual([JSON.parse(JSON.stringify(free))]); }
    const d = newSensor('distance', 12, '', ''), no = (x: object) => bad(withRobot(r => { r.sensors = [{ ...d, ...x }]; })); no({ kind: 'radar' }); no({ kind: '__proto__' }); no({ port: 0 }); no({ port: 1.5 }); no({ port: 22 }); no({ port: robot.lift.motors[0].port }); no({ x: 60 }); no({ z: 1e9 }); no({ yaw: null }); no({ pitch: 'up' }); no({ on: 'field' }); no({ kind: 'line', port: 0, adi: 'I' }); no({ kind: 'line', port: 0, adi: 'A' }); no({ kind: 'encoder', port: 0, adi: 'C', adi2: 'F' }); no({ kind: 'rotation', reads: 'x' }); no({ kind: 'rotation', reads: 'wheel', dia: 0 });
    bad(withRobot(r => { r.sensors = 'x'; })); bad(withRobot(r => { r.sensors = Array(SENSOR.all + 1).fill(d); })); const cams = (n: number) => [11, 12, 13].slice(0, n).map(p => newSensor('vision', p, '', '')); expect(go(cams(SENSOR.cameras))).toHaveLength(SENSOR.cameras); bad(withRobot(r => { r.sensors = cams(SENSOR.cameras + 1); })); expect(tooManySensors({ ...robot, sensors: cams(3) })).toMatch(/2 cameras/);
  });
  it('keeps names short and on one line', () => { expect(plain('  a\n\u202Eb\u0000  c'.padEnd(99, 'x'), 20)).toMatch(/^\S.{0,19}$/); expect(plain({}, 20)).toBe(''); expect(plain('<b>hi</b>', 20)).toBe('<b>hi</b>'); });
});
describe('status', () => {
  const bot = (x: number) => ({ x, y: 1.23456, heading: 10.26, speed: 0, lift: 0, wrist: 0, claw: true, tipped: false, volts: 12.61, charge: 1, slip: 3.3, motors: [{ port: 1, rpm: 100.4, amps: 1.26, temp: 25.4 }], odom: [1, 2], step: 3, ran: 4, sensors: ['turned 5°'], beams: [] }), st = (x: number, clock = 9) => ({ phase: 'driver', clock, red: 1, final: null, robots: [bot(x), bot(5)] }) as unknown as Status;
  it('is told once in full and then only what changed', () => {
    const t = new Teller(), a = t.tell(st(1), 0)!; expect(a.full).toBe(true); let s = heed(null, a)!; expect(s.robots[0]).toMatchObject({ x: 1, y: 1.23, heading: 10.3, sensors: ['turned 5°'], motors: [{ port: 1, rpm: 100, amps: 1.3, temp: 25 }] }); expect(t.tell(st(1), 0)).toBeNull();
    const b = t.tell(st(2), 0)!; expect(b).toEqual({ t: 'status', full: false, status: {}, robots: [{ x: 2 }, {}] }); s = heed(s, b)!; expect(s.robots.map(r => r.x)).toEqual([2, 5]); expect(s.robots[0].y).toBe(1.23); const c = t.tell(st(2, 8), 0)!; expect(c).toEqual({ t: 'status', full: false, status: { clock: 8 } }); expect(heed(s, c)).toMatchObject({ clock: 8, robots: s.robots }); expect(heed(null, c)).toBeNull(); t.clear(); expect(t.tell(st(2, 8), 0)!.full).toBe(true);
  });
  it('tells nobody about the motors, sensors or routine of another robot', () => { const r = new Teller().tell(st(1), 0)!.robots![1]; expect(r).toMatchObject({ x: 5, motors: [], sensors: [], odom: null, step: -2, ran: null }); });
});
describe('frames', () => {
  const pose = (n: number) => Float32Array.from({ length: 5 * 7 + 3 }, (_, i) => (i < 35 ? (i % 7 < 3 ? Math.sin(i + n * (i < 14 ? 1 : 0)) * 1.8 : Math.cos(i) * 0.9) : 1000.5 + n)), at = (n: number) => ({ time: n / 50, clock: n / 50 + 0.003, wall: 1.7e12 + n * 20, speed: 1 });
  it('come back as they were, whole or as changes', () => { const p = new Packer(), u = new Unpacker(); for (let n = 0; n < 30; n++) { const src = pose(n), f = p.pack(src, 5, at(n), false), got = u.unpack((f.whole ?? f.step!).slice().buffer as ArrayBuffer)!; expect(got.wall).toBe(at(n).wall); src.forEach((x, i) => expect(Math.abs(got.buf[i] - x)).toBeLessThan(4e-4)); if (n) expect(f.step!.length).toBeLessThan(80); } });
  it('need a whole one to begin with', () => { const p = new Packer(), u = new Unpacker(); p.pack(pose(0), 5, at(0), false); const f = p.pack(pose(1), 5, at(1), true); expect(u.unpack(f.step!.slice().buffer as ArrayBuffer)).toBeNull(); expect(u.unpack(f.whole!.slice().buffer as ArrayBuffer)).not.toBeNull(); });
  it('arrive on an even clock whatever the distance and the clock difference', () => {
    let r = 7; const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647, c = new Clock(); const off: number[] = []; for (let n = 0; n < 1500; n++) { const wall = 5e11 + n * 20, now = 1.7e12 + n * 20 + 50 + rnd() * 30; const l = c.local(wall, now); if (n > 500) off.push(l - (1.7e12 + n * 20 + 50)); }
    expect(Math.max(...off) - Math.min(...off)).toBeLessThan(6); expect(Math.min(...off)).toBeGreaterThan(10); expect(Math.max(...off)).toBeLessThan(35);
  });
});
describe('toggles', () => {
  it('turn for the second person too, with either roller key', async () => {
    const mj = await load(); for (const button of [BTN.LEFT, BTN.RIGHT]) {
      const s = new Session(mj, { kind: 'h2h', seed: 1, skipAuton: true, entries: [{ config: robot, alliance: 'red', x: -60 * IN, y: 0, heading: 90, driver: 'human' }, { config: robot, alliance: 'blue', x: 60 * IN, y: 0, heading: 270, driver: 'human' }] }); s.match.start(); const seen = new Set<string>();
      for (let i = 0; i < 500; i++) { const back = i < 80 ? -60 : -20; s.pads[1] = { axes: [0, back, 0, 0], buttons: i >= 100 && i < 112 ? button : 0 }; s.tick(); seen.add(s.sim.toggleColor('E')); }
      expect([...seen].filter(c => c !== 'Y')).toHaveLength(1); expect(s.sim.toggleColor('W')).toBe('Y'); s.dispose();
    }
  });
});
describe('help for the driver', () => {
  it('claw and loaders work by themselves for two people at the same time', async () => {
    const mj = await load(), own = (['red', 'blue'] as const).map(a => LOADERS.findIndex(l => l.alliance === a)), s = new Session(mj, { kind: 'h2h', seed: 1, skipAuton: true, entries: own.map((i, k) => ({ config: robot, alliance: LOADERS[i].alliance, x: LOADERS[i].x + (k ? -36 : 36) * IN, y: LOADERS[i].y, heading: k ? 90 : 270, driver: 'human' })) });
    s.match.start(); const bots = s.sim.robots, run = (n: number, speed: (k: number) => number, buttons = 0) => { for (let t = 0; t < n; t++) { bots.forEach((_, k) => { s.pads[k] = { axes: [0, speed(k), 0, 0], buttons: t === 2 ? buttons : 0, face: k ? 90 : 270 }; }); s.tick(); } }, open = (i: number) => s.sim.data.qpos[s.sim.sleeves[i].q] > 0.15;
    bots.forEach((r, k) => { const p = s.board.held(r).pin; if (p !== null) s.sim.place(s.sim.pins[p], [0, k * 0.2, 3]); }); run(20, () => 0, BTN.L1); own.forEach(i => s.match.load(i, 'both', 'any', false, false)); run(100, () => 0); expect(own.map(open)).toEqual([false, false]);
    run(260, k => (bots[k].clawClosed ? 0 : 50)); expect(own.map(open)).toEqual([true, true]); expect(bots.map(r => r.clawClosed && s.board.held(r).cup !== null)).toEqual([true, true]); run(120, () => -60); run(100, () => 0); expect(own.map(open)).toEqual([false, false]); s.dispose();
  });
  it('a press right after the claw closed by itself does not open it again', async () => {
    const mj = await load(), l = LOADERS[0], s = new Session(mj, { kind: 'h2h', seed: 1, skipAuton: true, entries: [{ config: robot, alliance: 'red', x: l.x + 36 * IN, y: l.y, heading: 270, driver: 'human' }] }), r = s.sim.robots[0]; s.match.start(); let t = 0; const tick = (ly: number, buttons = 0) => { s.pads[0] = { axes: [0, ly, 0, 0], buttons, face: 270 }; s.tick(); };
    const p = s.board.held(r).pin; if (p !== null) s.sim.place(s.sim.pins[p], [0, 0, 3]); tick(0, BTN.L1); s.match.load(0, 'both', 'any', false, false); for (t = 0; t < 100; t++) tick(0); for (t = 0; t < 400 && !r.clawClosed; t++) tick(50); expect(r.clawClosed).toBe(true); for (t = 0; t < 15; t++) tick(0); tick(0, BTN.L1); tick(0); expect(r.clawClosed).toBe(true); for (t = 0; t < 30; t++) tick(0); tick(0, BTN.L1); tick(0); expect(r.clawClosed).toBe(false); s.dispose();
  });
});
