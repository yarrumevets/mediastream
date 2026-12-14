import Database from "better-sqlite3";

const db = new Database("media.db");
// Subtitle cues in an older format (missing any of these columns) are dropped, with their search
// index, before the schema below is applied. Run updateSubtitles.js to rebuild them.
const REQUIRED_CUE_COLUMNS = ["search_text", "position"];
const subtitleCueColumns = db
  .pragma("table_info(subtitle_cues)")
  .map((column) => column.name);
const hasLegacySubtitleCues =
  subtitleCueColumns.length > 0 &&
  !REQUIRED_CUE_COLUMNS.every((column) => subtitleCueColumns.includes(column));
if (hasLegacySubtitleCues) {
  db.exec("DROP TABLE IF EXISTS subtitle_cues_fts; DROP TABLE subtitle_cues");
}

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


  CREATE TABLE IF NOT EXISTS subtitle_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    media_id TEXT NOT NULL,
    tree_path TEXT NOT NULL,
    language TEXT NOT NULL DEFAULT 'und', -- BCP 47 tag, 'und' = undetermined
    FOREIGN KEY (media_id) REFERENCES media(id)
  );
  CREATE INDEX IF NOT EXISTS idx_subtitle_files_language ON subtitle_files(language);

    CREATE TABLE IF NOT EXISTS subtitle_cues (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    subtitle_file_id INTEGER NOT NULL,
    position INTEGER NOT NULL, -- 0-based order within the file (by start time)
    start_seconds REAL NOT NULL,
    text TEXT NOT NULL,
    search_text TEXT NOT NULL,
    FOREIGN KEY (subtitle_file_id) REFERENCES subtitle_files(id)
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_subtitle_cues_file_position ON subtitle_cues(subtitle_file_id, position);
  
  CREATE VIRTUAL TABLE IF NOT EXISTS subtitle_cues_fts USING fts5(
    text, search_text,
    content='subtitle_cues', content_rowid='id',
    tokenize='trigram case_sensitive 1'
  );

  CREATE TABLE IF NOT EXISTS media_segments (
    media_id TEXT PRIMARY KEY,
    intro_start REAL,
    intro_end REAL,
    outro_start REAL,
    FOREIGN KEY (media_id) REFERENCES media(id)
  );
  CREATE TABLE IF NOT EXISTS tmdb_titles (
    details_version INTEGER NOT NULL DEFAULT 1,
    type TEXT NOT NULL,
    tmdb_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    original_title TEXT,
    original_language TEXT,
    origin_country TEXT,
    release_date TEXT,
    overview TEXT,
    poster_path TEXT,
    fetched_at TEXT NOT NULL,
    PRIMARY KEY (type, tmdb_id)
  );
  CREATE TABLE IF NOT EXISTS title_folder_tmdb (
    tree_path TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    tmdb_id INTEGER NOT NULL,
    verified_at TEXT NOT NULL,
    FOREIGN KEY (type, tmdb_id) REFERENCES tmdb_titles(type, tmdb_id)
  );
  CREATE TABLE IF NOT EXISTS tmdb_people (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    profile_path TEXT
  );
  CREATE TABLE IF NOT EXISTS tmdb_title_credits (
    type TEXT NOT NULL,
    tmdb_id INTEGER NOT NULL,
    person_id INTEGER NOT NULL,
    role TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    credit_order INTEGER,
    PRIMARY KEY (type, tmdb_id, person_id, role, detail),
    FOREIGN KEY (type, tmdb_id) REFERENCES tmdb_titles(type, tmdb_id),
    FOREIGN KEY (person_id) REFERENCES tmdb_people(id)
  );
  CREATE INDEX IF NOT EXISTS idx_tmdb_title_credits_person ON tmdb_title_credits(person_id);
  CREATE TABLE IF NOT EXISTS tmdb_companies (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    origin_country TEXT,
    logo_path TEXT
  );
  CREATE TABLE IF NOT EXISTS tmdb_title_companies (
    type TEXT NOT NULL,
    tmdb_id INTEGER NOT NULL,
    company_id INTEGER NOT NULL,
    PRIMARY KEY (type, tmdb_id, company_id),
    FOREIGN KEY (type, tmdb_id) REFERENCES tmdb_titles(type, tmdb_id),
    FOREIGN KEY (company_id) REFERENCES tmdb_companies(id)
  );
  CREATE INDEX IF NOT EXISTS idx_tmdb_title_companies_company ON tmdb_title_companies(company_id);

  CREATE TABLE IF NOT EXISTS tmdb_genres (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS tmdb_title_genres (
    type TEXT NOT NULL,
    tmdb_id INTEGER NOT NULL,
    genre_id INTEGER NOT NULL,
    PRIMARY KEY (type, tmdb_id, genre_id),
    FOREIGN KEY (type, tmdb_id) REFERENCES tmdb_titles(type, tmdb_id),
    FOREIGN KEY (genre_id) REFERENCES tmdb_genres(id)
  );
  CREATE INDEX IF NOT EXISTS idx_tmdb_title_genres_genre ON tmdb_title_genres(genre_id);
  CREATE TABLE IF NOT EXISTS tmdb_keywords (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS tmdb_title_keywords (
    type TEXT NOT NULL,
    tmdb_id INTEGER NOT NULL,
    keyword_id INTEGER NOT NULL,
    PRIMARY KEY (type, tmdb_id, keyword_id),
    FOREIGN KEY (type, tmdb_id) REFERENCES tmdb_titles(type, tmdb_id),
    FOREIGN KEY (keyword_id) REFERENCES tmdb_keywords(id)
  );
  CREATE INDEX IF NOT EXISTS idx_tmdb_title_keywords_keyword ON tmdb_title_keywords(keyword_id);

  CREATE TABLE IF NOT EXISTS user_lists (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    current_media_id TEXT,
    last_watched_media_id TEXT,
    UNIQUE (user_id, name),
    FOREIGN KEY (user_id) REFERENCES users(id)
  );
  CREATE TABLE IF NOT EXISTS user_list_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    list_id INTEGER NOT NULL,
    item_type TEXT NOT NULL,
    tree_path TEXT NOT NULL,
    position INTEGER NOT NULL,
    added_at TEXT NOT NULL,
    UNIQUE (list_id, tree_path),
    FOREIGN KEY (list_id) REFERENCES user_lists(id) ON DELETE CASCADE
  );
`,
);

// ⚠️ --------------------------------- Migrations --------------------------------- ⚠️ //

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

// tmdb_titles gained details_version: which TMDB data a title was saved with (refreshTmdbTitles.js updates older ones).
const hasDetailsVersionColumn = db
  .pragma("table_info(tmdb_titles)")
  .some((column) => column.name === "details_version");
if (!hasDetailsVersionColumn) {
  db.exec(
    "ALTER TABLE tmdb_titles ADD COLUMN details_version INTEGER NOT NULL DEFAULT 1",
  );
}

// Upgrade databases created during Watch List development, if any.
const listColumns = new Set(
  db.pragma("table_info(user_lists)").map(({ name }) => name),
);
const mediaStateColumns = new Set(
  db.pragma("table_info(user_media_state)").map(({ name }) => name),
);
db.transaction(() => {
  if (!listColumns.has("current_media_id")) {
    db.exec("ALTER TABLE user_lists ADD COLUMN current_media_id TEXT");
  }
  if (!listColumns.has("last_watched_media_id")) {
    db.exec("ALTER TABLE user_lists ADD COLUMN last_watched_media_id TEXT");
  }
  for (const column of ["pinned_media_id", "pinned_at"]) {
    if (listColumns.has(column))
      db.exec(`ALTER TABLE user_lists DROP COLUMN ${column}`);
  }
  if (mediaStateColumns.has("finished")) {
    db.exec("ALTER TABLE user_media_state DROP COLUMN finished");
  }
})();

export default db;
