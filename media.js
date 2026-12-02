import fs from "fs";
import path from "path";
import db from "./db.js";
import config from "./config.js";
import secretConfig from "./secret.config.js";
// for getting duration
import { execFileSync } from "node:child_process";

let mediaTree = [];
let orderedVideos = []; // Every playable video in the tree, in playback order.

// A file/folder as sent to the client. Direct children are reduced to name + tree path,
// which is enough for things like the cover pic.
const toListingEntry = ({ children, ...rest }) => ({
  ...rest,
  children: children?.map(({ name, treePath }) => ({ name, treePath })) || [],
});

// -----------------------[ for favorites ]---------------------------

// A title folder is a folder directly inside a section (one show, one movie, etc.).
const isTitleFolder = (node) =>
  Boolean(node?.isDir) && splitTreePath(node.treePath).length === 2;
// Returns the listing entry for a title folder's tree path, or null if it isn't one.
const getTitleFolder = (treePath) => {
  const node = findNode(treePath);
  return isTitleFolder(node) ? toListingEntry(node) : null;
};

// -------------------------------[ TREE BUILDING ]----------------------------------//
const buildDirectoryTree = async (dir, parentTreePath) => {
  const results = [];
  const items = await fs.promises.readdir(dir);
  for (const item of items) {
    const fullPath = path.join(dir, item);
    const stats = fs.statSync(fullPath);
    const isDir = stats.isDirectory();
    const ext = isDir ? null : path.extname(item).slice(1); // remove the '.'

    const media = !isDir
      ? db.prepare("SELECT id FROM media WHERE path = ?").get(fullPath)
      : null;

    if (isDir || config.validFileTypes.includes(ext)) {
      // Note: for files like ".env", the "env" is the name and the extension is empty.
      // leading '.' are explicitely ignored.
      const treePath = `${parentTreePath}/${item}`;
      const fileData = {
        id: media?.id,
        name: item,
        ext,
        isDir,
        path: fullPath,
        treePath,
        size: isDir ? null : stats.size,
        created: stats.birthtime,
        modified: stats.mtime,
      };
      if (isDir) {
        const children = await buildDirectoryTree(fullPath, treePath);
        fileData.children = children;
      }
      results.push(fileData);
    }
  }
  return results;
};

const buildMediaTree = async () => {
  const tree = [];
  for (const section of secretConfig.sections) {
    const newDir = {
      name: section.name,
      displayName: section.displayName,
      treePath: section.name,
    };
    let children = [];
    // Each section can have multiple roots.
    for (const root of section.roots) {
      const dTree = await buildDirectoryTree(root, section.name);
      children = [...children, ...dTree];
    }
    newDir.children = children;
    tree.push(newDir);
  }
  return tree;
};

// -------------------------------[ DATABASE SYNC ]----------------------------------//

const splitTreePath = (treePath) => treePath.split("/").filter(Boolean);
// Returns the tree node at the given tree path, or null if not found.
const findNode = (treePath) => {
  let current = { children: mediaTree };
  for (const part of splitTreePath(treePath)) {
    current = current.children?.find((c) => c.name === part);
    if (!current) {
      console.error("Path part not found or empty: ", part);
      return null;
    }
  }
  return current;
};

// Returns { files, parent } for a folder's tree path (root sections if no path).
const getDirContents = (treePath) => {
  // Give the high-level psuedo folders if no path provided.
  if (!treePath) {
    return {
      files: mediaTree.map(({ children, ...rest }) => rest),
      parent: null,
    };
  }

  // All other nested files/folders
  const parts = splitTreePath(treePath);
  console.log("parts: ", parts);
  const node = findNode(treePath);
  if (!node?.children) {
    return { files: [], parent: null, error: true };
  }

  const parent = parts.length > 1 ? parts.slice(0, -1).join("/") : null;
  const files = node.children.map(toListingEntry);
  return { files, parent };
};

// Returns the absolute disk path for a file's tree path, or null if not found.
const getFilePath = (treePath) => findNode(treePath)?.path ?? null;

const initMedia = async () => {
  mediaTree = await buildMediaTree();
  orderedVideos = listVideosInOrder(mediaTree); // must rebuild this list if buildMediaTree is ever rebuilt.
};

// -------------------------------[ TREE LOOKUPS ]----------------------------------//

// Returns the tree node for a media ID, or null if not found.
const findNodeById = (id, nodes = mediaTree) => {
  for (const node of nodes) {
    if (node.children) {
      const found = findNodeById(id, node.children);
      if (found) return found;
    } else if (node.id === id) {
      return node;
    }
  }
  return null;
};

// -------------------------------[ PLAYBACK ORDER ]----------------------------------//
// Compares names with numbers treated as numbers: "e9" < "e10" < "e101".
const naturalOrder = new Intl.Collator(undefined, { numeric: true });
// A video the player can open and track progress for.
const isPlayableVideo = (node) =>
  config.videoTypes.includes(node.ext) && Boolean(node.id);
// Lists every playable video depth-first, with each folder's contents in natural
// name order. This is the same as ordering the videos by tree path.
const listVideosInOrder = (nodes) =>
  [...nodes]
    .sort((a, b) => naturalOrder.compare(a.name, b.name))
    .flatMap((node) => {
      if (node.children) return listVideosInOrder(node.children);
      return isPlayableVideo(node) ? [node] : [];
    });

// Returns every playable video at or under the given tree path, in playback order.
const getDescendantVideos = (treePath) => {
  const node = findNode(treePath);
  return node ? listVideosInOrder([node]) : [];
};

// Returns their media IDs. (for identifying watched folders)
const getDescendantVideoIds = (treePath) =>
  getDescendantVideos(treePath).map((video) => video.id);

// Returns the video that follows the given tree path, wrapping from the last video
// back to the first. Returns null if the path is not a playable video.
const getNextVideo = (treePath) => {
  const index = treePath ? orderedVideos.indexOf(findNode(treePath)) : -1;
  if (index === -1) return null;
  const next = orderedVideos[(index + 1) % orderedVideos.length];
  return { mediaId: next.id, name: next.name, treePath: next.treePath };
};

// --------------------------[get video duration]------------------------------

// // Get video duration (directly with ffprobe)
// const videoDurationCache = new Map();
// const getVideoDuration = (treePath) => {
//   const cachedDuration = videoDurationCache.get(treePath);
//   if (cachedDuration) return cachedDuration;
//   const output = execFileSync(
//     "ffprobe",
//     [
//       "-v",
//       "error",
//       "-show_entries",
//       "format=duration",
//       "-of",
//       "default=noprint_wrappers=1:nokey=1",
//       getFilePath(treePath),
//     ],
//     { encoding: "utf8" },
//   );
//   const duration = parseFloat(output);
//   console.log(treePath, " - duration: ", duration);
//   videoDurationCache.set(treePath, duration);
//   return duration;
// };

// Get video duration (from DB)
const videoDurationCache = new Map();
const getVideoDuration = (treePath) => {
  const cachedDuration = videoDurationCache.get(treePath);
  if (cachedDuration) return cachedDuration;
  const node = findNode(treePath);
  const stored = node?.id
    ? db
        .prepare("SELECT duration FROM media_info WHERE media_id = ?")
        .get(node.id)?.duration
    : null;
  const duration =
    stored ??
    parseFloat(
      execFileSync(
        "ffprobe",
        [
          "-v",
          "error",
          "-show_entries",
          "format=duration",
          "-of",
          "default=noprint_wrappers=1:nokey=1",
          getFilePath(treePath),
        ],
        { encoding: "utf8" },
      ),
    );
  console.log(treePath, " - duration: ", duration);
  videoDurationCache.set(treePath, duration);
  return duration;
};

// ------------------- subtitles ----------------- //

// Returns the vtt files sitting next to a video with a matching name: [{ label, treePath }].
const getSubtitles = (treePath) => {
  const parentPath = splitTreePath(treePath).slice(0, -1).join("/");
  const videoName = path.parse(treePath).name;

  return (findNode(parentPath)?.children ?? [])
    .filter(
      (node) => node.ext === "vtt" && node.name.startsWith(`${videoName}.`),
    )
    .map((node) => ({
      label:
        node.name.slice(videoName.length + 1, -".vtt".length) || "Subtitles",
      treePath: node.treePath,
      srclang:
        node.name
          .slice(videoName.length + 1, -4)
          .match(/^[a-z]{2,3}(?=\.|$)/i)?.[0] ?? "und",
    }));
};

export {
  initMedia,
  getDirContents,
  getFilePath,
  findNodeById,
  getNextVideo,
  getDescendantVideos,
  getDescendantVideoIds,
  getVideoDuration,
  isTitleFolder,
  getTitleFolder,
  buildMediaTree, // used externally for updating.
  getSubtitles,
};
