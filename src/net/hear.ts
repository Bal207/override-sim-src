// What a friend's browser tells this page is checked like everything that a friend sends to a room: whoever made the room
// may run another program than ours. Rebuilds each message from parts that are known and small.
import { Refused, cleanRobot, cleanRoutine, plain } from '../../server/play/check.ts';
import { LEVELS, type Level } from '../core/ai.ts';
import { DEFAULT_OBJECTS } from '../core/model.ts';
import type { RobotSetup, Setup } from '../worker/protocol.ts';
import { GAMES } from '../games/index.ts';
import type { FromServer, LobbyView, RoomView } from './messages.ts';

type Raw = Record<string, unknown>;
const no = (what: string): never => { throw new Refused(`${what} is not right`); }, obj = (v: unknown, w: string): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? v as Raw : no(w)), list = (v: unknown, most: number, w: string): unknown[] => (Array.isArray(v) && v.length <= most ? v : no(w));
const num = (v: unknown, lo: number, hi: number, w: string): number => (typeof v === 'number' && v >= lo && v <= hi ? v : no(w)), int = (v: unknown, lo: number, hi: number, w: string) => (Number.isInteger(v) ? num(v, lo, hi, w) : no(w)), one = <T>(v: unknown, of: readonly T[], w: string): T => (of.includes(v as T) ? v as T : no(w));
const level = (v: unknown): Level | null => (v === null || v === undefined ? null : one(v, LEVELS.map(l => l.id), 'Level')), side = (v: unknown) => one(v, ['red', 'blue'] as const, 'Side'), size = (v: unknown) => one(v, [1, 2] as const, 'Size'), maybe = (v: unknown, hi: number, w: string) => (v === null || v === undefined ? null : num(v, 0, hi, w));
const game = (v: unknown) => (v === undefined ? 'override' as const : one(v, GAMES.map(g => g.id), 'Game'));
function lobby(m: Raw): LobbyView {
  const w = obj(m.waiting, 'Lobby'), r = m.room === null ? null : obj(m.room, 'Room');
  const room: RoomView | null = r && { code: plain(r.code, 5).replace(/[^A-Z]/g, ''), private: r.private === true, game: game(r.game), listed: r.listed === true, size: size(r.size), fill: level(r.fill), auton: r.auton === true, phase: one(r.phase, ['wait', 'play', 'over'] as const, 'Room'), busy: r.busy === true, left: maybe(r.left, 1000, 'Room'),
    seats: list(r.seats, 4, 'Seats').map(x => { const s = obj(x, 'Seat'); return { side: side(s.side), name: s.name === null ? null : plain(s.name, 20) || 'Player', ai: level(s.ai), bot: level(s.bot), host: s.host === true, ready: s.ready === true, online: s.online === true, you: s.you === true, robot: plain(s.robot, 40) }; }) };
  if (room && (room.seats.length !== room.size * 2 || room.seats.filter(s => s.you).length !== 1)) no('Seats'); return { name: plain(m.name, 20) || 'Player', online: int(m.online, 0, 1000, 'Lobby'), waiting: { 1: int(w[1], 0, 1000, 'Lobby'), 2: int(w[2], 0, 1000, 'Lobby') }, queue: null, room, rooms: [], links: [] };
}
function setup(v: unknown): Setup {
  const s = obj(v, 'Match'), robots = list(s.robots, 4, 'Robots'), you = int(s.you, 0, robots.length - 1, 'Match'); if (robots.length !== 2 && robots.length !== 4) no('Robots');
  return { ...(s.game !== undefined && { game: game(s.game) }), kind: 'h2h', objects: { ...DEFAULT_OBJECTS }, seed: num(s.seed, 0, 1e9, 'Match'), variation: null, fieldCentric: s.fieldCentric === true, practice: 'driver', bare: false, skipAuton: s.skipAuton === true, you,
    robots: robots.map((x, i): RobotSetup => { const b = obj(x, 'Robot'), p = obj(b.start, 'Start'); return { alliance: side(b.alliance), start: { x: num(p.x, -80, 80, 'Start'), y: num(p.y, -80, 80, 'Start'), heading: num(p.heading, -4000, 4000, 'Start') }, config: cleanRobot(b.config), driver: one(b.driver, ['human', 'none'] as const, 'Driver'), ai: level(b.ai), autonAi: level(b.autonAi), routine: i === you && b.routine ? cleanRoutine(b.routine) : null, ...(b.player === undefined ? {} : { player: plain(b.player, 20) || 'Player' }) }; }) };
}
const BODIES = 600, color = (v: unknown) => one(v, ['R', 'B', 'Y'] as const, 'Colour');
/** Plain data of a believable size: finite numbers, short text and nothing deep. */
function small(v: unknown, left = { n: 6000 }, deep = 0): unknown {
  if (--left.n < 0 || deep > 8) return no('Status'); if (v === null || typeof v === 'boolean') return v; if (typeof v === 'number') return Number.isFinite(v) ? v : no('Status'); if (typeof v === 'string') return v.slice(0, 300);
  if (Array.isArray(v)) return v.map(x => small(x, left, deep + 1)); return Object.fromEntries(Object.entries(obj(v, 'Status')).filter(([k]) => k !== '__proto__').map(([k, x]) => [k, small(x, left, deep + 1)]));
}
const NEEDS = ['phase', 'clock', 'red', 'blue', 'bonus', 'awp', 'warnings', 'goals', 'toggles', 'loads', 'violations'], BOT = ['x', 'y', 'heading', 'motors', 'sensors', 'beams', 'volts'];
/** Turns text from the host of a room into a message, or throws `Refused`. `robots`: how many play in the match that is on. */
export function heard(text: string, robots: number): FromServer {
  let v: unknown; try { v = JSON.parse(text); } catch { return no('Message'); } const m = obj(v, 'Message');
  switch (m.t) {
    case 'welcome': return { t: 'welcome', v: int(m.v, 0, 1e6, 'Version'), token: typeof m.token === 'string' && /^[0-9a-f]{32}$/.test(m.token) ? m.token : no('Token') };
    case 'lobby': return { t: 'lobby', ...lobby(m) };
    case 'note': return { t: 'note', text: plain(m.text, 200), ...(m.join === true && { join: true }) };
    case 'out': return { t: 'out', text: plain(m.text, 200) };
    case 'pong': return { t: 'pong', at: num(m.at, 0, 1e15, 'Time') };
    case 'match': { const r = obj(m.ready, 'Field'), nbody = int(r.nbody, 1, BODIES, 'Field'), body = (x: unknown) => int(x, 0, nbody - 1, 'Field'), kinds = list(r.kinds, BODIES, 'Field').map(k => (typeof k === 'string' ? k.slice(0, 60) : no('Field'))); if (kinds.length !== nbody) no('Field'); return { t: 'match', ...(typeof m.id === 'string' && /^[0-9a-f]{32}$/.test(m.id) ? { id: m.id } : {}), setup: setup(m.setup), startsIn: num(m.startsIn, 0, 60, 'Start'), ready: { t: 'ready', nbody, kinds, pins: list(r.pins, BODIES, 'Field').map(x => { const p = obj(x, 'Pin'); return { body: body(p.body), top: color(p.top), bottom: color(p.bottom) }; }), cups: list(r.cups, BODIES, 'Field').map(body), ...(r.game === undefined ? {} : { game: game(r.game), pieces: list(r.pieces, BODIES, 'Field').map(x => { const p = obj(x, 'Piece'); return { body: body(p.body), kind: plain(p.kind, 20), ...(p.color === undefined ? {} : { color: plain(p.color, 8) }) }; }) }) } }; }
    case 'status': { const s = small(m.status) as Raw, b = m.robots === undefined ? undefined : small(list(m.robots, 4, 'Robots')) as Raw[], full = m.full === true; if (!s || typeof s !== 'object' || (b && (b.length !== robots || b.some(x => !x || typeof x !== 'object'))) || (full && (NEEDS.some(k => s[k] === undefined) || !b || b.some(x => BOT.some(k => x[k] === undefined))))) no('Status'); return { t: 'status', full, status: s, ...(b ? { robots: b } : {}) }; }
  }
  return no('Message');
}
