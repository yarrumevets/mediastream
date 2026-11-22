// Batch-detect recurring intros / outros in show folders. Run after update.js: node detectSegments.js
/*
    Notes:
    - Only folders with unanalyzed videos are processed; adding an episode re-analyzes its folder.
    - To redo everything: sqlite3 media.db "DELETE FROM media_segments;"
    - Do not run while server is running.
*/
import db from "./db.js";
import config from "./secret.config.js";
import { buildMediaTree } from "./media.js";
import { hasChromaprint } from "./fingerprint.js";
import { detectFolderSegments } from "./segmentDetection.js";
import { hasSegments, saveSegments } from "./segments.js";
const selectDuration = db.prepare(
  "SELECT duration FROM media_info WHERE media_id = ?",
);
const isVideo = (node) =>
  !node.isDir && config.tvSections.includes(node.ext) && Boolean(node.id);
// A folder's probed videos, as episodes to compare.
const getEpisodes = (folder) =>
  folder.children
    .filter(isVideo)
    .map(({ id, path }) => ({
      id,
      path,
      duration: selectDuration.get(id)?.duration,
    }))
    .filter((episode) => episode.duration > 0);
// Every folder within the show sections that directly holds videos.
const getEpisodeFolders = (tree) => {
  const folders = [];
  const walk = (folder) => {
    const episodes = getEpisodes(folder);
    if (episodes.length) folders.push({ treePath: folder.treePath, episodes });
    folder.children.filter((child) => child.children).forEach(walk);
  };
  tree
    .filter((section) => config.showSections.includes(section.name))
    .forEach(walk);
  return folders;
};
const needsDetection = (folder) =>
  folder.episodes.some((episode) => !hasSegments(episode.id));
const countFound = (rows, key) =>
  rows.filter((row) => row[key] !== null).length;
const detectSegments = async () => {
  if (!(await hasChromaprint())) {
    console.error(
      "ffmpeg with chromaprint is required (check: ffmpeg -muxers | grep chromaprint).",
    );
    process.exitCode = 1;
    return;
  }
  const folders = getEpisodeFolders(await buildMediaTree()).filter(
    needsDetection,
  );
  console.log(`${folders.length} folders to analyze...`);
  for (const folder of folders) {
    console.log(
      `Analyzing: ${folder.treePath} (${folder.episodes.length} videos)`,
    );
    const rows = await detectFolderSegments(folder.episodes);
    saveSegments(rows);
    console.log(
      `  Intros: ${countFound(rows, "introStart")}, outros: ${countFound(rows, "outroStart")}`,
    );
  }
  console.log("Segment detection complete.");
};
await detectSegments();
