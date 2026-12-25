// The Autonomous Win Point (SC8) on the screen: what it takes, how far an alliance is, and what was missing.
import { h } from './dom.ts';
import type { WinCheck } from '../core/scoring.ts';

/** Each condition: whether it is met, its name, and how far it is. */
export const terms = (c: WinCheck): [boolean, string, string][] => [[c.halves >= c.needHalves, 'Pin halves that count', `${c.halves}, needs ${c.needHalves}`], [c.goals >= c.needGoals, 'Goals with 2 or more', `${c.goals}, needs ${c.needGoals}`], [!c.wall, 'Robots off the wall', c.wall ? 'touching' : 'yes'], [c.clean, 'No rule broken', c.clean ? 'yes' : 'broken']];
/** What an alliance still lacks, in words. Empty when it has the win point. */
export const lacks = (c: WinCheck) => [c.halves < c.needHalves && `${c.halves} of ${c.needHalves} pin halves`, c.goals < c.needGoals && `${c.goals} of ${c.needGoals} goals with 2 or more`, c.wall && 'a robot touched the wall', !c.clean && 'a rule was broken'].filter((x): x is string => !!x).join(', ');
/** The list on the field. `over`: autonomous has ended, so it is decided. */
export const awpList = (c: WinCheck, over: boolean) => h('div', { class: `awp${c.ok ? ' ok' : ''}` }, h('b', {}, c.ok ? (over ? 'AWP earned' : 'AWP, if it stays like this') : over ? 'AWP missed' : 'AWP so far'), h('ul', {}, terms(c).map(([ok, name, far]) => h('li', { class: ok ? 'ok' : '' }, h('i', { 'aria-hidden': 'true' }, ok ? '✓' : '○'), h('span', {}, name), h('em', {}, far)))));
