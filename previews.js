// Hover preview clips: one short clip per title folder, created by generatePreviews.js.
import fs from "node:fs";
import path from "node:path";
import secretConfig from "./secret.config.js";
import { getDescendantVideos, getTitleFolder, isTitleFolder } from "./media.js";

const PREVIEW_CLIPS_DIR = secretConfig.previewClipsDir;
const CLIP_EXTENSION = ".mp4";

// The video a title's clip is cut from: the movie, or a show's first episode.
const getPreviewSource = (treePath) => getDescendantVideos(treePath)[0] ?? null;

// Clips are named after their source video's media ID, so a replaced video gets a new clip.
const getClipName = (video) => `${video.id}${CLIP_EXTENSION}`;
const getClipPath = (video) => path.join(PREVIEW_CLIPS_DIR, getClipName(video));

const getPreviewClipPath = (treePath) => {
  if (!PREVIEW_CLIPS_DIR || !getTitleFolder(treePath)) return null;
  const video = getPreviewSource(treePath);
  if (!video) return null;
  const clipPath = getClipPath(video);
  return fs.existsSync(clipPath) ? clipPath : null;
};

const markPreviews = (files) =>
  files.map((file) =>
    isTitleFolder(file) && getPreviewClipPath(file.treePath)
      ? { ...file, hasPreview: true }
      : file,
  );

export {
  PREVIEW_CLIPS_DIR,
  getPreviewSource,
  getClipPath,
  getPreviewClipPath,
  markPreviews,
};
