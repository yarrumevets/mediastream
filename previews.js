// Hover preview clips: one short clip per title folder, created by generatePreviews.js.
import fs from "node:fs";
import path from "node:path";
import secretConfig from "./secret.config.js";
import {
  getDescendantVideos,
  getDirContents,
  getTitleFolder,
  isTitleFolder,
} from "./media.js";

const PREVIEW_CLIPS_DIR = secretConfig.previewClipsDir;
const CLIP_EXTENSION = ".mp4";

// Season one's folder name: "Season 1", "season 01", "Season1", "Season01".
const SEASON_ONE = /^season ?0?1$/i;

// Every title folder (one show / movie) in the library.
const listTitleFolders = () =>
  secretConfig.sections.flatMap((section) =>
    getDirContents(section.name).files.filter(isTitleFolder),
  );

// The sections holding TV series: the ones built from the tvSections roots.
const tvSectionNames = secretConfig.sections
  .filter((section) =>
    section.roots.some((root) => secretConfig.tvSections.includes(root)),
  )
  .map((section) => section.name);

const isTvTitle = (treePath) => tvSectionNames.includes(treePath.split("/")[0]);

// The folders between a title folder and one of its videos: [] if the video is directly inside it.
const getSubfolders = (titleTreePath, video) =>
  video.treePath
    .slice(titleTreePath.length + 1)
    .split("/")
    .slice(0, -1);

// A movie's clip is cut from its first video.
const getMovieSource = (treePath) => getDescendantVideos(treePath)[0] ?? null;

// A show's clip is cut from the first video directly in its folder. If there is none (the show is
// split into seasons), from the first video directly in season one. Videos anywhere else
// (Extras, Featurettes, ...) are never used.
const getTvSource = (treePath) => {
  const videos = getDescendantVideos(treePath).map((video) => ({
    video,
    subfolders: getSubfolders(treePath, video),
  }));
  const direct = videos.find(({ subfolders }) => subfolders.length === 0);
  const seasonOne = videos.find(
    ({ subfolders }) =>
      subfolders.length === 1 && SEASON_ONE.test(subfolders[0]),
  );
  return (direct ?? seasonOne)?.video ?? null;
};

// The video a title's clip is cut from, or null if it has no suitable one.
// treePath: the title folder's own tree path.
const getPreviewSource = (treePath) =>
  isTvTitle(treePath) ? getTvSource(treePath) : getMovieSource(treePath);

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
  listTitleFolders,
  isTvTitle,
  getPreviewSource,
  getClipPath,
  getPreviewClipPath,
  markPreviews,
};
