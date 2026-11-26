// "Suggested Picks" for a title folder: other local, verified titles sharing people, companies, genres or keywords.
import db from "./db.js";
// Computed in this order (likely most → least restrictive); a title picked once is skipped by later criteria.
// rank(shared) returns sort values, highest first; the first must be > 0 to qualify. Limits are maximums.
const CRITERIA = [
  { id: "director", limit: 3, rank: (shared) => [shared.directors] },
  { id: "company", limit: 2, rank: (shared) => [shared.companies] },
  { id: "cast", limit: 5, rank: (shared) => [shared.cast] },
  {
    id: "diffGenres",
    limit: 5,
    isEligible: (shared) => shared.genres === 0,
    rank: (shared) => [shared.keywords],
  },
  {
    id: "sameGenres",
    limit: 5,
    isEligible: (shared) => shared.genres > 0,
    rank: (shared) => [shared.keywords, shared.genres],
  },
];
// Per other title: how many items in `table` it shares with the given title.
const sharedCountQuery = (table, column, condition = "1 = 1") =>
  db.prepare(`
    SELECT other.type, other.tmdb_id AS tmdbId, COUNT(DISTINCT other.${column}) AS count
    FROM ${table} mine
    JOIN ${table} other ON other.${column} = mine.${column}
    WHERE mine.type = @type AND mine.tmdb_id = @tmdbId
      AND NOT (other.type = @type AND other.tmdb_id = @tmdbId)
      AND ${condition}
    GROUP BY other.type, other.tmdb_id
  `);
const SHARED_COUNTS = {
  directors: sharedCountQuery(
    "tmdb_title_credits",
    "person_id",
    "mine.role = 'director' AND other.role = 'director'",
  ),
  cast: sharedCountQuery(
    "tmdb_title_credits",
    "person_id",
    "mine.role = 'cast' AND other.role = 'cast'",
  ),
  companies: sharedCountQuery("tmdb_title_companies", "company_id"),
  genres: sharedCountQuery("tmdb_title_genres", "genre_id"),
  keywords: sharedCountQuery("tmdb_title_keywords", "keyword_id"),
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
  Object.fromEntries(Object.keys(SHARED_COUNTS).map((key) => [key, 0]));
// One candidate per other title (its first available folder), with its shared counts.
const getCandidates = (title, isAvailable) => {
  const candidates = new Map();
  for (const folder of selectOtherFolders.all(title)) {
    const key = titleKey(folder);
    if (candidates.has(key) || !isAvailable(folder.treePath)) continue;
    candidates.set(key, { treePath: folder.treePath, shared: noneShared() });
  }
  for (const [dimension, query] of Object.entries(SHARED_COUNTS)) {
    for (const row of query.all(title)) {
      const candidate = candidates.get(titleKey(row));
      if (candidate) candidate.shared[dimension] = row.count;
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
// Tree paths of the best unpicked candidates for one criterion.
const pickForCriterion = (
  candidates,
  { rank, isEligible = () => true, limit },
  picked,
) =>
  candidates
    .filter(
      (candidate) =>
        !picked.has(candidate.treePath) && isEligible(candidate.shared),
    )
    .map((candidate) => ({
      treePath: candidate.treePath,
      rank: rank(candidate.shared),
    }))
    .filter((candidate) => candidate.rank[0] > 0)
    .sort(
      (a, b) =>
        compareRanks(a.rank, b.rank) || a.treePath.localeCompare(b.treePath),
    )
    .slice(0, limit)
    .map((candidate) => candidate.treePath);
// { [criterion id]: [tree paths] } for a title folder; empty if it has no verified TMDB match.
// isAvailable(treePath) excludes folders no longer in the media tree.
const getSuggestedPicks = (treePath, isAvailable) => {
  const title = selectFolderTitle.get(treePath);
  if (!title) return {};
  const candidates = getCandidates(title, isAvailable);
  const picked = new Set();
  const picks = {};
  for (const criterion of CRITERIA) {
    picks[criterion.id] = pickForCriterion(candidates, criterion, picked);
    picks[criterion.id].forEach((pick) => picked.add(pick));
  }
  return picks;
};
export { getSuggestedPicks };
