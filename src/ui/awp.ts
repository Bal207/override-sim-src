// The Autonomous Win Point (SC8) on the screen: what it takes, how far an alliance is, and what was missing.
import { h } from './dom.ts';
import type { WinCheck } from '../core/scoring.ts';
import type { Task } from '../games/game.ts';

/** Each condition: whether it is met, its name, and how far it is. */
export const terms = (c: WinCheck): [boolean, string, string][] => [[c.halves >= c.needHalves, 'Pin halves that count', `${c.halves}, needs ${c.needHalves}`], [c.goals >= c.needGoals, 'Goals with 2 or more', `${c.goals}, needs ${c.needGoals}`], [!c.wall, 'Robots off the wall', c.wall ? 'touching' : 'yes'], [c.clean, 'No rule broken', c.clean ? 'yes' : 'broken']];
/** What an alliance still lacks, in words. Empty when it has the win point. */
export const lacks = (c: WinCheck) => [c.halves < c.needHalves && `${c.halves} of ${c.needHalves} pin halves`, c.goals < c.needGoals && `${c.goals} of ${c.needGoals} goals with 2 or more`, c.wall && 'a robot touched the wall', !c.clean && 'a rule was broken'].filter((x): x is string => !!x).join(', ');
/** The list on the field. `over`: autonomous has ended, so it is decided. */
export const awpList = (c: WinCheck, over: boolean) => list(terms(c), c.ok, over);
const list = (l: [boolean, string, string][], all: boolean, over: boolean) => h('div', { class: `awp${all ? ' ok' : ''}` }, h('b', {}, all ? (over ? 'AWP earned' : 'AWP, if it stays like this') : over ? 'AWP missed' : 'AWP so far'), h('ul', {}, l.map(([ok, name, far]) => h('li', { class: ok ? 'ok' : '' }, h('i', { 'aria-hidden': 'true' }, ok ? '✓' : '○'), h('span', {}, name), h('em', {}, far)))));
// ---------- the same for the games in src/games ----------
export const taskList = (l: Task[], over: boolean) => list(l.map(t => [t.ok, t.text, t.need === undefined ? (t.ok ? 'yes' : 'not yet') : `${t.have}, needs ${t.need}`]), l.every(t => t.ok), over);
export const missing = (l: Task[]) => l.filter(t => !t.ok).map(t => `${t.text.charAt(0).toLowerCase()}${t.text.slice(1)}${t.need === undefined ? '' : ` (${t.have} of ${t.need})`}`).join(', ');
