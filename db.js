import Database from "better-sqlite3";

const db = new Database("media.db");

// Store dates with: new Date().toISOString(), ex: 2026-09-30T01:42:15.123Z ,
// Booleans 0 / 1 (ex: watched )
db.exec(
  `
    CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL
    );

  CREATE TABLE IF NOT EXISTS media (
    id TEXT PRIMARY KEY,
    path TEXT NOT NULL,
    filename TEXT NOT NULL,
    file_size INTEGER NOT NULL,
    subtitles_processed INTEGER DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS user_media_state (
    user_id INTEGER NOT NULL,
    media_id TEXT NOT NULL,
    position INTEGER DEFAULT 0,
    watched INTEGER DEFAULT 0,
    watched_ranges TEXT DEFAULT '[]',
    last_watched_at TEXT,

    PRIMARY KEY (user_id, media_id),

    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (media_id) REFERENCES media(id)
  );

   CREATE TABLE IF NOT EXISTS user_favorite_folders (
    user_id INTEGER NOT NULL,
    tree_path TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, tree_path),
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS media_info (
    media_id TEXT PRIMARY KEY,
    container TEXT,
    duration REAL,
    video_codec TEXT,
    video_profile TEXT,
    video_level INTEGER,
    width INTEGER,
    height INTEGER,
    pix_fmt TEXT,
    audio_codec TEXT,
    FOREIGN KEY (media_id) REFERENCES media(id)
  );

  CREATE TABLE IF NOT EXISTS subtitle_videos (
    media_id TEXT PRIMARY KEY,
    tree_path TEXT NOT NULL,
    FOREIGN KEY (media_id) REFERENCES media(id)
  );
  CREATE TABLE IF NOT EXISTS subtitle_cues (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    media_id TEXT NOT NULL,
    start_seconds REAL NOT NULL,
    text TEXT NOT NULL,
    FOREIGN KEY (media_id) REFERENCES media(id)
);

  CREATE TABLE IF NOT EXISTS media_segments (
    media_id TEXT PRIMARY KEY,
    intro_start REAL,
    intro_end REAL,
    outro_start REAL,
    FOREIGN KEY (media_id) REFERENCES media(id)
  );
`,
);

// ⚠️ ----- Migrations -----
// Favorites moved from individual videos to folders: drop the old per-video column.
// @TODO - remove once unneeded after development cleanup.
const hasVideoFavoriteColumn = db
  .pragma("table_info(user_media_state)")
  .some((column) => column.name === "favorite");
if (hasVideoFavoriteColumn) {
  db.exec("ALTER TABLE user_media_state DROP COLUMN favorite");
}

// media_info gained pix_fmt: add the column and clear existing rows so update.js re-probes them.
const hasPixFmtColumn = db
  .pragma("table_info(media_info)")
  .some((column) => column.name === "pix_fmt");
if (!hasPixFmtColumn) {
  db.exec(
    "ALTER TABLE media_info ADD COLUMN pix_fmt TEXT; DELETE FROM media_info;",
  );
}

// user_media_state gained watched_ranges: the played [start, end] seconds, used to decide "watched".
const hasWatchedRangesColumn = db
  .pragma("table_info(user_media_state)")
  .some((column) => column.name === "watched_ranges");
if (!hasWatchedRangesColumn) {
  db.exec(
    "ALTER TABLE user_media_state ADD COLUMN watched_ranges TEXT DEFAULT '[]'",
  );
}

// media gained subtitles_processed: 1 once the video's vtt files have been generated (or none were found).
const hasSubtitlesProcessedColumn = db
  .pragma("table_info(media)")
  .some((column) => column.name === "subtitles_processed");
if (!hasSubtitlesProcessedColumn) {
  db.exec("ALTER TABLE media ADD COLUMN subtitles_processed INTEGER DEFAULT 0");
}
export default db;
