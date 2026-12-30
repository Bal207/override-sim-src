// Starting positions on a small top-down field map: yours can be dragged and turned, the others stand still.
import { AUTON_HALF, GOALS, HALF, IN, MIDFIELD_R } from '../core/field.ts';
import type { Pose } from '../worker/protocol.ts';
import { h, svg } from './dom.ts';
import { PIN_COLORS } from './scene.ts';

export interface OnMap { alliance: 'red' | 'blue'; start: Pose; length: number; width: number; label: string }

const LIMIT = 63.5, TILE = 24, TILES = 3, VIEW = 80; // inches; the 6 × 6 tiles run from -72 to 72
const WALL_IN = HALF / IN, WALL_OUT = (HALF + 0.05) / IN; // inner and outer faces of the perimeter wall
const R_MID = MIDFIELD_R / IN, AUTON = AUTON_HALF / IN, TAPE = 0.0145 / IN, GOAL_R = 0.0825 / IN;
const HANDLE_R = 2.8, HANDLE_GAP = 1.2;

const num = (v: number) => { const r = +v.toFixed(3); return String(r === 0 ? 0 : r); };
/** Clamp to the reachable square and keep two decimals, with no negative zero. */
const clamp = (v: number) => { const r = +Math.max(-LIMIT, Math.min(LIMIT, v)).toFixed(2); return r === 0 ? 0 : r; };
/** Compass degrees in [0, 360), to two decimals. */
const wrap = (h: number) => { const r = +(((h % 360) + 360) % 360).toFixed(2); const q = r >= 360 ? 0 : r; return q === 0 ? 0 : q; };
const snapPos = (x: number, y: number, fine: boolean) => { const k = fine ? 0.1 : 0.5; return { x: clamp(Math.round(x / k) * k), y: clamp(Math.round(y / k) * k) }; };
const snapTurn = (h: number, fine: boolean) => { const k = fine ? 1 : 5; return wrap(Math.round(h / k) * k); };

/** Snaps a pose to the starting grid: half inches (tenths when fine), five degrees (one when fine). */
export function snapPose(p: Pose, fine: boolean): Pose {
  const { x, y } = snapPos(p.x, p.y, fine);
  return { x, y, heading: snapTurn(p.heading, fine) };
}

/** Compass heading from the robot to a point of the field. */
export const headingTo = (p: { x: number; y: number }, x: number, y: number) => wrap((Math.atan2(x - p.x, y - p.y) * 180) / Math.PI);

const hue = (a: OnMap['alliance']) => PIN_COLORS[a === 'red' ? 'R' : 'B'];
/** Field (x, y) is SVG (x, -y), so +y/north is up; heading turns clockwise like the plan overlay. */
const poseTf = (p: Pose) => `translate(${num(p.x)} ${num(-p.y)}) rotate(${num(p.heading)})`;
const labelTf = (heading: number) => `rotate(${num(-heading)})`;

/** Tiles, wall and corners, then Override's own markings when asked for. */
export function fieldLayers(override: boolean): SVGElement[] {
  const tiles: SVGElement[] = [], half = TILE * TILES;
  for (let row = 0; row < TILES * 2; row++) for (let col = 0; col < TILES * 2; col++)
    tiles.push(svg('rect', { class: `tile${(row + col) % 2 ? ' alt' : ''}`, x: -half + col * TILE, y: -half + row * TILE, width: TILE, height: TILE, fill: 'none' }));
  const corners: SVGElement[] = [], arm = 7, c = WALL_IN;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) { const x = sx * c, y = sy * c; corners.push(svg('path', { class: 'corner-mark', fill: 'none', 'stroke-width': 1.4, d: `M${num(x - sx * arm)} ${num(y)}H${num(x)}V${num(y - sy * arm)}` })); }
  const wall = svg('path', { class: 'wall', 'fill-rule': 'evenodd', d: `M${num(-WALL_OUT)} ${num(-WALL_OUT)}H${num(WALL_OUT)}V${num(WALL_OUT)}H${num(-WALL_OUT)}Z M${num(-WALL_IN)} ${num(-WALL_IN)}V${num(WALL_IN)}H${num(WALL_IN)}V${num(-WALL_IN)}Z` });
  const out: SVGElement[] = [svg('g', { class: 'tiles' }, tiles), wall, svg('g', { class: 'corner-marks' }, corners)];
  if (override) {
    const r = R_MID, w = WALL_IN, a = r / 2; // the autonomous line runs along x + y = 0, broken over the diamond |x| + |y| ≤ r
    const mid = svg('path', { class: 'midfield', d: `M0 ${num(-r)}L${num(r)} 0L0 ${num(r)}L${num(-r)} 0Z`, fill: 'none', 'stroke-width': num(TAPE) });
    const lines = [-1, 1].map(s => svg('line', { class: 'auton-line', x1: num(s * w), y1: num(s * w), x2: num(s * a), y2: num(s * a), 'stroke-width': num(2 * AUTON) }));
    const marks = GOALS.map(g => {
      const fill = g.color === 'red' ? PIN_COLORS.R : g.color === 'blue' ? PIN_COLORS.B : undefined;
      const name = g.color === 'black' ? 'Black' : g.color === 'red' ? 'Red' : 'Blue';
      return svg('circle', { class: `goal-mark ${g.color}`, cx: num(g.x / IN), cy: num(-g.y / IN), r: num(GOAL_R), fill }, svg('title', {}, `${name} goal`));
    });
    out.push(svg('g', { class: 'override' }, mid, svg('g', { class: 'lines' }, lines), svg('g', { class: 'goal-marks' }, marks)));
  }
  return out;
}

/** A static robot of another alliance: an upright label inside a coloured outline. */
function otherRobot(p: OnMap): SVGGElement {
  const w = p.width, l = p.length, r = Math.min(w, l) * 0.18, color = hue(p.alliance), name = p.label || 'Robot';
  const g = svg('g', { class: `robot other ${p.alliance}`, transform: poseTf(p.start), role: 'img', 'aria-label': `${name}, ${p.alliance} alliance, at ${num(p.start.x)}, ${num(p.start.y)}, facing ${num(wrap(p.start.heading))} degrees`, 'pointer-events': 'none' }, svg('title', {}, name)) as SVGGElement;
  g.append(
    svg('rect', { class: 'body', x: num(-w / 2), y: num(-l / 2), width: num(w), height: num(l), rx: num(r), fill: 'none', stroke: color, 'stroke-width': num(1.4) }),
    svg('text', { class: 'label', transform: labelTf(p.start.heading), dy: '0.35em', 'text-anchor': 'middle', 'aria-hidden': 'true', fill: color }, p.label),
  );
  return g;
}

/**
 * A map of the field in inches. Drag your robot to move it and its round front handle to turn it; arrow keys nudge,
 * Q and E turn, and Shift makes both finer. Nothing moves while `locked`. `bad` is asked after each move for a reason
 * to mark the robot and show under the map; `change` is told the new pose when a drag ends or a key is used.
 */
export function startMap(o: { me: OnMap; others: OnMap[]; override: boolean; locked: boolean; bad(p: Pose): string | null; change(p: Pose): void }): HTMLElement {
  let pose: Pose = { ...o.me.start }, drag: { id: number; turn: boolean; ox: number; oy: number; moved: boolean } | null = null;
  let svgEl!: SVGSVGElement, meEl!: SVGGElement, labelEl!: SVGTextElement, status!: HTMLParagraphElement;
  const seen = new WeakSet<Event>();

  /** Move the robot's own group and label, ask about the spot, and say why if it is bad. */
  function show() {
    const why = o.bad({ ...pose }) || null, name = o.me.label || 'Your robot';
    meEl.setAttribute('transform', poseTf(pose)); labelEl.setAttribute('transform', labelTf(pose.heading));
    meEl.setAttribute('aria-label', `${name}, ${o.me.alliance} alliance, at ${num(pose.x)}, ${num(pose.y)}, facing ${num(wrap(pose.heading))} degrees`);
    meEl.classList.toggle('bad', !!why); status.textContent = why ?? ''; status.hidden = !why;
  }
  function key(e: KeyboardEvent) {
    if (seen.has(e)) return; seen.add(e); if (o.locked || e.altKey || e.ctrlKey || e.metaKey) return;
    const fine = e.shiftKey, step = fine ? 0.1 : 0.5, deg = fine ? 1 : 5; let next: Pose | null = null;
    switch (e.key) {
      case 'ArrowUp': next = { ...pose, y: clamp(pose.y + step) }; break;
      case 'ArrowDown': next = { ...pose, y: clamp(pose.y - step) }; break;
      case 'ArrowRight': next = { ...pose, x: clamp(pose.x + step) }; break;
      case 'ArrowLeft': next = { ...pose, x: clamp(pose.x - step) }; break;
      case 'q': case 'Q': next = { ...pose, heading: wrap(pose.heading - deg) }; break;
      case 'e': case 'E': next = { ...pose, heading: wrap(pose.heading + deg) }; break;
    }
    if (!next) return; e.preventDefault(); e.stopPropagation(); pose = next; show(); o.change({ ...pose });
  }
  /** Pointer position in field inches, using the SVG's screen matrix when there is one. */
  function at(e: PointerEvent): [number, number] {
    const ctm = typeof svgEl.getScreenCTM === 'function' ? svgEl.getScreenCTM() : null;
    if (ctm && typeof DOMPoint === 'function') { const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse()); return [p.x, -p.y]; }
    const b = svgEl.getBoundingClientRect(), side = Math.min(b.width, b.height) || 1, left = b.left + (b.width - side) / 2, top = b.top + (b.height - side) / 2;
    return [-VIEW + ((e.clientX - left) / side) * 2 * VIEW, VIEW - ((e.clientY - top) / side) * 2 * VIEW];
  }
  function down(e: PointerEvent, turn: boolean) {
    if (o.locked || drag || e.button) return;
    e.preventDefault(); e.stopPropagation(); const [x, y] = at(e);
    drag = { id: e.pointerId, turn, ox: turn ? 0 : pose.x - x, oy: turn ? 0 : pose.y - y, moved: false };
    try { meEl.setPointerCapture(e.pointerId); } catch { /* a stand-in without capture still gets moves while over the group */ }
    meEl.classList.add('dragging'); try { svgEl.focus?.({ preventScroll: true }); } catch { /* not focusable in a stand-in */ }
  }
  function move(e: PointerEvent) {
    if (!drag || (e.pointerId !== undefined && e.pointerId !== drag.id)) return; e.preventDefault(); e.stopPropagation(); drag.moved = true;
    const [x, y] = at(e);
    if (!drag.turn) { const q = snapPos(x + drag.ox, y + drag.oy, e.shiftKey); pose = { ...pose, x: q.x, y: q.y }; }
    else pose = { ...pose, heading: snapTurn(headingTo(pose, x, y), e.shiftKey) };
    show();
  }
  function end(e: PointerEvent | null) {
    if (!drag || (e && e.pointerId !== undefined && e.pointerId !== drag.id)) return; e?.preventDefault?.(); e?.stopPropagation?.();
    const id = drag.id, moved = drag.moved; drag = null; meEl.classList.remove('dragging');
    try { if (!meEl.hasPointerCapture || meEl.hasPointerCapture(id)) meEl.releasePointerCapture(id); } catch { /* already released */ }
    if (moved) o.change({ ...pose });
  }

  const name = o.me.label || 'Your robot';
  const says = `Starting positions map. North is up. ${name} is ${o.me.alliance}. Drag your robot to move it, or drag the round handle in front to turn it. Arrow keys nudge; Q and E turn${o.locked ? '. Positions are locked.' : '; hold Shift for fine steps.'}`;
  svgEl = svg('svg', { class: 'map', viewBox: `${-VIEW} ${-VIEW} ${2 * VIEW} ${2 * VIEW}`, role: 'application', 'aria-label': says, tabindex: '0', onkeydown: key }) as SVGSVGElement;
  svgEl.append(...fieldLayers(o.override));
  const robots = svg('g', { class: 'robots' }, o.others.map(otherRobot));

  const w = o.me.width, l = o.me.length, r = Math.min(w, l) * 0.18, color = hue(o.me.alliance);
  const frontH = Math.min(2.4, l * 0.14), handleY = -(l / 2 + HANDLE_GAP + HANDLE_R);
  const meProps: Record<string, unknown> = { class: `robot me ${o.me.alliance}`, transform: poseTf(pose), role: 'img', 'aria-label': name };
  if (!o.locked) Object.assign(meProps, { onpointerdown: (e: PointerEvent) => down(e, false), onpointermove: move, onpointerup: end, onpointercancel: end, onlostpointercapture: end });
  meEl = svg('g', meProps, svg('title', {}, name)) as SVGGElement;
  labelEl = svg('text', { class: 'label', transform: labelTf(pose.heading), dy: '0.35em', 'text-anchor': 'middle', 'aria-hidden': 'true' }, o.me.label) as SVGTextElement;
  meEl.append(
    svg('rect', { class: 'body', x: num(-w / 2), y: num(-l / 2), width: num(w), height: num(l), rx: num(r), fill: color }),
    svg('rect', { class: 'front', x: num(-w / 2 + r * 0.6), y: num(-l / 2), width: num(w - r * 1.2), height: num(frontH), rx: num(frontH / 2) }),
    svg('rect', { class: 'arm', x: num(-0.6), y: num(-(l / 2 + HANDLE_GAP)), width: num(1.2), height: num(HANDLE_GAP) }),
    svg('circle', Object.assign({ class: 'handle', cx: 0, cy: num(handleY), r: num(HANDLE_R) }, o.locked ? {} : { onpointerdown: (e: PointerEvent) => down(e, true) })),
    labelEl,
  );
  robots.append(meEl); svgEl.append(robots);
  status = h('p', { class: 'bad', role: 'status' });
  const root = h('div', { class: 'start-map', onkeydown: key }, svgEl, status);
  show();
  return root;
}
