// Who is here, who waits, and who plays with whom. Knows nothing about sockets or physics, so tests can drive it by hand.
import type { Alliance } from '../../src/core/field.ts';
import type { Level } from '../../src/core/ai.ts';
import type { RobotConfig } from '../../src/core/robot.ts';
import { TEAM_BOTS } from '../../src/core/teambots.ts';
import { DEFAULT_OBJECTS } from '../../src/core/model.ts';
import { forAlliance, overlap, startProblem, turned } from '../../src/core/routine.ts';
import { STARTS, cannotStart } from '../../src/core/start.ts';
import { GAMES, computerBot, gameOf, tagOf } from '../../src/games/index.ts';
import type { GameId } from '../../src/games/game.ts';
import { STAND_IN, type FromServer, type LobbyView, type OpenRoom, type Plan, type Size, type ToServer } from '../../src/net/messages.ts';
import type { Pose, Setup } from '../../src/worker/protocol.ts';

/** Seconds: to press Ready, before computer robots fill a queue, an absent player keeps a place, an empty match goes on, and the countdown. */
export const WAIT = { ready: 25, fill: 10, gone: 15, empty: 30, /** before somebody else may take the robot of an absent player */ free: 3, count: 4, /** a finished match keeps its thread this long, for the last picture */ after: 4 };
export const LIMITS = { rooms: 24, misses: 8 };
type Play = Extract<ToServer, { t: 'pad' | 'load' | 'sleeve' | 'bring' }>;
/** What the player waits for in the queue: the game it wants, the size and the fill it asked for. */
export interface Wait { size: Size; fill: Level | null; auton: boolean; since: number; game: GameId }
export interface Field { /** somebody else takes this robot over, or nobody */ sit(robot: number, player: Player | null): void; input(robot: number, m: Play): void; /** the computer takes over a robot, or gives it back */ hand(robot: number, level: Level | null): void; /** a player (again) needs the whole picture */ greet(robot: number): void; end(): void }
export interface FieldEvents { ready(m: Extract<FromServer, { t: 'match' }>['ready']): void; done(): void; failed(why: string): void }
export interface Host { now(): number; send(p: Player, m: FromServer): void; open(setup: Setup, seats: (Player | null)[], on: FieldEvents): Field; /** matches that may run at the same time */ fields: number; links(p: Player): string[]; random(): number; /** the code of the next room, where it is agreed on outside */ code?(): string }
export interface Player { id: number; name: string; online: boolean; /** when the connection was lost */ lost: number; robot: RobotConfig; /** what the robot does in autonomous */ plan: Plan; room: Room | null; wait: Wait | null; misses: number; missAt: number; shown: string }
interface Seat { side: Alliance; player: Player | null; /** computer level while nobody drives */ ai: Level | null; /** a computer the host put on this seat */ bot: Level | null; ready: boolean }
export interface Room { code: string; private: boolean; /** the game this room is for */ game: GameId; /** who sets the match, or nobody in a queue match */ host: Player | null; size: Size; fill: Level | null; auton: boolean; phase: 'wait' | 'play' | 'over'; /** of the match that is on or was last */ match: string; seats: Seat[]; deadline: number | null; busy: boolean; field: Field | null; setup: Setup | null; scene: Extract<FromServer, { t: 'match' }>['ready'] | null; begins: number; empty: number | null; /** shows itself to the others on this server */ listed: boolean; /** shown out by the host */ barred: Set<Player> }
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ', matchId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
const emptyQueues = () => Object.fromEntries(GAMES.map(g => [g.id, { 1: [], 2: [] }])) as unknown as Record<GameId, Record<Size, Player[]>>;
/** The game a robot says it is for; missing Override. */
const robotGame = (r: RobotConfig) => r.game ?? 'override';
const FIRST = TEAM_BOTS[0].make(), standard = (game: GameId) => (game === 'override' ? FIRST : gameOf(game).robots[0]);
/** A robot for the game the room is for: the standard one when the robot is of another game. */
const forGame = (r: RobotConfig, game: GameId) => (robotGame(r) === game ? r : standard(game));
const startsOf = (game: GameId): Pose[] => (game === 'override' ? STARTS : gameOf(game).starts);

export class Lobby {
  players = new Set<Player>(); rooms = new Map<string, Room>(); queues: Record<GameId, Record<Size, Player[]>> = emptyQueues(); private ids = 0; private dirty = true;
  constructor(readonly host: Host) {}
  // ---------- coming and going ----------
  add(name: string): Player { const p: Player = { id: ++this.ids, name: '', online: true, lost: 0, robot: FIRST, plan: { by: 'computer' }, room: null, wait: null, misses: 0, missAt: 0, shown: '' }; p.name = this.fresh(name, p); this.players.add(p); this.dirty = true; return p; }
  private fresh(name: string, me: Player) { const b = name || 'Player', used = new Set([...this.players].filter(p => p !== me).map(p => p.name.toLowerCase())); let n = b; for (let i = 2; used.has(n.toLowerCase()); i++) n = `${b.slice(0, 17)} ${i}`; return n; }
  /** The connection is gone. The place is kept for a while, and the computer drives meanwhile. */
  drop(p: Player) {
    if (!p.online) return; p.online = false; p.lost = this.host.now(); this.dirty = true; const s = this.seat(p); if (!s || !p.room) return;
    s.ready = false; if (p.room.phase === 'play') { s.ai = p.room.fill ?? STAND_IN; p.room.field?.hand(p.room.seats.indexOf(s), s.ai); }
  }
  back(p: Player) {
    p.online = true; p.shown = ''; this.dirty = true; const r = p.room, s = this.seat(p); if (!r || !s || r.phase !== 'play' || !r.field) return;
    const i = r.seats.indexOf(s); s.ai = null; r.field.hand(i, null); if (r.scene) { this.tell(); /* the room first, then its match */ this.show(r, i); }
  }
  private seat(p: Player) { return p.room?.seats.find(s => s.player === p) ?? null; }
  private note(p: Player | null, text: string, join = false) { if (p?.online) this.host.send(p, { t: 'note', text, ...(join && { join }) }); }
  private leave(p: Player, /** somebody takes the place at once, so a full room must not begin without them */ taken = false, how = 'left') {
    for (const g of GAMES.map(g => g.id)) for (const n of [1, 2] as const) this.queues[g][n] = this.queues[g][n].filter(q => q !== p); p.wait = null; const r = p.room, s = this.seat(p); p.room = null; this.dirty = true; if (!r || !s) return;
    s.player = null; s.ready = false; for (const q of r.seats) this.note(q.player, `${p.name} ${how}.`);
    this.hosted(r, p);
    if (r.phase === 'play') { s.ai = r.fill ?? STAND_IN; const i = r.seats.indexOf(s); r.field?.hand(i, s.ai); r.field?.sit(i, null); } if (r.seats.every(q => !q.player)) this.close(r); else if (r.phase === 'wait' && !r.private && !r.fill && !taken) this.again(r, 'You are first in the queue again.'); else if (r.phase !== 'play' && !taken) this.begin(r); // the others may all be ready
  }
  /** Breaks up a queue match that cannot begin. Everybody in it goes back to the front of the queue. */
  private again(r: Room, why: string, who = r.seats.flatMap(s => (s.player ? [s.player] : []))) {
    this.close(r); const now = this.host.now(); for (const p of who) { p.wait ??= { size: r.size, fill: r.fill, auton: r.auton, since: now, game: r.game }; this.note(p, why); } this.queues[r.game][r.size] = [...who, ...this.queues[r.game][r.size]];
  }
  private close(r: Room) { r.field?.end(); r.field = null; for (const s of r.seats) if (s.player) s.player.room = null; this.rooms.delete(r.code); this.dirty = true; }
  // ---------- messages ----------
  handle(p: Player, m: ToServer) {
    const r = p.room, s = this.seat(p);
    if (m.t === 'pad' || m.t === 'load' || m.t === 'sleeve' || m.t === 'bring') { if (r?.phase === 'play' && s) r.field?.input(r.seats.indexOf(s), m); return; }
    if (m.t === 'hello' || m.t === 'ping' || m.t === 'got') return; this.dirty = true;
    if (m.t === 'leave') return this.leave(p);
    if (m.t === 'name') { p.name = this.fresh(m.name, p); return; }
    if (m.t === 'queue') { if (r?.phase === 'play') return this.note(p, 'Leave the match first.'); this.leave(p); const game = m.game ?? 'override'; p.robot = forGame(m.robot, game); p.wait = { size: m.size, fill: m.fill, auton: !!m.auton, since: this.host.now(), game }; this.queues[game][m.size].push(p); return; }
    if (m.t === 'create') {
      if (r?.phase === 'play') return this.note(p, 'Leave the match first.'); if (this.rooms.size >= LIMITS.rooms) return this.note(p, 'All rooms are taken. Try again later.');
      this.leave(p); const game = m.game ?? 'override'; p.robot = forGame(m.robot, game); this.sit(this.room(game, m.size, m.fill, !!m.auton, true, p), p); return;
    }
    if (m.t === 'join') {
      if (r?.phase === 'play') return this.note(p, 'Leave the match first.'); const now = this.host.now(); if (now - p.missAt > 60) p.misses = 0; if (p.misses >= LIMITS.misses) return this.note(p, 'Too many wrong codes. Wait a minute.', true);
      const to = this.rooms.get(m.code); if (!to || !to.private) { p.misses++; p.missAt = now; return this.note(p, 'There is no room with that code.', true); } if (to === r) return; if (to.barred.has(p)) return this.note(p, 'The host removed you from that room.', true);
      if (to.phase === 'play') return this.step(to, p); if (to.seats.every(q => q.player)) { const gone = to.seats.find(q => !q.player!.online && now - q.player!.lost > WAIT.free)?.player; if (!gone) return this.note(p, 'That room is full.', true); this.leave(gone, true); this.players.delete(gone); } this.leave(p); p.robot = forGame(m.robot, to.game); this.sit(to, p); for (const q of to.seats) if (q.player !== p) this.note(q.player, `${p.name} joined.`); return;
    }
    if (m.t === 'kick') { // also in a running match: the computer takes over
      const q = r?.seats[m.seat]?.player; if (!r || !q || q === p) return; if (!r.private || r.host !== p) return this.note(p, `Only ${r.host?.name ?? 'the host'} can remove players.`);
      r.barred.add(q); this.leave(q, false, 'was removed by the host'); if (q.online) this.host.send(q, { t: 'out', text: 'The host removed you from the room.' }); return;
    }
    if (m.t === 'list') { if (r?.private && r.host === p) r.listed = m.on; return; }
    if (!r || !s || r.phase === 'play') return;
    if ((m.t === 'size' || m.t === 'game' || m.t === 'fill' || m.t === 'auton' || m.t === 'bot') && r.private && r.host !== p) return this.note(p, `Only ${r.host?.name ?? 'the host'} can set the match.`);
    if (m.t === 'side') { if (s.side === m.side) return; const to = r.seats.find(q => q.side === m.side && !q.player); if (!to) return this.note(p, `${m.side === 'red' ? 'Red' : 'Blue'} is full.`); s.player = null; s.ready = false; to.player = p; to.ready = false; to.bot = null; }
    if (m.t === 'size' && r.private && r.size !== m.size) this.resize(r, m.size, p);
    if (m.t === 'game' && r.private && r.game !== m.game) { r.field?.end(); r.field = null; r.phase = 'wait'; r.game = m.game; for (const q of r.seats) { q.ready = q.bot !== null; if (!q.player) continue; q.player.robot = forGame(q.player.robot, m.game); if (q !== s) this.note(q.player, `${p.name} changed the game to ${gameOf(m.game).name}.`); } }
    if (m.t === 'fill' && r.private) { r.fill = m.fill; for (const q of r.seats) q.ready = false; }
    if (m.t === 'auton' && r.private && r.auton !== m.on) { r.auton = m.on; for (const q of r.seats) { q.ready = false; if (q !== s) this.note(q.player, `${p.name} turned autonomous ${m.on ? 'on' : 'off'}.`); } }
    if (m.t === 'bot' && r.private) { const q = r.seats[m.seat]; if (!q) return this.note(p, 'This match has no seat like that.'); if (q.player) return this.note(p, 'That seat is taken.'); q.bot = m.level; q.ready = m.level !== null; this.dirty = true; this.begin(r); }
    if (m.t === 'ready') { p.robot = forGame(m.robot, r.game); p.plan = m.plan ?? { by: 'computer' }; const no = m.on && r.auton ? this.clash(r, s) : null; if (no) this.note(p, no); s.ready = m.on && !no; this.begin(r); }
  }
  /** Into a running match, on a robot whose driver is gone. So a friend who closed the page by mistake can come back with the link. */
  private step(r: Room, p: Player) {
    const now = this.host.now(), i = r.seats.findIndex((s, i) => r.setup?.robots[i].driver === 'human' && (!s.player || (!s.player.online && now - s.player.lost > WAIT.free))); if (i < 0 || !r.field || !r.scene) return this.note(p, 'That match is still running. Try again when it is over.', true);
    const s = r.seats[i], old = s.player; this.leave(p); if (old) { old.room = null; this.players.delete(old); if (p.name.replace(/ \d+$/, '') === old.name) p.name = old.name; } s.player = p; s.ai = null; p.room = r; this.hosted(r, old); const b = r.setup!.robots[i]; p.robot = b.config; b.routine = null; b.player = p.name; // the routine was somebody else's
    r.field.sit(i, p); r.field.hand(i, null); this.tell(); this.show(r, i); /* the page only takes a match when it knows that it is in a room */ for (const q of r.seats) if (q.player !== p) this.note(q.player, old?.name === p.name ? `${p.name} is back.` : `${p.name} drives now${old ? ` for ${old.name}` : ''}.`);
  }
  /** Why somebody's routine cannot be run in this room. */
  private clash(r: Room, s: Seat): string | null {
    if (s.player!.plan.by === 'routine' && (s.player!.plan.routine.game ?? 'override') !== r.game) return 'Your routine is for another game.';
    const p = s.player!; if (p.plan.by !== 'routine') return null; const start = p.plan.routine.start, bad = r.game === 'override' ? startProblem(start, p.robot) : cannotStart({ start, config: p.robot, alliance: 'red' }, r.game); if (bad) return `Your routine cannot be used: ${bad}.`;
    const q = r.seats.find(q => q !== s && q.side === s.side && q.ready && q.player?.plan.by === 'routine')?.player;
    return q?.plan.by === 'routine' && overlap(start, p.robot, q.plan.routine.start, q.robot) ? `Your routine starts where ${q.name}'s does. One of you has to choose another.` : null;
  }
  /** Where each robot starts, seen from its own side. Routines keep their start, and the others take a usual place that is free. */
  private places(r: Room): Pose[] {
    const out: Pose[] = [], START = startsOf(r.game), cfg = (s: Seat) => s.player?.robot ?? computerBot(r.game), own = (s: Seat) => (r.auton && s.player?.plan.by === 'routine' ? s.player.plan.routine.start : null); r.seats.forEach((s, i) => { const o = own(s); if (o) out[i] = o; });
    r.seats.forEach((s, i) => { const free = START.filter(p => r.seats.every((q, k) => q.side !== s.side || !out[k] || !overlap(p, cfg(s), out[k], cfg(q)))); out[i] ??= (r.game === 'override' ? undefined : free.find(p => !cannotStart({ start: p, config: cfg(s), alliance: 'red' }, r.game))) ?? free[0] ?? START[i % r.size]; }); return out;
  }
  private room(game: GameId, size: Size, fill: Level | null, auton: boolean, priv: boolean, host: Player | null): Room {
    let code = this.host.code?.() ?? ''; if (!code || this.rooms.has(code)) do code = Array.from({ length: 5 }, () => LETTERS[Math.floor(this.host.random() * LETTERS.length)]).join(''); while (this.rooms.has(code));
    const r: Room = { code, private: priv, game, host, size, fill, auton, phase: 'wait', match: '', deadline: null, busy: false, field: null, setup: null, scene: null, begins: 0, empty: null, listed: priv, barred: new Set(), seats: this.seats(size) }; this.rooms.set(code, r); return r;
  }
  /** Between 1 v 1 and 2 v 2. Everybody keeps their side if there is still a place on it. */
  private resize(r: Room, size: Size, by: Player) {
    const people = r.seats.filter(s => s.player); if (people.length > size * 2) return this.note(by, `${people.length} people are here, too many for ${size} v ${size}.`);
    r.field?.end(); r.field = null; r.phase = 'wait'; r.size = size; r.seats = this.seats(size); for (const s of people) { const to = r.seats.find(q => q.side === s.side && !q.player) ?? r.seats.find(q => !q.player)!; to.player = s.player; if (s.player !== by) this.note(s.player, `${by.name} changed the match to ${size} v ${size}.`); }
  }
  private seats(size: Size) { return (['red', 'blue'] as const).flatMap(side => Array.from({ length: size }, (): Seat => ({ side, player: null, ai: null, bot: null, ready: false }))); }
  /** On the side with fewer people. */
  private sit(r: Room, p: Player) { const n = (a: Alliance) => r.seats.filter(s => s.side === a && s.player).length, side = n('blue') < n('red') ? 'blue' : 'red', s = r.seats.find(q => q.side === side && !q.player)!; s.player = p; s.bot = null; s.ready = false; p.room = r; }
  /** Hands the room to somebody still in it when its host goes, so it can still be set up. */
  private hosted(r: Room, gone: Player | null) { if (r.host === null || r.host !== gone) return; r.host = r.seats.find(q => q.player?.online)?.player ?? r.seats.find(q => q.player)?.player ?? null; const next = r.host; if (next) for (const q of r.seats) if (q.player && q.player !== gone) this.note(q.player, `${next.name} is the host now.`); }
  // ---------- the clock ----------
  /** Call a few times a second. */
  tick() {
    const now = this.host.now();
    for (const p of this.players) if (!p.online && now - p.lost > WAIT.gone && p.room?.phase !== 'play') { this.leave(p); this.players.delete(p); this.dirty = true; }
    for (const r of [...this.rooms.values()]) {
      if (r.phase === 'play') { if (r.seats.some(s => s.player?.online)) r.empty = null; else if (now - (r.empty ??= now) > WAIT.empty) this.close(r); continue; }
      if (r.phase === 'over' && r.field && now - r.begins > WAIT.after) { r.field.end(); r.field = null; }
      if (r.deadline !== null && now > r.deadline) this.expire(r); else if (r.busy) this.begin(r);
    }
    for (const n of [1, 2] as const) this.form(n, now); if (this.dirty) { this.dirty = false; this.tell(); }
  }
  private form(size: Size, now: number) {
    for (const game of GAMES.map(g => g.id)) for (;;) {
      if (this.rooms.size >= LIMITS.rooms) return; const q = this.queues[game][size].filter(p => p.online), first = q.find(p => p.wait!.fill && now - p.wait!.since >= WAIT.fill);
      const go = q.length >= size * 2 ? q.slice(0, size * 2) : first ? q.filter(p => p.wait!.fill).slice(0, size * 2) : null; if (!go) break;
      const fill = go.length < size * 2 ? first!.wait!.fill : null, r = this.room(game, size, fill, go.every(p => p.wait!.auton), false, null); this.queues[game][size] = this.queues[game][size].filter(p => !go.includes(p)); for (const p of go) this.sit(r, p); r.deadline = now + WAIT.ready; this.dirty = true;
    }
  }
  /** Somebody did not press Ready. The others go back to the front of the queue. */
  private expire(r: Room) {
    const here = r.seats.flatMap(s => (s.player ? [s] : [])), late = here.filter(s => !s.ready).map(s => s.player!), good = here.filter(s => s.ready).map(s => s.player!);
    this.again(r, 'Somebody was not ready. You are first in the queue again.', good); for (const p of late) { p.wait = null; this.note(p, 'You did not press Ready in time, so you left the queue.'); }
  }
  /** Starts once everybody is ready and no seat is empty. */
  private begin(r: Room) {
    const people = r.seats.filter(s => s.player); if (r.phase === 'play' || !people.length || people.some(s => !s.ready || !s.player!.online) || r.seats.some(q => !q.player && !q.bot && !r.fill)) { if (r.busy) { r.busy = false; if (!r.private && r.phase === 'wait') r.deadline = this.host.now() + WAIT.ready; this.dirty = true; } return; }
    if ([...this.rooms.values()].filter(q => q.phase === 'play').length >= this.host.fields) { if (!r.busy) { r.busy = true; r.deadline = null; this.dirty = true; } return; }
    Object.assign(r, { busy: false, deadline: null, phase: 'play', match: matchId(), scene: null, empty: null }); for (const s of r.seats) { s.ai = s.player ? null : s.bot ?? r.fill; if (s.player) s.player.wait = null; }
    const places = this.places(r);
    const setup: Setup = (r.setup = { ...(tagOf(r.game) && { game: r.game }), kind: 'h2h', objects: { ...DEFAULT_OBJECTS }, seed: Math.floor(this.host.random() * 1e6), variation: { inches: 0.3, deg: 1, objectsMm: 2 }, fieldCentric: true, practice: 'driver', bare: false, skipAuton: !r.auton,
      robots: r.seats.map((s, i) => { const plan = r.auton ? s.player?.plan : undefined; return { alliance: s.side, start: s.side === 'red' ? places[i] : turned(places[i], r.game), config: s.player?.robot ?? computerBot(r.game), driver: s.player ? 'human' as const : 'none' as const, ai: s.ai, player: s.player?.name,
        routine: plan?.by === 'routine' ? forAlliance(plan.routine, s.side) : null, autonAi: plan?.by === 'computer' ? r.fill ?? STAND_IN : null }; }) });
    const old = r.field; r.field = null; old?.end(); this.dirty = true; const mine = () => r.field === field;
    const field: Field = this.host.open(setup, r.seats.map(s => s.player), {
      ready: m => { if (!mine()) return; r.scene = m; r.begins = this.host.now() + WAIT.count; r.seats.forEach((s, i) => { if (s.player?.online) this.show(r, i); }); },
      done: () => { if (!mine()) return; r.phase = 'over'; r.begins = this.host.now(); for (const s of r.seats) { s.ready = false; if (!s.player?.online && s.player) { s.player.room = null; s.player = null; } } this.dirty = true; if (r.seats.every(s => !s.player)) this.close(r); },
      failed: why => { if (!mine()) return; r.phase = 'wait'; r.field = null; if (!r.private) r.deadline = this.host.now() + WAIT.ready; for (const s of r.seats) { s.ready = false; this.note(s.player, `The match stopped: ${why}`); } this.dirty = true; } });
    r.field = field;
  }
  /** Everybody sees the match, but only their own routine. */
  private show(r: Room, i: number) { const p = r.seats[i].player!; this.host.send(p, { t: 'match', id: r.match, setup: { ...r.setup!, robots: r.setup!.robots.map((b, k) => (k === i ? b : { ...b, routine: null })), you: i }, ready: r.scene!, startsIn: Math.max(0, r.begins - this.host.now()) }); r.field!.greet(i); }
  // ---------- what everybody sees ----------
  private count(n: Size) { return GAMES.reduce((k, g) => k + this.queues[g.id][n].length, 0); }
  /** Rooms with a free seat that show themselves, the fullest first. */
  private open(not: Room | null): OpenRoom[] {
    return [...this.rooms.values()].flatMap(r => { const people = r.seats.filter(s => s.player).length; return r === not || !r.private || !r.listed || r.phase === 'play' || people === r.seats.length ? [] : [{ code: r.code, game: r.game, name: r.host?.name ?? 'Player', rating: null, size: r.size, people, free: r.seats.length - people }]; }).sort((a, b) => b.people - a.people).slice(0, 30);
  }
  view(p: Player): LobbyView {
    const now = this.host.now(), r = p.room, q = p.wait && !r ? this.queues[p.wait.game][p.wait.size] : null, fills = q?.filter(x => x.wait!.fill && x.online) ?? [];
    return { name: p.name, online: [...this.players].filter(x => x.online).length, waiting: { 1: this.count(1), 2: this.count(2) }, links: this.host.links(p), rooms: r?.phase === 'play' ? [] : this.open(r),
      queue: q && { game: p.wait!.game, size: p.wait!.size, place: q.indexOf(p) + 1, waiting: q.length, fill: p.wait!.fill, auton: p.wait!.auton, fillIn: p.wait!.fill && fills.length ? Math.max(0, Math.ceil(WAIT.fill - (now - Math.min(...fills.map(x => x.wait!.since))))) : null },
      room: r && { code: r.private ? r.code : '', private: r.private, game: r.game, listed: r.listed, size: r.size, fill: r.fill, auton: r.auton, phase: r.phase, busy: r.busy, left: r.deadline === null ? null : Math.max(0, Math.ceil(r.deadline - now)), seats: r.seats.map(s => ({ side: s.side, name: s.player?.name ?? null, ai: r.phase === 'play' ? s.ai : s.player ? null : s.bot ?? r.fill, bot: s.bot, host: !!s.player && s.player === r.host, ready: s.ready, online: !!s.player?.online, you: s.player === p, robot: (s.player?.robot ?? computerBot(r.game)).name })) } };
  }
  private tell() { for (const p of this.players) { if (!p.online) continue; const v = this.view(p), sig = JSON.stringify(v); if (sig === p.shown) continue; p.shown = sig; this.host.send(p, { t: 'lobby', ...v }); } }
  /** Something that `view` shows has changed outside. */
  refresh() { this.dirty = true; }
  stop() { for (const r of [...this.rooms.values()]) this.close(r); }
}
