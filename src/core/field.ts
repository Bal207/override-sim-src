// Field constants from the official CAD (276-9250-000) and manual v2.2 Appendix A. Metres.
import layout from './layout.json' with { type: 'json' };

export const IN = 0.0254;
export const HALF = 1.7832;          // inner wall
export const WALL_H = 0.297;
export const PIN_H = 0.165, CUP_H = 0.1645;
export const NEST = 0.0028;          // pin centre above the cup rim it sits on
export const TOGGLE_AXIS = 1.8105, TOGGLE_Z = 0.3354, TOGGLE_LEN = 0.6562;
export const LOADER_Y = 1.4926;
export const MIDFIELD_R = 0.5981;    // diamond |x|+|y| <= R
export const AUTON_HALF = 0.03175;   // half-width of the autonomous line band

export type Color = 'R' | 'B' | 'Y';
export type Alliance = 'red' | 'blue';
export type Quadrant = 'W' | 'S' | 'E' | 'N';
export interface Goal { id: number; x: number; y: number; h: number; color: 'red' | 'blue' | 'black'; quad: Quadrant | 'M' }
export interface PinDef { p: number[]; q: number[]; top: Color; bottom: Color } // top = half on local +z
export interface CupDef { p: number[]; up: 'gray' | 'clear' }

const a = 0.5981, b = 1.1961;
export const GOALS: Goal[] = [
  { id: 0, x: 0, y: 0, h: 0.2227, color: 'black', quad: 'M' },
  { id: 1, x: -b, y: -a, h: 0.0825, color: 'red', quad: 'W' },
  { id: 2, x: -b, y: a, h: 0.1465, color: 'black', quad: 'W' },
  { id: 3, x: -a, y: -b, h: 0.0825, color: 'red', quad: 'S' },
  { id: 4, x: a, y: -b, h: 0.1465, color: 'black', quad: 'S' },
  { id: 5, x: b, y: a, h: 0.0825, color: 'blue', quad: 'E' },
  { id: 6, x: b, y: -a, h: 0.1465, color: 'black', quad: 'E' },
  { id: 7, x: a, y: b, h: 0.0825, color: 'blue', quad: 'N' },
  { id: 8, x: -a, y: b, h: 0.1465, color: 'black', quad: 'N' },
];
export const QUADS: Quadrant[] = ['W', 'S', 'E', 'N'];
export const quadAlliance = (q: Quadrant): Alliance => (q === 'W' || q === 'S' ? 'red' : 'blue');
/** Toggle centre and yaw. Yaw turns the toggle's local -x (outer mount) to point out of the field. */
export const TOGGLES: Record<Quadrant, { x: number; y: number; yaw: number }> = {
  W: { x: -TOGGLE_AXIS, y: 0, yaw: 0 }, S: { x: 0, y: -TOGGLE_AXIS, yaw: Math.PI / 2 },
  E: { x: TOGGLE_AXIS, y: 0, yaw: Math.PI }, N: { x: 0, y: TOGGLE_AXIS, yaw: -Math.PI / 2 },
};
export const LOADERS = [
  { x: -HALF, y: -LOADER_Y, yaw: 0, alliance: 'red' as Alliance }, { x: -HALF, y: LOADER_Y, yaw: 0, alliance: 'red' as Alliance },
  { x: HALF, y: -LOADER_Y, yaw: Math.PI, alliance: 'blue' as Alliance }, { x: HALF, y: LOADER_Y, yaw: Math.PI, alliance: 'blue' as Alliance },
];
/** Distance from the loader's wall to the centre of the object bore (86 mm bore against the 95 mm front). */
export const LOADER_BORE = 0.051;

export function quadrantOf(x: number, y: number): Quadrant {
  return Math.abs(x) > Math.abs(y) ? (x < 0 ? 'W' : 'E') : (y < 0 ? 'S' : 'N');
}
export const inMidfield = (x: number, y: number) => Math.abs(x) + Math.abs(y) <= MIDFIELD_R;

export type MatchKind = 'h2h' | 'skills-driver' | 'skills-auton' | 'practice';
export const isSkills = (k: MatchKind) => k.startsWith('skills');

const inField = (p: number[]) => Math.abs(p[0]) < 1.8;
function pinsFromCad(): PinDef[] {
  return layout.pins.map(({ p, q, c }) => ({ p: inField(p) ? p : [p[0], p[1], 0.0825], q, top: c[0] as Color, bottom: c[1] as Color }));
}
/** The CAD shows lying pins overlapping their cup's rim by about 3 mm. Start them just touching instead. */
function clearOfCups(d: PinDef): PinDef {
  if (!inField(d.p) || d.p[2] > 0.05) return d;
  const cups = layout.cups as CupDef[]; if (!cups.length) return d; // nothing to clear from
  const c = cups.reduce((a, b) => (Math.hypot(a.p[0] - d.p[0], a.p[1] - d.p[1]) < Math.hypot(b.p[0] - d.p[0], b.p[1] - d.p[1]) ? a : b));
  const dx = d.p[0] - c.p[0], dy = d.p[1] - c.p[1], d0 = Math.hypot(dx, dy); if (d0 < 1e-9) return d; // right over a cup centre: nowhere to push to
  const k = 0.004 / d0;
  return { ...d, p: [d.p[0] + dx * k, d.p[1] + dy * k, d.p[2] + 0.001] };
}
/** Every pin and cup of the full set. Off-field entries are match loads and preloads waiting beside the field. */
export function startLayout(kind: MatchKind) {
  let pins = pinsFromCad().map(clearOfCups);
  const cups = layout.cups as CupDef[];
  if (isSkills(kind)) {
    // RSC4: goals start empty. Those five pins are parked behind the field.
    let k = 0;
    pins = pins.map(d => {
      const onGoal = inField(d.p) && GOALS.some(g => Math.hypot(g.x - d.p[0], g.y - d.p[1]) < 0.02);
      return onGoal ? { ...d, p: [-0.4 + 0.2 * k++, 2.6, 0.0825], q: [1, 0, 0, 0] } : d;
    });
  }
  return { pins, cups };
}
