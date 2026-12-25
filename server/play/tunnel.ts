// Runs a free Cloudflare quick tunnel to the players' port, so friends anywhere can open the page. Never to another port.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface TunnelEvents { /** open, at this host name */ up(host: string): void; /** closed. `missing`: cloudflared is not installed */ down(why: string, missing: boolean): void }
/** Finds the address in what cloudflared prints. Its errors name api.trycloudflare.com, which is not one. */
export const addressIn = (text: string) => [...text.matchAll(/https:\/\/([a-z0-9-]+\.trycloudflare\.com)(?![\w.-])/g)].map(m => m[1]).find(n => n !== 'api.trycloudflare.com') ?? null;
const command = () => process.env.CLOUDFLARED ?? ['/opt/homebrew/bin/cloudflared', '/usr/local/bin/cloudflared'].find(existsSync) ?? 'cloudflared';
/** Returns a function that closes the tunnel. `wait`: ms to get an address, and ms after that for the connection to stand. */
export function openTunnel(port: number, on: TunnelEvents, wait = { address: 30000, line: 8000 }): () => void {
  // A quick tunnel does not start next to the settings of a named one, so those are left out.
  const named = ['config.yml', 'config.yaml'].some(f => existsSync(path.join(os.homedir(), '.cloudflared', f))), args = ['tunnel', '--no-autoupdate', ...(named ? ['--config', '/dev/null'] : []), '--url', `http://127.0.0.1:${port}`];
  let p: ChildProcess | null = spawn(command(), args, { stdio: ['ignore', 'pipe', 'pipe'] }), text = '', host: string | null = null, told = false, over = false;
  const kill = () => { const q = p; p = null; if (!q || q.exitCode !== null) return; q.kill('SIGTERM'); setTimeout(() => { if (q.exitCode === null && q.signalCode === null) q.kill('SIGKILL'); }, 3000).unref(); };
  const end = (why: string, missing = false) => { if (over) return; over = true; clearTimeout(late); process.off('exit', kill); kill(); on.down(why, missing); }, up = () => { if (over || told || !host) return; told = true; clearTimeout(late); on.up(host); };
  let late = setTimeout(() => end('Cloudflare gave no address in time.'), wait.address); process.on('exit', kill);
  const hear = (d: Buffer) => {
    if (told || over) return; text = (text + d).slice(-20000); if (!host && (host = addressIn(text))) { clearTimeout(late); late = setTimeout(up, wait.line); } if (host && /Registered tunnel connection/i.test(text)) up();
  };
  p.stdout!.on('data', hear); p.stderr!.on('data', hear);
  p.on('error', e => { const gone = (e as NodeJS.ErrnoException).code === 'ENOENT'; p = null; end(gone ? 'cloudflared is not installed.' : e.message, gone); });
  p.on('exit', () => { const l = text.split('\n').filter(x => /\b(ERR|error|failed)\b/i.test(x)).at(-1)?.replace(/^\S+Z\s+ERR\s+/, '').trim().slice(0, 200); p = null; end(told ? 'The tunnel closed.' : l ? `cloudflared stopped: ${l}` : 'cloudflared stopped.'); });
  return () => { over = true; clearTimeout(late); process.off('exit', kill); kill(); };
}
