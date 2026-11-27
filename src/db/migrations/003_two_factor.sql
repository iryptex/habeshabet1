-- Optional two-factor login (authenticator app codes). The secret is stored encrypted.
ALTER TABLE users
  ADD COLUMN totp_secret_enc TEXT,
  ADD COLUMN totp_enabled    BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN totp_last_step  BIGINT  NOT NULL DEFAULT 0;   -- a code can only be used once
