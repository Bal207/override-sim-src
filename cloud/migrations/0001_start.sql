-- Nobody's e-mail, real name or address is in here. A player is a nickname and the hash of a recovery code.
-- Tables with a text key are WITHOUT ROWID: a new row then counts as one write, not two, and the free plan counts writes.
CREATE TABLE players (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE, team TEXT NOT NULL DEFAULT '', code_hash TEXT NOT NULL UNIQUE,
  made INTEGER NOT NULL, seen INTEGER NOT NULL, rating REAL NOT NULL DEFAULT 1000, won INTEGER NOT NULL DEFAULT 0, lost INTEGER NOT NULL DEFAULT 0, tied INTEGER NOT NULL DEFAULT 0, banned INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
CREATE INDEX by_rating ON players (rating DESC) WHERE banned = 0 AND won + lost + tied > 0;
CREATE TABLE sessions (hash TEXT PRIMARY KEY, player TEXT NOT NULL, seen INTEGER NOT NULL) WITHOUT ROWID;
CREATE INDEX sessions_of ON sessions (player);
-- The best run of each player on each board. `hidden`: the player is blocked. `replay` is a key in the Vault.
CREATE TABLE scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT, player TEXT NOT NULL, game TEXT NOT NULL, kind TEXT NOT NULL, class TEXT NOT NULL, score INTEGER NOT NULL, robot TEXT NOT NULL, replay TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, UNIQUE (player, game, kind, class)
);
CREATE INDEX board ON scores (game, kind, class, hidden, score DESC, at);
-- What the matchmaker put together. Only these count for the rating.
CREATE TABLE pairs (code TEXT NOT NULL, player TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (code, player)) WITHOUT ROWID;
CREATE TABLE reports (match TEXT NOT NULL, player TEXT NOT NULL, side TEXT NOT NULL, red INTEGER NOT NULL, blue INTEGER NOT NULL, code TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (match, player)) WITHOUT ROWID;
CREATE TABLE matches (id TEXT PRIMARY KEY, red INTEGER NOT NULL, blue INTEGER NOT NULL, rated INTEGER NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE played (match TEXT NOT NULL, player TEXT NOT NULL, side TEXT NOT NULL, change REAL NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (match, player)) WITHOUT ROWID;
CREATE INDEX played_by ON played (player, at DESC);
-- How often something was done today, by a hash that changes every day.
CREATE TABLE hits (key TEXT PRIMARY KEY, n INTEGER NOT NULL, day INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE flags (score INTEGER, name TEXT, by TEXT NOT NULL, at INTEGER NOT NULL);
