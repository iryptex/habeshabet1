-- HabeshaBet schema. Money is stored as whole cents (BIGINT). Everything is DEMO credit.

CREATE TABLE users (
  id            BIGSERIAL PRIMARY KEY,
  phone         TEXT NOT NULL,
  customer_code TEXT NOT NULL,
  email         TEXT,
  username      TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'user'   CHECK (role IN ('user','admin')),
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX users_phone_uq ON users (phone);
CREATE UNIQUE INDEX users_customer_code_uq ON users (customer_code);
CREATE UNIQUE INDEX users_username_uq ON users (lower(username));

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,               -- SHA-256 of the cookie token (the raw token is never stored)
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  user_agent TEXT
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

CREATE TABLE wallets (
  user_id       BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  balance_cents BIGINT NOT NULL DEFAULT 0 CHECK (balance_cents >= 0),  -- the database itself refuses negative balances
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE leagues (
  id           BIGSERIAL PRIMARY KEY,
  source       TEXT NOT NULL,
  provider_ref TEXT NOT NULL,
  name         TEXT NOT NULL,
  country      TEXT NOT NULL,
  country_code TEXT,
  logo_url     TEXT,
  enabled      BOOLEAN NOT NULL DEFAULT true,
  sort_order   INT NOT NULL DEFAULT 100,
  UNIQUE (source, provider_ref)
);

CREATE TABLE matches (
  id           BIGSERIAL PRIMARY KEY,
  source       TEXT NOT NULL,
  provider_ref TEXT NOT NULL,
  league_id    BIGINT NOT NULL REFERENCES leagues(id),
  home_name    TEXT NOT NULL,
  away_name    TEXT NOT NULL,
  home_logo    TEXT,
  away_logo    TEXT,
  kickoff      TIMESTAMPTZ NOT NULL,
  status       TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','live','finished','cancelled')),
  minute       INT,
  home_score   INT,
  away_score   INT,
  enabled      BOOLEAN NOT NULL DEFAULT true,
  featured     BOOLEAN NOT NULL DEFAULT false,
  settled      BOOLEAN NOT NULL DEFAULT false,
  meta         JSONB NOT NULL DEFAULT '{}',
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source, provider_ref)
);
CREATE INDEX matches_status_kickoff_idx ON matches (status, kickoff);
CREATE INDEX matches_league_idx ON matches (league_id);

CREATE TABLE selections (
  id          BIGSERIAL PRIMARY KEY,
  match_id    BIGINT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  market_key  TEXT NOT NULL,
  outcome_key TEXT NOT NULL,
  line        NUMERIC(4,2) NOT NULL DEFAULT 0,
  odds        NUMERIC(8,3) NOT NULL CHECK (odds > 1),
  active      BOOLEAN NOT NULL DEFAULT true,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (match_id, market_key, outcome_key, line)
);

CREATE TABLE market_settings (
  market_key TEXT PRIMARY KEY,
  label      TEXT NOT NULL,
  enabled    BOOLEAN NOT NULL DEFAULT true,
  sort_order INT NOT NULL DEFAULT 100
);
INSERT INTO market_settings (market_key, label, enabled, sort_order) VALUES
  ('1x2',           'Match winner (1X2)',  true, 10),
  ('double_chance', 'Double chance',       true, 20),
  ('over_under',    'Over/under goals',    true, 30),
  ('btts',          'Both teams to score', true, 40),
  ('dnb',           'Draw no bet',         true, 50);

CREATE TABLE bets (
  id                    BIGSERIAL PRIMARY KEY,
  user_id               BIGINT NOT NULL REFERENCES users(id),
  type                  TEXT NOT NULL CHECK (type IN ('single','accumulator')),
  stake_cents           BIGINT NOT NULL CHECK (stake_cents > 0),
  total_odds            NUMERIC(14,3) NOT NULL CHECK (total_odds > 1),
  potential_return_cents BIGINT NOT NULL,
  payout_cents          BIGINT,
  status                TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','won','lost','void')),
  idempotency_key       TEXT NOT NULL,
  placed_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  settled_at            TIMESTAMPTZ,
  UNIQUE (user_id, idempotency_key)               -- a repeated submission can never create a second bet
);
CREATE INDEX bets_user_idx ON bets (user_id, id DESC);
CREATE INDEX bets_status_idx ON bets (status);

CREATE TABLE bet_legs (
  id              BIGSERIAL PRIMARY KEY,
  bet_id          BIGINT NOT NULL REFERENCES bets(id) ON DELETE CASCADE,
  selection_id    BIGINT NOT NULL REFERENCES selections(id),
  match_id        BIGINT NOT NULL REFERENCES matches(id),
  market_key      TEXT NOT NULL,
  outcome_key     TEXT NOT NULL,
  line            NUMERIC(4,2) NOT NULL DEFAULT 0,
  odds            NUMERIC(8,3) NOT NULL,          -- odds locked in at placement time
  match_label     TEXT NOT NULL,
  market_label    TEXT NOT NULL,
  selection_label TEXT NOT NULL,
  result          TEXT NOT NULL DEFAULT 'pending' CHECK (result IN ('pending','won','lost','void'))
);
CREATE INDEX bet_legs_bet_idx ON bet_legs (bet_id);
CREATE INDEX bet_legs_pending_match_idx ON bet_legs (match_id) WHERE result = 'pending';

-- Every balance change is one row here. Rows can never be edited or deleted.
CREATE TABLE ledger (
  id                 BIGSERIAL PRIMARY KEY,
  user_id            BIGINT NOT NULL REFERENCES users(id),
  type               TEXT NOT NULL CHECK (type IN ('demo_deposit','demo_withdrawal','bet_stake','bet_payout','bet_refund')),
  amount_cents       BIGINT NOT NULL CHECK (amount_cents <> 0),   -- signed: negative = money out
  balance_after_cents BIGINT NOT NULL CHECK (balance_after_cents >= 0),
  bet_id             BIGINT REFERENCES bets(id),
  memo               TEXT NOT NULL,
  is_simulated       BOOLEAN NOT NULL DEFAULT true CHECK (is_simulated),  -- demo-only until a real payment system exists
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ledger_user_idx ON ledger (user_id, id DESC);

CREATE FUNCTION ledger_is_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ledger rows are immutable';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER ledger_no_change BEFORE UPDATE OR DELETE ON ledger
  FOR EACH ROW EXECUTE FUNCTION ledger_is_append_only();

CREATE TABLE site_settings (
  key   TEXT PRIMARY KEY,
  value JSONB NOT NULL
);

CREATE TABLE error_log (
  id         BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  source     TEXT NOT NULL,
  message    TEXT NOT NULL,
  stack      TEXT,
  path       TEXT,
  user_id    BIGINT
);

CREATE TABLE admin_audit (
  id         BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  admin_id   BIGINT NOT NULL REFERENCES users(id),
  action     TEXT NOT NULL,
  target     TEXT,
  details    JSONB
);
