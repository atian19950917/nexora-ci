CREATE TABLE IF NOT EXISTS workbench_nonces (
  nonce TEXT PRIMARY KEY NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS workbench_expiry ON workbench_nonces(expires);
