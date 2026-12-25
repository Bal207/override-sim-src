// Builds the page that other computers get.
import { execFile } from 'node:child_process';
import path from 'node:path';

const VITE = path.resolve(import.meta.dirname, '../../node_modules/vite/bin/vite.js');
/** In a process of its own: the development server in this one has set NODE_ENV, and with it a page would believe it runs on the host's computer. */
export const bundle = (root: string, dir: string) => new Promise<void>((done, fail) => execFile(process.execPath, [VITE, 'build', root, '--outDir', dir, '--emptyOutDir', '--logLevel', 'error'], { cwd: root, env: { ...process.env, NODE_ENV: 'production' } }, (e, out, err) => (e ? fail(new Error(`The page could not be built.\n${out}${err}`)) : done())));
