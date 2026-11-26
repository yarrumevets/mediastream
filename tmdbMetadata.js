// Verified TMDB matches for title folders, saved with their people, companies, genres and keywords.
import db from "./db.js";
import { getTmdbDetails, toTitleRecord } from "./tmdb.js";
// Bump when more TMDB data is saved per title; refreshTmdbTitles.js re-fetches older titles. (2: genres, keywords)
const TMDB_DETAILS_VERSION = 2;
const TOP_CAST_LIMIT = 10;
const selectVerifiedTitle = db.prepare(`
  SELECT t.type, t.tmdb_id AS tmdbId, t.title, t.original_title AS originalTitle,
         t.original_language AS originalLanguage, t.origin_country AS originCountry,
         t.release_date AS releaseDate, t.overview, t.poster_path AS posterPath
  FROM title_folder_tmdb f
  JOIN tmdb_titles t ON t.type = f.type AND t.tmdb_id = f.tmdb_id
  WHERE f.tree_path = ?
`);
// Name lists shown with a verified title, each queried by (type, tmdb_id).
const TITLE_NAME_LISTS = {
  genres: db
    .prepare(
      `
    SELECT g.name FROM tmdb_title_genres tg JOIN tmdb_genres g ON g.id = tg.genre_id
    WHERE tg.type = ? AND tg.tmdb_id = ? ORDER BY g.name
  `,
    )
    .pluck(),
  keywords: db
    .prepare(
      `
    SELECT k.name FROM tmdb_title_keywords tk JOIN tmdb_keywords k ON k.id = tk.keyword_id
    WHERE tk.type = ? AND tk.tmdb_id = ? ORDER BY k.name
  `,
    )
    .pluck(),
  directors: db
    .prepare(
      `
    SELECT DISTINCT p.name FROM tmdb_title_credits c JOIN tmdb_people p ON p.id = c.person_id
    WHERE c.type = ? AND c.tmdb_id = ? AND c.role = 'director' ORDER BY p.name
  `,
    )
    .pluck(),
  cast: db
    .prepare(
      `
    SELECT p.name FROM tmdb_title_credits c JOIN tmdb_people p ON p.id = c.person_id
    WHERE c.type = ? AND c.tmdb_id = ? AND c.role = 'cast'
    GROUP BY c.person_id
    ORDER BY MIN(c.credit_order) IS NULL, MIN(c.credit_order)
    LIMIT ${TOP_CAST_LIMIT}
  `,
    )
    .pluck(),
  companies: db
    .prepare(
      `
    SELECT co.name FROM tmdb_title_companies tc JOIN tmdb_companies co ON co.id = tc.company_id
    WHERE tc.type = ? AND tc.tmdb_id = ? ORDER BY co.name
  `,
    )
    .pluck(),
};
const selectOutdatedTitles = db.prepare(
  "SELECT type, tmdb_id AS tmdbId, title FROM tmdb_titles WHERE details_version < ?",
);
// Upserts (not INSERT OR REPLACE): replacing a row would break foreign keys referencing it.
const upsertTitle = db.prepare(`
  INSERT INTO tmdb_titles
    (type, tmdb_id, title, original_title, original_language, origin_country, release_date, overview, poster_path, fetched_at, details_version)
  VALUES
    (@type, @tmdbId, @title, @originalTitle, @originalLanguage, @originCountry, @releaseDate, @overview, @posterPath, @fetchedAt, @detailsVersion)
  ON CONFLICT(type, tmdb_id) DO UPDATE SET
    title = excluded.title,
    original_title = excluded.original_title,
    original_language = excluded.original_language,
    origin_country = excluded.origin_country,
    release_date = excluded.release_date,
    overview = excluded.overview,
    poster_path = excluded.poster_path,
    fetched_at = excluded.fetched_at,
    details_version = excluded.details_version
`);
const upsertPerson = db.prepare(`
  INSERT INTO tmdb_people (id, name, profile_path) VALUES (@id, @name, @profilePath)
  ON CONFLICT(id) DO UPDATE SET name = excluded.name, profile_path = excluded.profile_path
`);
const upsertCompany = db.prepare(`
  INSERT INTO tmdb_companies (id, name, origin_country, logo_path) VALUES (@id, @name, @originCountry, @logoPath)
  ON CONFLICT(id) DO UPDATE SET
    name = excluded.name,
    origin_country = excluded.origin_country,
    logo_path = excluded.logo_path
`);
const insertCredit = db.prepare(`
  INSERT OR IGNORE INTO tmdb_title_credits (type, tmdb_id, person_id, role, detail, credit_order)
  VALUES (@type, @tmdbId, @personId, @role, @detail, @creditOrder)
`);
const upsertNamedRow = (table) =>
  db.prepare(`
    INSERT INTO ${table} (id, name) VALUES (@id, @name)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name
  `);
const insertTitleLink = (table, column) =>
  db.prepare(`
    INSERT OR IGNORE INTO ${table} (type, tmdb_id, ${column})
    VALUES (@type, @tmdbId, @linkedId)
  `);
const insertTitleCompany = insertTitleLink(
  "tmdb_title_companies",
  "company_id",
);
// Genres and keywords: shared { id, name } rows plus a per-title link table.
const TAG_TABLES = {
  genres: {
    upsert: upsertNamedRow("tmdb_genres"),
    link: insertTitleLink("tmdb_title_genres", "genre_id"),
  },
  keywords: {
    upsert: upsertNamedRow("tmdb_keywords"),
    link: insertTitleLink("tmdb_title_keywords", "keyword_id"),
  },
};
// A title's per-title rows, cleared before each save so they are fully refreshed.
const deleteTitleChildren = [
  "tmdb_title_credits",
  "tmdb_title_companies",
  "tmdb_title_genres",
  "tmdb_title_keywords",
].map((table) =>
  db.prepare(`DELETE FROM ${table} WHERE type = ? AND tmdb_id = ?`),
);
const upsertFolderMatch = db.prepare(`
  INSERT INTO title_folder_tmdb (tree_path, type, tmdb_id, verified_at)
  VALUES (@treePath, @type, @tmdbId, @verifiedAt)
  ON CONFLICT(tree_path) DO UPDATE SET
    type = excluded.type,
    tmdb_id = excluded.tmdb_id,
    verified_at = excluded.verified_at
`);
// Saves a title record (see tmdb.js toTitleRecord), replacing its credits, companies, genres and keywords.
const saveTitle = db.transaction((record) => {
  const { summary, people, credits, companies } = record;
  const titleKey = { type: summary.type, tmdbId: summary.tmdbId };
  upsertTitle.run({
    ...summary,
    fetchedAt: new Date().toISOString(),
    detailsVersion: TMDB_DETAILS_VERSION,
  });
  for (const statement of deleteTitleChildren)
    statement.run(titleKey.type, titleKey.tmdbId);
  for (const person of people) upsertPerson.run(person);
  for (const credit of credits) insertCredit.run({ ...titleKey, ...credit });
  for (const company of companies) {
    upsertCompany.run(company);
    insertTitleCompany.run({ ...titleKey, linkedId: company.id });
  }
  for (const [kind, { upsert, link }] of Object.entries(TAG_TABLES)) {
    for (const tag of record[kind]) {
      upsert.run(tag);
      link.run({ ...titleKey, linkedId: tag.id });
    }
  }
});
// Saves the title and links it to the folder.
const saveVerifiedTitle = db.transaction((treePath, record) => {
  saveTitle(record);
  upsertFolderMatch.run({
    treePath,
    type: record.summary.type,
    tmdbId: record.summary.tmdbId,
    verifiedAt: new Date().toISOString(),
  });
});
// The folder's verified title summary with its name lists, or null if none has been verified.
const getVerifiedTitle = (treePath) => {
  const title = selectVerifiedTitle.get(treePath);
  if (!title) return null;
  const lists = Object.entries(TITLE_NAME_LISTS).map(([key, query]) => [
    key,
    query.all(title.type, title.tmdbId),
  ]);
  return { ...title, ...Object.fromEntries(lists) };
};
// Fetches the chosen title's details from TMDB and saves it as the folder's match.
const verifyTmdbTitle = async (treePath, type, tmdbId) => {
  saveVerifiedTitle(
    treePath,
    toTitleRecord(type, await getTmdbDetails(type, tmdbId)),
  );
  return getVerifiedTitle(treePath);
};
// Titles saved before the current TMDB_DETAILS_VERSION: [{ type, tmdbId, title }].
const listOutdatedTitles = () => selectOutdatedTitles.all(TMDB_DETAILS_VERSION);
// Re-fetches and saves a title's details (its folder links are unchanged).
const refreshTmdbTitle = async (type, tmdbId) => {
  saveTitle(toTitleRecord(type, await getTmdbDetails(type, tmdbId)));
};
export {
  getVerifiedTitle,
  verifyTmdbTitle,
  listOutdatedTitles,
  refreshTmdbTitle,
};
