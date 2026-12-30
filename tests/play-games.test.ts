// Matches between people in every game: rooms, queues, the real match thread, and showing somebody out.
import { READY } from './author.ts';
import load from '@mujoco/mujoco';
import { describe, expect, it } from 'vitest';
import { parse } from '../server/play/check.ts';
import { runField, type FromField, type ToField } from '../server/play/field-run.ts';
import { Lobby, type Field, type FieldEvents, type Player } from '../server/play/lobby.ts';
import { DEFAULT_ROBOT, type RobotConfig } from '../src/core/robot.ts';
import { setupProblem } from '../src/ui/store.ts';
import { GAMES, gameOf } from '../src/games/index.ts';
import type { GameId } from '../src/games/game.ts';
import { heard } from '../src/net/hear.ts';
import type { FromServer, ToServer } from '../src/net/messages.ts';
import type { Setup } from '../src/worker/protocol.ts';

const own = (g: GameId): RobotConfig => (g === 'override' ? DEFAULT_ROBOT : gameOf(g).robots[0]), IDS = GAMES.map(g => g.id);
function hall() {
  let now = 0, n = 1; const got = new Map<Player, FromServer[]>(), opened: { setup: Setup; on: FieldEvents; calls: string[]; ended: boolean }[] = [];
  const l = new Lobby({ now: () => now, fields: 9, random: () => ((n = (n * 1103515245 + 12345) % 2147483648) / 2147483648), links: () => [], send: (p, m) => { got.set(p, [...(got.get(p) ?? []), m]); },
    open: (setup, _s, on): Field => { const f = { setup, on, calls: [] as string[], ended: false }; opened.push(f); return { sit: (r, p) => f.calls.push(`sit ${r} ${p?.name ?? null}`), input: (r, m) => f.calls.push(`input ${r} ${m.t}`), hand: (r, v) => f.calls.push(`hand ${r} ${v}`), greet: () => {}, end: () => { f.ended = true; } }; } });
  /** Through the same check as everything that arrives. */ const say = (p: Player, m: ToServer) => l.handle(p, parse(JSON.stringify(m)));
  return { l, say, opened, go: (s: number) => { for (let t = 0; t < s; t += 0.2) { now += 0.2; l.tick(); } }, last: (p: Player) => got.get(p)?.at(-1), notes: (p: Player) => (got.get(p) ?? []).flatMap(m => (m.t === 'note' ? [m.text] : [])), ready: (p: Player, robot: RobotConfig) => say(p, { t: 'ready', on: true, robot }) };
}
/** Runs the real match thread for a while and returns what it told. */
async function play(setup: Setup, frames: number, tell: (hear: (m: ToField) => void, seen: FromField[]) => void) {
  const seen: FromField[] = [], stop = new Error('enough'); let hear: (m: ToField) => void = () => {}, k = 0;
  try { await runField(await load(), setup, { post: m => { seen.push(m); if (m.t === 'ready') { hear({ t: 'start' }); tell(hear, seen); } if (m.t === 'frame' && ++k >= frames) throw stop; }, hear: f => { hear = f; } }); } catch (e) { if (e !== stop) throw e; } return seen;
}
describe.each(IDS)('%s between people', id => {
  it.each([1, 2] as const)('a room of %i a side starts its own game, in places that are free', async size => {
    const { l, say, ready, opened } = hall(), a = l.add('A'), b = l.add('B'); say(a, { t: 'create', game: id, size, fill: 'medium', auton: false, robot: own(id) }); say(b, { t: 'join', code: a.room!.code, robot: own(id) }); expect(l.view(b).room).toMatchObject({ game: id }); ready(a, own(id)); ready(b, own(id));
    const { setup } = opened[0]; expect(setup.game).toBe(id === 'override' ? undefined : id); expect(setup.robots).toHaveLength(size * 2); expect(setupProblem(setup)).toBeNull();
    const seen = await play(setup, 60, hear => { hear({ t: 'input', robot: 0, m: { t: 'bring', q: { at: 0 } } }); hear({ t: 'input', robot: 0, m: { t: 'sleeve', loader: 0, up: true } }); hear({ t: 'input', robot: 0, m: { t: 'pad', pad: { axes: [0, 100, 0, 0], buttons: 0 } } }); });
    const m = seen[0]; if (m.t !== 'ready') throw new Error('no field'); expect(m.m.game ?? 'override').toBe(id);
    // A friend's page believes it, and still knows the pieces.
    const told = heard(JSON.stringify({ t: 'match', setup: { ...setup, you: 1 }, ready: m.m, startsIn: 3 }), 0); if (told.t !== 'match') throw new Error('no match'); expect(told.setup.game).toBe(setup.game); expect(told.ready).toEqual(m.m); expect(told.setup.robots.map(r => r.config)).toEqual(setup.robots.map(r => r.config));
    const status = seen.find(q => q.t === 'text' && q.status && q.robot > 0); if (status?.t !== 'text') throw new Error('no status'); expect(heard(status.text, size * 2)).toMatchObject({ t: 'status', full: true });
  }, 60000);
  it('takes every robot and routine of the game', () => { for (const r of gameOf(id).robots) expect(parse(JSON.stringify({ t: 'create', size: 1, fill: null, game: id, robot: { ...r, cad: [], hideBuiltin: false } }))).toMatchObject({ robot: { name: r.name, mechs: r.mechs } }); for (const r of READY[id]) expect(parse(JSON.stringify({ t: 'ready', on: true, robot: own(id), plan: { by: 'routine', routine: r } }))).toMatchObject({ plan: { routine: { steps: { length: r.steps.length } } } }); });
});
describe('games in the lobby', () => {
  it('never puts people of different games together', () => { const { l, say, go } = hall(), p = IDS.flatMap(g => [0, 1].map(k => { const q = l.add(`${g}${k}`); return { q, g }; })); for (const k of [0, 1]) for (const { q, g } of p.filter((_, i) => i % 2 === k)) { say(q, { t: 'queue', size: 1, fill: null, game: g, robot: own(g) }); if (!k) { go(0.4); expect(q.room).toBeNull(); expect(l.view(q).queue).toMatchObject({ game: g, place: 1, waiting: 1 }); } } go(0.4); for (const { q, g } of p) { expect(q.room!.game).toBe(g); expect(q.room!.seats.every(s => s.player!.name.startsWith(g))).toBe(true); } });
  it('lets a guest with a robot of another game in with a standard one', () => { const { l, say, ready, opened } = hall(), a = l.add('A'), b = l.add('B'); say(a, { t: 'create', game: 'pushback', size: 1, fill: null, robot: own('pushback') }); say(b, { t: 'join', code: a.room!.code, robot: DEFAULT_ROBOT }); expect(b.robot).toBe(own('pushback')); ready(a, own('pushback')); ready(b, own('highstakes')); expect(opened[0].setup.robots.map(r => r.config.game)).toEqual(['pushback', 'pushback']); });
  it('changes the game when the host says so, and nobody else', () => { const { l, say, ready, notes, opened } = hall(), a = l.add('A'), b = l.add('B'); say(a, { t: 'create', size: 1, fill: null, robot: DEFAULT_ROBOT }); expect(a.room!.game).toBe('override'); say(b, { t: 'join', code: a.room!.code, robot: DEFAULT_ROBOT }); ready(b, DEFAULT_ROBOT); say(b, { t: 'game', game: 'pushback' }); expect(a.room!.game).toBe('override'); say(a, { t: 'game', game: 'highstakes' }); expect(notes(b).at(-1)).toBe('A changed the game to High Stakes.'); expect(l.view(b).room!.seats.every(s => !s.ready)).toBe(true); ready(a, own('highstakes')); ready(b, own('highstakes')); expect(opened[0].setup.game).toBe('highstakes'); });
  it('refuses a routine of another game', () => { const { l, say, notes } = hall(), a = l.add('A'); say(a, { t: 'create', game: 'pushback', size: 1, fill: 'easy', auton: true, robot: own('pushback') }); say(a, { t: 'ready', on: true, robot: own('pushback'), plan: { by: 'routine', routine: { name: 'x', start: { x: -60, y: -6, heading: 90 }, steps: [] } } }); expect(notes(a).at(-1)).toBe('Your routine is for another game.'); expect(a.room!.phase).toBe('wait'); });
});
describe('the host', () => {
  it('shows somebody out for good', () => { const { l, say, last, notes } = hall(), [a, b, c] = ['A', 'B', 'C'].map(n => l.add(n)); say(a, { t: 'create', size: 2, fill: null, robot: DEFAULT_ROBOT }); const { code } = a.room!, at = (p: Player) => a.room!.seats.findIndex(s => s.player === p); for (const p of [b, c]) say(p, { t: 'join', code, robot: DEFAULT_ROBOT });
    say(b, { t: 'kick', seat: at(c) }); expect(c.room).not.toBeNull(); say(a, { t: 'kick', seat: at(a) }); expect(a.room).not.toBeNull(); say(a, { t: 'kick', seat: at(b) }); expect(b.room).toBeNull(); expect(last(b)).toEqual({ t: 'out', text: 'The host removed you from the room.' }); expect(notes(c).at(-1)).toBe('B was removed by the host.'); say(b, { t: 'join', code, robot: DEFAULT_ROBOT }); expect(b.room).toBeNull(); expect(last(b)).toMatchObject({ t: 'note', join: true }); });
  it('also during a match, and the computer takes the robot', () => { const { l, say, ready, opened } = hall(), a = l.add('A'), b = l.add('B'); say(a, { t: 'create', size: 1, fill: null, robot: DEFAULT_ROBOT }); say(b, { t: 'join', code: a.room!.code, robot: DEFAULT_ROBOT }); ready(a, DEFAULT_ROBOT); ready(b, DEFAULT_ROBOT); expect(a.room!.phase).toBe('play'); const i = a.room!.seats.findIndex(s => s.player === b); say(a, { t: 'kick', seat: i }); expect(b.room).toBeNull(); expect(opened[0].calls).toContain(`hand ${i} medium`); expect(a.room!.phase).toBe('play'); });
  it('decides whether others see the room in their list', () => { const { l, say, notes } = hall(), a = l.add('A'), b = l.add('B'); say(a, { t: 'create', game: 'pushback', size: 1, fill: null, robot: own('pushback') }); expect(l.view(b).rooms).toEqual([{ code: a.room!.code, game: 'pushback', name: 'A', rating: null, size: 1, people: 1, free: 1 }]); expect(l.view(a).rooms).toEqual([]); say(a, { t: 'list', on: false }); expect(l.view(b).rooms).toEqual([]); const { code } = a.room!; say(a, { t: 'leave' }); say(b, { t: 'join', code, robot: DEFAULT_ROBOT }); expect(notes(b).at(-1)).toMatch(/no room/); });
});
