export type Kid = Node | string | number | null | undefined | false | Kid[];
type Props = Record<string, unknown>;
/** Small element builder: h('button', { onclick, class }, 'Text'). */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag); put(e, props, kids); return e;
}
export function svg(tag: string, props: Props = {}, ...kids: Kid[]): SVGElement { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); put(e, props, kids); return e; }
function put(e: Element, props: Props, kids: Kid[]) {
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener); else if (k === 'value' || k === 'checked' || k === 'disabled') (e as unknown as Props)[k] = v; else e.setAttribute(k, v === true ? '' : String(v));
  }
  const add = (k: Kid): void => { if (Array.isArray(k)) k.forEach(add); else if (k !== null && k !== undefined && k !== false) e.append(k instanceof Node ? k : String(k)); }; add(kids);
  if (e instanceof HTMLSelectElement && 'value' in props) e.value = String(props.value);
}
export const select = <T extends string>(value: T, options: [T, string][], change: (v: T) => void, label?: string) =>
  h('select', { value, 'aria-label': label, onchange: (e: Event) => change((e.target as HTMLSelectElement).value as T) }, options.map(([v, t]) => h('option', { value: v }, t)));
export const number = (value: number, change: (v: number) => void, o: { min?: number; max?: number; step?: number; label?: string } = {}) =>
  h('input', { type: 'number', value: String(+value.toFixed(4)), min: o.min, max: o.max, step: o.step ?? 'any', 'aria-label': o.label, onchange: (e: Event) => { const i = e.target as HTMLInputElement, v = parseFloat(i.value); if (Number.isFinite(v)) { const c = Math.max(o.min ?? -1e9, Math.min(o.max ?? 1e9, v)); i.value = String(c); change(c); } else i.value = String(value); } });
export const check = (value: boolean, text: string, change: (v: boolean) => void) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: value, onchange: (e: Event) => change((e.target as HTMLInputElement).checked) }), h('span', {}, text));
export const row = (label: string, ...c: Kid[]) => h('div', { class: 'row' }, h('span', { class: 'lab' }, label), h('div', { class: 'ctl' }, c));
const ICONS = { repeat: 'M4 10.5A4.5 4.5 0 0 1 8 3.5h4M10 1.5l2.2 2L10 5.5M12 5.5a4.5 4.5 0 0 1-4 7H4M6 10.5l-2.2 2 2.2 2', group: 'M2.5 4h3.5l1.5 1.8h6v7h-11z', again: 'M3 3v6a2 2 0 0 0 2 2h8M10 8l3 3-3 3', branch: 'M3 8h3.5L10 4h3.5M6.5 8 10 12h3.5M11.5 2l2 2-2 2M11.5 10l2 2-2 2', link: 'M6.5 9.5l3-3M7.5 4.5 9 3a2.8 2.8 0 0 1 4 4l-1.5 1.5M8.5 11.5 7 13a2.8 2.8 0 0 1-4-4l1.5-1.5', open: 'M4 6.2l4 4 4-4', shut: 'M6.2 4l4 4-4 4', dots: 'M4 8h.01M8 8h.01M12 8h.01', square: 'M2.5 2v12M6 4h7.5v8H6zM6 8H4.5', drift: 'M2 13.5c2-6 6-9 11.5-9.5M10.5 1.5l3 2.5-2 3.2M3 7l3 3M7.5 3.5l2.5 3.5',  path: 'M2.5 13.5C2.5 5 13.5 11 13.5 2.5', profile: 'M1.5 13h2l3-9h3l3 9h2', up: 'M8 13V3M3.5 7.5 8 3l4.5 4.5', down: 'M8 3v10M3.5 8.5 8 13l4.5-4.5', close: 'M4 4l8 8M12 4l-8 8', plus: 'M8 3v10M3 8h10', undo: 'M6 3 3 6l3 3M3 6h6a4 4 0 0 1 0 8H6', redo: 'M10 3l3 3-3 3M13 6H7a4 4 0 0 0 0 8h3', turn: 'M12.5 5.5A5.5 5.5 0 1 0 13.5 9M13 2v4H9', arrow: 'M2.5 8h11M9 3.5 13.5 8 9 12.5', ruler: 'M2 4v8M14 4v8M2 8h12M6 6.5v3M10 6.5v3', lift: 'M3 13.5h10M8 10.5V2.5M4.5 6 8 2.5 11.5 6', claw: 'M8 13.5V10M8 10 3.5 7.5V3L6 4.5M8 10l4.5-2.5V3L10 4.5', wrist: 'M3 9a5 5 0 1 1 5 5M3 9 1.2 6.8M3 9l2.4-1.6', roller: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 1 0 0-11M8 6.4a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 1 0 0-3.2', clock: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 1 0 0-11M8 5v3.2l2.2 1.4', copy: 'M6 6h7.5v7.5H6zM10 6V2.5H2.5V10H6', skip: 'M2.5 2.5l11 11M6.6 4a6.6 6.6 0 0 1 7.4 4 7 7 0 0 1-1.6 2.3M4.2 5.2A7 7 0 0 0 2 8a6.6 6.6 0 0 0 7.6 3.9', eye: 'M2 8a6.5 6.5 0 0 1 12 0A6.5 6.5 0 0 1 2 8M8 6.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 1 0 0-3.6', play: 'M5 3v10l8-5z', pause: 'M5.5 3.5v9M10.5 3.5v9', sun: 'M8 5.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 1 0 0-5.6M8 1.5v1.3M8 13.2v1.3M1.5 8h1.3M13.2 8h1.3M3.4 3.4l.9.9M11.7 11.7l.9.9M3.4 12.6l.9-.9M11.7 4.3l.9-.9', moon: 'M13 9.8A5.5 5.5 0 0 1 6.2 3 5.5 5.5 0 1 0 13 9.8z', mirror: 'M8 2v12M5.5 4.5v7L2 11.5zM10.5 4.5v7l3.5 0z', file: 'M8 11V3M4.5 6.5 8 3l3.5 3.5M3 11v2.5h10V11' } as const;
export type Icon = keyof typeof ICONS;
export const icon = (n: Icon) => svg('svg', { viewBox: '0 0 16 16', class: 'ico', 'aria-hidden': 'true' }, svg('path', { d: ICONS[n] }));
export const iconButton = (n: Icon, label: string, onclick: () => void, disabled = false) => h('button', { class: 'icon', 'aria-label': label, title: label, onclick, disabled }, icon(n));
export const section = (title: string, ...c: Kid[]) => h('section', {}, h('h2', {}, title), c);
