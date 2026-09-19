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
