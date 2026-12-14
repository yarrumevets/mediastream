// Load the contents of each video's .vtt files into the database (makes them searchable).
// Each file is stored separately, with the language detected from its text.
// Rebuilds the subtitle tables from the current media folders on every run.
//
//   node updateSubtitles.js
//
// Run after update.js / subtitles.js. Do not run while the server is running.
import fs from "node:fs";
import path from "node:path";
import db from "./db.js";
import config from "./config.js";
import { buildMediaTree } from "./media.js";
import { parseVtt } from "./vttParser.js";
import { detectLanguage } from "./language.js";
import { toSearchText } from "./searchText.js";
const findMediaId = db.prepare(
  "SELECT id FROM media WHERE path = ? AND file_size = ?",
);
const insertVideo = db.prepare(
  "INSERT OR REPLACE INTO subtitle_videos (media_id, tree_path) VALUES (?, ?)",
);
const insertFile = db.prepare(
  "INSERT INTO subtitle_files (media_id, tree_path, language) VALUES (?, ?, ?)",
);
const insertCue = db.prepare(
  "INSERT INTO subtitle_cues (subtitle_file_id, position, start_seconds, text, search_text) VALUES (?, ?, ?, ?, ?)",
);
const rebuildCueIndex = db.prepare(
  "INSERT INTO subtitle_cues_fts (subtitle_cues_fts) VALUES ('rebuild')",
);
const getVideoNodes = (nodes) =>
  nodes.flatMap((node) => {
    if (node.children) return getVideoNodes(node.children);
    return config.videoTypes.includes(node.ext) ? [node] : [];
  });
// "Name.vtt" and "Name.eng.1.vtt" belong to video "Name.mkv"; "Name2.vtt" does not.
const findVttFiles = (videoPath) => {
  const { dir, name } = path.parse(videoPath);
  return fs
    .readdirSync(dir)
    .filter(
      (file) =>
        file.startsWith(`${name}.`) && file.toLowerCase().endsWith(".vtt"),
    )
    .sort()
    .map((file) => path.join(dir, file));
};
// "Name.eng.1.vtt" → "eng": the language code (if any) written after the video's name.
const getFilenameLanguage = (vttFile, videoName) =>
  path
    .parse(vttFile)
    .name.slice(videoName.length + 1)
    .split(".")[0];
// A .vtt file's tree path (it sits next to its video).
const getVttTreePath = (video, vttFile) =>
  [...video.treePath.split("/").slice(0, -1), path.basename(vttFile)].join("/");
// One entry per track, kept apart so a phrase only runs across cues of the same file.
const readSubtitleFiles = (video) => {
  const videoName = path.parse(video.path).name;
  return findVttFiles(video.path).flatMap((vttFile) => {
    const cues = parseVtt(fs.readFileSync(vttFile, "utf8"));
    if (!cues.length) return [];
    const text = cues.map((cue) => cue.text).join("\n");
    const language = detectLanguage(
      text,
      getFilenameLanguage(vttFile, videoName),
    );
    return [{ treePath: getVttTreePath(video, vttFile), language, cues }];
  });
};
let videoCount = 0;
let cueCount = 0;
const filesPerLanguage = {};

// Cue order within a file: by start time, then as written (sort is stable).
const inCueOrder = (cues) => [...cues].sort((a, b) => a.start - b.start);
const saveSubtitleFile = (mediaId, { treePath, language, cues }) => {
  const fileId = insertFile.run(mediaId, treePath, language).lastInsertRowid;
  inCueOrder(cues).forEach(({ start, text }, position) => {
    insertCue.run(fileId, position, start, text, toSearchText(text));
  });
  filesPerLanguage[language] = (filesPerLanguage[language] ?? 0) + 1;
  cueCount += cues.length;
};

const processVideo = (video) => {
  const media = findMediaId.get(video.path, video.size);
  if (!media) {
    console.log(`No DB record (skipped): ${video.path}`);
    return;
  }
  const files = readSubtitleFiles(video);
  if (!files.length) return;
  insertVideo.run(media.id, video.treePath);
  for (const file of files) saveSubtitleFile(media.id, file);
  videoCount++;
};
const updateSubtitles = db.transaction((videos) => {
  db.exec(
    "DELETE FROM subtitle_cues; DELETE FROM subtitle_files; DELETE FROM subtitle_videos;",
  );
  for (const [i, video] of videos.entries()) {
    console.log(`${i + 1}/${videos.length}: ${video.path}`);
    processVideo(video);
  }
  console.log("Rebuilding trigram index...");
  rebuildCueIndex.run();
  console.log("Index rebuilt.");
});
const videos = getVideoNodes(await buildMediaTree());
try {
  updateSubtitles(videos);
} catch (err) {
  console.error("Subtitle update failed. No changes were saved.", err);
  process.exit(1);
}
console.log(
  `Subtitles saved: ${cueCount} lines from ${videoCount}/${videos.length} videos.`,
);
console.log("Subtitle files per language:", filesPerLanguage);
