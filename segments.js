// Detected intro / outro times per video (written by detectSegments.js, read by the player).
import db from "./db.js";
const selectSegments = db.prepare(
  "SELECT intro_start, intro_end, outro_start FROM media_segments WHERE media_id = ?",
);
const insertSegments = db.prepare(`
  INSERT OR REPLACE INTO media_segments (media_id, intro_start, intro_end, outro_start)
  VALUES (@mediaId, @introStart, @introEnd, @outroStart)
`);
// True once a video has been analyzed, whether or not anything was found.
const hasSegments = (mediaId) => Boolean(selectSegments.get(mediaId));
// Returns { intro: { start, end } | null, outro: { start } | null }.
const getSegments = (mediaId) => {
  const row = selectSegments.get(mediaId);
  return {
    intro:
      row?.intro_start == null
        ? null
        : { start: row.intro_start, end: row.intro_end },
    outro: row?.outro_start == null ? null : { start: row.outro_start },
  };
};
const saveSegments = db.transaction((rows) => {
  for (const row of rows) insertSegments.run(row);
});
export { getSegments, hasSegments, saveSegments };
