// Light and dark. Follows the computer until the user picks one.
export type Theme = 'auto' | 'light' | 'dark';
const KEY = 'override-sim-theme', wish = matchMedia('(prefers-color-scheme: dark)'), listeners: ((dark: boolean) => void)[] = [];
const read = (): Theme => { try { const v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : 'auto'; } catch { return 'auto'; } };
let choice = read();
export const theme = () => choice;
export const isDark = () => (choice === 'auto' ? wish.matches : choice === 'dark');
const apply = () => { document.documentElement.dataset.theme = isDark() ? 'dark' : 'light'; listeners.forEach(f => f(isDark())); };
export function setTheme(t: Theme) { choice = t; try { if (t === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, t); } catch { /* storage blocked: lasts until the page closes */ } apply(); }
/** Runs now and whenever the look changes. */
export const onTheme = (f: (dark: boolean) => void) => { listeners.push(f); f(isDark()); };
wish.addEventListener('change', apply); apply();
