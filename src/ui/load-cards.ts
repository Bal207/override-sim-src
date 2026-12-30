// Visual chooser for match loads: pins and cups in the goal-stack style, larger.
import type { Color } from '../core/field.ts';
import type { LoadItem } from '../core/match.ts';
import { h, svg } from './dom.ts';
import { PIN_COLORS } from './scene.ts';

export interface LoadPick { item: LoadItem; color: Color | 'any'; flip: boolean; grayUp: boolean }

/** One half of a drawn piece; its place and colour say which way up it sits. */
export interface LoadShape {
  kind: 'pin' | 'cup';
  half: 'lower' | 'upper';
  color: Color | 'any' | 'gray' | 'clear';
  dashed: boolean; // 'any' has no known alliance colour, so that half is a neutral dashed outline
}

/** The halves of a load, lower first so they paint in order. Pure: drawing and tests share it. */
export function loadShapes(p: LoadPick): LoadShape[] {
  const out: LoadShape[] = [];
  if (p.item !== 'pin') { // cup: gray up or clear up, the other half is always opposite
    const [lower, upper] = p.grayUp ? ['clear', 'gray'] as const : ['gray', 'clear'] as const;
    out.push({ kind: 'cup', half: 'lower', color: lower, dashed: false }, { kind: 'cup', half: 'upper', color: upper, dashed: false });
  }
  if (p.item !== 'cup') { // pin: flipped puts yellow up, otherwise the coloured (or unknown) half is up
    const coloured = p.color, upper = p.flip ? 'Y' : coloured, lower = p.flip ? coloured : 'Y';
    out.push(
      { kind: 'pin', half: 'lower', color: lower, dashed: lower === 'any' },
      { kind: 'pin', half: 'upper', color: upper, dashed: upper === 'any' },
    );
  }
  return out;
}

const SCALE = 3, HALF_H = 7 * SCALE, STEP = 10 * SCALE, BASE = 94, DARK = '#3b4044', CLEAR = '#cfdde4', NEUTRAL = '#6b747a', EDGE = '#1c2226';
// Top and bottom half-widths around x = 50, as the goal stacks draw them, scaled up to read as a card.
const DIMS: Record<LoadShape['kind'], Record<LoadShape['half'], [number, number]>> = {
  pin: { lower: [6.5 * SCALE, 3.5 * SCALE], upper: [3.5 * SCALE, 6.5 * SCALE] },
  cup: { lower: [5 * SCALE, 7.5 * SCALE], upper: [7.5 * SCALE, 5 * SCALE] },
};
function paint(s: LoadShape): Record<string, string | number> {
  if (s.color === 'any') return { fill: 'none', stroke: NEUTRAL, 'stroke-width': 3, 'stroke-dasharray': '7 5', 'stroke-linejoin': 'round' };
  if (s.color === 'clear') return { fill: CLEAR, 'fill-opacity': 0.45, stroke: EDGE, 'stroke-width': 1.5, 'stroke-linejoin': 'round' };
  if (s.color === 'gray') return { fill: DARK, stroke: EDGE, 'stroke-width': 1.5, 'stroke-linejoin': 'round' };
  return { fill: PIN_COLORS[s.color], stroke: EDGE, 'stroke-width': 1.5, 'stroke-linejoin': 'round' };
}
/** The piece as it will be put in: cup with a pin on top, pin, or cup. */
export function loadDrawing(p: LoadPick): SVGElement {
  const shapes = loadShapes(p), both = p.item === 'both';
  const polys = shapes.map(s => {
    const [a, b] = DIMS[s.kind][s.half], base = s.kind === 'pin' && both ? BASE - STEP : BASE, top = base - (s.half === 'upper' ? 2 : 1) * HALF_H;
    return svg('polygon', { points: `${50 - a},${top} ${50 + a},${top} ${50 + b},${top + HALF_H} ${50 - b},${top + HALF_H}`, ...paint(s) });
  });
  return svg('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'xMidYMax meet', 'aria-hidden': 'true' }, polys);
}

type Left = { R: number; B: number; Y: number; cups: number };
const ITEMS: [LoadItem, string][] = [['both', 'Cup and pin'], ['pin', 'Pin'], ['cup', 'Cup']];
const HUES: [Color | 'any', string][] = [['any', 'Next pin'], ['R', 'Red and yellow'], ['B', 'Blue and yellow'], ['Y', 'Yellow']];
/** What the chooser offers: counts, pressed and hidden states. Pure, so tests need no DOM. */
export function loadPlan(p: LoadPick, left: Left | undefined) {
  const count = (c: Color | 'any') => left === undefined ? undefined : c === 'any' ? left.R + left.B + left.Y : left[c];
  return {
    cards: ITEMS.map(([item, label]) => ({ item, label, pressed: p.item === item })),
    dots: HUES.map(([color, label]) => { const n = count(color); return { color, label, count: n, pressed: p.color === color, disabled: n !== undefined && n <= 0 }; }),
    dotsHidden: p.item === 'cup',
    turns: [
      ...(p.item !== 'cup' ? [{ part: 'pin' as const, label: 'Turn pin over', next: { ...p, flip: !p.flip } }] : []),
      ...(p.item !== 'pin' ? [{ part: 'cup' as const, label: 'Turn cup over', next: { ...p, grayUp: !p.grayUp } }] : []),
    ],
  };
}
/** The visual load picker: choose the load, its pin colour and which way the parts go in. */
export function loadCards(p: LoadPick, left: { R: number; B: number; Y: number; cups: number } | undefined, change: (p: LoadPick) => void): HTMLElement {
  const plan = loadPlan(p, left);
  const cards = plan.cards.map(c => h('button', { type: 'button', class: 'load-card', 'aria-pressed': String(c.pressed), 'aria-label': c.label, onclick: () => change({ ...p, item: c.item }) }, loadDrawing({ ...p, item: c.item }), h('span', {}, c.label)));
  const dots = plan.dots.map(d => h('button', { type: 'button', class: 'load-dot', 'aria-pressed': String(d.pressed), 'aria-label': d.label, disabled: d.disabled, onclick: () => change({ ...p, color: d.color }) }, loadDrawing({ ...p, item: 'pin', color: d.color }), d.count === undefined ? null : h('span', {}, d.count)));
  const turns = plan.turns.map(t => h('button', { type: 'button', class: 'act', onclick: () => change({ ...p, ...(t.part === 'pin' ? { flip: !p.flip } : { grayUp: !p.grayUp }) }) }, t.label));
  return h('div', { class: 'load-cards' },
    h('div', { role: 'group', 'aria-label': 'Load' }, cards),
    h('div', { role: 'group', 'aria-label': 'Pin colour', hidden: plan.dotsHidden }, dots),
    ...turns);
}
