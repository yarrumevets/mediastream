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

const isVideo = (node) => !node.isDir && Boolean(node.id);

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
    .filter((section) =>
      config.sections.some(
        (s) =>
          s.name === section.name &&
          s.roots.some((root) => config.tvSections.includes(root)),
      ),
    )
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

  const started = performance.now();
  let completed = 0;

  for (const folder of folders) {
    console.log(
      `Analyzing: ${folder.treePath} (${folder.episodes.length} videos)`,
    );

    const rows = await detectFolderSegments(folder.episodes);
    saveSegments(rows);

    completed++;
    const elapsed = (performance.now() - started) / 1000;
    const average = elapsed / completed;
    const remaining = (folders.length - completed) * average;

    console.log(
      `[${completed}/${folders.length}] ` +
        `Elapsed: ${(elapsed / 60).toFixed(1)}m | ` +
        `Avg: ${average.toFixed(1)}s/folder | ` +
        `ETA: ${(remaining / 60).toFixed(1)}m`,
    );

    console.log(
      `  Intros: ${countFound(rows, "introStart")}, outros: ${countFound(rows, "outroStart")}`,
    );
  }

  console.log("Segment detection complete.");
};

await detectSegments();
