// Scoring from manual v2.2: SC2-SC8 and RSC3. Pure function of object positions.
import { GOALS, CUP_H, PIN_H, quadAlliance, isSkills, type Alliance, type Color, type MatchKind, type Quadrant } from './field.ts';
type V3 = [number, number, number];
export interface ScoreInput {
  kind: MatchKind;
  pins: { p: V3; axis: V3; top: Color; bottom: Color }[];
  cups: { p: V3; axis: V3 }[];                 // axis points to the opaque (gray) half
  toggles: Record<Quadrant, Color>;            // 'Y' when neutral or not seated
  midfield: { red: number; blue: number };     // robots in the Midfield
}
export interface GoalScore { id: number; red: number; blue: number; yellow: number; yellowOwner: Alliance | null; pins: number[]; cups: number[] }
export interface Score { red: number; blue: number; goals: GoalScore[]; placedPins: number }
const OPEN = 0.0365;
export function score(s: ScoreInput, autonomous = false): Score {
  const skills = isSkills(s.kind);
  // For each pin half find the goal or cup half whose opening its tip has broken.
  const inside: (string | null)[][] = s.pins.map(pin => [1, -1].map(side => {
    const t = pin.p.map((v, k) => v + side * pin.axis[k] * (PIN_H / 2)) as V3;
    for (const g of GOALS) if (Math.hypot(t[0] - g.x, t[1] - g.y) < OPEN && t[2] < g.h && t[2] > g.h - 0.09) return 'g' + g.id;
    for (let c = 0; c < s.cups.length; c++) {
      const u = s.cups[c], d = [t[0] - u.p[0], t[1] - u.p[1], t[2] - u.p[2]];
      if (Math.abs(d[0]) > 0.1 || Math.abs(d[1]) > 0.1 || Math.abs(d[2]) > 0.1) continue;
      const z = d[0] * u.axis[0] + d[1] * u.axis[1] + d[2] * u.axis[2], r = Math.sqrt(Math.max(0, d[0] ** 2 + d[1] ** 2 + d[2] ** 2 - z * z));
      if (r < OPEN && Math.abs(z) < CUP_H / 2) {
        // The half that was entered is the one on the pin's side of the cup.
        const e = [pin.p[0] - u.p[0], pin.p[1] - u.p[1], pin.p[2] - u.p[2]], side2 = e[0] * u.axis[0] + e[1] * u.axis[1] + e[2] * u.axis[2];
        return `c${c}${side2 > 0 ? 'o' : 't'}`; // o = opaque, t = transparent
      }
    }
    return null;
  }));
  const holds = new Map<string, number[]>();
  inside.forEach((h, i) => h.forEach(k => { if (k) holds.set(k, [...(holds.get(k) ?? []), i]); }));
  const single = (k: string) => holds.get(k)?.length === 1;
  const home = new Map<number, number>(), cupHome = new Map<number, number>(), queue: number[] = [];
  const place = (pin: number, goal: number) => { if (!home.has(pin) && inside[pin].every(k => !k || single(k))) { home.set(pin, goal); queue.push(pin); } };
  for (const g of GOALS) if (single('g' + g.id)) place(holds.get('g' + g.id)![0], g.id);
  while (queue.length) {
    const pin = queue.shift()!, goal = home.get(pin)!;
    for (const k of inside[pin]) if (k?.startsWith('c')) {
      const c = parseInt(k.slice(1)); cupHome.set(c, goal);
      for (const half of ['o', 't']) for (const other of holds.get(`c${c}${half}`) ?? []) place(other, goal);
    }
  }
  const goals: GoalScore[] = GOALS.map(g => {
    const m = g.quad === 'M', t = m ? null : s.toggles[g.quad as Quadrant];
    let owner: Alliance | null = null;
    if (m) { if (!autonomous) owner = s.midfield.red > s.midfield.blue ? 'red' : s.midfield.blue > s.midfield.red ? 'blue' : null; }
    else owner = t === 'R' ? 'red' : t === 'B' ? 'blue' : null;
    if (skills && !m && owner !== quadAlliance(g.quad as Quadrant)) owner = null;
    return { id: g.id, red: 0, blue: 0, yellow: 0, yellowOwner: owner, pins: [], cups: [] };
  });
  home.forEach((goal, pin) => {
    const g = goals[goal], def = GOALS[goal]; g.pins.push(pin);
    [s.pins[pin].top, s.pins[pin].bottom].forEach((col, h) => {
      const k = inside[pin][h]; if (k && (k[0] === 'g' || k.endsWith('o'))) return; // hidden half
      if (col === 'Y') { g.yellow++; return; }
      const a: Alliance = col === 'R' ? 'red' : 'blue';
      if (skills && def.quad !== 'M' && quadAlliance(def.quad) !== a) return;
      g[a]++;
    });
  });
  cupHome.forEach((goal, c) => goals[goal].cups.push(c));
  const total = (a: Alliance) => goals.reduce((n, g) => n + 5 * g[a] + (g.yellowOwner === a ? 10 * g.yellow : 0), 0) + (autonomous ? 0 : 8 * s.midfield[a]);
  let red = total('red'), blue = total('blue');
  if (skills) { red += blue; blue = 0; }
  return { red, blue, goals, placedPins: home.size };
}
export function autonBonus(red: number, blue: number, violated: { red: boolean; blue: boolean }) {
  if (violated.red && violated.blue) return { red: 0, blue: 0 };
  if (violated.red) return { red: 0, blue: 12 };
  if (violated.blue) return { red: 12, blue: 0 };
  return red === blue ? { red: 6, blue: 6 } : red > blue ? { red: 12, blue: 0 } : { red: 0, blue: 12 };
}
/** How far an alliance is from the Autonomous Win Point: pin halves that score for it, goals with at least two of them, whether one of its robots touches the wall, and whether it kept to the rules. */
export interface WinCheck { ok: boolean; halves: number; needHalves: number; goals: number; needGoals: number; wall: boolean; clean: boolean }
/** SC8. Halves on the far side of the autonomous line do not count. */
export function winCheck(s: Score, a: Alliance, touchingWall: boolean, violated: boolean, worlds = false): WinCheck {
  const n = s.goals.filter(g => { const q = GOALS[g.id].quad; return q === 'M' || quadAlliance(q) === a; }).map(g => g[a] + (g.yellowOwner === a ? g.yellow : 0));
  const halves = n.reduce((x, y) => x + y, 0), goals = n.filter(x => x >= 2).length, needHalves = worlds ? 7 : 6, needGoals = worlds ? 3 : 2;
  return { ok: !touchingWall && !violated && halves >= needHalves && goals >= needGoals, halves, needHalves, goals, needGoals, wall: touchingWall, clean: !violated };
}
export const winPoint = (s: Score, a: Alliance, touchingWall: boolean, violated: boolean, worlds = false) => winCheck(s, a, touchingWall, violated, worlds).ok;
