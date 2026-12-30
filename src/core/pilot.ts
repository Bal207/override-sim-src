// Moves a robot like a skilled driver: plans a way round goals and other robots, frees itself when stuck, and lines up to
// grab, place and flip. The computer players (ai.ts) use it. It only ever sends the
// commands a driver could; what it knows better is where everything stands. Metres and radians (0 = +x) unless noted.
import { CUP_H, GOALS, HALF, IN, LOADERS, LOADER_BORE, NEST, TOGGLES, inMidfield, quadAlliance, type Alliance, type Color, type Quadrant } from './field.ts';
import type { Match } from './match.ts';
import { handOf, type Hand } from './hand.ts';
import { ThroughLive } from '../games/override/through.ts';
import { holonomic, liftKin, outline } from './robot.ts';
import { barOf, startBox } from './mechs.ts';
import { RoutineRunner, besideToggle, driveField, driveRobot, setLift, topSpeed, turnerOf } from './routine.ts';
import { steady } from './steady.ts';
import type { RobotSim, V3 } from './sim.ts';

/** One manoeuvre. It runs until the next `yield` every 10 ms and returns whether it worked. */
export type Task = Generator<void, boolean, void>;
export type Pt = { x: number; y: number };
export type Pose3 = Pt & { yaw: number };
export const angle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const far = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y), clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

// ---------- what is on the field ----------
/** Something to pick up: a pin standing in a cup, or the pin alone. `z` is the height to grip at. */
export interface Unit extends Pt { pin: number; cup: number | null; z: number; loader: number | null; id: string; /** an empty cup that touches this one, along the wall: they have to be wedged apart */ beside?: Pt }
export interface Held { pin: number | null; cup: number | null }
/** What stands on a goal, from the bottom up. `junk` means something lies on it that does not count, so nothing fits. */
export interface Stack { goal: number; items: { kind: 'pin' | 'cup'; i: number; z: number; up: boolean }[]; junk: boolean }
const UPRIGHT = 0.96, PIN_GRIP = 0.028, LEVEL = CUP_H / 2 + NEST;
/** Everything standing on the field, worked out once per 50 ms and shared by all players of a match. */
export class Board {
  stacks: Stack[] = []; units: Unit[] = []; /** cups standing on their own with the opaque half down, the way they go over a pin; their `pin` is -1 */ empties: Unit[] = []; /** objects a robot might bump: centre, and whether it stands */ loose: (Pt & { id: string; tall: boolean; /** half its length over the floor, when it lies */ ax: number; ay: number })[] = [];
  private at = -1;
  constructor(readonly match: Match) {}
  read(): this {
    const m = this.match, s = m.sim; if (s.steps === this.at || (this.at >= 0 && s.steps - this.at < 50)) return this; this.at = s.steps;
    const pins = s.pins.map(p => s.state(p)), cups = s.cups.map(c => s.state(c)), on = new Set<string>(), carried = new Set<string>(), inside = (p: V3) => Math.abs(p[0]) < HALF && Math.abs(p[1]) < HALF && p[2] < 1.3;
    for (const r of s.robots) { const h = this.held(r); if (h.pin !== null) carried.add('pin' + h.pin); if (h.cup !== null) carried.add('cup' + h.cup); }
    if (s.carried.size) { s.pins.forEach((p, i) => { if (s.carried.has(p.body)) carried.add('pin' + i); }); s.cups.forEach((c, i) => { if (s.carried.has(c.body)) carried.add('cup' + i); }); }
    this.stacks = GOALS.map(g => {
      const near: Stack['items'] = []; let junk = false; if (s.bare) return { goal: g.id, items: [], junk: true };
      const look = (kind: 'pin' | 'cup', i: number, p: V3, up: number) => { const d = Math.hypot(p[0] - g.x, p[1] - g.y); if (d > 0.09 || p[2] < g.h - 0.03 || !inside(p)) return; if (carried.has(kind + i)) return; on.add(kind + i); if (d > 0.035 || Math.abs(up) < UPRIGHT) junk = true; near.push({ kind, i, z: p[2], up: up > 0 }); };
      pins.forEach((o, i) => look('pin', i, o.p, o.axis[2])); cups.forEach((o, i) => look('cup', i, o.p, o.axis[2])); near.sort((a, b) => a.z - b.z);
      near.forEach((q, k) => { if (q.kind !== (k % 2 ? 'cup' : 'pin') || Math.abs(q.z - (g.h + 0.002 + k * LEVEL)) > 0.02) junk = true; }); return { goal: g.id, items: near, junk };
    });
    this.units = []; this.loose = []; this.empties = [];
    cups.forEach((c, i) => { if (!on.has('cup' + i) && !carried.has('cup' + i) && inside(c.p) && c.p[2] < 0.15) this.loose.push({ x: c.p[0], y: c.p[1], id: 'cup' + i, tall: Math.abs(c.axis[2]) > UPRIGHT, ax: c.axis[0] * 0.06, ay: c.axis[1] * 0.06 }); });
    pins.forEach((p, i) => {
      if (on.has('pin' + i) || !inside(p.p)) return; const [x, y, z] = p.p, stands = Math.abs(p.axis[2]) > UPRIGHT; if (z < 0.1 && !carried.has('pin' + i)) this.loose.push({ x, y, id: 'pin' + i, tall: stands, ax: p.axis[0] * 0.06, ay: p.axis[1] * 0.06 });
      if (!stands || carried.has('pin' + i)) return; const c = cups.findIndex((q, k) => !on.has('cup' + k) && Math.hypot(q.p[0] - x, q.p[1] - y) < 0.02 && Math.abs(q.p[2] + LEVEL - z) < 0.02 && Math.abs(q.axis[2]) > UPRIGHT && q.p[2] < 0.1);
      const l = LOADERS.findIndex(q => Math.hypot(q.x - Math.sign(q.x) * LOADER_BORE - x, q.y - y) < 0.04), loader = l < 0 ? null : l;
      if (c >= 0) { const tight = loader === null ? cups.filter((q, k) => k !== c && Math.hypot(q.p[0] - x, q.p[1] - y) < 0.115 && q.p[2] < 0.1) : [], by = tight[0]?.p, along = by && Math.max(Math.abs(x), Math.abs(y)) > HALF - 0.12 && tight.every(q => Math.abs(Math.abs(x) > Math.abs(y) ? q.p[0] - x : q.p[1] - y) < 0.035); /* fingers do not fit between cups that touch, unless they can be pushed apart */ if (!tight.length || along) this.units.push({ x, y, pin: i, cup: c, z: cups[c].p[2], loader, id: 'cup' + c, ...(along ? { beside: { x: by[0], y: by[1] } } : {}) }); if (loader === null) this.units.push({ x, y, pin: i, cup: null, z: z + PIN_GRIP, loader, id: 'pin' + i }); }
      else if (z < 0.1 && loader === null) this.units.push({ x, y, pin: i, cup: null, z: z + PIN_GRIP, loader, id: 'pin' + i });
    });
    cups.forEach((c, i) => {
      const [x, y, z] = c.p; if (c.axis[2] > -UPRIGHT || z > 0.1 || !inside(c.p) || on.has('cup' + i) || carried.has('cup' + i) || pins.some(q => Math.hypot(q.p[0] - x, q.p[1] - y) < 0.06) || cups.some((q, k) => k !== i && Math.hypot(q.p[0] - x, q.p[1] - y) < 0.115 && q.p[2] < 0.1)) return;
      const l = LOADERS.findIndex(q => Math.hypot(q.x - Math.sign(q.x) * LOADER_BORE - x, q.y - y) < 0.04); this.empties.push({ x, y, pin: -1, cup: i, z, loader: l < 0 ? null : l, id: 'cup' + i });
    }); return this;
  }
  /** What a robot's closed claw is round: the piece between its fingers, and the pin standing in that cup. */
  held(r: RobotSim): Held {
    const s = this.match.sim, none = { pin: null, cup: null }; const hand = handOf(r); if (!hand.closed) return none; const [gx, gz] = hand.at(r.liftQ), lax = hand.kind === 'claw' ? 0 : 0.035, [x, y, z] = r.pos, cx = x + gx * Math.cos(r.yaw), cy = y + gx * Math.sin(r.yaw), cz = z + gz;
    const find = (l: { body: number }[], lo: number, hi: number, r2 = 0.045) => { let k = -1, d = r2; l.forEach((o, i) => { const p = s.state(o as never).p, e = Math.hypot(p[0] - cx, p[1] - cy); if (e < d && p[2] - cz > lo && p[2] - cz < hi) { d = e; k = i; } }); return k; };
    const top = hand.kind === 'above' ? RIM : 0, cup = find(s.cups, -0.045 - lax - top, 0.045 + lax - top), pin = cup < 0 ? find(s.pins, -0.055 - lax, 0.055 + lax) : find(s.pins, 0.05 - lax - top, 0.125 + lax - top, 0.06); return { pin: pin < 0 ? null : pin, cup: cup < 0 ? null : cup };
  }
}
/** Height a piece ends up at on a stack that has `n` pieces: its own centre. */
export const restHeight = (goal: number, n: number) => GOALS[goal].h + 0.002 + n * LEVEL;

// ---------- finding a way ----------
const CELL = 0.06, N = Math.ceil((2 * HALF) / CELL), at = (i: number) => (i + 0.5) * CELL - HALF, cell = (v: number) => clamp(Math.floor((v + HALF) / CELL), 0, N - 1);
const cost = new Float32Array(N * N), best = new Float32Array(N * N), from = new Int32Array(N * N), shut = new Uint8Array(N * N), STEP_L = [1, 1, 1, 1, 1.4142, 1.4142, 1.4142, 1.4142];
/** The eight neighbours of every cell, in the order above, or -1 at a border. */
const NEI = new Int32Array(N * N * 8).fill(-1);
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) for (let q = 0; q < 8; q++) { const x = i + [1, -1, 0, 0, 1, 1, -1, -1][q], y = j + [0, 0, 1, -1, 1, -1, 1, -1][q]; if (x >= 0 && y >= 0 && x < N && y < N) NEI[(j * N + i) * 8 + q] = y * N + x; }
/** Middle of each row and column, metres. */ const MID = Float64Array.from({ length: N }, (_, i) => at(i)), sum = new Float64Array(N * N), done = new Uint8Array(N * N);
/** Writes what each cell costs into `cost`. */ type Price = () => void;
/** The same from a price for one spot. */ export const everywhere = (one: (x: number, y: number) => number): Price => () => { for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) cost[j * N + i] = 1 + one(MID[i], MID[j]); };
/** The waiting cells, cheapest first: a heap in fixed memory, because this runs many times a second. A cell can wait once for each neighbour. */
const heap = new Int32Array(N * N * 8 + 8), key = new Float64Array(N * N * 8 + 8), trail = new Int32Array(N * N); let waiting = 0;
/** Fills `best` and `from` from cell `s` until `e` is reached, or everything when it is -1. The heap is kept here, so a search makes no allocations. */
function search(s: number, e: number) {
  best.fill(Infinity); shut.fill(0); const ex = e % N, ey = (e / N) | 0;
  best[s] = 0; from[s] = -1; heap[0] = s; key[0] = e < 0 ? 0 : Math.max(Math.abs((s % N) - ex), Math.abs(((s / N) | 0) - ey)) + 0.4142 * Math.min(Math.abs((s % N) - ex), Math.abs(((s / N) | 0) - ey)); waiting = 1;
  while (waiting) {
    const k = heap[0], n = --waiting, last = heap[n], lf = key[n];
    if (n) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && key[c + 1] < key[c]) c++; if (key[c] >= lf) break; heap[i] = heap[c]; key[i] = key[c]; i = c; } heap[i] = last; key[i] = lf; }
    if (shut[k]) continue; shut[k] = 1; if (k === e) break; const b = best[k], c = cost[k], base = k * 8;
    for (let q = 0; q < 8; q++) { const n2 = NEI[base + q]; if (n2 < 0) continue; const g = b + (STEP_L[q] * (c + cost[n2])) / 2; if (g < best[n2]) {
      best[n2] = g; from[n2] = k; let f = g;
      if (e >= 0) { const dx = Math.abs((n2 % N) - ex), dy = Math.abs(((n2 / N) | 0) - ey); f += Math.max(dx, dy) + 0.4142 * Math.min(dx, dy); }
      let i = waiting++; while (i) { const p = (i - 1) >> 1; if (key[p] <= f) break; heap[i] = heap[p]; key[i] = key[p]; i = p; } heap[i] = n2; key[i] = f;
    } }
  }
}
/** Metres of the best way from `a` to every cell, tight spots counting for more because it has to slow down there. */
function flood(a: Pt, price: Price, out: Float32Array) {
  price(); const s = cell(a.y) * N + cell(a.x); search(s, -1); out.fill(-1); out[s] = 0; let n = 0;
  for (let c = 0; c < N * N; c++) { let k = c; while (out[k] < 0) { trail[n++] = k; k = from[k]; } while (n) { const q = trail[--n]; out[q] = out[k] + (q % N !== k % N && ((q / N) | 0) !== ((k / N) | 0) ? 1.4142 : 1) * CELL * (1 + Math.min(2, (cost[q] - 1) * 0.25)); k = q; } }
}
/** Shortest way that pays extra near obstacles. Blocked ground is only very expensive, so a robot that starts inside it still gets out. */
export function route(a: Pt, b: Pt, price: Price, /** what a straighter way may cost extra for each corner it saves */ slack = 0): Pt[] {
  price();
  // Open ground: a straight line through free cells is already the cheapest way, so skip the search.
  { const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy), n = Math.max(1, Math.ceil(d / (CELL / 2))); let clear = true; for (let i = 0; i <= n; i++) if (cost[cell(a.y + (dy * i) / n) * N + cell(a.x + (dx * i) / n)] !== 1) { clear = false; break; } if (clear) return [{ ...a }, { ...b }]; }
  const s = cell(a.y) * N + cell(a.x), e = cell(b.y) * N + cell(b.x); search(s, e);
  const cells: Pt[] = []; for (let k = e; k >= 0 && cells.length < N * N; k = from[k]) cells.push({ x: at(k % N), y: at((k / N) | 0) }); cells.reverse(); cells[0] = { ...a }; if (cells.length < 2) return [{ ...a }, { ...b }]; cells[cells.length - 1] = { ...b };
  // Cut corners wherever the straight line is no dearer than the cells it skips.
  const line = (p: Pt, q: Pt) => { const d = far(p, q), n = Math.max(1, Math.ceil(d / (CELL / 2))); let c = 0; for (let i = 0; i <= n; i++) c += cost[cell(p.y + ((q.y - p.y) * i) / n) * N + cell(p.x + ((q.x - p.x) * i) / n)]; return (c / (n + 1)) * d; };
  const out = [cells[0]]; let i = 0; while (i < cells.length - 1) { let j = i + 1, sum = line(cells[i], cells[j]), keep = j; for (; j < Math.min(cells.length - 1, i + 40); j++) { sum += line(cells[j], cells[j + 1]); if (line(cells[i], cells[j + 1]) <= sum * 1.01 + 1e-6 + slack) keep = j + 1; } out.push(cells[keep]); i = keep; } return out;
}

export interface Style { /** share of top speed */ speed: number; /** how far off it lines up, metres (1 sigma) */ sloppy: number; /** seconds of hesitation before it closes or opens the claw */ dwell: number; /** drives at the limit of its tyres and flows from one move into the next, as a rehearsed routine does */ swift?: boolean }
/** Seconds between asking for a speed and having it: the robot slides on for that long when it brakes. */
const /** how far it turns to go between cups that touch, radians */ LEAD = 0.26, /** height of a fork's tines over their goal when it lets go */ FORK = 0.018, /** how far in front of a row of cups rollers come down */ PULL = 0.078, /** from the middle of a cup up to where an intake above it holds both the cup and its pin */ RIM = LEVEL - 0.035, SLIP = 0.14, NEAR = 0.05, OUT = 0.09, /** above the middle of a cup, where the claw takes a match load: over what lies on the floor */ HIGH = 0.028, /** how far a match load is lifted before it is pulled out */ UP = 0.012;
const IDLE: Style = { speed: 1, sloppy: 0, dwell: 0 };
/** Who drives each robot that the computer drives. */ const drivers = new WeakMap<RobotSim, Pilot>();
/** Ways to hop free, in the order that worked best: lift low and high in inches, seconds up and down, direction in eighths of a turn (-1: on the spot), spin, seconds until the drive reverses, seconds before the next way. */
const ROCK = [[2, 10, 0.12, 0.12, -1, -9, 0, 2.6], [0, 5, 0.08, 0.12, -1, 9, 0, 2.6], [0, 12, 0.5, 0.5, 2, 0, 0, 1.6], [0, 20, 0.16, 0.12, 1, -9, 0.12, 2.6], [0, 12, 0.5, 0.5, 6, 0, 0, 1.6], [2, 20, 0.12, 0.08, 3, -9, 0.5, 2.6], [0, 22, 0.2, 0.2, 2, 0, 0, 1.6], [0, 12, 0.5, 0.5, 4, 0, 0, 1.6]];
export class Pilot {
  /** what it takes pieces with */ readonly hand: Hand; readonly holo: boolean; /** a tank on omni wheels only: nothing but rolling resistance stops it sliding sideways */ readonly loose: boolean; readonly o: ReturnType<typeof outline>; private cmd = { x: 0, y: 0, w: 0 }; private way: Pt[] = []; private wayAt = -9; private wayTo: Pt = { x: 9, y: 9 };
  /** Where the robot is heading, for the 3D view and for team mates. */ aim: Pt | null = null;
  /** Why the last manoeuvre did not work. */ why = ''; /** pieces it means to fetch later, and must not knock over on the way */ wanted = new Set<string>();
  /** Times it had to free itself. */ freed = 0; time = 0; private still = 0; private held: { x: number; y: number }[] = []; /** ground it may not enter, such as the far side in autonomous */ keepOut: (x: number, y: number) => boolean = () => false;
  /** a tank: driving backwards, and turning on the spot. Rolling on while it turns would make it circle what it wants to reach */ private rear = false; private spot_ = false;
  private lifting = 0; readonly top: number; readonly side: 1 | -1; readonly alliance: Alliance; /** how much further the robot's back reaches than a plain chassis, such as an intake through its back */ readonly back: number;
  constructor(readonly r: RobotSim, readonly match: Match, readonly board: Board, public style: Style = IDLE, private rand: () => number = () => 0.5) {
    this.holo = holonomic(r.cfg); this.loose = !this.holo && r.cfg.drive.groups.every(g => g.wheels.every(w => w.type === 'omni')); this.hand = handOf(r); this.o = { ...outline(r.cfg), ...(this.hand.kind && this.hand.kind !== 'claw' ? { gripX: this.hand.x, gripZ: this.hand.z, reach: Math.max(this.hand.reach, outline(r.cfg).front) } : {}) }; this.top = topSpeed(r.cfg) * IN; this.alliance = r.place.alliance; this.side = this.alliance === 'red' ? 1 : -1; this.lifting = r.liftIn; const lo = startBox(r.cfg)[0][0]; this.back = Math.max(0, (lo < this.o.tail - 0.013 - 1e-6 ? -lo : -this.o.tail) - 0.168); drivers.set(r, this);
  }
  get pos(): Pt { const [x, y] = this.r.pos; return { x, y }; }
  get reach() { return this.hand.at(this.r.liftQ)[0]; }
  /** How well the robot's own parts suit the game. */
  static can(r: RobotSim) { const k = liftKin(r.cfg); return { stack: handOf(r).kind !== null && k.topIn > 6, flip: turnerOf(r.cfg) !== null || barOf(r.cfg) !== null, wrist: r.cfg.wrist.on }; }
  private others_ : RobotSim[] | null = null;
  private others() { return (this.others_ ??= this.r.sim.robots.filter(q => q !== this.r)); }
  // ---------- wheels ----------
  stop() { const [x, y] = this.clearOf(0, 0); if (x || y || (this.r.speed > 0.3 && this.r.liftIn > 6)) return this.push(x, y, 0, 9); this.cmd = { x: 0, y: 0, w: 0 }; driveRobot(this.r, 0, 0, 0); }
  /** Where a partner will be `t` seconds from now, when its routine says so. Set by the player. */ foresee: (q: RobotSim, t: number) => Pt | null = () => null;
  /** partners that may go first when two ways cross */ first: (q: RobotSim) => boolean = () => true; private yieldFor = 0;
  /** Keeps a move clear of partners: looks most of a second ahead, brakes or slides aside before they would touch, and makes room for one that is coming. Works under every manoeuvre, in both periods. */
  private clearOf(vx: number, vy: number): [number, number] {
    const p = this.pos, side = this.side; this.yieldFor = Math.max(0, this.yieldFor - 0.01);
    for (const q of this.r.sim.robots) {
      if (q === this.r || q.place.alliance !== this.alliance || q.tipped) continue; const [qx, qy] = q.pos, [ux, uy] = q.velocity, dx = p.x - qx, dy = p.y - qy, d = Math.hypot(dx, dy) || 1e-6; if (d > 1.5) continue;
      const lead = this.first(q), size = 0.5 + 0.13 * Math.abs(Math.sin(2 * (this.r.yaw - Math.atan2(dy, dx)))) * 0.5 + 0.13 * Math.abs(Math.sin(2 * (q.yaw - Math.atan2(dy, dx)))) * 0.5, keep = size + (lead ? 0.06 : 0.02);
      let low = d, when = 0, nx = dx / d, ny = dy / d; for (let t = 0.1; t <= (lead ? 0.7 : 0.4); t += 0.1) { const f = this.foresee(q, t), X = p.x + vx * t - (f ? f.x : qx + ux * t), Y = p.y + vy * t - (f ? f.y : qy + uy * t), e = Math.hypot(X, Y); if (e < low) { low = e; when = t; } }
      if (low >= keep) continue; const into = -(vx * nx + vy * ny); // speed towards it
      const may = when ? Math.max(0, (d - keep) / Math.max(0.15, when)) * 0.8 : 0, came = Math.max(0, ux * nx + uy * ny); if (into > may) { vx += nx * (into - may); vy += ny * (into - may); }
      if (d < keep + 0.05 + came * 0.35 && (lead || d < size)) { const out = Math.min(1.1, (keep + 0.05 - d) * 4 + came * 1.05), has = vx * nx + vy * ny; if (has < out) { vx += nx * (out - has); vy += ny * (out - has); } }
      if (this.match.phase === 'auton' && this.keepOut(p.x + vx * 0.25 + side * 0.16, p.y + vy * 0.25 + side * 0.16)) { const over = Math.max(0, side * (vx + vy)) / 2; vx -= side * over; vy -= side * over; }
      this.yieldFor = 0.25;
    } return [vx, vy];
  }
  /** It is giving way to a partner at this moment, so standing still does not mean that it is stuck; full drive without moving does, also next to a partner. */ get yielding() { return this.yieldFor > 0 && Math.hypot(this.cmd.x, this.cmd.y) < 0.5; }
  /** Sends a speed over the ground (m/s) and a turning speed (rad/s), ramped to what the tyres hold. */
  private push(vx: number, vy: number, w: number, grip = this.style.swift ? 7 : 3.6) {
    let twist = 0.45; if (this.hand.kind === 'fork' && this.hand.closed) { grip = 3; const k = Math.min(1, 0.7 / (Math.hypot(vx, vy) || 1)); vx *= k; vy *= k; w = clamp(w, -2.2, 2.2); twist = 0.08; if (this.r.liftIn < 0.8) { this.raise(this.o.gripZ + 0.05); vx = vy = w = 0; } /* off the floor first, or it stays behind */ } /* nothing holds a piece on the tines: a sudden turn tips it off */ [vx, vy] = this.clearOf(vx, vy); const c = this.cmd, dx = vx - c.x, dy = vy - c.y; let k = Math.min(1, (grip * (this.holo ? 1 : 1 - Math.min(0.5, this.r.liftIn / 40)) * 0.01) / Math.max(1e-9, Math.hypot(dx, dy))); if (this.r.liftIn > 6) { const y = this.r.yaw, a = Math.cos(y), b = Math.sin(y), v = this.r.velocity, side = v[0] * b - v[1] * a; k *= steady(this.r, (dx * a + dy * b) * k * 100, (dy * a - dx * b) * k * 100); const swing = Math.abs(w) * this.r.speed; if (swing > 1) w *= Math.max(0.3, steady(this.r, side * w, (v[0] * a + v[1] * b) * w)); } /* or a raised lift throws it over */ c.x += dx * k; c.y += dy * k; c.w += clamp(w - c.w, -twist, twist);
    if (this.holo) return driveField(this.r, this.r.heading, c.x / IN, c.y / IN, (-c.w * 180) / Math.PI);
    const yaw = this.r.yaw; driveRobot(this.r, (c.x * Math.cos(yaw) + c.y * Math.sin(yaw)) / IN, 0, (-c.w * 180) / Math.PI);
  }
  /** Turning speed that brings the robot round to a direction. */
  private turn(yaw: number, max = this.style.swift ? 9 - 3 * Math.min(1, this.r.speed / this.top) : 6) { const e = angle(yaw - this.r.yaw); return clamp(Math.sign(e) * Math.min(Math.abs(e) * 8, Math.sqrt(2 * 22 * Math.abs(e))), -max, max); }
  /** Straight at a point, no way-finding. `v` caps the speed, `end` is the speed to arrive with. */
  slide(to: Pt, yaw: number, v: number, end = 0) {
    const p = this.pos, d = far(p, to), s = Math.min(v, Math.max(d * 9, 0) + end, Math.sqrt(2 * 2.6 * d + end * end)); if (this.holo) return this.push(d > 1e-4 ? ((to.x - p.x) / d) * s : 0, d > 1e-4 ? ((to.y - p.y) / d) * s : 0, this.turn(yaw));
    // A tank steers along the line it wants, and only turns once it is there.
    const now = this.r.yaw, ahead = (to.x - p.x) * Math.cos(now) + (to.y - p.y) * Math.sin(now); if (d < 0.03) return this.forward(ahead * 6, this.turn(yaw, 4)); const to2 = Math.atan2(to.y - p.y, to.x - p.x), back = Math.abs(angle(to2 - yaw)) > Math.PI / 2, b = angle(to2 + (back ? Math.PI : 0) - now);
    this.forward((back ? -1 : 1) * s * Math.max(0, Math.cos(b)) ** 6, clamp(b * 8, -5, 5));
  }
  private forward(v: number, w: number) {
    if (this.loose) { const most = 1 / Math.max(0.16, this.r.speed); if (Math.abs(w) > most) { v *= (most / Math.abs(w)) ** 2; w = Math.sign(w) * most; } } // turns only as hard as it does not slide: brakes first
    const y = this.r.yaw; this.push(v * Math.cos(y), v * Math.sin(y), w); if (!this.holo) { const c = this.cmd, f = c.x * Math.cos(y) + c.y * Math.sin(y); c.x = f * Math.cos(y); c.y = f * Math.sin(y); } }
  // ---------- ground ----------
  /** Extra price of driving the robot's centre over a spot. */
  private price(goal: Pt, skip: string[], keep: Pt[] = [], shun?: Pt): Price {
    const board = this.board.read(), me = this.pos, near: { x: number; y: number; hard: number; soft: number; p: number }[] = [];
    if (!this.r.sim.bare) for (const g of GOALS) { const foe = g.color !== 'black' && g.color !== this.alliance; near.push({ x: g.x, y: g.y, hard: foe ? 0.36 : 0.265, soft: foe ? 0.5 : 0.40, p: foe ? 7 : 5 }); } // SG9
    for (const q of this.others()) { const [x, y] = q.pos, v = q.velocity, t = clamp(Math.hypot(x - me.x, y - me.y) / 2, 0, 0.5); near.push({ x: x + v[0] * t, y: y + v[1] * t, hard: 0.40, soft: 0.62, p: 6 }); }
    const save = this.match.phase === 'auton' ? new Set(board.units.flatMap(u => (u.cup !== null && u.loader === null ? ['cup' + u.cup, 'pin' + u.pin] : []))) : null; // in autonomous every standing load is worth keeping, for a partner too
    for (const l of board.loose) if (!skip.includes(l.id)) near.push(this.wanted.has(l.id) || save?.has(l.id) ? { x: l.x, y: l.y, hard: 0.23, soft: 0.42, p: 10 } : Math.max(Math.abs(l.x), Math.abs(l.y)) > 1.55 ? { x: l.x, y: l.y, hard: 0, soft: 0.36, p: 9 } /* along the wall it would sweep them into a loader */ : this.holo ? { x: l.x, y: l.y, hard: 0, soft: 0.24, p: 2.5 } : { x: l.x, y: l.y, hard: 0, soft: 0.26, p: 6 } /* a tank takes what it hits along to where it is going, and stands there with it */); const edge = HALF - 0.215; if (shun) near.push({ x: shun.x, y: shun.y, hard: 0.3, soft: 0.42, p: 5 });
    const foes = LOADERS.filter(l => l.alliance !== this.alliance);
    const off = (x: number, y: number) => { for (let i = 1; i < keep.length; i++) { const a = keep[i - 1], b = keep[i], dx = b.x - a.x, dy = b.y - a.y, t = clamp(((x - a.x) * dx + (y - a.y) * dy) / Math.max(1e-9, dx * dx + dy * dy), 0, 1); if (Math.hypot(x - a.x - t * dx, y - a.y - t * dy) < 0.13) return false; } return keep.length > 1; }; // leaving the way it is on has to be worth it
    // Everything is added cell by cell in the same order as if each cell went through the whole list, so that the sums are the same to the last bit. Only cells that a thing can reach are looked at.
    return () => {
      done.fill(0);
      { const x = goal.x, y = goal.y, r = 0.1, i0 = Math.max(0, cell(x - r) - 1), i1 = Math.min(N - 1, cell(x + r) + 1), j0 = Math.max(0, cell(y - r) - 1), j1 = Math.min(N - 1, cell(y + r) + 1); for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const dx = MID[i] - x, dy = MID[j] - y; if (Math.hypot(dx, dy) < r) done[j * N + i] = 1; } }
      const leave = this.holo ? 0.35 : 1.2, much = keep.length > 1;
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const x = MID[i], y = MID[j], k = j * N + i; let c = much && off(x, y) ? leave : 0; /* a tank would have to stop and turn */ if (Math.abs(x) > edge || Math.abs(y) > edge) c += 6; if (!done[k] && this.keepOut(x + this.side * 0.16, y + this.side * 0.16)) c += 60; sum[k] = c; }
      for (const n of near) { const x = n.x, y = n.y, r = n.soft, i0 = Math.max(0, cell(x - r) - 1), i1 = Math.min(N - 1, cell(x + r) + 1), j0 = Math.max(0, cell(y - r) - 1), j1 = Math.min(N - 1, cell(y + r) + 1); for (let j = j0; j <= j1; j++) { const dy = MID[j] - y; for (let i = i0; i <= i1; i++) { const dx = MID[i] - x; if (dy > r || dy < -r || dx > r || dx < -r) continue; const k = j * N + i; if (done[k]) continue; const d = Math.hypot(dx, dy); if (d < n.hard) sum[k] += 40 * (1.2 - d / n.hard) + 12; else if (d < r) sum[k] += n.p * (1 - (d - n.hard) / (r - n.hard)); } } }
      for (const l of foes) { const x = l.x, y = l.y, r = 0.6, i0 = Math.max(0, cell(x - r) - 1), i1 = Math.min(N - 1, cell(x + r) + 1), j0 = Math.max(0, cell(y - r) - 1), j1 = Math.min(N - 1, cell(y + r) + 1); for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const k = j * N + i; if (!done[k] && Math.hypot(MID[i] - x, MID[j] - y) < r) sum[k] += 8; } } // SG13
      for (let k = 0; k < N * N; k++) cost[k] = 1 + sum[k];
    };
  }
  private floods = [0, 1].map(() => ({ at: -9, far: new Float32Array(N * N) }));
  /** Metres of the way round everything between two spots. `k`: which of the two maps to use. It is refreshed four times a second; the choice of path does not need it faster. */
  private span(from: Pt, to: Pt, k: 0 | 1 = 0): number {
    const f = this.floods[k]; if (this.time - f.at > 0.2) { f.at = this.time; flood(from, this.price({ x: 9, y: 9 }, []), f.far); } return Math.max(far(from, to), Math.min(9, f.far[cell(to.y) * N + cell(to.x)]) - CELL);
  }
  /** How bad it would be to stand somewhere: 0 is free, 100 and more is impossible. */
  fits(p: Pose3, skip: string[] = [], reach = this.o.reach): number {
    const c = Math.cos(p.yaw), s = Math.sin(p.yaw), o = this.o, gap = (q: Pt, x0: number, x1: number, h: number) => { const dx = q.x - p.x, dy = q.y - p.y, u = dx * c + dy * s, v = dy * c - dx * s; return Math.hypot(u - clamp(u, x0, x1), v - clamp(v, -h, h)); };
    let bad = 0; for (const u of [o.tail, o.front]) for (const v of [-o.half, o.half]) if (Math.max(Math.abs(p.x + u * c - v * s), Math.abs(p.y + u * s + v * c)) > HALF - 0.004) bad += 100;
    if (Math.max(Math.abs(p.x + reach * c), Math.abs(p.y + reach * s)) > HALF - 0.004) bad += 100; if (this.keepOut(p.x + reach * c, p.y + reach * s) || [-0.18, 0.18].some(u => [-0.18, 0.18].some(v => this.keepOut(p.x + u * c - v * s, p.y + u * s + v * c)))) bad += 200;
    if (!this.r.sim.bare) for (const g of GOALS) { const d = gap(g, o.tail, o.front, o.half); if (d < (skip.includes('goal' + g.id) ? Math.min(0.074, o.gripX - o.front - 0.003) : 0.074)) bad += 100; if (!skip.includes('goal' + g.id)) { if (gap(g, o.front, reach, 0.085) < 0.09) bad += 100; else if (d < 0.1) bad += 0.3; } if (g.color !== 'black' && g.color !== this.alliance && Math.min(d, gap(g, o.front, reach, 0.085)) < 0.16) bad += 10; /* SG9 */ }
    LOADERS.forEach((l, i) => { if (skip.includes('load' + i)) return; const m = { x: l.x - Math.sign(l.x) * LOADER_BORE, y: l.y }; if (gap(m, o.front, reach, 0.085) < 0.06 || gap(m, o.tail, o.front, o.half) < 0.055) bad += 100; });
    for (const l of this.board.loose) { if (skip.includes(l.id)) continue; if (gap(l, o.front + 0.01, reach + 0.01, 0.08) < 0.035) bad += l.tall ? 5 : 1.2; else if (gap(l, o.tail, o.front, o.half) < 0.03) bad += 0.35; if (skip[0]?.startsWith('goal') && gap(l, o.front - 0.04, o.front + 0.06, o.half) < 0.045) bad += 14; }
    for (const q of this.others()) { const [x, y] = q.pos; if (gap({ x, y }, o.tail, reach, o.half) < 0.2) bad += 8; } return bad;
  }
  /** Rough seconds to drive somewhere. */
  eta(to: Pt, yaw?: number) {
    const v = this.top * this.style.speed * 0.8; if (this.loose && yaw !== undefined && far(this.pos, to) > 0.04) { // it turns to where it is going, and again when it is there
      const p = this.pos, way = Math.atan2(to.y - p.y, to.x - p.x), bend = (a: number) => Math.abs(angle(a - this.r.yaw)) + Math.abs(angle(yaw - a)), t = Math.min(bend(way), bend(way + Math.PI)); return this.span(p, to) / v + 0.35 + 0.35 * t;
    } const d = this.span(this.pos, to) / v, b = yaw === undefined ? 0 : Math.abs(angle(yaw - this.r.yaw)); return 0.35 + (this.holo ? Math.max(d, b / 5) + 0.06 * b : d + 0.35 * b);
  }
  /** Speed at which a robot that can slide gets round a corner of its way without swinging wide, with `rest` metres to go from there. */
  private corner(bend: number, rest: number) { const s = !!this.style.swift, v = Math.sqrt((s ? 0.35 : 0.26) / Math.max(1e-3, 1 / Math.max(0.05, Math.cos(bend / 2)) - 1)); return Math.max(0.35, s ? Math.min(v, (0.04 + 0.2 * rest) / (SLIP * Math.max(0.1, bend > 1.57 ? 1 : Math.sin(bend)))) : v); }
  /** Between a goal and the wall, where only a robot that stands square to the wall has room. */
  private slot(p: Pt, to?: Pt) { return GOALS.some(g => far(g, p) < 0.36) && (HALF - Math.max(Math.abs(p.x), Math.abs(p.y)) < 0.42 || (!!to && this.match.phase === 'auton' && this.board.read().units.some(u => u.cup !== null && u.loader === null && far(u, p) < 0.36 && far(u, to) > 0.45))); }
  /** The square direction that is nearest to how it stands, and if it can choose, to how it wants to stand. */
  private squared(yaw: number) { let pick = yaw, low = Infinity; for (let i = 0; i < 4; i++) { const a = angle((i * Math.PI) / 2), c = Math.abs(angle(a - this.r.yaw)) + 0.4 * Math.abs(angle(a - yaw)); if (c < low) { low = c; pick = a; } } return pick; }
  /** It still drifts sideways too fast to go straight on to a point. */
  private swings(on: Pt) { const p = this.pos, [vx, vy] = this.r.velocity, d = far(p, on) || 1; return this.holo && Math.abs(vx * (on.y - p.y) - vy * (on.x - p.x)) / d > 0.25; }
  /** Extra seconds for standing close to a partner, or to where it is going: one of the two would have to give way. */
  private crowd(p: Pt): number { let c = 0; for (const q of this.r.sim.robots) if (q !== this.r && q.place.alliance === this.alliance) { const [x, y] = q.pos, to = drivers.get(q)?.aim ?? { x, y }; c += 4 * Math.max(0, 0.75 - far(p, { x, y })) + 6 * Math.max(0, 0.75 - far(p, to)); } return c; }
  /** Best way to stand with the claw over a spot. `like` pulls the choice towards a direction. */
  stance(p: Pt, reach: number, skip: string[], back: number, like?: number): (Pose3 & { bad: number }) | null {
    let pick: (Pose3 & { bad: number }) | null = null, low = Infinity; this.board.read();
    for (let i = 0; i < 24; i++) { const yaw = angle((i * Math.PI) / 12), q = { x: p.x - reach * Math.cos(yaw), y: p.y - reach * Math.sin(yaw), yaw }, pre = { x: q.x - back * Math.cos(yaw), y: q.y - back * Math.sin(yaw), yaw }; let bad = this.fits(q, skip, reach); if (bad >= 100) continue; bad += this.fits(pre, skip, reach) * 0.7; if (bad >= 60) continue; if (!this.holo && !this.r.sim.bare && GOALS.some(g => far(g, pre) < Math.hypot(this.o.half, this.o.front) + 0.05)) bad += 5; /* it has to turn there, and a corner would catch on the goal */
      const c = this.eta(pre, yaw) + this.crowd(pre) + bad * 0.5 + (like === undefined ? 0 : Math.abs(angle(yaw - like)) * 0.5); if (c < low) { low = c; pick = { ...q, bad }; } } return pick;
  }
  // ---------- driving about ----------
  /** True after half a second of pushing without getting anywhere. */
  private stuck(want: number) { if (this.yielding) want = 0; const v = this.r.speed + Math.abs(this.r.velocity[2]) * 0.1; this.still = want > 0.12 && v < 0.05 ? this.still + 0.01 : Math.max(0, this.still - 0.03); if (this.still < 0.45) return false; this.still = 0; return true; }
  /** Too few wheels reach the floor: it sits on a goal, or lies tilted on a cup under its frame. */ get aloft() { const n = this.r.normal.filter(n => n > 5).length; return !this.r.normal.some(n => n > 1) || (this.r.mat[8] < 0.975 && n < 3 && this.r.speed < 0.06); }
  private rocked = 0;
  /** Hops itself off a goal or a piece: throws the lift up and down, which takes the weight off what it lies on for a moment, while the wheels spin or pull. Tries another way when one does not help, and goes on with the next one when it has to start again. Eases off before it tips over. */
  *rock(): Task {
    const r = this.r, flat = r.mat[8], ways = this.holo ? ROCK : ROCK.map(([lo, hi, up, dn, dir, spin, back, sec]) => [lo, hi, up, dn, dir < 0 ? -1 : dir > 2 && dir < 6 ? 4 : 0, spin, back, sec]);
    for (let k = 0, down = 0; k < 4 && down < 0.1; k++, this.rocked++) { const [lo, hi, up, dn, dir, spin, back, sec] = ways[this.rocked % ways.length]; for (let t = 0; t < sec && down < 0.1; t += 0.01) { const sign = back && Math.floor(t / back) % 2 ? -1 : 1, v = dir < 0 ? 0 : 1.8 * sign, a = (dir * Math.PI) / 4; down = this.aloft || r.mat[8] < 0.985 ? 0 : down + 0.01; setLift(r, t % (up + dn) < up && r.mat[8] > flat - 0.12 ? Math.min(hi, r.kin.topIn) : lo); if (this.holo) this.push(v * Math.cos(a + r.yaw), v * Math.sin(a + r.yaw), spin, 12); else this.forward(v * Math.cos(a), spin * 0.7); yield; } } this.wayAt = -9; if (!this.aloft) this.rocked = 0; return !this.aloft;
  }
  /** Backs out of whatever holds the robot: towards the most open side, turning a little on the way. */
  *free(): Task {
    this.freed++; if (this.inLoader() !== null) yield* this.leaveLoader(); else if (this.inStack(0.14)) yield* this.backOff(this.r.yaw, this.grip.z); const p = this.pos, yaw = this.r.yaw, n = this.freed;
    const ways = Array.from({ length: 12 }, (_, i) => yaw + (i * Math.PI) / 6).filter((_, i) => this.holo || i % 6 === 0).map(a => { const q = { x: p.x + 0.28 * Math.cos(a), y: p.y + 0.28 * Math.sin(a), yaw }; return { a, c: Math.min(60, this.fits(q)) * 0.2 + this.rand() * 3 + (this.held.some(h => far(h, q) < 0.2) ? 6 : 0) }; }).sort((a, b) => a.c - b.c); this.held.push(p); if (this.held.length > 4) this.held.shift();
    const wide = this.reach > this.hand.at(0)[0] + 0.03; // an arm on its way up reaches further forward: lowered again, it no longer wedges the robot between a goal and the wall
    // Try each way for a moment and carry on where the robot really moves.
    for (let k = 0; k < Math.min(8, ways.length * 2); k++) {
      const dir = ways[k % ways.length].a, from = this.pos, face = this.r.yaw, to = { x: from.x + 0.3 * Math.cos(dir), y: from.y + 0.3 * Math.sin(dir) }, spin = this.safe(((n + k) % 2 ? 1 : -1) * 0.5), up = wide ? this.o.gripZ : this.grip.z + (k > 3 ? 0.04 : 0); let moved = true;
      for (let t = 0; t < 0.55 && far(this.pos, to) > 0.05; t += 0.01) { if (this.holo) this.push(1.1 * Math.cos(dir), 1.1 * Math.sin(dir), spin * 3, 9); else this.forward((Math.cos(dir - yaw) > 0 ? 1 : -1) * 0.9, spin * 3); if (wide || k > 3) this.raise(up); yield; if (t > 0.24 && far(this.pos, from) < 0.025 && Math.abs(angle(this.r.yaw - face)) < 0.12) { moved = false; break; } }
      if (moved) break;
    } this.wayAt = -9; return true;
  }
  /** True when the claw is round, or would sweep through, what stands on a goal. */
  private inStack(gap: number, skip: string[] = [], yaw = this.r.yaw) { if (this.r.sim.bare) return false; const p = this.pos, R = this.reach, c = Math.cos(yaw), s = Math.sin(yaw); return GOALS.some(g => { if (skip.includes('goal' + g.id)) return false; const dx = g.x - p.x, dy = g.y - p.y, u = dx * c + dy * s, v = dy * c - dx * s; return Math.hypot(u - clamp(u, 0.17, R + 0.03), v) < gap; }); }
  /** The loader the claw is in, if any. */
  private inLoader() { const g = this.grip; const i = LOADERS.findIndex(l => Math.abs(g.x - l.x) < 0.17 && Math.abs(g.y - l.y) < 0.13); return i < 0 ? null : i; }
  /** Out of a loader the way it came in, with the sleeve held up. */
  private *leaveLoader(): Task {
    const i = this.inLoader(); if (i === null) return true; const l = LOADERS[i], s = this.r.sim, p = this.pos, to = { x: p.x - Math.sign(l.x) * 0.2, y: p.y }, yaw = this.r.yaw, own = l.alliance === this.alliance, was = s.sleeveUp[i]; if (own) s.sleeveUp[i] = true;
    for (let t = 0; t < 1.2 && far(this.pos, to) > 0.04; t += 0.01) { if (this.holo) this.slide(to, yaw, 1, 0.3); else this.forward(-0.7, 0); yield; } if (own) s.sleeveUp[i] = was && this.inLoader() !== null; return true;
  }
  /** Comes up to a loader, clears it if something lies in it, has a load dropped in unless one is waiting, and takes it. */
  *collect(i: number, drop: () => void, /** what waits there could not be taken: throw it out first */ stuck = false, /** a cup without a pin */ empty = false): Task {
    const l = LOADERS[i], bore = { x: l.x - Math.sign(l.x) * LOADER_BORE, y: l.y }, find = () => this.board.read()[empty ? 'empties' : 'units'].find(q => q.loader === i && q.cup !== null && far(q, bore) < 0.03);
    const junk = () => !find() && this.board.read().loose.some(q => [-1, 0, 1].some(k => Math.abs(q.x + k * q.ax - l.x) < 0.125 && Math.abs(q.y + k * q.ay - l.y) < 0.09));
    if (stuck) yield* this.sweep(i, true); let u = find(); for (let n = 0; !u; n++) {
      if (junk()) yield* this.sweep(i);
      let fed = !!junk(), wait0 = 0; const feed = () => { if (!fed && this.style.speed > 0.7 && far(this.pos, bore) < 1.1 && !find() && !junk()) { fed = true; drop(); wait0 = this.time; } }, at = this.dock({ ...bore, loader: i }), hold = { x: at.x - 0.17 * Math.cos(at.yaw), y: at.y - 0.17 * Math.sin(at.yaw), yaw: at.yaw }; if (!(yield* this.go(hold, { near: 0.12, turn: 0.4, limit: 5, skip: ['load' + i], lift: () => { this.raise(0.082 + HIGH); feed(); }, soon: this.holo ? undefined : () => this.headOn({ ...bore, loader: i }, this.o.gripX) }))) return false;
      if (!wait0 && junk()) { if (n < 2) continue; this.why = 'something lies in the loader'; return false; } if (!wait0) { drop(); wait0 = this.time; } for (let t = 0; t < 1.5 && !u; t += 0.01) { if (this.time - wait0 > 0.35) u = find(); if (u) break; if (this.holo) this.stop(); else this.forward(0, this.r.speed > 0.35 ? 0 : this.turn(Math.atan2(bore.y - this.pos.y, bore.x - this.pos.x), 5)); yield; } if (!u) { this.why = 'no load came'; return false; }
    } return yield* this.grab(u);
  }
  /** Where to stand for the claw to be `side` metres from a loader towards the corner and `out` from the wall, with the body turned away from the corner. */
  private lane(i: number, side: number, out: number, tilt = 0.45): Pose3 { const l = LOADERS[i], yaw = angle((l.x < 0 ? Math.PI : 0) + Math.sign(l.x * l.y) * tilt), R = this.reach; return { x: l.x - Math.sign(l.x) * out - R * Math.cos(yaw), y: l.y + Math.sign(l.y) * side - R * Math.sin(yaw), yaw }; }
  /** Clears the front of a loader: slides the closed claw across it towards the corner and pushes along whatever lies there. With nothing to save in the loader it raises the sleeve and goes along the wall. */
  *sweep(i: number, all = false): Task {
    if (!this.holo) return yield* this.tankSweep(i, all); const l = LOADERS[i], sy = Math.sign(l.y), low = this.o.gripZ, sim = this.r.sim, full = () => this.board.read().units.some(u => u.loader === i && u.cup !== null), yaw = this.lane(i, 0, 0).yaw;
    const mess = (inside: boolean) => this.board.read().loose.filter(q => { const a = Math.abs(q.x - l.x), b = (q.y - l.y) * sy; return a < 0.4 && b > -0.2 && b < 0.13 && (inside || !(a < 0.075 && Math.abs(b) < 0.03)); });
    for (let n = 0; n < 2; n++) {
      if (!(yield* this.go(this.lane(i, -0.2, 0.2), { near: 0.07, turn: 0.15, limit: 4, skip: ['load' + i], lift: () => this.raise(low + 0.1) }))) return false; const deep = all || !full(); if (!mess(deep).length) break;
      this.hand.take(); if (deep) sim.sleeveUp[i] = true; const out = deep ? 0.075 : 0.155, a = this.lane(i, -0.21, out), b = this.lane(i, 0.13, out);
      for (let t = 0; t < 0.6 && (far(this.pos, a) > 0.03 || !this.at(low, 0.02)); t += 0.01) { this.raise(low); this.slide(a, yaw, 0.8); yield; }
      for (let t = 0, idle = 0; t < 1.3 && far(this.pos, b) > 0.03 && idle < 0.15; t += 0.01) { this.slide(b, yaw, 1); idle = t > 0.15 && this.r.speed < 0.05 ? idle + 0.01 : 0; yield; }
      this.hand.drop(); const p = this.pos, c = this.lane(i, 0, 0.3), off = { x: p.x + (c.x - b.x), y: p.y + (c.y - b.y) }; for (let t = 0; t < 0.5 && far(this.pos, off) > 0.05; t += 0.01) { this.slide(off, yaw, 1.2, 0.4); yield; } sim.sleeveUp[i] = false;
    } return true;
  }
  /** The same for a robot that cannot slide: drives up to a piece, pinches it, backs out and turns it away. */
  private *tankSweep(i: number, all = false): Task {
    const l = LOADERS[i], sx = Math.sign(l.x), sim = this.r.sim, z = this.o.gripZ, reach = this.reach, tried = new Set<string>();
    for (let n = 0; n < 2; n++) {
      const o = this.board.read().loose.filter(q => { const a = Math.abs(q.x - l.x), b = Math.abs(q.y - l.y); return !tried.has(q.id) && a < 0.32 && b < 0.13 && (all || !(q.tall && a < 0.09 && b < 0.04)); }).sort((a, b) => Math.abs(a.x) - Math.abs(b.x))[0]; if (!o) break; tried.add(o.id); this.hand.drop(); sim.sleeveUp[i] = true;
      const yaw = sx < 0 ? angle(Math.PI + clamp(-(o.y - l.y) * 1.5, -0.3, 0.3)) : clamp((o.y - l.y) * 1.5, -0.3, 0.3), at = (gap: number) => ({ x: o.x - (gap + reach) * Math.cos(yaw), y: o.y - (gap + reach) * Math.sin(yaw) });
      if (!(yield* this.go({ ...at(0.15), yaw }, { near: 0.045, turn: 0.1, limit: 5, skip: ['load' + i, o.id], lift: () => this.raise(z), ready: () => this.at(z, 0.015) }))) break;
      for (let t = 0; t < 0.8 && far(this.pos, at(0)) > 0.02; t += 0.01) { const p = this.pos, y = this.r.yaw; this.forward(clamp(((o.x - p.x) * Math.cos(y) + (o.y - p.y) * Math.sin(y) - reach) * 6, -0.3, 0.6), clamp(angle(Math.atan2(o.y - p.y, o.x - p.x) - y) * 6, -2, 2)); yield; } this.hand.take(); yield* this.wait(0.16, () => this.stop());
      const p = this.pos; for (let t = 0; t < 1.2 && far(this.pos, p) < 0.45; t += 0.01) { this.raise(z + 0.03); this.forward(-0.9, 0); yield; }
      const away = angle(yaw + (Math.sign(l.y) * -sx > 0 ? -1.4 : 1.4)); for (let t = 0; t < 1 && Math.abs(angle(away - this.r.yaw)) > 0.2; t += 0.01) { this.forward(0, this.turn(away, 5)); yield; }
      this.hand.drop(); yield* this.wait(0.12 + this.hand.lag, () => this.stop()); yield* this.backOff(this.r.yaw, z + 0.03);
    } sim.sleeveUp[i] = false; return true;
  }
  /** Pieces in the way of the best stance at a loader. */
  clutter(i: number) { const l = LOADERS[i]; return this.dock({ x: l.x - Math.sign(l.x) * LOADER_BORE, y: l.y, loader: i }).block; }
  /** Stops a turn that would carry the claw through a stack. */
  private safe(w: number) { return Math.abs(w) > 0.05 && this.inStack(0.11, [], this.r.yaw + Math.sign(w) * 0.2) && !this.inStack(0.11) ? 0 : w; }
  /** Whether a tank can simply turn to something and drive straight at it: nothing in the way, and no goal to clip while it turns. */
  private direct(q: Pt, reach: number, skip: string[]): boolean {
    if (this.holo) return false; this.board.read(); const p = this.pos, d = far(p, q), yaw = Math.atan2(q.y - p.y, q.x - p.x); if (d > 1.6 || d < reach + 0.03) return false; if (this.inStack(0.1, skip) || this.inLoader() !== null) return false;
    if (GOALS.some(g => !this.r.sim.bare && far(g, p) < 0.3 && far(g, q) > 0.01)) return false; const n = Math.max(1, Math.ceil((d - reach) / 0.12)); for (let i = 0; i <= n; i++) { const k = (i / n) * (d - reach); if (this.fits({ x: p.x + k * Math.cos(yaw), y: p.y + k * Math.sin(yaw), yaw }, skip, reach) > (i ? 2.5 : 8)) return false; } return true;
  }
  /** The same for a load in a loader: a tank only has to stand roughly in front of it. */
  private headOn(u: Pt & { loader: number | null }, reach: number): boolean {
    if (this.holo) return false; const l = LOADERS[u.loader!], p = this.pos, d = far(p, u), yaw = Math.atan2(u.y - p.y, u.x - p.x), off = angle(yaw - (l.x < 0 ? Math.PI : 0)) * Math.sign(l.x * l.y); if (d > reach + 0.6 || d < reach + 0.06 || off > 0.45 || off < -0.15 || this.docked(u, reach, yaw).bad >= 1.5 || this.inStack(0.1)) return false;
    const skip = ['load' + u.loader], n = Math.ceil((d - reach) / 0.12); for (let i = 0; i < n; i++) { const k = (i / n) * (d - reach); if (this.fits({ x: p.x + k * Math.cos(yaw), y: p.y + k * Math.sin(yaw), yaw }, skip, reach) >= 14) return false; } return true;
  }
  /** Speed of a straight run-in that ends `ahead` metres further on. */ private runIn(ahead: number, last: number) { return ahead <= 0 ? Math.max(-0.4, ahead * 6) : Math.min(ahead * 6, Math.max(last, Math.sqrt(2 * 2.2 * Math.max(0, ahead - this.r.speed * SLIP))), this.top * 0.85 * this.style.speed); }
  /** A tank cannot slide into line, but it does not have to: from anywhere near the start of its run-in it turns until the target is dead ahead. `reach` is how far ahead of its middle it holds things. */
  private *face(target: () => Pt, reach: number, lift: () => void, ready: () => boolean = () => true): Task {
    for (let t = 0, ok = 0, apart = false; t < 1.8; t += 0.01) {
      const p = this.pos, q = target(), b = angle(Math.atan2(q.y - p.y, q.x - p.x) - this.r.yaw), room = far(p, q) - reach; ok = Math.abs(b) < 0.07 && Math.abs(this.r.velocity[2]) < 1 && this.r.speed < 0.25 && room > 0.045 && ready() ? ok + 0.01 : 0; if (ok > 0.02) return true;
      lift(); if (room < 0.075 && Math.abs(Math.cos(b)) > 0.35 && Math.abs(b) > 0.12) apart = true; else if (room > 0.12) apart = false; // too close to turn: straight away from it first, or the claw would sweep it aside
      if (apart) this.forward(-Math.sign(Math.cos(b)) * 0.7, 0); else if (Math.abs(b) > 0.3 && this.r.speed > 0.35) this.forward(0, 0); else this.forward(room < 0.05 ? -0.4 : 0, this.turn(this.r.yaw + b, 7)); yield;
    } return Math.abs(angle(Math.atan2(target().y - this.pos.y, target().x - this.pos.x) - this.r.yaw)) < 0.2;
  }
  /** A tank turning on the spot. With a goal in the way of its hand it makes room first, or goes round the other side. */
  private spin(b: number) {
    const w = this.turn(this.r.yaw + b, 7); if (this.safe(w) !== 0 || Math.abs(w) <= 0.05) return this.forward(0, w); const p = this.pos, y = this.r.yaw, back = { x: p.x - 0.1 * Math.cos(y), y: p.y - 0.1 * Math.sin(y), yaw: y };
    if (this.fits(back) < 100 + (this.fits({ ...p, yaw: y }) >= 100 ? 100 : 0)) this.forward(-0.7, 0); else this.forward(0, this.safe(-Math.sign(w) * 4) || w);
  }
  /** Whether the claw can turn straight to a direction from here without meeting a stack. */
  private sweeps(yaw: number) { const e = angle(yaw - this.r.yaw), n = Math.ceil(Math.abs(e) / 0.2); for (let i = 1; i <= n; i++) if (this.inStack(0.11, [], this.r.yaw + (e * i) / n)) return false; return true; }
  /** when the route was last worked out */ private planned = 0;
  /** Drives round everything to a pose. `near` is how close counts as there. */
  *go(to: Pose3, o: { near?: number; turn?: number; skip?: string[]; limit?: number; /** a piece it is about to pick up, and must not brush against on the way */ shun?: Pt; lift?: () => void; ready?: () => boolean; /** where it carries straight on to from there, so that it need not stop */ on?: Pt; /** true once there is no point in going on */ quit?: () => boolean; /** a tank that can already turn to its target and drive straight at it need not go to the very spot */ soon?: () => boolean } = {}): Task {
    const near = o.near ?? 0.03, start = this.time, limit = o.limit ?? 9; let tries = 0, mark = { ...this.pos, yaw: this.r.yaw, at: this.time }, lame = false; this.aim = { x: to.x, y: to.y }; if (this.inStack(0.1, o.skip)) yield* this.leaveStack(o.skip); if (this.inLoader() !== null && !o.skip?.some(k => k.startsWith('load'))) yield* this.leaveLoader();
    for (;;) {
      o.lift?.(); const p = this.pos, d = far(p, to), e = Math.abs(angle(to.yaw - this.r.yaw)); if (d < near && e < (o.turn ?? 0.06) && (o.ready?.() ?? true) && !(o.on && this.swings(o.on))) return true; if (this.time - start > limit) { this.why = 'drive took too long'; return false; } if (o.quit?.()) { this.why = 'lost it on the way'; return false; }
      if (this.time - this.wayAt > 0.2 || far(this.wayTo, to) > 0.02) { if (o.soon?.()) return true; if (!this.spot_ || far(this.wayTo, to) > 0.02 || this.time - this.planned > 1 || this.wayAt < 0 /* a tank finishes its turn first: next to a goal the ways round either side cost the same, and changing its mind each time it would turn to and fro */) { this.planned = this.time; this.way = route(p, to, this.price(to, o.skip ?? [], far(this.wayTo, to) < 0.15 && this.time - this.wayAt < 0.4 ? this.way : [], o.shun), this.holo ? 0 : this.loose ? 0.2 : 0.1); } this.wayAt = this.time; this.wayTo = { x: to.x, y: to.y }; }
      const w = this.way; while (w.length > 2 && (far(p, w[1]) < (this.loose ? 0.15 : 0.09) || (w[2].x - w[1].x) * (p.x - w[1].x) + (w[2].y - w[1].y) * (p.y - w[1].y) > 0)) w.shift();
      const last = w.length <= 2, wide = last && this.holo && o.on && this.style.swift && e > 0.2 ? Math.min(0.1, (e - 0.2) * 0.25) / (far(to, o.on) || 1) : 0, n = wide ? { x: to.x + (to.x - o.on!.x) * wide, y: to.y + (to.y - o.on!.y) * wide } /* keeps off until it has turned, or the claw would sweep what it wants aside */ : w[1] ?? to; let left = far(p, n), v = this.top * 0.95 * this.style.speed; for (let i = 1; i < w.length - 1; i++) left += far(w[i], w[i + 1]);
      if (!last) { const a = Math.atan2(n.y - p.y, n.x - p.x), b = Math.atan2(w[2].y - n.y, w[2].x - n.x), bend = Math.abs(angle(b - a)); v = Math.min(v, Math.sqrt((this.loose ? (bend > 0.3 ? 0.12 : 0.9) : this.holo ? this.corner(bend, left - far(p, n)) : v * Math.max(0.25, 1 - bend * 0.7)) ** 2 + 2 * 2.6 * Math.max(0, far(p, n) - (this.loose ? this.r.speed * SLIP : 0)))); } if (o.on && this.style.swift) { const f = far(to, o.on), a = Math.atan2(o.on.y - to.y, o.on.x - to.x), b = Math.atan2(to.y - w[w.length - 2].y, to.x - w[w.length - 2].x); left += Math.min(f, 0.12) * Math.max(0, Math.cos(angle(a - b))) ** 2; } const rest = Math.max(0, left - this.r.speed * SLIP); v = Math.min(v, Math.sqrt(2 * (this.style.swift ? 3.5 : 2.6) * rest) + 0.02 + Math.min(0.1, left), left * 9);
      if (this.holo) { // near a goal the claw leads or trails, so it does not sweep through a stack
        let yaw = to.yaw; if (left > 0.5 && !this.sweeps(yaw)) { const tip = { x: p.x + (this.o.reach + 0.03) * Math.cos(yaw), y: p.y + (this.o.reach + 0.03) * Math.sin(yaw) }; if (!this.r.sim.bare && GOALS.some(g => Math.hypot(g.x - tip.x, g.y - tip.y) < 0.2 || Math.hypot(g.x - p.x, g.y - p.y) < 0.36)) { const a = Math.atan2(n.y - p.y, n.x - p.x); yaw = Math.abs(angle(a - this.r.yaw)) < 1.9 ? a : a + Math.PI; } }
        const dd = Math.max(1e-6, far(p, n)), f = Math.min(1, 0.25 / dd); if (left > 0.25 && !this.r.sim.bare && (this.slot(p, to) || this.slot({ x: p.x + (n.x - p.x) * f, y: p.y + (n.y - p.y) * f }, to))) yaw = this.squared(yaw); let w1 = this.turn(yaw); if (this.style.swift && left > 0.3) { const most = Math.max(2, (1.6 * Math.abs(angle(yaw - this.r.yaw)) * v) / left); w1 = clamp(w1, -most, most); } /* turning takes the wheels' speed away from driving: only as fast as it has to */ if (left > 0.5 && Math.abs(w1) > 0.05 && this.safe(w1) === 0) { w1 = this.safe(this.turn(yaw + Math.PI)); v *= 0.25; } /* a goal is in the way of the claw: round the other side, and not into it */ this.push(((n.x - p.x) / dd) * v, ((n.y - p.y) / dd) * v, this.safe(w1));
      } else if (last && d < Math.max(0.05, near - 0.03)) this.forward(((to.x - p.x) * Math.cos(this.r.yaw) + (to.y - p.y) * Math.sin(this.r.yaw)) * 5, o.turn === undefined || o.turn < 1 ? this.turn(to.yaw, 5) : 0);
      else { const a = Math.atan2(n.y - p.y, n.x - p.x), off = Math.abs(angle(a - this.r.yaw)), end = w.length > 1 ? Math.atan2(to.y - w[w.length - 2].y, to.x - w[w.length - 2].x) : a, round = (r: number) => Math.abs(angle(a + r - this.r.yaw)) + Math.abs(angle(to.yaw - end - r)) /* turning at both ends, forwards or backwards */, back = last && left < 0.6 && o.turn !== undefined && o.turn < 1 ? Math.abs(angle(a - to.yaw)) > 1.6 : this.r.speed > 0.3 || left < 0.3 ? off > (this.rear ? 1.4 : 1.75) : round(Math.PI) < round(0) + (this.rear ? 0.5 : -0.5), b = angle(a + (back ? Math.PI : 0) - this.r.yaw); this.rear = back;
        this.spot_ = Math.abs(b) > (this.spot_ ? 0.12 : this.loose ? 0.3 : left < 0.3 ? 0.6 : 1.1); if (this.spot_) { if (this.loose && this.r.speed > 0.35) this.forward(0, 0); /* brakes first: once it turns, its wheels no longer hold it */ else this.spin(b); } else this.forward((back ? -1 : 1) * v * Math.max(0, Math.cos(b)) ** (this.loose ? 2 : 4), this.loose ? clamp(b * 5, -1.5, 1.5) : clamp(b * 8, -5.5, 5.5)); }
      if (this.time - mark.at > 1.4) { lame = !this.yielding && d > near + 0.08 && far(p, mark) < 0.05 && Math.abs(angle(this.r.yaw - mark.yaw)) < 0.12; mark = { ...p, yaw: this.r.yaw, at: this.time }; } /* it trembles and gets nowhere */
      if (this.stuck(Math.max(v, 0.2)) || lame) { lame = false; if (d < near + 0.03 && e < (o.turn ?? 0.06) + 0.15 && (o.ready?.() ?? true)) return true; if (++tries > 3) { this.why = 'boxed in'; return false; } yield* this.free(); } yield;
    }
  }
  // ---------- arm ----------
  /** Height of the grip above the floor, metres, to lift inches. */
  private inches(z: number) { return clamp((z - this.o.gripZ) / IN, 0, this.r.kin.topIn); }
  /** seconds for which the lift stays up because it came down on something */ private propped = 0;
  raise(z: number) { if (this.hand.kind === 'above' && this.hand.closed && this.r.speed > 0.3) z = Math.max(z, 0.19); /* a piece hangs down below it: on the way it must not trail over the floor */ let to = this.inches(z); const low = this.r.liftIn; this.propped = this.hand.kind !== 'above' && to < low - 0.3 && this.r.mat[6] > 0.05 && Math.abs(this.r.liftV) < 0.03 ? 0.3 : Math.max(0, this.propped - 0.01); if (this.propped) to = Math.max(to, Math.min(this.r.kin.topIn, low + 1.5)); /* a lift that presses on a piece tips its own robot over. An intake from above has to press */ if (this.r.mat[6] < -0.16 && this.hand.kind !== 'above') to = Math.max(0, Math.min(to, low - 2)); /* nose down: the claw is caught under something, and lifting on would throw the robot on its face */ if (this.hand.kind === 'fork' && this.hand.closed) { const now = this.r.liftIn, e = to - this.lifting; if (Math.abs(this.lifting - now) > 1.5) this.lifting = now; this.lifting += clamp(e, -0.02 - Math.min(0.1, Math.abs(e) * 0.04), 0.02 + Math.min(0.16, Math.abs(e) * 0.06)); } /* gently, or what lies on the tines hops off */ else this.lifting = to; setLift(this.r, this.lifting); }
  at(z: number, tol = 0.012) { return Math.abs(this.r.liftIn - this.inches(z)) * IN < tol; }
  get grip() { const [gx, gz] = this.hand.at(this.r.liftQ), p = this.r.pos, y = this.r.yaw; return { x: p[0] + gx * Math.cos(y), y: p[1] + gx * Math.sin(y), z: gz + p[2] }; }
  private *wait(sec: number, each?: () => void): Task { for (let t = 0; t < sec; t += 0.01) { each?.(); yield; } return true; }
  /** Something sits in an open hand that cannot feel it: a piece that did not come off a fork, or one that rollers have half pulled in. */
  private stowaway(): boolean { const g = this.grip, s = this.r.sim, near = (o: Parameters<typeof s.state>[0]) => { const p = s.state(o).p; return Math.hypot(p[0] - g.x, p[1] - g.y) < 0.045 && Math.abs(p[2] - g.z) < 0.055 && !GOALS.some(q => Math.hypot(q.x - p[0], q.y - p[1]) < 0.06); }; return this.hand.kind !== 'claw' && !this.hand.closed && (s.pins.some(near) || s.cups.some(near)); }
  /** Picks a unit up. */
  /** Its intake that runs through the robot, when it has one. */ get floor(): ThroughLive | null { return (this.floor_ ??= [this.r.mechs.find(k => k.live instanceof ThroughLive)?.live as ThroughLive ?? null])[0]; }
  private floor_: [ThroughLive | null] | null = null; private scoopAt = -9;
  /** Where to stand, back first, to run the intake over a piece that lies on the floor, and which way it ends up if nothing turns it over. `out`: metres before it gets there. */
  behind(u: Pt & { id: string }, out = 0.17): (Pose3 & { far: number }) | null {
    const f = this.floor; if (!f || Math.max(Math.abs(u.x), Math.abs(u.y)) > HALF - 0.03) return null; const d = -f.lane.from, me = this.pos, edge = HALF - 0.24, all = this.board.read().loose; let best: (Pose3 & { far: number }) | null = null;
    for (let i = 0; i < 24; i++) {
      const yaw = angle((i * Math.PI) / 12), c = Math.cos(yaw), s = Math.sin(yaw), at = (k: number) => ({ x: u.x + (d + k) * c, y: u.y + (d + k) * s }), far_ = at(out), stop = at(-0.05); if (Math.abs(far_.x) > edge || Math.abs(far_.y) > edge || [far_, stop].some(p => this.keepOut(p.x, p.y))) continue;
      if (GOALS.some(g => [far_, at(0), stop].some(p => far(g, p) < (g.color !== 'black' && g.color !== this.alliance ? 0.42 : 0.33)) || far(g, u) < 0.17) || LOADERS.some(l => far(l, u) < 0.2) || this.others().some(q => far({ x: q.pos[0], y: q.pos[1] }, at(0.05)) < 0.55)) continue;
      if (all.some(o => o.id !== u.id && far(o, u) < 0.6 && Math.abs(-(o.x - u.x) * s + (o.y - u.y) * c) < 0.13 && (o.x - u.x) * c + (o.y - u.y) * s > -0.1)) continue; const cost = far(me, far_) + 0.12 * Math.abs(angle(yaw - this.r.yaw)); if (!best || cost < best.far) best = { ...far_, yaw, far: cost };
    } return best;
  }
  /** Takes a piece that lies on the floor with the intake: backs over it, lets it come through and closes the claw on it. `up`: the end of its axis that has to be on top. */
  *scoop(id: string, up: 1 | -1): Task {
    const f = this.floor!, r = this.r, cup = id.startsWith('cup'), obj = r.sim[cup ? 'cups' : 'pins'][+id.slice(3)], had = f.passed, spot = () => { const [x, y] = r.sim.state(obj).p; return { x, y, id }; }, low = () => this.raise(this.o.gripZ), first = spot(), st = this.behind(first); if (!st) { this.why = 'no room to stand'; return false; }
    this.hand.ready(); if (!(yield* this.go(st, { near: 0.06, turn: 0.12, limit: 6, skip: [id], lift: low, quit: () => far(spot(), first) > 0.1 }))) return false;
    for (let t = 0; t < 2.2 && !f.load; t += 0.01) { this.scoopAt = this.time; f.aim = up; f.run(100); low(); this.hand.ready(); const p = this.pos, q = spot(), b = angle(Math.atan2(p.y - q.y, p.x - q.x) - r.yaw); if (far(p, q) < -f.lane.from - 0.09) break; this.forward(-0.5, clamp(b * 6, -2.5, 2.5)); yield; }
    if (!f.load) { this.why = 'the intake missed it'; this.stop(); return false; }
    for (let t = 0; t < 3 && f.passed === had && f.load; t += 0.01) { this.scoopAt = this.time; f.run(100); low(); this.hand.ready(); if (t < 0.25) this.forward(0.25, 0); else if (t > 1.2 && t < 1.7) this.forward(-0.3, 0); /* something stands where the claw is */ else this.stop(); yield; } if (f.passed === had) { this.why = 'it did not come through'; return false; } f.run(0);
    const z = r.sim.state(obj).p[2] + (cup ? 0 : PIN_GRIP); yield* this.wait(0.3, () => { this.raise(z); this.stop(); }); this.hand.take(); yield* this.wait(0.2 + this.hand.lag, () => { this.raise(z); this.stop(); }); const h = this.board.held(r); return (cup ? h.cup : h.pin) === +id.slice(3);
  }
  *grab(u: Unit, like?: number): Task {
    if (this.stowaway() && far(this.grip, u) > 0.1) { this.hand.take(); yield; if (Object.values(this.board.held(this.r)).some(k => k !== null)) { this.why = 'its hand is not empty'; return false; } }
    if (u.loader !== null && u.cup !== null) u = { ...u, z: u.z + HIGH };
    const r = this.r, skip = [u.id, 'pin' + u.pin, ...(u.cup === null ? [] : ['cup' + u.cup]), ...(u.loader === null ? [] : ['load' + u.loader])], reach = this.hand.at(r.kin.coord(this.inches(u.z)))[0], wall = u.loader !== null ? LOADERS[u.loader] : null, swift = !!this.style.swift;
    if (this.hand.kind === 'above' || (u.cup === null && u.z > 0.15 && this.holo && r.kin.stages && (this.hand.kind === 'claw' || this.hand.kind === 'clamp'))) return yield* this.pluck(u); if (u.beside || (u.cup !== null && !wall && this.pries && Math.max(Math.abs(u.x), Math.abs(u.y)) > HALF - 0.12 && GOALS.some(g => far(g, u) < 0.62))) return yield* (this.hand.kind === 'rollers' ? this.pull(u) : this.pry(u)); const wheels = this.hand.kind === 'rollers' || this.hand.kind === 'fork';
    const back = wall ? 0.17 : this.holo ? 0.12 : 0.2; let st: (Pose3 & { bad: number }) | null = wall ? this.dock(u, reach) : this.stance(u, reach, skip, back, like); if (!st) { this.why = 'no room to stand'; return false; } const miss = this.miss(), before = (q: Pose3) => ({ x: q.x - back * Math.cos(q.yaw), y: q.y - back * Math.sin(q.yaw), yaw: q.yaw }); let pre = before(st);
    if (this.hand.kind === 'fork' && this.inStack(0.12)) yield* this.leaveStack(); this.hand.ready(); const lift = () => this.raise(u.z), sleeve = (up: boolean) => { if (u.loader !== null) r.sim.sleeveUp[u.loader] = up; };
    for (let n = 0; ; n++) { if (!wall && this.direct(u, reach, skip)) { this.aim = { x: u.x, y: u.y }; st = { ...this.pos, yaw: Math.atan2(u.y - this.pos.y, u.x - this.pos.x), bad: 0 }; break; } if (wall && this.headOn(u, reach)) { this.aim = { x: u.x, y: u.y }; st = { ...this.pos, yaw: Math.atan2(u.y - this.pos.y, u.x - this.pos.x), bad: 0 }; break; } if (!(yield* this.go(pre, { near: this.holo ? (swift ? NEAR : 0.035) : wall ? 0.06 : 0.1, turn: this.holo ? 0.09 : 9, skip, shun: wall ? undefined : u, soon: this.holo ? undefined : () => this.at(u.z, 0.02) && (wall ? this.headOn(u, reach) : this.direct(u, reach, skip)), on: wall ? undefined : u, lift: () => { lift(); if (wall) { const g = this.grip; sleeve(Math.abs(g.y - wall.y) < 0.09 && Math.abs(g.x - wall.x) < 0.45); } }, ready: () => this.at(u.z, 0.02) && (u.loader === null || r.sim.data.qpos[r.sim.sleeves[u.loader].q] > 0.19) }))) { sleeve(false); return false; } if (wall && this.headOn(u, reach)) continue; if (!wall || n > 1) break; const now = this.dock(u, reach); if (now.bad > st.bad - 0.8 && this.docked(u, reach, st.yaw).bad < now.bad + 0.5) break; if (now.block.length) yield* this.sweep(u.loader!); st = this.dock(u, reach); pre = before(st); } // pieces may have moved on the way
    const c = Math.cos(st.yaw), s = Math.sin(st.yaw);
    const obj = r.sim[u.cup === null ? 'pins' : 'cups'][u.cup ?? u.pin]; let t = 0, ok = 0, jam = 0; if (!this.holo) yield* this.face(() => { const q = r.sim.state(obj).p; return { x: q[0], y: q[1] }; }, reach, () => { lift(); if (wall) sleeve(true); }, () => !wall || (this.at(u.z, 0.02) && r.sim.data.qpos[r.sim.sleeves[u.loader!].q] > 0.19));
    for (; t < (wheels ? 2.4 : 1.6) + (this.holo ? 0 : 1) && ok < 0.03 && jam < 0.4; t += 0.01) { if (wheels && this.hand.full) { ok += 0.01; lift(); this.stop(); yield; continue; } jam = r.speed < 0.02 ? jam + 0.01 : 0; lift(); const q = r.sim.state(obj).p, g = this.grip; if (Math.hypot(q[0] - u.x, q[1] - u.y) > 0.12) { sleeve(false); this.why = 'piece moved away'; return false; }
      const dx = q[0] - g.x, dy = q[1] - g.y, y = r.yaw, ahead = dx * Math.cos(y) + dy * Math.sin(y) + miss.x, off = dy * Math.cos(y) - dx * Math.sin(y) + miss.y; ok = !wheels && Math.abs(ahead) < (wall && jam > 0.05 ? 0.024 : 0.012) && Math.abs(off) < 0.016 && r.speed < 0.3 ? ok + 0.01 : 0; /* at a loader the wall may stop it a little early */ const p = this.pos;
      if (this.holo) { const [vx, vy] = r.velocity, hold = clamp((Math.abs(off - (vy * Math.cos(y) - vx * Math.sin(y)) * 0.1) - 0.012) * 5, 0, 0.12); /* lines up before the claw is level with it, or a finger would push it aside */ this.slide({ x: p.x + dx - hold * Math.cos(y), y: p.y + dy - hold * Math.sin(y) }, st.yaw, wheels ? 0.35 : swift ? 1 : 0.75); } else { const b = angle(Math.atan2(q[1] - p.y, q[0] - p.x) - y); this.forward(wheels && ahead < 0.12 ? clamp(ahead * 6, -0.4, 0.3) : this.runIn(ahead, 0.3), clamp(b * 8, -3, 3)); } yield; }
    if (ok < 0.03) { this.why = 'blocked before the piece'; yield* this.backOff(this.holo ? st.yaw : r.yaw, u.z); sleeve(false); return false; }
    yield* this.wait(this.style.dwell, () => this.stop()); this.hand.take(); yield* this.wait(this.hand.kind === 'fork' ? 0.05 : (swift && !wheels ? 0.1 : 0.17) + this.hand.lag, () => { lift(); this.stop(); }); if (this.hand.kind === 'fork') { this.hand.clear(true); yield* this.wait(0.25, () => this.stop()); }
    const clear = u.z + (u.loader === null ? 0.05 : UP); for (t = 0; t < 0.6 && !this.at(clear, u.loader === null ? (swift && !wheels ? 0.04 : 0.015) : 0.006); t += 0.01) { this.raise(clear); this.stop(); yield; } // out of a loader it has to clear the sleeve's plate, or it is tipped over
    if (u.loader !== null) { const out = { x: pre.x - 0.1 * c, y: pre.y - 0.1 * s }, in_ = this.pos; for (t = 0; t < 1.2 && (this.holo ? far(this.pos, out) > 0.05 : far(this.pos, in_) < 0.24); t += 0.01) { this.raise(clear); if (this.holo) this.slide(out, st.yaw, 1); else this.forward(-1, 0); yield; } sleeve(false); }
    const h = this.board.held(r), got = u.cup === null ? h.pin === u.pin : h.cup === u.cup; if (!got) this.why = `closed on nothing after ${t.toFixed(2)}`; return got;
  }
  /** How to stand to take a piece out of a loader: turned away from the corner as far as the pieces lying about ask for. `block` are those still in the way. */
  dock(u: Pt & { loader: number | null }, reach = this.o.gripX): Pose3 & { bad: number; block: Board['loose'] } {
    const l = LOADERS[u.loader!], face = l.x < 0 ? Math.PI : 0, turn = Math.sign(l.x * l.y); let low = Infinity, pick!: Pose3 & { bad: number; block: Board['loose'] };
    for (const deg of [0, 8, 16, 24, -8]) { const yaw = angle(face + (turn * deg * Math.PI) / 180), at = this.docked(u, reach, yaw), bad = at.bad + Math.abs(deg) * 0.02; if (bad < low) { low = bad; pick = { ...at, bad }; } } return pick;
  }
  private docked(u: Pt & { loader: number | null }, reach: number, yaw: number) {
    const l = LOADERS[u.loader!], o = this.o, c = Math.cos(yaw), s = Math.sin(yaw), x = u.x - reach * c, y = u.y - reach * s, block: Board['loose'] = []; let bad = 0;
    for (const q of this.board.read().loose) { // how deep the robot would push into it on the way in, and whether there is room for it to give way
      if (Math.hypot(q.x - l.x, q.y - l.y) > 0.75 || Math.hypot(q.x - u.x, q.y - u.y) < 0.03) continue; let deep = -1, claw = false;
      for (const k of [-1, 0, 1]) { const dx = q.x + k * q.ax - x, dy = q.y + k * q.ay - y, f = dx * c + dy * s, v = Math.abs(dy * c - dx * s), a = Math.min(o.front + 0.04 - f, o.half + 0.04 - v), g = f > o.front && q.tall ? Math.min(o.reach + 0.035 - f, 0.115 - v) : -1; if (f > -0.1) { deep = Math.max(deep, a, g); claw ||= g > 0.005; } }
      if (deep < 0.006) continue; const wall = Math.min(HALF - Math.abs(q.x), HALF - Math.abs(q.y)) < 0.25; bad += claw ? 4 : wall ? 1.5 + Math.min(2, deep * 40) : 0.6; if (claw || (wall && deep > 0.02)) block.push(q);
    } return { x, y, yaw, bad, block };
  }
  /** Straight at the wall behind a piece: the corners of the robot would hit it at any other angle. */
  private square(p: Pt, reach: number): Pose3 | null { const x = Math.abs(p.x) > Math.abs(p.y); if (Math.max(Math.abs(p.x), Math.abs(p.y)) < HALF - 0.12) return null; const yaw = Math.atan2(x ? 0 : p.y, x ? p.x : 0); return { x: p.x - reach * Math.cos(yaw), y: p.y - reach * Math.sin(yaw), yaw }; }
  /** A cup that came up with the pin in the claw, stuck to its tapered end. */
  private hanging() { const h = this.board.held(this.r), s = this.r.sim; if (h.pin === null || h.cup !== null) return false; const p = s.state(s.pins[h.pin]).p; return s.cups.some(c => { const q = s.state(c).p, d = p[2] - q[2]; return d > 0.06 && d < 0.11 && Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.03 && q[2] > CUP_H / 2 + 0.012; }); }
  /** Comes up to a piece at the wall with the claw above everything that stands there. */
  private *toWall(u: Unit, st: Pose3, over: number, skip: string[], quit?: () => boolean): Task {
    const r = this.r;
    const pre = { x: st.x - OUT * Math.cos(st.yaw), y: st.y - OUT * Math.sin(st.yaw), yaw: st.yaw };
    const side = Math.abs(u.x) > Math.abs(u.y), me = this.pos, off = () => (side ? Math.abs(this.pos.y - pre.y) : Math.abs(this.pos.x - pre.x)), away = side ? { x: pre.x - 0.05 * Math.sign(u.x), y: pre.y } : { x: pre.x, y: pre.y - 0.05 * Math.sign(u.y) };
    if (Math.abs(angle(r.yaw - st.yaw)) > 0.6 && HALF - Math.abs(side ? me.x : me.y) < 0.45 && Math.max(Math.abs(u.x), Math.abs(u.y)) > HALF - 0.12) for (let t = 0; t < 1.5; t += 0.01) { // turns where it stands, then comes along the wall with the claw clear of the toggle
      const e = Math.abs(angle(r.yaw - st.yaw)); if (e < 0.3 && off() < 0.2) break; this.slide(e > 0.5 ? (side ? { x: away.x, y: me.y } : { x: me.x, y: away.y }) : away, st.yaw, 1.2, e > 0.5 ? 0 : 0.4); this.raise(over); yield;
    }
    // With a goal close behind, the way round it dips towards the wall and the claw brushes the piece aside: lines up beside it first, then goes straight along.
    const square = () => Math.abs(angle(r.yaw - st.yaw)) < 0.09; // turned, its corner would catch on the goal
    if (this.holo && (off() > 0.25 || !square()) && Math.max(Math.abs(u.x), Math.abs(u.y)) > HALF - 0.12 && GOALS.some(g => Math.hypot(g.x - pre.x, g.y - pre.y) < 0.36)) {
      const by = clamp(off(), 0.18, 0.31) /* no way back to turn a few degrees */ * Math.sign(side ? this.pos.y - pre.y : this.pos.x - pre.x), beside = side ? { ...pre, y: pre.y + by } : { ...pre, x: pre.x + by }; if (!(yield* this.go(beside, { near: 0.09, turn: 0.12, skip, on: pre, lift: () => this.raise(over) }))) return false;
      for (let t = 0; t < 1 && far(this.pos, pre) > 0.06; t += 0.01) { this.slide(pre, st.yaw, square() ? 1.2 : 0.3, 0.2); const [vx, vy] = r.velocity, toward = side ? (this.pos.x + vx * SLIP - pre.x) * Math.sign(u.x) : (this.pos.y + vy * SLIP - pre.y) * Math.sign(u.y); this.raise(u.beside && toward < 0.012 ? Math.min(over, 0.2) : over); /* lower already, while it stays clear of the pins it passes */ yield; }
    }
    if (!(yield* this.go(pre, { near: 0.06, turn: 0.2, skip, shun: this.hand.kind === 'above' ? u : undefined, quit, lift: () => this.raise(over), ready: () => this.grip.z > (u.beside ? Math.min(over, 0.2) : over) - 0.02 }))) return false; // the corners of a robot that is still turning would sweep the pieces along the wall
    return true;
  }
  /** Whether its hand gets at a piece where it stands: between cups that touch, or over the wall. */
  gets(u: Unit) { return (!u.beside || this.pries) && (this.hand.kind !== 'above' || (u.loader === null && Math.max(Math.abs(u.x), Math.abs(u.y)) < HALF - 0.12)); }
  /** Whether it can take a load whose cup touches another one. */ get pries() { return this.holo && this.r.kin.stages > 0 && (this.hand.kind === 'claw' || this.hand.kind === 'clamp' || this.hand.kind === 'rollers'); }
  /** Rollers: takes a cup out of a row along the wall. Comes down in front of it and lets the wheels draw it out. */
  private *pull(u: Unit): Task {
    const r = this.r, obj = r.sim.cups[u.cup!], reach = this.hand.at(r.kin.coord(this.inches(u.z)))[0], st = this.square(u, reach), over = Math.min(0.3, this.o.gripZ + r.kin.topIn * IN); if (!st) { this.why = 'no room to stand'; return false; } const c = Math.cos(st.yaw), n = Math.sin(st.yaw), at = (out: number) => ({ x: st.x - out * c, y: st.y - out * n });
    this.hand.ready(); if (!(yield* this.toWall(u, st, over, [u.id, 'pin' + u.pin]))) return false;
    for (let t = 0, low = false; t < 1.3; t += 0.01) { const p = this.pos, d = far(p, at(PULL)); if (d < 0.015 && this.at(u.z, 0.015)) break; low = low ? d < 0.022 || this.grip.z < 0.14 : r.speed < 0.35 && d < 0.02; this.raise(low ? u.z : Math.min(over, 0.24)); this.slide(at(PULL), st.yaw, 0.8, 0.05); yield; }
    let ok = 0; for (let t = 0; t < 1.6 && ok < 0.03; t += 0.01) { const q = r.sim.state(obj).p; if (Math.hypot(q[0] - u.x, q[1] - u.y) > 0.16) { this.why = 'piece moved away'; return false; } ok = this.hand.full ? ok + 0.01 : 0; this.raise(u.z); this.slide(at(-0.01), st.yaw, 0.25); yield; }
    if (ok < 0.03) this.why = 'could not draw it out'; this.hand.take(); const off = at(PULL); for (let t = 0; t < 0.6 && far(this.pos, off) > 0.02; t += 0.01) { this.raise(u.z + (t > 0.1 ? 0.05 : 0)); this.slide(off, st.yaw, 1, 0.3); yield; } return ok >= 0.03 && this.board.held(r).cup === u.cup;
  }
  /** Takes a cup and its pin from beside a cup that touches it: comes down in front of them, wedges them apart with one finger and goes in. */
  private *pry(u: Unit): Task {
    const r = this.r, obj = r.sim.cups[u.cup!], reach = this.hand.at(r.kin.coord(this.inches(u.z)))[0], st = this.square(u, reach), over = Math.min(0.3, this.o.gripZ + r.kin.topIn * IN); if (!st) { this.why = 'no room to stand'; return false; } const c = Math.cos(st.yaw), n = Math.sin(st.yaw), side = Math.abs(u.x) > Math.abs(u.y), way = Math.sign(side ? (u.beside?.y ?? 0) - u.y : (u.beside?.x ?? 0) - u.x);
    this.hand.ready(); if (!(yield* this.toWall(u, st, over, [u.id, 'pin' + u.pin]))) return false;
    // Turned a little, one finger leads: it slips into the gap, pushes the neighbour along the wall, and leaves room for the other one.
    const tilt = LEAD * way * (side ? -Math.sign(u.x) : Math.sign(u.y)), pose = (out: number, along: number, turned: number): Pose3 => { const yaw = angle(st.yaw + turned), x = u.x - out * c + (side ? 0 : along * way), y = u.y - out * n + (side ? along * way : 0); return { x: x - reach * Math.cos(yaw), y: y - reach * Math.sin(yaw), yaw }; };
    for (const [out, along, turned, sec, tol, end] of [[0.078 /* a goal stands close behind */, 0, 0, 1.3, 0.012, 0.05], [0.05, 0, tilt, 0.4, 0.012, 0.15], [0.05, 0.026, tilt, 0.35, 0.01, 0.2], [0.022, 0.01, 0, 0.35, 0.015, 0.2]]) for (let t = 0, low = false, to = pose(out, along, turned); t < sec; t += 0.01) {
      const p = this.pos, d = far(p, to); if (d < tol && this.at(u.z, 0.015) && Math.abs(angle(r.yaw - to.yaw)) < 0.06) break; low = out < 0.07 || (low ? d < 0.022 || this.grip.z < 0.14 : r.speed < 0.35 && far({ x: p.x + r.velocity[0] * SLIP, y: p.y + r.velocity[1] * SLIP }, to) < 0.014); this.raise(low ? u.z : Math.min(over, 0.24)); this.slide(to, to.yaw, 0.6, end); yield; }
    let ok = 0; for (let t = 0; t < 1.2 && ok < 0.03; t += 0.01) { const q = r.sim.state(obj).p, g = this.grip, p = this.pos, dx = q[0] - g.x, dy = q[1] - g.y; if (Math.hypot(q[0] - u.x, q[1] - u.y) > 0.12) { this.why = 'piece moved away'; return false; } this.raise(u.z); this.slide({ x: p.x + dx, y: p.y + dy }, st.yaw, 0.6); ok = Math.hypot(dx, dy) < 0.013 ? ok + 0.01 : 0; yield; }
    if (ok < 0.03) this.why = 'could not get between the cups'; else { yield* this.wait(this.style.dwell, () => this.stop()); this.hand.take(); yield* this.wait((this.style.swift ? 0.1 : 0.17) + this.hand.lag, () => { this.raise(u.z); this.stop(); }); }
    const p = this.pos, off = { x: p.x - 0.078 * c, y: p.y - 0.078 * n }; for (let t = 0; t < 0.5 && far(this.pos, off) > 0.035; t += 0.01) { this.raise(u.z + 0.05); this.slide(off, st.yaw, 1, 0.4); yield; } return ok >= 0.03 && this.board.held(r).cup === u.cup;
  }
  /** Takes a pin out of its cup from above, where there is no room to come in from the side. */
  private *pluck(u: Unit): Task {
    const above = this.hand.kind === 'above'; u = { ...u, z: u.z + (above ? (u.cup === null ? -PIN_GRIP : RIM) : 0.015) }; const TOL = 0.011; // clear of the rim, and square over it, or the cup comes up with the pin
    const r = this.r, skip = [u.id, 'pin' + u.pin, ...this.board.loose.filter(l => far(l, u) < 0.03).map(l => l.id)] /* also the cup it stands in */, over = Math.min(u.z + 0.14, this.o.gripZ + r.kin.topIn * IN), reach = this.hand.at(r.kin.coord(this.inches(u.z)))[0]; let st = this.square(u, reach) ?? this.stance(u, reach, skip, 0); if (!st) { this.why = 'no room to stand'; return false; } const miss = this.miss(), obj = r.sim.pins[u.pin];
    this.hand.ready(); const wall = !!this.square(u, reach); let turned = false, last = this.time;
    const across = () => { if (wall || !above || this.time - last < 0.15) return false; last = this.time; const p = this.pos, a = st!, dx = a.x - p.x, dy = a.y - p.y, k = clamp(((u.x - p.x) * dx + (u.y - p.y) * dy) / Math.max(1e-9, dx * dx + dy * dy), 0, 1); if (far(p, a) < 0.2 || far(p, u) > 0.8 || Math.hypot(p.x + k * dx - u.x, p.y + k * dy - u.y) > 0.36 || far(p, u) < reach + 0.02) return false; const q = this.stance(u, reach, skip, 0); if (!q || Math.abs(angle(q.yaw - a.yaw)) < 0.5) return false; st = q; return (turned = true); }; // the way round has brought it to another side of the piece: from there, instead of across it
    for (let n = 0; !(yield* this.toWall(u, st, over, skip, n < 3 ? across : undefined)); n++) { if (!turned) return false; turned = false; }
    let ok = 0, low = false; for (let t = 0; t < 1.8 && ok < 0.04; t += 0.01) { const q = r.sim.state(obj).p, g = this.grip, dx = q[0] + miss.x - g.x, dy = q[1] + miss.y - g.y, p = this.pos, d = Math.hypot(dx, dy); if (Math.hypot(q[0] - u.x, q[1] - u.y) > 0.12) { this.why = 'piece moved away'; return false; } low = above ? (low ? d < 0.02 || this.grip.z < over - 0.06 : d < TOL && r.speed < 0.2) : low || d < TOL; this.raise(low ? u.z : over); this.slide({ x: p.x + dx, y: p.y + dy }, st.yaw, 0.7); ok = above ? (this.hand.full && (u.cup === null || this.at(u.z, 0.006)) ? ok + 0.01 : 0) : low && d < TOL && this.at(u.z, 0.015) ? ok + 0.01 : 0; yield; }
    if (ok < 0.04) { this.why = 'could not reach the pin'; for (let t = 0; t < 0.3; t += 0.01) { this.raise(over); this.stop(); yield; } return false; }
    yield* this.wait(this.style.dwell, () => this.stop());
    this.hand.take(); yield* this.wait(0.17 + this.hand.lag, () => { this.raise(u.z); this.stop(); }); for (let t = 0; t < 0.5 && !this.at(over, 0.03); t += 0.01) { this.raise(over); this.stop(); yield; }
    const h = this.board.held(r), got = h.pin === u.pin && (!above || h.cup === u.cup); if (!got) this.why = 'it slipped out'; return got;
  }
  private miss() { const g = () => (this.rand() + this.rand() + this.rand() - 1.5) * 2; return { x: g() * this.style.sloppy, y: g() * this.style.sloppy }; }
  /** Highest place on a goal it can reliably put a piece. A plain arm leans the piece back more and more as it rises, until it no longer slips over what is below. */ get ceiling() { return this.r.cfg.lift.type === 'arm' ? 0.0845 + LEVEL + 0.01 : Infinity; }
  /** Stance for the next piece of a goal, or null when it does not fit. */
  spot(goal: number, h: Held, like?: number) {
    const st = this.board.read().stacks[goal], n = st.items.length, rest = restHeight(goal, n), i = h.cup ?? h.pin; if (i === null || st.junk || rest > this.ceiling) return null; const o = this.r.sim[h.cup === null ? 'pins' : 'cups'][i], q = this.r.sim.state(o).p, high = rest + 0.095, up = high - (q[2] - this.grip.z); if (up > this.o.gripZ + this.r.kin.topIn * IN + 0.002) return null;
    const reach = this.hand.at(this.r.kin.coord(this.inches(up)))[0], s = this.stance(GOALS[goal], reach, ['goal' + goal], 0.13, like); return s && { ...s, rest, high, n };
  }
  /** Puts what the claw holds on a goal. */
  *place(goal: number, like?: number, again = false): Task {
    const r = this.r, swift = !!this.style.swift, h = this.board.held(r), s = this.spot(goal, h, like); if (!s) { this.why = 'no spot'; return false; } const g = GOALS[goal], o = r.sim[h.cup === null ? 'pins' : 'cups'][(h.cup ?? h.pin)!], c = Math.cos(s.yaw), n = Math.sin(s.yaw), gap = this.holo ? 0.13 : 0.18, pre = { x: s.x - gap * c, y: s.y - gap * n, yaw: s.yaw }, piece = () => r.sim.state(o).p, bore = () => { const { p, axis: a } = r.sim.state(o); if (!tilts) return p; const k = 0.5 * clamp(s.rest - p[2], -0.0825, 0.0825) / (Math.abs(a[2]) < 0.5 ? 1 : a[2]); return [p[0] + a[0] * k, p[1] + a[1] * k, p[2]]; } /* a plain arm leans the piece back as it rises: its lower end has to come over the goal, but less and less as it straightens up on the way down */, tilts = r.cfg.lift.type === 'arm', miss = this.miss(); let hang = 0, high = 0, low = 0;
    const weigh = () => { hang = piece()[2] - this.grip.z; high = s.high - hang; low = h.cup === null ? Math.max(s.rest + 0.006 - hang, s.rest - 0.002 + 0.03) : s.rest + 0.006 - hang; if (this.hand.kind === 'above' && h.cup !== null) low += 0.02; /* pushes it down the rest of the way */ }; weigh(); let less = 0; const gone = () => { const k = this.board.held(r); less = k[h.cup === null ? 'pin' : 'cup'] === null ? less + 1 : 0; return less > 15; }; // how it sits in the hand: a piece on a fork or in rollers settles on the way
    this.hand.clear(true); // the rollers of a fork pass on either side of the goal
    const lift = () => { if (this.hand.kind !== 'claw' && !less) weigh(); const d = far(this.pos, pre); if (this.hanging()) return this.raise(high + (this.time % 0.24 < 0.12 ? 0.01 : 0.07)); /* jerks it off */ this.raise(swift && d > 0.1 && s.n === 0 && this.hand.kind !== 'fork' ? high + 0.05 : d < 0.25 + (high - this.o.gripZ) * 1.6 ? high : Math.min(high, 0.17)); };
    if (this.direct(g, Math.hypot(g.x - s.x, g.y - s.y), ['goal' + goal])) this.aim = { x: g.x, y: g.y }; else if (!(yield* this.go(pre, { near: this.holo ? 0.05 : 0.1, turn: this.holo ? 0.1 : 9, skip: ['goal' + goal], on: s, lift, quit: gone, soon: this.holo ? undefined : () => this.direct(g, Math.hypot(g.x - s.x, g.y - s.y), ['goal' + goal]), ready: () => !this.hanging() && (!this.holo || this.grip.z > high - 0.02) }))) return false; if (!this.holo && !(yield* this.face(() => g, Math.hypot(g.x - s.x, g.y - s.y), () => this.raise(high), () => this.grip.z > high - 0.02))) { this.why = 'could not turn to the goal'; return yield* this.backOff(this.r.yaw, high); }
    if (this.board.held(r)[h.cup === null ? 'pin' : 'cup'] === null || this.board.read().stacks[goal].items.length !== s.n) { this.why = 'lost it on the way'; return false; }
    let t = 0, ok = 0, jam = 0, best = 9, since = 0; const line = (down: number, v: number) => { if (down === high && this.hand.kind !== 'claw') { weigh(); down = high; } this.raise(down); const q = bore(), dx = g.x + miss.x - q[0], dy = g.y + miss.y - q[1], y = r.yaw, p = this.pos; if (this.holo) this.slide({ x: p.x + dx, y: p.y + dy }, s.yaw, v); else if (this.loose && down < high - 0.001 && Math.hypot(dx, dy) < 0.014) this.forward(0, 0); /* it is over the goal: any turn now would make it slide */ else { const f = dx * Math.cos(y) + dy * Math.sin(y); this.forward(f > 0.1 ? this.runIn(f, v) : clamp(f * 5, -0.3, v), clamp((angle(Math.atan2(g.y + miss.y - p.y, g.x + miss.x - p.x) - Math.atan2(q[1] - p.y, q[0] - p.x))) * 8, -2.5, 2.5)); } return Math.hypot(dx, dy); };
    for (; t < (this.holo ? 2.2 : 3) && ok < 0.05 && jam < 0.4; t += 0.01) { const d = line(high, swift ? 1 : 0.7); jam = d > 0.012 && r.speed < 0.02 ? jam + 0.01 : 0; if (d < best - 0.004) { best = d; since = t; } if (!this.holo && d > 0.012 && t - since > 0.5) jam = 0.4; /* it circles round what is in the way */ ok = d < (jam > 0.1 ? 0.016 : 0.009) && this.grip.z > high - 0.02 && r.speed < (this.loose ? 0.05 : 0.12) ? ok + (swift ? 0.02 : 0.01) : 0; yield; } if (ok < 0.05) { this.why = 'could not line up'; yield* this.backOff(this.holo ? s.yaw : r.yaw, high); if (again || jam < 0.4 || gone()) return false; return yield* this.place(goal, undefined, true); } // something is jammed in front of it: from another side
    yield* this.wait(this.style.dwell, () => line(high, 0.2)); for (t = 0; t < 1.1 && !this.at(low, swift ? 0.018 : 0.012); t += 0.01) { if (line(low, 0.25) > 0.035) break; yield; }
    const back = this.holo ? s.yaw : r.yaw, kind = this.hand.kind, away = (z: number, v: number, sec: number): Task => { const me = this, p = me.pos, to = { x: p.x - 0.4 * Math.cos(back), y: p.y - 0.4 * Math.sin(back) }; return (function* () { for (let t = 0, stuck = 0; t < sec + stuck * 20 && stuck < 0.03; t += 0.01) { if (t > 0.1 && me.r.speed < 0.03) stuck += 0.0008; me.raise(z + stuck); /* a tine that caught under the goal comes free a little higher */ if (me.holo) me.slide(to, back, v); else me.forward(-v, 0); /* steering at a point behind it would swing the hand round the goal */ yield; } return true; })(); };
    if (kind === 'rollers') { this.hand.drop(); yield* this.wait(0.05, () => { this.raise(low); this.stop(); }); yield* away(low, 0.28, 0.6); this.hand.rest(); } // backs away as fast as the wheels push it out
    else if (kind === 'above') { this.hand.drop(); yield* this.wait(0.35, () => { this.raise(low); this.stop(); }); for (let t = 0; t < 0.6 && !this.at(low + 0.12, 0.03); t += 0.01) { this.raise(low + 0.12); this.stop(); yield; } this.hand.rest(); yield* this.backOff(this.holo ? s.yaw : r.yaw, low + 0.12); }
    else if (kind === 'fork') { const z = s.rest + FORK - hang; for (let t = 0; t < 0.4 && !this.at(z, 0.004); t += 0.01) { this.raise(z); this.stop(); yield; } this.hand.drop(); yield* away(z, 0.5, 0.6); } // the tines lie on the goal: pressing down would clamp them there
    else { this.hand.drop(); yield* this.wait((swift ? 0.1 : 0.13) + this.hand.lag, () => { this.raise(low); this.stop(); }); yield* this.backOff(this.holo ? s.yaw : r.yaw, low); }
    const done = this.board.match.sim.state(o).p, d = [Math.hypot(done[0] - g.x, done[1] - g.y), done[2] - s.rest]; this.why = `ended ${d.map(v => (v * 1000).toFixed(0))} mm off`; return d[0] < 0.03 && Math.abs(d[1]) < 0.03;
  }
  /** Straight back from a goal until the claw is clear of it. */
  private *backOff(yaw: number, z: number): Task { const p = this.pos; if (this.style.swift && (this.hand.kind === 'claw' || this.hand.kind === 'clamp')) { const to = { x: p.x - 0.3 * Math.cos(yaw), y: p.y - 0.3 * Math.sin(yaw) }; for (let t = 0; t < 0.5 && far(this.pos, p) < 0.085; t += 0.01) { this.raise(z); this.slide(to, yaw, 1.5, 0.3); yield; if (t > 0.25 && this.r.speed < 0.02) break; } return false; } const to = { x: p.x - 0.13 * Math.cos(yaw), y: p.y - 0.13 * Math.sin(yaw) }; for (let t = 0; t < 0.7 && (this.holo ? far(this.pos, to) > 0.03 : far(this.pos, p) < 0.1); t += 0.01) { this.raise(z); if (this.holo) this.slide(to, yaw, 0.9, 0.3); else this.forward(-0.9, 0); yield; if (t > 0.25 && this.r.speed < 0.02) break; } return false; }
  /** Out of a stack, a little higher each time something catches, with the rollers of a fork wide open: closed round a goal they would hold the robot there. */
  private *leaveStack(skip?: string[]): Task { this.hand.clear(true); for (let n = 0; n < (this.holo ? 1 : 4) && this.inStack(0.1, skip); n++) { yield* this.backOff(this.r.yaw, this.grip.z + n * 0.025); if (n && this.inStack(0.1, skip)) for (let t = 0; t < 0.3; t += 0.01) { this.forward(-0.8, n % 2 ? 1.5 : -1.5); yield; } } return true; }
  /** Where to stand to reach a toggle, `out` metres away from touching it, where the fewest pieces lie behind the robot. */
  atToggle(q: Quadrant, out = 0, shy?: number): Pose3 {
    const t = TOGGLES[q], side = q === 'W' || q === 'E';
    if (!this.r.cfg.roller.on) {
      const T = turnerOf(this.r.cfg);
      if (T) { const p = besideToggle(this.r.cfg, T, q, { x: this.pos.x / IN, y: this.pos.y / IN }); return { x: p.x * IN + p.nx * out, y: p.y * IN + p.ny * out, yaw: angle(((90 - p.heading) * Math.PI) / 180) }; }
    }
    const yaw = Math.atan2(-t.y, -t.x), d = HALF - 0.168 - out - this.back, here = side ? this.pos.y : this.pos.x, pose = (k: number) => (side ? { x: Math.sign(t.x) * d, y: k, yaw } : { x: k, y: Math.sign(t.y) * d, yaw });
    const foes = this.r.sim.robots.filter(q => q.place.alliance !== this.alliance && !q.tipped && Math.abs(side ? q.pos[0] - t.x : q.pos[1] - t.y) < 0.5 && this.stays(q, 0.5)).map(q => (side ? q.pos[1] : q.pos[0])).filter(k => Math.abs(k) < 0.75), way = foes.flatMap(f => [f - 0.37, f + 0.37]).filter(k => Math.abs(k) < 0.4);
    let pick = 0, low = Infinity; for (const k of [...(this.holo ? [0, 0.08, -0.08, 0.16, -0.16, 0.25, -0.25, 0.33, -0.33] : [0, 0.08, -0.08, 0.16, -0.16, clamp(here, -0.17, 0.17)]), ...way]) { const l = this.board.loose.filter(o => { const a = side ? o.y : o.x, b = Math.abs(side ? o.x : o.y); return b > 1.3 && Math.abs(a - k) < this.o.half + 0.05; }).length, c = l * 1.5 + Math.abs(k - here) * (this.holo ? (foes.length ? 1.5 : 0.4) : 3) + Math.abs(k) + foes.reduce((n, f) => n + 40 * Math.max(0, 0.365 - Math.abs(f - k)), 0) /* beside a rival that stands in front of it: a toggle is wider than a robot */ + (shy !== undefined && Math.abs(k - shy) < 0.1 ? 3 : 0); if (c < low) { low = c; pick = k; } } return pose(pick);
  }
  /** Pieces between a toggle and the robot that wants to turn it. */
  private under(q: Quadrant, k: number) { const t = TOGGLES[q], side = q === 'W' || q === 'E'; return this.board.read().loose.filter(o => { const a = side ? o.y : o.x, b = side ? o.x * Math.sign(t.x) : o.y * Math.sign(t.y); return b > HALF - 0.28 && Math.abs(a - k) < this.o.half + 0.035; }).map(o => (side ? o.y : o.x)); }
  /** How many pieces lie where it would back up to a toggle. */ littered(q: Quadrant) { const at = this.atToggle(q); return this.under(q, q === 'W' || q === 'E' ? at.y : at.x).length; }
  /** Slides along the wall and pushes those pieces aside. */
  private *shove(q: Quadrant, at: number[]): Task {
    const t = TOGGLES[q], side = q === 'W' || q === 'E', yaw = Math.atan2(-t.y, -t.x), d = HALF - 0.168 - 0.03 - this.back, lo = Math.min(...at), hi = Math.max(...at), here = side ? this.pos.y : this.pos.x, dir = here < (lo + hi) / 2 ? 1 : -1, w = this.o.half + 0.08;
    const pose = (k: number, out = 0): Pose3 => (side ? { x: Math.sign(t.x) * (d - out), y: k, yaw } : { x: k, y: Math.sign(t.y) * (d - out), yaw }), most = 0.36 /* beyond that the claw meets the goals beside the toggle */, from = clamp(dir > 0 ? lo - w : hi + w, -most, most), to = dir * Math.min(most, this.o.half + 0.12);
    if (!(yield* this.go(pose(from, 0.12), { near: 0.05, turn: 0.1, limit: 3 }))) return false; for (const [k, sec] of [[from, 0.4], [to, 1.1]] as const) for (let s = 0; s < sec && far(this.pos, pose(k)) > 0.03; s += 0.01) { this.slide(pose(k), yaw, 1.1); yield; } return true;
  }
  /** Leans on a toggle. The roller is narrow and has to be within 0.3 m of the middle: a rival that fills that space is shouldered along the wall. */
  private lean(to: Pt, yaw: number, side: boolean, vmax: number, vmin: number) {
    const p = this.pos, e = side ? to.y - p.y : to.x - p.x, f = this.rival(); if (Math.abs(e) < 0.02 || !f || f.d > 0.5) return this.slide(to, yaw, vmax, vmin); const deep = side ? to.x - p.x : to.y - p.y, turned = Math.abs(angle(yaw - this.r.yaw)) < 0.12;
    const in_ = turned ? clamp(deep * 6, -0.6, 0.6) : 0, along = Math.sign(e) * (turned ? (Math.abs(deep) < 0.1 ? Math.min(1.5, 0.6 + 14 * Math.abs(e)) : 0.1) : -0.35) /* square first, or its corner jams */; this.push(side ? in_ : along, side ? along : in_, this.turn(yaw, 6), 9);
  }
  /** With a rival at the toggle: first to a place out from the wall, turned, so that it backs in beside it and does not come along the wall between the goals. */
  contested(q: Quadrant) { return this.r.sim.robots.some(f => f.place.alliance !== this.alliance && far({ x: f.pos[0], y: f.pos[1] }, TOGGLES[q]) < 0.7 && this.stays(f)); }
  private *beside(q: Quadrant, at: Pose3, always = false): Task {
    if (!this.holo || !(always || this.contested(q))) return true; const side = q === 'W' || q === 'E', p = this.pos, a = side ? p.y : p.x, b = side ? at.y : at.x, out = HALF - Math.abs(side ? p.x : p.y); if (Math.abs(a - b) < 0.16 && out < 0.75) return true;
    const l = clamp(b, -0.3, 0.3), via = side ? { x: Math.sign(at.x) * (HALF - 0.76), y: l, yaw: at.yaw } : { x: l, y: Math.sign(at.y) * (HALF - 0.76), yaw: at.yaw }; return yield* this.go(via, { near: 0.12, turn: 0.4, limit: 4, lift: () => this.raise(Math.min(this.grip.z, 0.17)) });
  }
  /** The same for a tank: drives along the wall past the toggle and pushes everything there out of the way in front of it. */
  private *plough(q: Quadrant): Task {
    const t = TOGGLES[q], side = q === 'W' || q === 'E', o = this.o, me = this.pos, here = side ? me.y : me.x, w = Math.sign(side ? t.x : t.y), d = HALF - o.half - 0.025, long = Math.max(o.front, o.reach), way = (s: number) => (side ? (s * Math.PI) / 2 : s > 0 ? 0 : Math.PI), at = (k: number, s: number): Pose3 => ({ ...(side ? { x: w * d, y: k } : { x: k, y: w * d }), yaw: way(s) });
    const s = here < 0 ? 1 : -1, from = at(-s * (o.half + long + 0.04), s); this.hand.ready(); if (!(yield* this.go(from, { near: 0.09, turn: 0.12, limit: 5, lift: () => this.raise(this.o.gripZ) }))) return false;
    for (let t = 0, idle = 0; t < 2 && idle < 0.3 && ((side ? this.pos.y : this.pos.x) * s) < o.half + 0.1; t += 0.01) { const p = this.pos, off = (d - w * (side ? p.x : p.y)) * w * (side ? -s : s); idle = this.r.speed < 0.04 ? idle + 0.01 : 0; this.forward(1, this.turn(way(s) + clamp(off * 3, -0.15, 0.15), 2)); yield; }
    yield* this.wait(0.05, () => this.stop()); return true;
  }
  /** The last leg beside a rival, by hand: out where there is room it lines up with the free half, squares up, and only then backs in past the corner. The route planner would turn a corner into the rival. */
  private *wedge(q: Quadrant, at: Pose3): Task {
    const side = q === 'W' || q === 'E', b = side ? at.y : at.x, w = Math.sign(side ? at.x : at.y);
    let in2 = false, jam = 0, free = 0, tried = 0; for (let t = 0; t < 2.5; t += 0.01) {
      { const k = side ? this.pos.y : this.pos.x; jam = this.r.speed < 0.05 && Math.abs(k) > 0.36 ? jam + 0.01 : 0; if (jam > 0.25) { if (tried++) return false; free = 0.4; jam = 0; } if (free > 0) { free -= 0.01; const v = -Math.sign(k) * 1.3; this.push(side ? 0 : v, side ? v : 0, 0); yield; continue; } } /* caught between the wall and a goal: along the wall first */
      const p = this.pos, a = side ? p.y : p.x, out = HALF - w * (side ? p.x : p.y), lined = (in2 = Math.abs(a - b) < (in2 ? 0.09 : 0.035)), square = Math.abs(angle(at.yaw - this.r.yaw)) < 0.07; if (out < 0.29 && square) return true; const room = out > 0.68, along = clamp((b - a) * 8, -1.3, 1.3), in_ = lined && square ? 1.2 : room ? 0 : -0.9;
      this.push(side ? w * in_ : along * (room || lined ? 1 : 0.2), side ? along * (room || lined ? 1 : 0.2) : w * in_, this.turn(at.yaw)); yield;
    } return false;
  }
  /** Time to clear a toggle first: that takes a tank five seconds, and near the end the toggles change hands faster than that. */ private get unhurried() { const m = this.match; return m.phase !== 'driver' || !(m.clock < 35); }
  /** Backs up to a toggle and rolls it to a colour. */
  *flip(q: Quadrant, want: Color): Task {
    const r = this.r, s = r.sim, m = r.cfg.roller.motor; if (!r.cfg.roller.on) { if (turnerOf(r.cfg) !== null) return yield* this.toggleWithRoutine(q, want); const bar = barOf(r.cfg); if (bar) return yield* this.barFlip(q, want, bar); this.why = 'this robot has no roller or bar that can reach a toggle'; return false; } const own: Color = quadAlliance(q) === 'red' ? 'R' : 'B', k = want === 'Y' ? 0 : want === own ? 1 : 2, tog = s.toggles[q], err = () => angle((k * 2 * Math.PI) / 3 - s.data.qpos[tog.q]), side = q === 'W' || q === 'E'; let shy: number | undefined;
    for (let tries = 0; tries < 3; tries++) {
      let pre = this.atToggle(q, 0.09, shy); const foe = this.holo && this.contested(q), mess = tries < 2 && !foe ? this.under(q, side ? pre.y : pre.x) : []; if (mess.length && (this.holo || this.unhurried)) { yield* (this.holo ? this.shove(q, mess) : this.plough(q)); pre = this.atToggle(q, 0.09); } /** a tank does not care where along the toggle it stands: it turns its back to it and rolls in */ const squareOn = () => { const p = this.pos, a = side ? p.y : p.x, b = side ? p.x * Math.sign(pre.x) : p.y * Math.sign(pre.y) /* at the toggle opposite it is below zero */, c = Math.abs(side ? pre.x : pre.y); return Math.abs(a) < 0.19 && b < c + 0.02 && b > c - 0.35 && !this.under(q, a).length; }; const run = this.holo && !mess.length && this.style.speed > 0.75 /* good drivers roll in without stopping first */, off = () => Math.abs(side ? this.pos.y - pre.y : this.pos.x - pre.x); let moved = 0; for (let there = false; !there;) {
        if (this.holo && this.contested(q)) { if ((yield* this.beside(q, pre)) && (yield* this.wedge(q, pre))) break; pre = this.atToggle(q, 0.09, side ? pre.y : pre.x); if (++moved > 3) { this.why = 'a rival is in the way'; return false; } continue; }
        const drive = this.go(pre, { near: run ? 0.16 : this.holo ? 0.04 : 0.13, turn: run ? 0.2 : 0.1, ready: run ? () => off() < 0.035 : this.holo ? undefined : () => Math.abs(side ? this.pos.y : this.pos.x) < 0.2, lift: () => this.raise(Math.min(this.grip.z, 0.17)), soon: this.holo ? undefined : squareOn }); let n = 0;
        for (;;) { const d = drive.next(); if (d.done) { if (!d.value) return false; there = true; break; } yield; if (this.holo && moved < 5 && ++n % 12 === 0 && far(this.pos, pre) < 1.2) { const p = this.atToggle(q, 0.09, shy); if (Math.hypot(p.x - pre.x, p.y - pre.y) > 0.15) { pre = p; moved++; break; } } /* a rival has got in front of it meanwhile */ }
      }
      if (!this.holo) for (let t = 0; t < 1.2 && (Math.abs(angle(pre.yaw - r.yaw)) > 0.06 || Math.abs(r.velocity[2]) > 1); t += 0.01) { this.spin(angle(pre.yaw - r.yaw)); yield; } const at = this.holo ? clamp(side ? pre.y : pre.x, -0.29, 0.29) : side ? pre.y : pre.x, deep = HALF - 0.148 - this.back, to = side ? { x: Math.sign(pre.x) * deep, y: at } : { x: at, y: Math.sign(pre.y) * deep }; let ok = 0, idle = 0, was = err();
      for (let t = 0; t < 2.6 && ok < 0.05 && idle < 0.5; t += 0.01) { const e = err(); this.rolling = 0.1; if (this.holo) this.lean(to, pre.yaw, side, run ? 1.1 : 0.7, run ? 0.3 : 0.1); else { const gap = deep - Math.abs(side ? this.pos.x : this.pos.y); this.forward(-Math.min(1.1, 0.6 + Math.max(0, gap - 0.08) * 3 + (gap > 0.02 ? idle * 3 : 0)) /* harder when a piece lies in between */, this.turn(pre.yaw, 2.5)); } /* a tank backs straight in: steering at a point this close would swing it round */ r.command(m.port, 'voltage', Math.abs(e) < 0.05 ? 0 : -Math.sign(e) * Math.min(10000, 2200 + 5200 * Math.abs(e))); idle = Math.abs(e - was) < 0.002 && Math.abs(e) > 0.06 && (this.holo ? Math.abs((side ? this.pos.y : this.pos.x) - at) < 0.05 || t > 1.5 : r.speed < 0.08 /* still on its way there */) ? idle + 0.01 : 0; was = e; ok = Math.abs(e) < 0.06 && Math.abs(s.data.qvel[tog.v]) < 0.6 ? ok + 0.01 : 0; yield; }
      r.command(m.port, 'brake'); for (let t = 0; t < 0.5 && (run ? far(this.pos, to) < 0.05 /* clear of it: the next drive takes it from here */ : far(this.pos, pre) > 0.045); t += 0.01) { this.slide(pre, pre.yaw, 1.3, run ? 1 : 0.4); yield; } if (!run) yield* this.wait(0.03); if (s.toggleColor(q) === want) return true; shy = at; this.why = `toggle ${err().toFixed(2)} rad off`;
    } return false;
  }
  /** A robot that turns toggles with its own roller mechanism, not the built-in one: the runner lines it up and rolls it. */
  *toggleWithRoutine(q: Quadrant, want: Color): Task {
    if (turnerOf(this.r.cfg) === null) { this.why = 'this robot has no roller that can reach a toggle'; return false; }
    const run = new RoutineRunner(this.r, { name: 'toggle', start: { x: this.r.pos[0] / IN, y: this.r.pos[1] / IN, heading: this.r.heading }, steps: [{ t: 'toggle', q, color: want, timeout: 6 }] });
    for (let t = 0; t < 8; t += 0.01) { run.tick(); if (run.done) { this.why = run.log[0]?.why ?? ''; return !run.log[0]?.why && this.r.sim.toggleColor(q) === want; } yield; }
    this.why = 'toggle took too long'; return false;
  }
  /** A robot with a passive toggle bar turns a toggle by a hard, square push into the wall behind it. */
  *barFlip(q: Quadrant, want: Color, bar: { yaw: number; edge: number; side: number }): Task {
    const r = this.r, s = r.sim, t = TOGGLES[q], side = q === 'W' || q === 'E', nx = side ? -Math.sign(t.x) : 0, ny = side ? 0 : -Math.sign(t.y), face = angle(Math.atan2(-ny, -nx) - bar.yaw), wdir = { x: -nx, y: -ny }, back = { x: nx, y: ny }, here = side ? this.pos.y : this.pos.x, wallSign = side ? Math.sign(t.x) : Math.sign(t.y);
    let shy: number | undefined;
    for (let tries = 0; tries < 4; tries++) {
      if (s.toggleColor(q) === want) return true;
      let pick = clamp(side ? t.y : t.x, -0.3, 0.3), low = Infinity; const loose = this.board.read().loose;
      for (const k of [...(this.holo ? [0, 0.08, -0.08, 0.16, -0.16, 0.25, -0.25] : [0, 0.08, -0.08, 0.16, -0.16])]) {
        const lat = clamp((side ? t.y : t.x) + k, -0.33, 0.33), n = loose.filter(o => { const a = side ? o.y : o.x, b = Math.abs(side ? o.x : o.y); return b > HALF - this.o.half - 0.06 && Math.abs(a - lat) < this.o.half + 0.05; }).length;
        const c = n * 1.5 + Math.abs(lat - here) * 0.3 + (shy !== undefined && Math.abs(lat - shy) < 0.1 ? 3 : 0); if (c < low) { low = c; pick = lat; }
      }
      const d0 = HALF - bar.edge - 0.6, pre = side ? { x: wallSign * d0, y: pick, yaw: face } : { x: pick, y: wallSign * d0, yaw: face };
      if (!(yield* this.go(pre, { near: 0.07, turn: 0.08, lift: () => this.raise(Math.min(this.grip.z, 0.17)) }))) return false;
      const v = Math.min(this.top * 0.6, 0.9), bv = Math.min(this.top * 0.45, 0.6); let hit = false, after = 0;
      for (let sec = 0; sec < 1.6; sec += 0.01) {
        const p = this.pos, gap = HALF - Math.abs(side ? p.x : p.y) - bar.edge;
        if (!hit && sec > 0.15 && gap < 0.015) hit = true; if (hit) after += 0.01; if (hit && after > 0.55) break;
        this.push(wdir.x * v, wdir.y * v, this.turn(face, 6)); yield;
      }
      for (let sec = 0; sec < 0.6; sec += 0.01) { const p = this.pos; if (HALF - Math.abs(side ? p.x : p.y) > bar.edge + 0.25) break; this.push(back.x * bv, back.y * bv, this.turn(face, 6)); yield; }
      yield* this.wait(0.6, () => this.stop()); this.rolling = 0;
      if (s.toggleColor(q) === want) return true;
      shy = pick;
    }
    this.why = 'the bar did not turn the toggle';
    return false;
  }
  /** Stands somewhere for a while and does not let itself be pushed off. */
  *guard(at: Pose3, sec: number, ending: () => boolean = () => false): Task { if (!(this.holo && far(this.pos, at) < (ending() ? 0.5 : 0.25) && Math.abs(angle(this.r.yaw - at.yaw)) < 0.4) /* there already */ && !(yield* this.go(at, { near: 0.05, turn: 0.15, lift: () => this.raise(Math.min(this.grip.z, 0.17)) }))) return false; for (let t = 0; t < sec; t += 0.01) { const p = this.pos, [vx, vy] = this.r.velocity, shoved = far(p, at) > 0.03 && this.others().some(q => Math.hypot(q.pos[0] - p.x, q.pos[1] - p.y) < 0.55) ? 11 : 5; const side = Math.abs(at.x) > Math.abs(at.y), over = ending() /* only keeps its distance from the wall: working its way back along it could press it in */; if (this.holo) this.push(clamp((over && !side ? 0 : at.x - p.x) * shoved - vx * 0.4, -1.7, 1.7), clamp((over && side ? 0 : at.y - p.y) * shoved - vy * 0.4, -1.7, 1.7), this.turn(at.yaw)); /* pushes back at a robot that leans on it, but does not swing to and fro: rolling into the toggle at the buzzer would give it away */ else this.slide(at, at.yaw, 1.2); yield; } return true; }
  /** Keeps a toggle on a colour while a rival works at it: roller on it, turning it back the moment it gives. Leaves it alone when nobody is near and just before the end (SC4). */
  *hold(q: Quadrant, want: Color, sec: number, ending: () => boolean = () => false): Task {
    const r = this.r; if (!r.cfg.roller.on) return yield* this.holdByTurner(q, want, sec, ending); const s = r.sim, m = r.cfg.roller.motor, own: Color = quadAlliance(q) === 'red' ? 'R' : 'B', k = want === 'Y' ? 0 : want === own ? 1 : 2, tog = s.toggles[q], side = q === 'W' || q === 'E', t = TOGGLES[q], at = this.atToggle(q, 0.09), deep = HALF - 0.148 - this.back, a = side ? this.pos.y : this.pos.x;
    if (Math.abs(a - (side ? t.y : t.x)) < 0.42) { if (side) at.y = a; else at.x = a; } if (far(this.pos, at) > 0.25 && !(yield* this.go(at, { near: 0.12, turn: 0.2, lift: () => this.raise(Math.min(this.grip.z, 0.17)) }))) return false; const to = side ? { x: Math.sign(at.x) * deep, y: clamp(at.y, -0.29, 0.29) } : { x: clamp(at.x, -0.29, 0.29), y: Math.sign(at.y) * deep };
    for (let n = 0; n < sec; n += 0.01) {
      const e = angle((k * 2 * Math.PI) / 3 - s.data.qpos[tog.q]), foe = this.rival({ x: t.x * 0.9, y: t.y * 0.9 }), on = !ending() && (Math.abs(e) > 0.2 || (!!foe && foe.d < 0.62)); if (on) this.rolling = 0.1;
      if (this.holo) { if (on) this.lean(to, at.yaw, side, 1.3, 0.3); else this.slide(at, at.yaw, 1.3, 0.4); } else this.forward(on ? -0.6 : 0.3 * Math.max(0, 1 - far(this.pos, at) * 0), this.turn(at.yaw, 2.5)); if (on && Math.abs(e) > 0.03) r.command(m.port, 'voltage', -Math.sign(e) * Math.min(12000, 1500 + 30000 * Math.abs(e))); else r.command(m.port, 'brake'); yield;
    } r.command(m.port, 'brake'); return s.toggleColor(q) === want;
  }
  /** Guards a toggle with a separate toggle mechanism: stands just out from it and rolls it back whenever it changes or a rival comes close. */
  private *holdByTurner(q: Quadrant, want: Color, sec: number, ending: () => boolean): Task {
    const r = this.r, s = r.sim, t = TOGGLES[q], t0 = this.time;
    while (this.time - t0 < sec) {
      const wrong = s.toggleColor(q) !== want, foe = this.rival({ x: t.x * 0.9, y: t.y * 0.9 }), near = !!foe && foe.d < 0.62;
      if (!ending() && wrong) { const ok = yield* this.toggleWithRoutine(q, want); if (!ok && !this.holo) { yield; } }
      else { const at = this.atToggle(q, ending() ? 0.15 : 0.09); if (far(this.pos, at) > 0.12) { if (!(yield* this.go(at, { near: 0.1, turn: 0.2, lift: () => this.raise(Math.min(this.grip.z, 0.17)) }))) return false; } else if (near && this.holo) { this.push(clamp((at.x - this.pos.x) * 5, -1.2, 1.2), clamp((at.y - this.pos.y) * 5, -1.2, 1.2), this.turn(at.yaw)); yield; } else { this.slide(at, at.yaw, 1, 0.3); yield; } }
    }
    return s.toggleColor(q) === want;
  }
  /** Takes a toggle that a rival looks after with the last of the clock: waits beside it, rolls so late that it cannot be turned back, and lets go. If that fails the touch still takes it from the rival (SC4). */
  *snipe(q: Quadrant, want: Color, left: () => number): Task {
    const r = this.r; if (!r.cfg.roller.on) return yield* this.snipeByTurner(q, want, left); const s = r.sim, m = r.cfg.roller.motor, own: Color = quadAlliance(q) === 'red' ? 'R' : 'B', k = want === 'Y' ? 0 : want === own ? 1 : 2, tog = s.toggles[q], side = q === 'W' || q === 'E', deep = HALF - 0.148 - this.back; let at = this.atToggle(q, 0.09);
    let moved = 0; for (let there = false; !there && left() > 0;) { if (this.holo) { if ((yield* this.beside(q, at, true)) && (yield* this.wedge(q, at))) break; at = this.atToggle(q, 0.09, side ? at.y : at.x); continue; } const drive = this.go(at, { near: 0.16, turn: 0.25, limit: 8, lift: () => this.raise(Math.min(this.grip.z, 0.17)) }); for (let n = 1; ; n++) { const d = drive.next(); if (d.done) { there = true; break; } yield; if (n % 15 === 0 && moved < 4 && far(this.pos, at) < 1.2) { const p = this.atToggle(q, 0.09); if (far(p, at) > 0.15) { at = p; moved++; break; } } if (left() < 1.8 && far(this.pos, at) < 0.35 && Math.abs(angle(this.r.yaw - at.yaw)) < 0.5) { there = true; break; } } }
    const to = side ? { x: Math.sign(at.x) * deep, y: clamp(at.y, -0.29, 0.29) } : { x: clamp(at.x, -0.29, 0.29), y: Math.sign(at.y) * deep }; for (;;) {
      const e = angle((k * 2 * Math.PI) / 3 - s.data.qpos[tog.q]), mine = Math.abs(e) < 0.1, on = (left() < 2.6 || !this.contested(q)) && !(mine && left() < 0.3); if (on) this.rolling = 0.1;
      if (this.holo) { if (on) this.lean(to, at.yaw, side, 1.4, 0.3); else this.slide(at, at.yaw, 1.4, 0.5); } else this.forward(on ? -0.6 : 0, this.turn(at.yaw, 2.5)); if (on && Math.abs(e) > 0.03) r.command(m.port, 'voltage', -Math.sign(e) * Math.min(12000, 2200 + 7000 * Math.abs(e))); else r.command(m.port, 'brake'); yield;
    }
  }
  /** Waits just out from a toggle with a separate toggle mechanism, then turns it when the clock is nearly out. */
  private *snipeByTurner(q: Quadrant, want: Color, left: () => number): Task {
    const s = this.r.sim; let at = this.atToggle(q, 0.09);
    while (left() > 2.9) {
      if (far(this.pos, at) > 0.12) { if (!(yield* this.go(at, { near: 0.1, turn: 0.2, limit: 5, lift: () => this.raise(Math.min(this.grip.z, 0.17)) }))) break; }
      else { this.slide(at, at.yaw, 1.2, 0.4); yield; }
    }
    for (;;) {
      if (left() > 0 && s.toggleColor(q) !== want) yield* this.toggleWithRoutine(q, want);
      else { at = this.atToggle(q, left() > 0 ? 0.06 : 0.15); if (far(this.pos, at) > 0.08) this.slide(at, at.yaw, 1, 0.4); else this.stop(); yield; }
    }
  }
  /** Where to touch a toggle, also beside a robot that stands in front of its middle. */
  touch(q: Quadrant): Pose3 {
    const t = TOGGLES[q], side = q === 'W' || q === 'E', out = Math.atan2(-t.y, -t.x), me = this.pos, here = side ? me.y : me.x, o = this.o, yaw = (this.holo ? [0, 1, -1] : [0]).map(i => angle(out + (i * Math.PI) / 2)).sort((a, b) => Math.abs(angle(a - this.r.yaw)) - Math.abs(angle(b - this.r.yaw)))[0], deep = HALF - 0.148 - Math.max(0, (Math.abs(angle(yaw - out)) < 0.1 ? -o.tail : o.half) - 0.168);
    let pick = 0, low = Infinity; for (let k = -0.38; k < 0.39; k += 0.076) { let c = Math.abs(k - clamp(here, -0.2, 0.2)) + Math.max(0, Math.abs(k) - 0.3) * 2; for (const r of this.others()) { const a = side ? r.pos[1] : r.pos[0], b = side ? r.pos[0] * Math.sign(t.x) : r.pos[1] * Math.sign(t.y); if (b > HALF - 0.45 && Math.abs(a - k) < 0.4) c += 5 * (0.4 - Math.abs(a - k)) + 1; } if (c < low) { low = c; pick = k; } }
    return side ? { x: Math.sign(t.x) * deep, y: pick, yaw } : { x: pick, y: Math.sign(t.y) * deep, yaw };
  }
  /** Gets to a toggle and leans on it. SC4: one that a robot touches when the match ends belongs to nobody. */
  *spoil(q: Quadrant): Task {
    const to = this.touch(q), t = TOGGLES[q], c = Math.sign(Math.round(t.x)), s = Math.sign(Math.round(t.y)); if (!(yield* this.go({ x: to.x - 0.12 * c, y: to.y - 0.12 * s, yaw: to.yaw }, { near: 0.14, turn: this.holo ? 0.5 : 0.25, lift: () => this.raise(Math.min(this.grip.z, 0.17)) }))) return false;
    for (;;) { if (this.holo) this.slide({ x: to.x + 0.03 * c, y: to.y + 0.03 * s }, to.yaw, 1, 0.3); else this.forward(-0.6, this.turn(to.yaw, 2.5)); yield; }
  }
  /** Whether shoving a rival further in the way it is being pushed would run either robot into a goal: SG9 and SG10 make that the pusher's fault. */
  shovable(q: RobotSim, from: Pt = this.pos): boolean {
    const [x, y] = q.pos, d = Math.hypot(x - from.x, y - from.y) || 1, ux = (x - from.x) / d, uy = (y - from.y) / d; if (q.tipped || LOADERS.some(l => l.alliance === q.place.alliance && Math.abs(x - l.x) < 0.75 && Math.abs(y - l.y) < 0.8)) return false; // SG13
    return !GOALS.some(g => { const a = (g.x - x) * ux + (g.y - y) * uy, b = Math.abs((g.x - x) * uy - (g.y - y) * ux); return a > -0.55 && a < 0.6 && b < 0.34; });
  }
  /** Drives into a rival with its back and keeps shoving, for less than the 3-count of GG17. The claw stays out of it, so that nothing gets entangled. */
  *press(q: RobotSim, sec = 2.2, out?: Pt): Task {
    let held = 0; const start = this.time;
    for (;;) {
      const [x, y] = q.pos, [vx, vy] = q.velocity, p = this.pos, d = Math.hypot(x - p.x, y - p.y); if (this.time - start > 4 || held > sec) return true; if (d < 0.75 && !this.shovable(q)) return held > 0.4; held = d < 0.5 ? held + 0.01 : Math.max(0, held - 0.01);
      const lead = Math.min(0.5, Math.max(0, d - 0.4) / 1.6), t = { x: x + vx * lead, y: y + vy * lead }, yaw = Math.atan2(p.y - t.y, p.x - t.x), way = out ? { x: t.x + out.x * 0.2, y: t.y + out.y * 0.2 } : t; this.aim = { x, y }; this.raise(this.o.gripZ + 0.02);
      if (d > 0.9) { yield* this.go({ x: t.x + 0.6 * Math.cos(yaw), y: t.y + 0.6 * Math.sin(yaw), yaw }, { near: 0.25, turn: 1, limit: 0.4, lift: () => this.raise(this.o.gripZ + 0.02) }); yield; }
      else { if (this.holo) { const l = far(way, p) || 1; this.push(((way.x - p.x) / l) * 1.6, ((way.y - p.y) / l) * 1.6, this.turn(yaw, 5), 7); } else { const b = angle(Math.atan2(t.y - p.y, t.x - p.x) + Math.PI - this.r.yaw); this.forward(-1.4 * Math.max(0, Math.cos(b)) ** 2, clamp(b * 6, -3, 3)); } yield; }
    }
  }
  /** Leaves a rival alone: drives well clear of it. */
  *giveWay(from: Pt): Task {
    const p = this.pos, a0 = Math.atan2(p.y - from.y, p.x - from.x); let low = Infinity, to: Pose3 = { ...p, yaw: this.r.yaw }; this.board.read();
    for (let i = 0; i < 12; i++) { const a = a0 + (i * Math.PI) / 6, q = { x: from.x + 0.95 * Math.cos(a), y: from.y + 0.95 * Math.sin(a), yaw: this.r.yaw }, c = this.fits(q) + 6 * Math.abs(angle(a - a0)); if (c < low) { low = c; to = q; } } return yield* this.go(to, { near: 0.12, turn: 9, limit: 2.5 });
  }
  /** Opens the claw where it is and backs away. */
  *letGo(): Task { this.hand.drop(); yield* this.wait(0.13 + this.hand.lag, () => this.stop()); yield* this.backOff(this.r.yaw, this.grip.z); return true; }
  /** Lets go of something that fits nowhere. */
  *drop(): Task { this.raise(this.o.gripZ + 0.03); yield* this.wait(0.4, () => this.stop()); this.hand.drop(); yield* this.wait(0.15, () => this.stop()); yield* this.backOff(this.r.yaw, this.o.gripZ + 0.03); return true; }
  /** Stands in the Midfield with the lift down until something else is wanted. */
  *park(at: Pose3): Task { yield* this.go(at, { near: 0.06, turn: 0.3, lift: () => this.raise(this.o.gripZ), limit: 12 }); for (;;) { this.raise(this.o.gripZ); const p = this.pos; if (far(p, at) > 0.09) { if (!inMidfield(p.x, p.y)) yield* this.go(at, { near: 0.06, turn: 0.4, limit: 4 }); else this.slide(at, at.yaw, 1.2); } else this.stop(); yield; } }
  /** Keep time. Call once per 10 ms before running a task. */
  tick() { this.time += 0.01; const f = this.floor; if (f && this.time - this.scoopAt > 0.03) { f.aim = null; f.run(f.load ? -100 : 0); } /* it was called away: what is still inside goes out again, or the next pin would be one too many */ this.hand.tick(); this.unhook(); this.squeeze(); if (this.paired) for (const q of this.r.sim.robots) if (q.place.alliance !== this.alliance) this.rests.set(q, q.speed < 0.35 ? (this.rests.get(q) ?? 0) + 0.01 : 0); }
  private get paired() { return this.r.sim.robots.some(q => q !== this.r && q.place.alliance === this.alliance); } private rests = new Map<RobotSim, number>();
  /** Whether a rival at a toggle is in the way. In 2 v 2 they come and go: one that only turns it is off again after a second, and by the time this robot is there the way is free. */
  private stays(q: RobotSim, slow = 9) { return this.paired ? (this.rests.get(q) ?? 0) > (far(this.pos, { x: q.pos[0], y: q.pos[1] }) < 0.7 ? 0.25 : 1.2) : q.speed < slow; }
  /** seconds for which a rival has kept it from getting where it wants to go */ squeezed = 0; /** it rolls a toggle: leaning on the wall there is no reason to flee */ rolling = 0;
  /** The nearest rival. */
  rival(p: Pt = this.pos): { q: RobotSim; d: number } | null { let out: { q: RobotSim; d: number } | null = null; for (const q of this.r.sim.robots) { if (q.place.alliance === this.alliance) continue; const d = Math.hypot(q.pos[0] - p.x, q.pos[1] - p.y); if (!out || d < out.d) out = { q, d }; } return out; }
  private squeeze() {
    this.rolling = Math.max(0, this.rolling - 0.01); const want = Math.hypot(this.cmd.x, this.cmd.y), f = this.rival(); this.squeezed = f && f.d < 0.53 && !this.rolling && want > 0.22 && this.r.speed < Math.min(0.16, want * 0.4) ? this.squeezed + 0.01 : Math.max(0, this.squeezed - 0.04);
  }
  /** Slips out from between a rival and whatever it is held against: along the wall, past the rival's corner, rolling off it with a turn. Tries another way when one does not give. */
  *escape(): Task {
    const f = this.rival(); if (!f) return true; const from = this.pos, tried: number[] = []; this.wayAt = -9; this.freed++; if (this.inLoader() !== null) yield* this.leaveLoader();
    for (let k = 0; k < 4; k++) {
      const p = this.pos, [fx, fy] = f.q.pos, d = Math.hypot(fx - p.x, fy - p.y) || 1, ux = (fx - p.x) / d, uy = (fy - p.y) / d, y = this.r.yaw; let pick = 0, top = -Infinity;
      for (let i = 0; i < 16; i++) {
        const a = angle(y + (i * Math.PI) / 8); if (!this.holo && i % 8) continue; const c = Math.cos(a), s = Math.sin(a), into = c * ux + s * uy; let free = 0;
        for (let l = 0.05; l <= 0.5; l += 0.05) { const X = p.x + c * l, Y = p.y + s * l; if (Math.max(Math.abs(X), Math.abs(Y)) > HALF - 0.17 || (!this.r.sim.bare && GOALS.some(g => Math.hypot(g.x - X, g.y - Y) < Math.min(0.25, Math.hypot(g.x - p.x, g.y - p.y) - 0.005))) || this.others().some(q => Math.hypot(q.pos[0] - X, q.pos[1] - Y) < Math.min(0.4, Math.hypot(q.pos[0] - p.x, q.pos[1] - p.y) - 0.01))) break; free = l; }
        const to = this.aim ? Math.cos(angle(Math.atan2(this.aim.y - p.y, this.aim.x - p.x) - a)) : 0, v = Math.min(0.4, free) * 4 - Math.max(0, into) * 2.5 + (this.holo ? 0.25 : 0) * to - tried.filter(b => Math.abs(angle(b - a)) < 0.5).length * 1.2; if (v > top) { top = v; pick = a; }
      }
      tried.push(pick); const c = Math.cos(pick), s = Math.sin(pick), turn = Math.sign(c * uy - s * ux || 1) * (k % 2 ? -1 : 1), at = this.pos;
      for (let t = 0; t < 0.6; t += 0.01) {
        const w = this.holo && !this.inStack(0.13) ? turn * 4 : 0; if (this.holo) this.push(c * 1.8, s * 1.8, w, 12); else this.forward(Math.cos(pick - this.r.yaw) > 0 ? 1.4 : -1.4, t > 0.15 ? turn * 2 : 0); yield;
        const now = this.pos, off = Math.hypot(f.q.pos[0] - now.x, f.q.pos[1] - now.y); if (off > 0.62 || far(now, from) > 0.42) { this.squeezed = 0; return true; } if (t > 0.18 && far(now, at) < 0.03) break;
      }
    } this.squeezed = 0; return false;
  }
  private tug = 0;
  /** A piece that toppled onto the robot and rides along. It counts as held (SG6). */
  rider(): boolean {
    const s = this.r.sim, h = this.board.held(this.r), [x, y] = this.r.pos, c = Math.cos(this.r.yaw), n = Math.sin(this.r.yaw), on = (o: (typeof s.pins)[number] | (typeof s.cups)[number]) => { if (s.carried.has(o.body)) return false; const [px, py, pz] = s.state(o).p, a = (px - x) * c + (py - y) * n, b = (py - y) * c - (px - x) * n; return pz > 0.1 && pz < 0.6 && a > this.o.tail && a < this.o.front && Math.abs(b) < this.o.half; };
    return s.pins.some((o, i) => i !== h.pin && on(o)) || s.cups.some((o, i) => i !== h.cup && on(o));
  }
  /** Jerks and spins until it has fallen off. */
  *shake(): Task { for (let t = 0; t < 2.4; t += 0.01) { if (t > 0.3 && Math.round(t * 100) % 10 === 0 && !this.rider()) return true; const k = Math.floor(t / 0.3) % 2 ? -1 : 1, y = this.r.yaw, f = Math.floor(t / 0.6) % 2 ? -1 : 1; this.push(k * 1.4 * Math.cos(y), k * 1.4 * Math.sin(y), f * 7); yield; } this.why = 'it did not come off'; return !this.rider(); }
  /** Lets go when it pulls and does not move because its claw has closed round a sleeve, goal or toggle (GG9). */
  private unhook() {
    const c = this.cmd; this.tug = (this.hand.kind === 'claw' || this.hand.kind === 'clamp') && this.hand.closed && Math.hypot(c.x, c.y) > 0.1 && this.r.speed < 0.04 ? this.tug + 0.01 : 0; if (this.tug < 0.4) return; this.tug = 0.2;
    const s = this.r.sim, k = s.bodyKind, me = `r${this.r.index}_`, on = new Set<number>(), by = new Map<number, Set<number>>(); for (const [a, b] of s.contacts()) for (const [u, v] of [[a, b], [b, a]]) if (k[u].startsWith(me) && !/_(base|carriage|wheel|roller)/.test(k[u]) && /^(goal|loader|sleeve|toggle)/.test(k[v])) { const q = by.get(v) ?? new Set(); q.add(u); by.set(v, q); if (q.size > 1) on.add(v); }
    if (on.size) { this.hand.drop(); this.tug = 0; }
  }
}
