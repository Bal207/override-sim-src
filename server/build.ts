// Compiles a PROS project natively against the simulated kernel.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CACHE = path.join(ROOT, '.cache');
export interface Diag { file: string; line: number; text: string }
export interface BuildResult { ok: boolean; bin?: string; errors: Diag[]; log: string; ms: number; notes: string[] }
const run = (cmd: string, args: string[], cwd?: string) => new Promise<{ code: number; out: string }>(res =>
  execFile(cmd, args, { cwd, maxBuffer: 64e6 }, (e, so, se) => res({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, out: so + se })));
const walk = (d: string): string[] => existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])) : [];
const hash = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 16);

let toolchain: Promise<string[]> | null = null;
/** Finds an SDK this compiler can really link against; the default one can be newer than the compiler. */
export const findToolchain = () => (toolchain ??= (async () => {
  mkdirSync(CACHE, { recursive: true });
  const src = path.join(CACHE, 'probe.cpp'); writeFileSync(src, '#include <iostream>\nint main(){std::cout<<1;}\n');
  const sdks: string[][] = [[]];
  const x = await run('xcrun', ['--sdk', 'macosx', '--show-sdk-path']); if (!x.code) sdks.push(['-isysroot', x.out.trim()]);
  for (const d of ['/Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs', '/Library/Developer/CommandLineTools/SDKs'])
    if (existsSync(d)) for (const s of readdirSync(d).sort().reverse()) sdks.push(['-isysroot', path.join(d, s)]);
  const hits = await Promise.all(sdks.slice(0, 10).map(async (s, i) => (await run('clang++', [...s, '-std=c++20', src, '-o', path.join(CACHE, 'probe' + i)])).code === 0));
  const k = hits.indexOf(true); if (k < 0) throw new Error('No working C++ compiler. Install Xcode or run: xcode-select --install'); return sdks[k];
})());

export function isProsProject(dir: string) { return existsSync(path.join(dir, 'project.pros')) && existsSync(path.join(dir, 'include', 'api.h')); }
/** A VEXcode project marks itself with vex/mkenv.mk and vex/mkrules.mk, a .v5code file and a compile_commands.json; it uses the VEX device API, not PROS. */
export function isVexcodeProject(dir: string) { if (!existsSync(dir)) return false; try { return existsSync(path.join(dir, 'vex', 'mkenv.mk')) || existsSync(path.join(dir, 'vex', 'mkrules.mk')) || readdirSync(dir).some(f => f.endsWith('.v5code')) || existsSync(path.join(dir, 'compile_commands.json')); } catch { return false; } }
let bits: Promise<boolean> | null = null;
/** Apple's clang has no <bits/stdc++.h>, which EZ-Template and some community libraries include. */
const hasBits = (sdk: string[]) => (bits ??= (async () => { const f = path.join(CACHE, 'bits.cpp'); writeFileSync(f, '#include <bits/stdc++.h>\nint main(){}\n'); return (await run('clang++', [...sdk, '-std=gnu++20', '-fsyntax-only', f])).code === 0; })());
export async function build(project: string, onProgress: (s: string) => void = () => {}): Promise<BuildResult> {
  const t0 = Date.now(), fail = (text: string): BuildResult => ({ ok: false, errors: [{ file: '', line: 0, text }], log: text, ms: Date.now() - t0, notes: [] });
  if (!isProsProject(project)) return fail(isVexcodeProject(project) ? `${project} is a VEXcode project. The simulator compiles PROS code against a simulated kernel, and a VEXcode project uses the VEX device API instead, so it cannot run here. JAR-Template is VEXcode only and does not support PROS. You can still export and import JAR-style routines from the Routines page.` : `${project} is not a PROS project: it needs project.pros and include/api.h.`);
  if (!existsSync(path.join(project, 'include/pros/abstract_motor.hpp'))) return fail('This project uses PROS 3. The simulator needs PROS 4 (kernel 4.x).');
  let sdk: string[]; try { sdk = await findToolchain(); } catch (e) { return fail((e as Error).message); }
  const inc = path.join(project, 'include'), rt = path.join(ROOT, 'runtime'), dir = path.join(CACHE, 'build', hash(project)); mkdirSync(dir, { recursive: true });
  // Honour the project's own Makefile: extra include folders and excluded sources.
  const mk = ['Makefile', 'common.mk'].map(f => path.join(project, f)).filter(f => existsSync(f)).map(f => readFileSync(f, 'utf8')).join('\n');
  const paths = (name: string) => [...mk.matchAll(new RegExp(`^\\s*${name}\\s*[:+?]*=\\s*(.+)$`, 'gm'))].flatMap(m => m[1].split(/\s+/)).map(s => s.replaceAll('$(SRCDIR)', 'src').replaceAll('$(INCDIR)', 'include').replaceAll('$(ROOT)', '.').replace(/^\.\//, '')).filter(s => s && !/[$%*]/.test(s)).map(s => path.resolve(project, s));
  const extra = paths('EXTRA_INCDIR').filter(d => existsSync(d)), skip = [...paths('EXCLUDE_SRCDIRS')].filter(f => /\.\w+$/.test(f));
  const std = /^\s*CXX_STANDARD\s*[:?]?=\s*(\S+)/m.exec(existsSync(path.join(project, 'common.mk')) ? readFileSync(path.join(project, 'common.mk'), 'utf8') : '')?.[1] ?? 'gnu++23';
  // RW-Template ships its library compiled for the Brain, plus the source for its own simulator. Use that source here.
  const rw = path.join(project, 'sim/rw'), lib = existsSync(path.join(project, 'include/rw')) && existsSync(rw) ? walk(rw).filter(f => f.endsWith('.cpp')) : []; if (lib.length) extra.push(path.join(project, 'include/rw'));
  // Community projects sometimes keep sources in their own folders named by EXTRA_SRCDIRS, which may sit inside src/ already.
  const more = paths('EXTRA_SRCDIRS').filter(d => existsSync(d));
  const src = [...new Set(walk(path.join(project, 'src')).filter(f => /\.(c|cc|cpp|cxx)$/.test(f) && !skip.includes(f)).concat(more.flatMap(d => walk(d)).filter(f => /\.(c|cc|cpp|cxx)$/.test(f)), lib))], own = ['kernel.cpp', 'devices.cpp', 'lcd.cpp', 'aivision.cpp'].map(f => path.join(rt, f));
  const headers = [...walk(inc), ...walk(path.join(project, 'src')), ...more.flatMap(walk), ...walk(rt)].filter(f => /\.(h|hh|hpp|inl)$/.test(f) && !/[\\/](Eigen|liblvgl)[\\/]/.test(f));
  // EZ-Template and some community libraries include <bits/stdc++.h>, which Apple's clang lacks. Stand in for it when the project really asks for it.
  if ([...walk(inc), ...walk(path.join(project, 'src'))].some(f => /\.(h|hh|hpp|inl|c|cc|cpp|cxx)$/.test(f) && readFileSync(f).includes('bits/stdc++.h')) && !(await hasBits(sdk))) {
    const shim = path.join(CACHE, 'stDCxx', 'bits'); mkdirSync(shim, { recursive: true });
    writeFileSync(path.join(shim, 'stdc++.h'), ['// Stands in for GCC\'s <bits/stdc++.h> on Apple clang: the headers it pulls in.', ...['algorithm', 'array', 'atomic', 'bitset', 'cctype', 'cfenv', 'cfloat', 'chrono', 'climits', 'clocale', 'cmath', 'codecvt', 'complex', 'concepts', 'condition_variable', 'csetjmp', 'csignal', 'cstdarg', 'cstddef', 'cstdio', 'cstdlib', 'cstring', 'ctime', 'cwchar', 'cwctype', 'deque', 'exception', 'filesystem', 'fstream', 'functional', 'future', 'initializer_list', 'iomanip', 'ios', 'iosfwd', 'iostream', 'istream', 'iterator', 'limits', 'list', 'locale', 'map', 'memory', 'mutex', 'new', 'numbers', 'numeric', 'optional', 'ostream', 'queue', 'random', 'ranges', 'ratio', 'regex', 'scoped_allocator', 'set', 'shared_mutex', 'span', 'sstream', 'stack', 'streambuf', 'string', 'string_view', 'strstream', 'system_error', 'thread', 'tuple', 'type_traits', 'typeindex', 'typeinfo', 'unordered_map', 'unordered_set', 'utility', 'valarray', 'variant', 'vector', 'version'].map(h => `#include <${h}>`)].join('\n') + '\n');
    extra.push(path.join(CACHE, 'stDCxx'));
  }
  const headStamp = hash(headers.map(f => f + statSync(f).mtimeMs).join('|') + sdk.join(' ') + std);
  const objs: string[] = [], errors: Diag[] = []; let log = '', done = 0; const jobs = [...own, ...src], total = jobs.length;
  const one = async (f: string) => {
    const isC = f.endsWith('.c'), key = hash(f + statSync(f).mtimeMs + headStamp), obj = path.join(dir, `${path.basename(f)}.${key}.o`); objs.push(obj);
    if (!existsSync(obj)) {
      const r = await run(isC ? 'clang' : 'clang++', [...sdk, isC ? '-std=gnu2x' : `-std=${std}`, '-O2', '-w', '-fno-caret-diagnostics', '-D_PROS_SIM_', '-include', path.join(rt, 'prelude.h'), '-iquote', path.dirname(f), '-I', inc, ...extra.flatMap(d => ['-I', d]), '-I', rt, '-c', f, '-o', obj], project);
      if (r.code) { log += r.out; for (const m of r.out.matchAll(/^(.+?):(\d+):\d+: (?:fatal )?error: (.+)$/gm)) errors.push({ file: path.relative(project, m[1]), line: +m[2], text: m[3] }); if (!errors.length) errors.push({ file: path.relative(project, f), line: 0, text: r.out.slice(0, 400) }); }
    }
    onProgress(`Compiled ${++done} of ${total}`);
  };
  const queue = [...jobs]; await Promise.all(Array.from({ length: Math.max(2, Math.min(6, cpus().length - 2)) }, async () => { while (queue.length) await one(queue.shift()!); }));
  if (errors.length) return { ok: false, errors, log, ms: Date.now() - t0, notes: [] };
  // Anything PROS declares that the simulator lacks gets a stub that reports itself by name when called.
  const nm = await run('nm', ['-gP', ...objs]), def = new Set<string>(), und = new Set<string>();
  for (const l of nm.out.split('\n')) { const [n, t] = l.trim().split(/\s+/); if (t && n.startsWith('_')) (t === 'U' ? und : def).add(n); }
  const miss = [...und].filter(n => !def.has(n) && /^(__Z\w*4pros|_(lv_|motor_|imu_|adi_|ext_adi_|optical_|gps_|vision_|aivision_|screen_|serial_|link_|usd_|competition_|controller_|task_|mutex_|registry_|distance_|rotation_|battery_|lcd_|sem_|queue_))/.test(n));
  const names = miss.length ? (await run('c++filt', miss)).out.trim().split('\n') : [];
  const stubs = path.join(dir, 'stubs.c'), q = (s: string) => JSON.stringify(s.slice(0, 120));
  writeFileSync(stubs, 'long sim_unimplemented(const char*);\nstatic long any(void){return sim_unimplemented("A PROS device class");}\n' + miss.map((n, i) => n.includes('ZTV') || n.includes('ZTI')
    ? `void* s${i}[80] __asm__(${q(n)}) = {${Array(80).fill('(void*)any').map((v, k) => (k < 2 ? '0' : v)).join(',')}};` : `long s${i}(void) __asm__(${q(n)}); long s${i}(void){return sim_unimplemented(${q((names[i] ?? n).replace(/^_/, ''))});}`).join('\n'));
  const bin = path.join(dir, 'robot-' + hash([...objs].sort().join())), ln = existsSync(bin) ? { code: 0, out: '' } : await run('clang++', [...sdk, '-O1', '-w', '-x', 'c', stubs, '-x', 'none', ...objs, '-o', bin]);
  if (ln.code) { const un = [...ln.out.matchAll(/^ {2}"(.+?)", referenced from/gm)].map(m => m[1]);
    return { ok: false, errors: un.length ? un.map(u => ({ file: '', line: 0, text: `Missing function: ${u}. The simulator links your project's own source; if this comes from a precompiled library (.a), the simulator needs that library's source code — put its .cpp files into your project's src/ folder.` })) : [{ file: '', line: 0, text: ln.out.slice(0, 600) }], log: ln.out, ms: Date.now() - t0, notes: [] }; }
  return { ok: true, bin, errors: [], log, ms: Date.now() - t0, notes: [] };
}
