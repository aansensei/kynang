CREATE TABLE IF NOT EXISTS game_sessions (
    session_id TEXT PRIMARY KEY,
    player_name TEXT NOT NULL,
    first_seen INTEGER NOT NULL,
    last_seen INTEGER NOT NULL,
    closed_at INTEGER,
    current_room TEXT,
    last_action TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS game_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    player_name TEXT NOT NULL,
    action TEXT NOT NULL,
    room_id TEXT,
    visit_id TEXT,
    occurred_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS game_events_occurred_at ON game_events (occurred_at DESC);
CREATE INDEX IF NOT EXISTS game_sessions_last_seen ON game_sessions (last_seen DESC);
CREATE UNIQUE INDEX IF NOT EXISTS game_events_page_open_visit ON game_events (visit_id) WHERE action = 'page_open';

CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL COLLATE NOCASE UNIQUE,
    password_salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    balance INTEGER NOT NULL DEFAULT 500000 CHECK (balance >= 0),
    created_at INTEGER NOT NULL,
    last_bailout_at INTEGER
);

CREATE TABLE IF NOT EXISTS auth_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS auth_sessions_user_id ON auth_sessions (user_id);

CREATE TABLE IF NOT EXISTS wallet_ledger (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount INTEGER NOT NULL,
    balance_after INTEGER NOT NULL,
    reason TEXT NOT NULL,
    reference TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS wallet_ledger_user_created ON wallet_ledger (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS quiz_challenges (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    difficulty TEXT NOT NULL,
    question TEXT NOT NULL,
    answer INTEGER NOT NULL,
    reward INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    solved_at INTEGER
);

CREATE INDEX IF NOT EXISTS quiz_challenges_user_id ON quiz_challenges (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS quiz_claims (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    difficulty TEXT NOT NULL,
    claim_day TEXT NOT NULL,
    claimed_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, difficulty, claim_day)
);

CREATE TABLE IF NOT EXISTS game_matches (
    id TEXT PRIMARY KEY,
    host_user_id TEXT NOT NULL REFERENCES users(id),
    room_id TEXT NOT NULL,
    stake INTEGER NOT NULL CHECK (stake >= 5000),
    player_count INTEGER NOT NULL CHECK (player_count BETWEEN 2 AND 4),
    status TEXT NOT NULL,
    proposal_json TEXT,
    created_at INTEGER NOT NULL,
    proposed_at INTEGER,
    settled_at INTEGER
);

CREATE TABLE IF NOT EXISTS game_match_players (
    match_id TEXT NOT NULL REFERENCES game_matches(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id),
    username TEXT NOT NULL,
    PRIMARY KEY (match_id, user_id)
);

CREATE TABLE IF NOT EXISTS game_match_confirmations (
    match_id TEXT NOT NULL REFERENCES game_matches(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id),
    confirmed_at INTEGER NOT NULL,
    PRIMARY KEY (match_id, user_id)
);

CREATE TABLE IF NOT EXISTS admin_login_attempts (
    ip TEXT PRIMARY KEY,
    attempts INTEGER NOT NULL,
    window_start INTEGER NOT NULL
);
