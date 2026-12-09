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
// Cue text is single-line (vttParser collapses whitespace), so cues join with a space and phrases
// can run across them. Cues that are empty once normalized (e.g. "♪") are skipped.
const followingCues = (column) =>
  Array.from(
    { length: FOLLOWING_CUES },
    (_, i) =>
      `COALESCE(' ' || NULLIF(LEAD(c.${column}, ${i + 1}) OVER cue_order, ''), '')`,
  ).join(" || ");
// Each cue joined with the cues after it in the same file, kept only where the query's first
// occurrence begins in that cue. Only files in the language (if any) containing the query's
// longest word (@anchor) are windowed. `column` is the text searched: verbatim or normalized.
const prepareFindCues = (column) =>
  db.prepare(`
  WITH cue_windows AS (
    SELECT c.subtitle_file_id, c.start_seconds,
           length(c.${column}) AS first_length,
           c.${column} || ${followingCues(column)} AS searched,
           c.text || ${followingCues("text")} AS text
    FROM subtitle_cues c
    WHERE c.subtitle_file_id IN (
      SELECT a.subtitle_file_id
      FROM subtitle_cues a
      JOIN subtitle_files f ON f.id = a.subtitle_file_id
      WHERE instr(a.${column}, @anchor) > 0
        AND (@language IS NULL OR f.language = @language)
    )
    WINDOW cue_order AS (PARTITION BY c.subtitle_file_id ORDER BY c.start_seconds, c.id)
  )
  SELECT w.start_seconds AS startSeconds, w.text, m.id AS mediaId,
         m.filename AS name, v.tree_path AS treePath
  FROM cue_windows w
  JOIN subtitle_files f ON f.id = w.subtitle_file_id
  JOIN subtitle_videos v ON v.media_id = f.media_id
  JOIN media m ON m.id = f.media_id
  WHERE instr(w.searched, @query) BETWEEN 1 AND w.first_length
  LIMIT ${MAX_RESULTS}
`);
const findCues = {
  verbatim: prepareFindCues("text"),
  normalized: prepareFindCues("search_text"),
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
  const rows = findQuery.all({ anchor: longestWord(query), query, language });
  const seen = new Set();
  return rows
    .map((row) => toResult(row, query, verbatim))
    .filter((result) => {
      if (!result || seen.has(resultKey(result))) return false;
      seen.add(resultKey(result));
      return true;
    });
};
