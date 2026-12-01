// "Suggested Picks" for a title folder: other local, verified titles sharing people, companies, genres or keywords.
import db from "./db.js";
// Computed in this order (likely most → least restrictive); a title picked once is skipped by later criteria.
// rank(shared) returns sort values, highest first; the first must be > 0 to qualify. Limits are maximums.
// reasons: the shared items sent with each pick, showing why it was suggested.
const CRITERIA = [
  {
    id: "director",
    limit: 3,
    reasons: ["directors"],
    rank: (shared) => [shared.directors.length],
  },
  {
    id: "company",
    limit: 2,
    reasons: ["companies"],
    rank: (shared) => [shared.companies.length],
  },
  {
    id: "cast",
    limit: 5,
    reasons: ["cast"],
    rank: (shared) => [shared.cast.length],
  },
  {
    id: "diffGenres",
    limit: 5,
    reasons: ["keywords"],
    isEligible: (shared) => shared.genres.length === 0,
    rank: (shared) => [shared.keywords.length],
  },
  {
    id: "sameGenres",
    limit: 5,
    reasons: ["genres", "keywords"],
    isEligible: (shared) => shared.genres.length > 0,
    rank: (shared) => [shared.keywords.length, shared.genres.length],
  },
];
// Per other title: the items in `table` it shares with the given title, with their names.
const sharedItemsQuery = (table, column, namesTable, condition = "1 = 1") =>
  db.prepare(`
    SELECT DISTINCT other.type, other.tmdb_id AS tmdbId, names.id, names.name
    FROM ${table} mine
    JOIN ${table} other ON other.${column} = mine.${column}
    JOIN ${namesTable} names ON names.id = other.${column}
    WHERE mine.type = @type AND mine.tmdb_id = @tmdbId
      AND NOT (other.type = @type AND other.tmdb_id = @tmdbId)
      AND ${condition}
    ORDER BY names.name
  `);
const SHARED_ITEMS = {
  directors: sharedItemsQuery(
    "tmdb_title_credits",
    "person_id",
    "tmdb_people",
    "mine.role = 'director' AND other.role = 'director'",
  ),
  cast: sharedItemsQuery(
    "tmdb_title_credits",
    "person_id",
    "tmdb_people",
    "mine.role = 'cast' AND other.role = 'cast'",
  ),
  companies: sharedItemsQuery("tmdb_title_companies", "company_id", "tmdb_companies"),
  genres: sharedItemsQuery("tmdb_title_genres", "genre_id", "tmdb_genres"),
  keywords: sharedItemsQuery("tmdb_title_keywords", "keyword_id", "tmdb_keywords"),
};
const selectFolderTitle = db.prepare(
  "SELECT type, tmdb_id AS tmdbId FROM title_folder_tmdb WHERE tree_path = ?",
);
const selectOtherFolders = db.prepare(`
  SELECT tree_path AS treePath, type, tmdb_id AS tmdbId FROM title_folder_tmdb
  WHERE NOT (type = @type AND tmdb_id = @tmdbId)
  ORDER BY tree_path
`);
const titleKey = ({ type, tmdbId }) => `${type}:${tmdbId}`;
const noneShared = () =>
  Object.fromEntries(Object.keys(SHARED_ITEMS).map((key) => [key, []]));
// One candidate per other title (its first available folder), with the names of what it shares.
const getCandidates = (title, isAvailable) => {
  const candidates = new Map();
  for (const folder of selectOtherFolders.all(title)) {
    const key = titleKey(folder);
    if (candidates.has(key) || !isAvailable(folder.treePath)) continue;
    candidates.set(key, { treePath: folder.treePath, shared: noneShared() });
  }
  for (const [dimension, query] of Object.entries(SHARED_ITEMS)) {
    for (const row of query.all(title)) {
      candidates.get(titleKey(row))?.shared[dimension].push(row.name);
    }
  }
  return [...candidates.values()];
};
const compareRanks = (a, b) => {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return b[i] - a[i];
  }
  return 0;
};
const selectReasons = (shared, reasons) =>
  Object.fromEntries(reasons.map((key) => [key, shared[key]]));
// The best unpicked candidates for one criterion: [{ treePath, shared }].
const pickForCriterion = (candidates, criterion, picked) => {
  const { rank, isEligible = () => true, limit, reasons } = criterion;
  return candidates
    .filter((candidate) => !picked.has(candidate.treePath) && isEligible(candidate.shared))
    .map((candidate) => ({ candidate, rank: rank(candidate.shared) }))
    .filter(({ rank }) => rank[0] > 0)
    .sort((a, b) => compareRanks(a.rank, b.rank) || a.candidate.treePath.localeCompare(b.candidate.treePath))
    .slice(0, limit)
    .map(({ candidate }) => ({
      treePath: candidate.treePath,
      shared: selectReasons(candidate.shared, reasons),
    }));
};
// { [criterion id]: [{ treePath, shared }] } for a title folder; empty if it has no verified TMDB match.
// isAvailable(treePath) excludes folders no longer in the media tree.
const getSuggestedPicks = (treePath, isAvailable) => {
  const title = selectFolderTitle.get(treePath);
  if (!title) return {};
  const candidates = getCandidates(title, isAvailable);
  const picked = new Set();
  const picks = {};
  for (const criterion of CRITERIA) {
    picks[criterion.id] = pickForCriterion(candidates, criterion, picked);
    picks[criterion.id].forEach((pick) => picked.add(pick.treePath));
  }
  return picks;
};
export { getSuggestedPicks };
