// The Sound group in the settings on the Set up page.
import { check, h, row } from './dom.ts';
import { keyFree } from './input.ts';
import { onSound, setSound, sound } from './sound.ts';

let host: HTMLElement | null = null;
const draw = () => {
  if (!host?.isConnected && host?.childElementCount) return; const s = sound(), at = host!.contains(document.activeElement) ? [...host!.querySelectorAll('input')].indexOf(document.activeElement as HTMLInputElement) : -1; if (at === 1) return; // the slider keeps its grip while it moves
  host!.replaceChildren(h('h3', { class: 'group-name' }, 'Sound'), check(s.on, keyFree('KeyM') ? 'Sound (M)' : 'Sound', on => setSound({ on })), ...(s.on ? [row('Volume', h('input', { type: 'range', min: 0, max: 100, step: 5, value: String(Math.round(s.volume * 100)), 'aria-label': 'Volume', style: 'flex:1;min-width:0', oninput: (e: Event) => setSound({ volume: +(e.target as HTMLInputElement).value / 100 }) })), check(s.robots, 'Robots and game pieces', robots => setSound({ robots })), check(s.ui, 'Buttons', ui => setSound({ ui }))] : []));
  if (at >= 0) host!.querySelectorAll('input')[at]?.focus({ preventScroll: true });
};
onSound(() => { if (host) draw(); });
export function soundSettings(): HTMLElement { host = h('div', {}); draw(); return host; }
