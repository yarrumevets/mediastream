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
// Each cue joined with the cues after it, kept only where the phrase's first occurrence begins in that cue.
// Only videos containing the query's longest word (@anchor) are windowed.
const findCues = db.prepare(`
  WITH cue_windows AS (
    SELECT c.media_id, c.start_seconds,
           length(${CUE_TEXT}) AS first_length,
           ${CUE_TEXT} || ${FOLLOWING_TEXT} AS text
    FROM subtitle_cues c
    WHERE c.media_id IN (
      SELECT media_id FROM subtitle_cues WHERE text LIKE @anchor ESCAPE '\\'
    )
    WINDOW cue_order AS (PARTITION BY c.media_id ORDER BY c.start_seconds, c.id)
  )
  SELECT w.start_seconds AS startSeconds, w.text, m.id AS mediaId,
         m.filename AS name, v.tree_path AS treePath
  FROM cue_windows w
  JOIN subtitle_videos v ON v.media_id = w.media_id
  JOIN media m ON m.id = w.media_id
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
export const searchSubtitles = (query) =>
  findCues
    .all({
      anchor: `%${escapeLike(longestWord(query))}%`,
      pattern: `%${escapeLike(query)}%`,
      query,
    })
    .flatMap((row) => {
      const snippet = buildSnippet(row.text, query);
      if (!snippet) return [];
      return [
        {
          ...getTitleFolder(row.treePath),
          ...snippet,
          treePath: row.treePath,
          name: row.name,
          mediaId: row.mediaId,
          seconds: Math.max(0, row.startSeconds - LEAD_IN_SECONDS),
        },
      ];
    });
