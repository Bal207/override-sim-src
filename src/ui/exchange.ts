// Routines going out and coming in: as code for a real robot, as a file, or as text from somewhere else.
import { LIBRARIES, checkRoutine, exportCode, say, usualLibrary, type Library, type Routine } from '../core/routine.ts';
import type { RobotConfig } from '../core/robot.ts';
import { placedAt, readRoutines, routineFile, type Found } from '../core/import.ts';
import { check, h, iconButton, row, select, type Kid } from './dom.ts';

function dialog(title: string, body: Kid, foot: (shut: () => void) => Kid) {
  const d = h('dialog', { 'aria-label': title }), shut = () => d.close(); d.append(h('div', { class: 'dialog-head' }, h('h2', {}, title), iconButton('close', 'Close', shut)), h('div', { class: 'dialog-body' }, body), h('div', { class: 'dialog-foot' }, foot(shut))); d.addEventListener('close', () => d.remove()); document.body.append(d); d.showModal(); return d;
}
const slug = (n: string) => n.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'routine';
export function showExport(r: Routine, c: RobotConfig, save: (name: string, text: string) => void) {
  const usual = usualLibrary(c); let to: Library | 'file' = usual, text = ''; const out = h('pre', { class: 'log', style: 'max-height:50vh' }), about = h('p'), wrong = checkRoutine(r, c).length;
  const draw = () => { text = to === 'file' ? routineFile(r) : exportCode(r, c, to); out.textContent = text; about.textContent = to === 'file' ? 'For a team mate or as a backup. Bring it in again with Import.' : `Paste this into your project and call it from autonomous(). ${to === 'RW-Template' ? 'It uses the motion functions of the template.' : 'It expects a chassis object named chassis.'} Ports come from the Robot tab.${/drift::/.test(text) ? ' Drift steps also need the folders include/drift and src/drift from examples/drift-mpc in your project.' : ''}${to === 'LemLib' && usual === 'HoloLib' ? ' LemLib cannot drive sideways, so this robot will follow the points differently than here.' : ''}`; }; draw();
  dialog('Export', [wrong > 0 && h('div', { class: 'notice warn' }, h('p', {}, `${wrong === 1 ? 'One step' : `${wrong} steps`} will not work on this robot yet. The list of steps says why.`)), row('As', select<Library | 'file'>(to, [...LIBRARIES.map((l): [Library, string] => [l, `${l} code${l === usual ? ', suits this robot' : ''}`]), ['file', 'Override Sim file']], v => { to = v; draw(); }, 'Export as')), about, out],
    () => [h('button', { class: 'act', onclick: () => save(`${slug(r.name)}.${to === 'file' ? 'json' : 'cpp'}`, text) }, 'Save to a file'), h('button', { class: 'main', onclick: (e: Event) => { const b = e.target as HTMLElement; void navigator.clipboard.writeText(text).then(() => { b.textContent = 'Copied'; }, () => { getSelection()?.selectAllChildren(out); b.textContent = 'Press copy now'; }); } }, 'Copy')]);
}
export function showImport(r: Routine, c: RobotConfig, add: (l: Routine[]) => void) {
  let found: Found | string | null = null, own = true, title = 'Imported'; const area = h('textarea', { class: 'log paste', rows: 9, spellcheck: 'false', 'aria-label': 'Text to import', placeholder: 'Paste a routine file, a LemLib path, or code such as\nchassis.moveToPoint(-24, 12, 4000);' }), result = h('div', { role: 'status' }), go = h('button', { class: 'main', disabled: true }, 'Add');
  const at0 = () => typeof found === 'object' && found !== null && found.from === 'C++ code' && found.routines.every(q => !q.start.x && !q.start.y), final = () => { const f = found as Found; return own && at0() ? f.routines.map(q => placedAt(q, r.start)) : f.routines; };
  const read = () => { const t = area.value; found = t.trim() ? readRoutines(t, title, r.start) : null; show(); };
  const show = () => {
    go.disabled = !found || typeof found === 'string'; if (!found) return result.replaceChildren(); if (typeof found === 'string') return result.replaceChildren(h('div', { class: 'notice bad' }, h('p', {}, found)));
    const f = found, l = final(), steps = (q: Routine) => `${q.steps.length} ${q.steps.length === 1 ? 'step' : 'steps'}`; go.textContent = l.length === 1 ? 'Add this routine' : `Add ${l.length} routines`;
    result.replaceChildren(...([h('p', { class: 'good' }, `Read ${f.from}: ${l.length === 1 ? `“${l[0].name}”, ${steps(l[0])}` : `${l.length} routines`}.`),
      at0() && check(own, `It counts from the robot's own start. Put it at ${+r.start.x.toFixed(1)}, ${+r.start.y.toFixed(1)}, where this routine starts.`.replace(/-/g, '−'), v => { own = v; show(); }),
      l.length === 1 ? h('ol', { class: 'steps-how' }, l[0].steps.slice(0, 8).map(s => h('li', {}, s.note ?? say(s, c))), l[0].steps.length > 8 && h('li', {}, `and ${l[0].steps.length - 8} more`)) : h('ul', { class: 'steps-how' }, l.slice(0, 12).map(q => h('li', {}, `${q.name}, ${steps(q)}`))),
      f.left.length > 0 && h('div', { class: 'notice warn' }, h('p', {}, 'These lines need a step of your own. Where they stood, there is a wait of 0 s with a note:'), h('ul', { class: 'steps-how' }, f.left.slice(0, 10).map(t => h('li', {}, h('code', {}, t))), f.left.length > 10 && h('li', {}, `and ${f.left.length - 10} more`)))] as (HTMLElement | false)[]).filter(x => x !== false));
  };
  area.addEventListener('input', read); const file = async (f: File | undefined) => { if (!f) return; if (f.size > 5e6) { found = 'This file is too large for a routine.'; return show(); } title = f.name.replace(/\.[a-z]+$/i, '').slice(0, 60) || title; area.value = await f.text(); read(); };
  const d = dialog('Import a routine', [h('p', {}, 'Reads routines saved here, whole backups, LemLib path files, and the drives in LemLib or HoloLib code. It is added as a new routine.'), h('div', { class: 'btns' }, h('button', { class: 'act', onclick: () => { const i = h('input', { type: 'file', accept: '.json,.txt,.cpp,.hpp,.h' }); i.onchange = () => void file(i.files?.[0]); i.click(); } }, 'Choose a file')), area, result], shut => { go.onclick = () => { add(final()); shut(); }; return [h('button', { class: 'act', onclick: shut }, 'Cancel'), go]; });
  d.addEventListener('dragover', e => e.preventDefault()); d.addEventListener('drop', e => { e.preventDefault(); void file(e.dataTransfer?.files[0]); }); area.focus();
}
