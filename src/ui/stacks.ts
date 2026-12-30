// The strip under the field: what is stacked on each goal right now.
import { PIN_COLORS } from './scene.ts';
import { h, svg } from './dom.ts';
import type { Status } from '../worker/protocol.ts';
// Goal ids left to right, named by alliance side and AprilTag number (manual page 143).
const ORDER: [number, string, 'W' | 'S' | 'E' | 'N' | null][] = [[2, 'Red 1', 'W'], [1, 'Red 2', 'W'], [3, 'Red 3', 'S'], [4, 'Red 4', 'S'], [0, 'Midfield', null], [6, 'Blue 1', 'E'], [5, 'Blue 2', 'E'], [7, 'Blue 3', 'N'], [8, 'Blue 4', 'N']];
const GOAL_FILL = ['#2a2e31', PIN_COLORS.R, '#2a2e31', PIN_COLORS.R, '#2a2e31', PIN_COLORS.B, '#2a2e31', PIN_COLORS.B, '#2a2e31'], GOAL_H = [22, 10, 15, 10, 15, 10, 15, 10, 15];
let last = '';
export function drawStacks(host: HTMLElement, s: Status) {
  const sig = JSON.stringify([s.goals, s.toggles]); if (sig === last && host.firstElementChild && !host.firstElementChild.classList.contains('stake')) return; last = sig;
  host.replaceChildren(...ORDER.map(([id, name, quad]) => {
    const g = s.goals[id], H = GOAL_H[id], g0 = 100 - H, kids: SVGElement[] = []; let y = g0 + 5; // first pin sits half inside the goal
    const half = (a: number, b: number, top: number, hgt: number, fill: string, o = 1) => svg('polygon', { points: `${50 - a},${top} ${50 + a},${top} ${50 + b},${top + hgt} ${50 - b},${top + hgt}`, fill, 'fill-opacity': o, class: 'half', 'stroke-width': 0.6 });
    for (const q of g?.stack ?? []) {
      if ('pin' in q) { kids.unshift(half(6.5, 3.5, y - 7, 7, PIN_COLORS[q.pin[0]]), half(3.5, 6.5, y - 14, 7, PIN_COLORS[q.pin[1]])); y -= 10; }
      else { const dark = '#3b4044', clear = '#cfdde4', top = q.cup === 'gray'; kids.push(half(5, 7.5, y - 7, 7, top ? clear : dark, top ? 0.45 : 1), half(7.5, 5, y - 14, 7, top ? dark : clear, top ? 1 : 0.45)); y -= 10; }
    }
    const tall = Math.max(0, 6 - y + 0), view = `10 ${-tall - 2} 80 ${102 + tall}`;
    kids.push(svg('polygon', { points: `40,${g0} 60,${g0} 65,100 35,100`, fill: GOAL_FILL[id], class: 'base' }));
    const y10 = g ? 10 * g.yellow : 0, red = g ? 5 * g.red + (g.owner === 'red' ? y10 : 0) : 0, blue = g ? 5 * g.blue + (g.owner === 'blue' ? y10 : 0) : 0, t = quad ? s.toggles[quad] : null;
    return h('div', { class: 'goal', title: `${name} goal: red ${red}, blue ${blue}${t ? `. Toggle is ${{ R: 'red', B: 'blue', Y: 'yellow (neutral)' }[t]}` : ''}` }, t && h('div', { class: 'tog', style: `background:${PIN_COLORS[t]}` }), svg('svg', { viewBox: view, preserveAspectRatio: 'xMidYMax meet', role: 'img', 'aria-label': name }, kids),
      h('div', { class: 'pts' }, red || blue ? [red ? h('i', { class: 'r' }, red) : null, blue ? h('i', { class: 'b' }, blue) : null] : h('i', { class: 'n' }, '0')), h('div', { class: 'name', 'aria-label': name }, /^M/.test(name) ? ['Mid', h('span', {}, 'field')] : [h('span', {}, name.slice(0, -1)), name.slice(-1)]));
  }));
}
