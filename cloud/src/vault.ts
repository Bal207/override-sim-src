// Where the large things are: replays and what players saved. They are not in D1, because D1 passes files as lists of
// numbers in text, which takes longer than the free plan lets a request work.
import { DurableObject } from 'cloudflare:workers';
import type { Env } from './index.ts';

/** The free plan holds 5 GB. */
const FULL = 4.5e9;
export class Vault extends DurableObject<Env> {
  private sql = this.ctx.storage.sql;
  constructor(ctx: DurableObjectState, env: Env) { super(ctx, env); this.sql.exec('CREATE TABLE IF NOT EXISTS replays (key TEXT PRIMARY KEY, player TEXT NOT NULL, data BLOB NOT NULL)'); this.sql.exec('CREATE INDEX IF NOT EXISTS replays_of ON replays (player)'); this.sql.exec('CREATE TABLE IF NOT EXISTS saves (player TEXT PRIMARY KEY, rev INTEGER NOT NULL, data TEXT NOT NULL, at INTEGER NOT NULL)'); }
  private get full() { return this.sql.databaseSize > FULL; }
  /** False: no room left. */
  keep(key: string, player: string, data: ArrayBuffer): boolean { if (this.full) return false; this.sql.exec('INSERT INTO replays (key, player, data) VALUES (?, ?, ?)', key, player, data); return true; }
  replay(key: string): ArrayBuffer | null { return (this.sql.exec('SELECT data FROM replays WHERE key = ?', key).toArray()[0]?.data as ArrayBuffer | undefined) ?? null; }
  lose(key: string) { this.sql.exec('DELETE FROM replays WHERE key = ?', key); }
  forget(player: string) { this.sql.exec('DELETE FROM replays WHERE player = ?', player); this.sql.exec('DELETE FROM saves WHERE player = ?', player); }
  saved(player: string): { rev: number; data: string; at: number } | null { return (this.sql.exec('SELECT rev, data, at FROM saves WHERE player = ?', player).toArray()[0] as { rev: number; data: string; at: number } | undefined) ?? null; }
  /** The new number of the save, 0 when `rev` is not the newest, -1 when there is no room left. */
  save(player: string, rev: number, data: string, at: number): number { if ((this.saved(player)?.rev ?? 0) !== rev) return 0; if (this.full) return -1; this.sql.exec('INSERT OR REPLACE INTO saves (player, rev, data, at) VALUES (?, ?, ?, ?)', player, rev + 1, data, at); return rev + 1; }
}
