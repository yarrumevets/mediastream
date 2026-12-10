// ⚠️ ONE-TIME CLEANUP ⚠️
// Only run this if preview clips were generated BEFORE the TV preview update, when a show's clip
// was cut from the first video found anywhere in its folder (e.g. show/extras/extra01.mp4 instead
// of show/season01/s01e01.mp4). Do not run it on instances set up after that update.
//
// Deletes the clips the old logic should not have made, then is no longer needed:
//
//   node removeOldTvPreviews.js
//   node generatePreviews.js      (creates the correct clips)
import fs from "node:fs";
import { initMedia, getDescendantVideos } from "./media.js";
import {
  listTitleFolders,
  isTvTitle,
  getPreviewSource,
  getClipPath,
} from "./previews.js";

// The old logic: the first video anywhere inside the title folder.
const getOldPreviewSource = (treePath) =>
  getDescendantVideos(treePath)[0] ?? null;

// Deletes the show's old clip if it was cut from a video the current logic would not use.
// Returns true if a clip was deleted.
const removeOldPreview = (folder) => {
  const oldSource = getOldPreviewSource(folder.treePath);
  const isStillSource = oldSource?.id === getPreviewSource(folder.treePath)?.id;
  if (!oldSource || isStillSource) return false;
  const oldClipPath = getClipPath(oldSource);
  if (!fs.existsSync(oldClipPath)) return false;
  fs.rmSync(oldClipPath);
  return true;
};

await initMedia();
const tvFolders = listTitleFolders().filter((folder) =>
  isTvTitle(folder.treePath),
);
let deletedCount = 0;
for (const folder of tvFolders) {
  if (!removeOldPreview(folder)) continue;
  deletedCount++;
  console.log(`Old preview deleted: ${folder.treePath}`);
}
console.log(`Done: ${deletedCount} old preview(s) deleted.`);
