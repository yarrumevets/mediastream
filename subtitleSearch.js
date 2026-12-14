import db from "./db.js";
import { toSearchText, findSearchMatch } from "./searchText.js";
// Verbatim: exact, case-sensitive matching of the query as typed. Otherwise forgiving (see searchText.js).
// Hardcoded for now; normalizeSearchQuery / searchSubtitles take it as a parameter so it can become a toggle.
const VERBATIM_SEARCH = false;
export const MAX_QUERY_LENGTH = 60;
const MAX_RESULTS = 200;
const CONTEXT_CHARS = 20;
const LEAD_IN_SECONDS = 1;
const TITLE_FOLDER_DEPTH = 2; // "tv/Show Name (2010)" - the folder holding a show / movie.

const FOLLOWING_CUES = 4; // A phrase may continue into this many following cues.
const INDEX_MIN_CHARS = 3; // The trigram index can't look up anything shorter.
const FOLLOWING_OFFSETS = Array.from(
  { length: FOLLOWING_CUES },
  (_, i) => i + 1,
);
// The cues after cue `c` in its file, joined as n1, n2, ... (missing at the end of a file).
const JOIN_FOLLOWING_CUES = FOLLOWING_OFFSETS.map(
  (offset) =>
    `LEFT JOIN subtitle_cues n${offset} ON n${offset}.subtitle_file_id = c.subtitle_file_id
      AND n${offset}.position = c.position + ${offset}`,
).join("\n");
// Cue text is single-line (vttParser collapses whitespace), so cues join with a space and phrases
// can run across them. Cues that are empty once normalized (e.g. "♪") are skipped.
const followingCues = (column) =>
  FOLLOWING_OFFSETS.map(
    (offset) => `COALESCE(' ' || NULLIF(n${offset}.${column}, ''), '')`,
  ).join(" || ");
// Two ways to find the cues containing the query's longest word (the anchor).
// sql(column) selects them; toParam(anchor) is the @anchor value that SQL expects.
const ANCHOR_LOOKUPS = {
  // Trigram index: reads only the matching cues. @anchor is an FTS5 phrase.
  indexed: {
    sql: (column) => `
      SELECT c.subtitle_file_id, c.position
      FROM subtitle_cues_fts
      JOIN subtitle_cues c ON c.id = subtitle_cues_fts.rowid
      WHERE subtitle_cues_fts MATCH '${column} : ' || @anchor`,
    toParam: (anchor) => `"${anchor.replaceAll('"', '""')}"`,
  },
  // Reads every cue: only for anchors too short for the index.
  scanned: {
    sql: (column) => `
      SELECT c.subtitle_file_id, c.position
      FROM subtitle_cues c
      WHERE instr(c.${column}, @anchor) > 0`,
    toParam: (anchor) => anchor,
  },
};
const chooseLookup = (anchor) =>
  [...anchor].length >= INDEX_MIN_CHARS ? "indexed" : "scanned";
// A match can only begin in an anchor cue or one of the FOLLOWING_CUES before it (start_cues),
// in a file of the language (if any). Each start cue is joined with the cues after it, and kept
// only where the query's first occurrence begins in it. `column` is the text searched.
const prepareFindCues = (column, anchorCuesSql) =>
  db.prepare(`
  WITH anchor_cues AS (${anchorCuesSql}),
  start_cues AS (
    SELECT DISTINCT c.id
    FROM anchor_cues a
    JOIN subtitle_files f ON f.id = a.subtitle_file_id
    JOIN subtitle_cues c ON c.subtitle_file_id = a.subtitle_file_id
      AND c.position BETWEEN a.position - ${FOLLOWING_CUES} AND a.position
    WHERE @language IS NULL OR f.language = @language
  ),
  cue_windows AS (
    SELECT c.subtitle_file_id, c.position, c.start_seconds,
           length(c.${column}) AS first_length,
           c.${column} || ${followingCues(column)} AS searched,
           c.text || ${followingCues("text")} AS text
    FROM start_cues s
    JOIN subtitle_cues c ON c.id = s.id
    ${JOIN_FOLLOWING_CUES}
  )
  SELECT w.start_seconds AS startSeconds, w.text, m.id AS mediaId,
         m.filename AS name, v.tree_path AS treePath
  FROM cue_windows w
  JOIN subtitle_files f ON f.id = w.subtitle_file_id
  JOIN subtitle_videos v ON v.media_id = f.media_id
  JOIN media m ON m.id = f.media_id
  WHERE instr(w.searched, @query) BETWEEN 1 AND w.first_length
  ORDER BY w.subtitle_file_id, w.position
  LIMIT ${MAX_RESULTS}
`);
// Returns findCues(query, language) for one searched column, using the index whenever the anchor allows it.
const createFindCues = (column) => {
  const statements = Object.fromEntries(
    Object.entries(ANCHOR_LOOKUPS).map(([name, { sql }]) => [
      name,
      prepareFindCues(column, sql(column)),
    ]),
  );
  return (query, language) => {
    const anchor = longestWord(query);
    const lookup = chooseLookup(anchor);
    return statements[lookup].all({
      anchor: ANCHOR_LOOKUPS[lookup].toParam(anchor),
      query,
      language,
    });
  };
};
const findCues = {
  verbatim: createFindCues("text"),
  normalized: createFindCues("search_text"),
};

// Returns the query to search for (canonical unless verbatim), or null if it is invalid.
export const normalizeSearchQuery = (raw, verbatim = VERBATIM_SEARCH) => {
  if (typeof raw !== "string" || raw.length > MAX_QUERY_LENGTH) return null;
  const query = verbatim ? raw : toSearchText(raw);
  return query.trim() ? query : null;
};
// Where the query occurs in the original text: { start, end }, or null.
const findMatch = (text, query, verbatim) => {
  if (!verbatim) return findSearchMatch(text, query);
  const start = text.indexOf(query);
  return start === -1 ? null : { start, end: start + query.length };
};
const buildSnippet = (text, { start, end }) => ({
  before: text.slice(Math.max(0, start - CONTEXT_CHARS), start),
  match: text.slice(start, end),
  after: text.slice(end, end + CONTEXT_CHARS),
});
const getTitleFolder = (treePath) => {
  const parts = treePath.split("/");
  const depth = Math.min(TITLE_FOLDER_DEPTH, parts.length - 1);
  const folderParts = parts.slice(0, depth);
  return {
    title: folderParts.at(-1),
    folderTreePath: folderParts.join("/"),
  };
};
// Words never span cues, so the longest one narrows the files to search.
const longestWord = (query) =>
  query
    .split(" ")
    .reduce((longest, word) => (word.length > longest.length ? word : longest));
const toResult = (row, query, verbatim) => {
  const match = findMatch(row.text, query, verbatim);
  if (!match) return null;
  return {
    ...getTitleFolder(row.treePath),
    ...buildSnippet(row.text, match),
    treePath: row.treePath,
    name: row.name,
    mediaId: row.mediaId,
    seconds: Math.max(0, row.startSeconds - LEAD_IN_SECONDS),
  };
};
// The same line in several tracks of one video (e.g. an external and an embedded copy) is shown once.
const resultKey = ({ mediaId, seconds, before, match, after }) =>
  [mediaId, seconds, before + match + after].join("|");
// query: from normalizeSearchQuery (with the same verbatim setting). language: a tag, or null for all.
export const searchSubtitles = (
  query,
  language = null,
  verbatim = VERBATIM_SEARCH,
) => {
  const findQuery = verbatim ? findCues.verbatim : findCues.normalized;
  const rows = findQuery(query, language);
  const seen = new Set();
  return rows
    .map((row) => toResult(row, query, verbatim))
    .filter((result) => {
      if (!result || seen.has(resultKey(result))) return false;
      seen.add(resultKey(result));
      return true;
    });
};
