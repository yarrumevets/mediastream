// Verified TMDB matches for title folders, saved with their people and production companies.
import db from "./db.js";
import { getTmdbDetails, toTitleSummary, toTitleCredits } from "./tmdb.js";
const selectVerifiedTitle = db.prepare(`
  SELECT t.type, t.tmdb_id AS tmdbId, t.title, t.original_title AS originalTitle,
         t.original_language AS originalLanguage, t.origin_country AS originCountry,
         t.release_date AS releaseDate, t.overview, t.poster_path AS posterPath
  FROM title_folder_tmdb f
  JOIN tmdb_titles t ON t.type = f.type AND t.tmdb_id = f.tmdb_id
  WHERE f.tree_path = ?
`);
// Upserts (not INSERT OR REPLACE): replacing a row would break foreign keys referencing it.
const upsertTitle = db.prepare(`
  INSERT INTO tmdb_titles
    (type, tmdb_id, title, original_title, original_language, origin_country, release_date, overview, poster_path, fetched_at)
  VALUES
    (@type, @tmdbId, @title, @originalTitle, @originalLanguage, @originCountry, @releaseDate, @overview, @posterPath, @fetchedAt)
  ON CONFLICT(type, tmdb_id) DO UPDATE SET
    title = excluded.title,
    original_title = excluded.original_title,
    original_language = excluded.original_language,
    origin_country = excluded.origin_country,
    release_date = excluded.release_date,
    overview = excluded.overview,
    poster_path = excluded.poster_path,
    fetched_at = excluded.fetched_at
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
const deleteCredits = db.prepare(
  "DELETE FROM tmdb_title_credits WHERE type = ? AND tmdb_id = ?",
);
const deleteCompanies = db.prepare(
  "DELETE FROM tmdb_title_companies WHERE type = ? AND tmdb_id = ?",
);
const insertCredit = db.prepare(`
  INSERT OR IGNORE INTO tmdb_title_credits (type, tmdb_id, person_id, role, detail, credit_order)
  VALUES (@type, @tmdbId, @personId, @role, @detail, @creditOrder)
`);
const insertTitleCompany = db.prepare(`
  INSERT OR IGNORE INTO tmdb_title_companies (type, tmdb_id, company_id)
  VALUES (@type, @tmdbId, @companyId)
`);
const upsertFolderMatch = db.prepare(`
  INSERT INTO title_folder_tmdb (tree_path, type, tmdb_id, verified_at)
  VALUES (@treePath, @type, @tmdbId, @verifiedAt)
  ON CONFLICT(tree_path) DO UPDATE SET
    type = excluded.type,
    tmdb_id = excluded.tmdb_id,
    verified_at = excluded.verified_at
`);
// Saves a title (refreshing its credits and companies) and links it to the folder.
const saveVerifiedTitle = db.transaction(
  (treePath, summary, { people, credits, companies }) => {
    const titleKey = { type: summary.type, tmdbId: summary.tmdbId };
    const now = new Date().toISOString();
    upsertTitle.run({ ...summary, fetchedAt: now });
    deleteCredits.run(titleKey.type, titleKey.tmdbId);
    deleteCompanies.run(titleKey.type, titleKey.tmdbId);
    for (const person of people) upsertPerson.run(person);
    for (const credit of credits) insertCredit.run({ ...titleKey, ...credit });
    for (const company of companies) {
      upsertCompany.run(company);
      insertTitleCompany.run({ ...titleKey, companyId: company.id });
    }
    upsertFolderMatch.run({ treePath, ...titleKey, verifiedAt: now });
  },
);
// The folder's verified title summary, or null if none has been verified.
const getVerifiedTitle = (treePath) =>
  selectVerifiedTitle.get(treePath) ?? null;
// Fetches the chosen title's details and credits from TMDB and saves it as the folder's match.
const verifyTmdbTitle = async (treePath, type, tmdbId) => {
  const details = await getTmdbDetails(type, tmdbId);
  saveVerifiedTitle(
    treePath,
    toTitleSummary(type, details),
    toTitleCredits(type, details),
  );
  return getVerifiedTitle(treePath);
};
export { getVerifiedTitle, verifyTmdbTitle };
