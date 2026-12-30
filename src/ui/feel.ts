// What controls sound like. One place listens for the whole page, so no button has to know about sound.
import { ui, type UiSound } from './sound.ts';
const HIT = 'button, summary, input[type=checkbox], input[type=radio], select, [role=tab]';
export function giveFeel(root: Document = document) {
  const what = (e: Element): UiSound | null => {
    if ((e as HTMLButtonElement).disabled) return null; if (e.matches('.big-start, .start')) return 'start'; if (e.matches('input, select')) return null; // these sound when their value changes
    if (e.matches('[aria-label^=Close], .back')) return 'close'; if (e.matches('summary')) return (e.parentElement as HTMLDetailsElement).open ? 'close' : 'open'; if (e.matches('[aria-pressed], [role=tab]')) return 'select'; return 'tap';
  };
  root.addEventListener('click', e => { const t = (e.target as Element | null)?.closest?.(HIT), s = t && what(t); if (s) ui(s); }, true);
  root.addEventListener('change', e => { const t = e.target as Element; if (t.matches('select')) ui('select'); else if (t.matches('input[type=checkbox], input[type=radio]')) ui('toggle'); }, true);
  // Only the large things to choose from answer to the pointer. Everything else stays quiet.
  root.addEventListener('pointerover', e => { if (e.pointerType !== 'mouse') return; const t = (e.target as Element).closest?.('.bot-tile, .cards button, .games button, .big-start'); if (t && !t.contains(e.relatedTarget as Node | null)) ui('hover'); });
}
