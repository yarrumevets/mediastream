import db from "./db.js";

export const MAX_QUERY_LENGTH = 60;
const MAX_RESULTS = 200;
const CONTEXT_CHARS = 20;
const LEAD_IN_SECONDS = 1;
const TITLE_FOLDER_DEPTH = 2; // "tv/Show Name (2010)" - the folder holding a show / movie.

const FOLLOWING_CUES = 4; // A phrase may continue into this many following cues.
// A cue's text on one line, so phrases can run across line breaks and cues.
const CUE_TEXT = "REPLACE(REPLACE(c.text, char(13), ''), char(10), ' ')";
const FOLLOWING_TEXT = Array.from(
  { length: FOLLOWING_CUES },
  (_, i) => `COALESCE(' ' || LEAD(${CUE_TEXT}, ${i + 1}) OVER cue_order, '')`,
).join(" || ");

// Each cue joined with the cues after it in the same file, kept only where the phrase's first
// occurrence begins in that cue. Only files in the language (if any) containing the query's
// longest word (@anchor) are windowed.
const findCues = db.prepare(`
  WITH cue_windows AS (
    SELECT c.subtitle_file_id, c.start_seconds,
           length(${CUE_TEXT}) AS first_length,
           ${CUE_TEXT} || ${FOLLOWING_TEXT} AS text
    FROM subtitle_cues c
    WHERE c.subtitle_file_id IN (
      SELECT a.subtitle_file_id
      FROM subtitle_cues a
      JOIN subtitle_files f ON f.id = a.subtitle_file_id
      WHERE a.text LIKE @anchor ESCAPE '\\'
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
  WHERE w.text LIKE @pattern ESCAPE '\\'
    AND instr(lower(w.text), lower(@query)) <= w.first_length
  LIMIT ${MAX_RESULTS}
`);

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const escapeLike = (value) => value.replace(/[\\%_]/g, "\\$&");

// Returns the cleaned query, or null if it is invalid.
export const normalizeSearchQuery = (raw) => {
  if (typeof raw !== "string") return null;
  const query = raw.trim().replace(/\s+/g, " ");
  if (!query || query.length > MAX_QUERY_LENGTH) return null;
  return query;
};

const buildSnippet = (text, query) => {
  const found = new RegExp(escapeRegExp(query), "i").exec(text);
  if (!found) return null;
  const end = found.index + found[0].length;
  return {
    before: text.slice(Math.max(0, found.index - CONTEXT_CHARS), found.index),
    match: found[0],
    after: text.slice(end, end + CONTEXT_CHARS),
  };
};

const getTitleFolder = (treePath) => {
  const parts = treePath.split("/");
  const depth = Math.min(TITLE_FOLDER_DEPTH, parts.length - 1);
  const folderParts = parts.slice(0, depth);
  return {
    title: folderParts.at(-1),
    folderTreePath: folderParts.join("/"),
  };
};

// Words never span cues, so the longest one narrows the videos to search.
const longestWord = (query) =>
  query
    .split(" ")
    .reduce((longest, word) => (word.length > longest.length ? word : longest));

const toResult = (row, query) => {
  const snippet = buildSnippet(row.text, query);
  if (!snippet) return null;
  return {
    ...getTitleFolder(row.treePath),
    ...snippet,
    treePath: row.treePath,
    name: row.name,
    mediaId: row.mediaId,
    seconds: Math.max(0, row.startSeconds - LEAD_IN_SECONDS),
  };
};
// The same line in several tracks of one video (e.g. an external and an embedded copy) is shown once.
const resultKey = ({ mediaId, seconds, before, match, after }) =>
  [mediaId, seconds, before + match + after].join("|");
// language: a language tag, or null for all languages.
export const searchSubtitles = (query, language = null) => {
  const rows = findCues.all({
    anchor: `%${escapeLike(longestWord(query))}%`,
    pattern: `%${escapeLike(query)}%`,
    query,
    language,
  });
  const seen = new Set();
  return rows
    .map((row) => toResult(row, query))
    .filter((result) => {
      if (!result || seen.has(resultKey(result))) return false;
      seen.add(resultKey(result));
      return true;
    });
};
