-- A password is optional: every profile still has its recovery code, and the code is still the only way back in.
-- The password itself never reaches the server: the browser turns it into a key with PBKDF2-SHA-256
-- (password in NFKC, salt 'override-sim|' + nameKey(name), 600 000 iterations, 32 bytes) and sends that key as 64 hex.
-- The server stores a random 16-byte salt and hex SHA-256(salt + '|' + key).
ALTER TABLE players ADD COLUMN pass_salt TEXT;
ALTER TABLE players ADD COLUMN pass_hash TEXT;
-- How and when this session began: 'code' after signing in with the recovery code, 'key' after signing in with the password key.
ALTER TABLE sessions ADD COLUMN kind TEXT NOT NULL DEFAULT 'code';
ALTER TABLE sessions ADD COLUMN started INTEGER NOT NULL DEFAULT 0;
