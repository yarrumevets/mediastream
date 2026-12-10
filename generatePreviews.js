// Generate a hover preview clip for every title folder (each movie / each show's first episode).
/*
    node update.js            (only videos already in the database get a clip)
    node generatePreviews.js
    Notes:
    - Existing clips are kept. Delete a clip file to regenerate it.
    - Shows with no suitable video are listed in no_good_preview.txt (rewritten on every run).

  Override mode: (redo all. if clip not found in new but existed before, original is kept instead of wiping it.)

    node generatePreviews.js --force
*/
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { initMedia, getVideoDuration } from "./media.js";
import {
  QUALITY_HEIGHTS,
  videoEncodeArgs,
  audioEncodeArgs,
} from "./transcodeProfile.js";
import {
  PREVIEW_CLIPS_DIR,
  listTitleFolders,
  isTvTitle,
  getPreviewSource,
  getClipPath,
} from "./previews.js";

const CLIP_SECONDS = 12;
const CLIP_HEIGHT = QUALITY_HEIGHTS["480p"];
const SCENE_THRESHOLD = 0.4; // 0 - 1: how different two frames must be to count as a scene change.
// The part of the video a clip must stay inside.
const RANGE_START_FRACTION = 0.2;
const RANGE_START_MAX_SECONDS = 15 * 60;
const RANGE_END_FRACTION = 0.6;

const FORCE = process.argv.includes("--force"); // override re-run all.
const NO_GOOD_PREVIEW_FILE = "no_good_preview.txt";

const reportNoGoodPreview = (folder) => {
  console.log(`  No suitable video for a preview: ${folder.path}`);
  fs.appendFileSync(NO_GOOD_PREVIEW_FILE, `${folder.path}\n`);
};

// Returns { earliest, latest }: where a clip may start and still end inside the allowed range.
// Null if the video is too short to hold a clip.
const getClipStartRange = (duration) => {
  const earliest = Math.min(
    duration * RANGE_START_FRACTION,
    RANGE_START_MAX_SECONDS,
  );
  const latest = duration * RANGE_END_FRACTION - CLIP_SECONDS;
  return latest >= earliest ? { earliest, latest } : null;
};

// Returns the time (seconds) of the first scene change inside the range, or null if there is none.
const findSceneChange = (filePath, { earliest, latest }) => {
  const { stderr, status, error } = spawnSync(
    "ffmpeg",
    [
      "-hide_banner",
      "-nostats",
      "-ss",
      String(earliest),
      "-t",
      String(latest - earliest),
      "-i",
      filePath,
      "-map",
      "0:v:0",
      "-vf",
      // settb: report pts in milliseconds (showinfo's own pts_time is rounded to 6 digits).
      `select='gt(scene,${SCENE_THRESHOLD})',settb=expr=1/1000,showinfo`,
      "-frames:v",
      "1", // Stop at the first scene change.
      "-f",
      "null",
      "-",
    ],
    { encoding: "utf8" },
  );
  if (error || status !== 0) {
    throw error || new Error(stderr || `FFmpeg exited: ${status}`);
  }
  const match = stderr?.match(/Parsed_showinfo.* pts:\s*(\d+)/);
  return match ? earliest + Number(match[1]) / 1000 : null;
};

const encodeClip = (filePath, start, clipPath) => {
  const temporary = `${clipPath}.part`;
  const { stderr, status, error } = spawnSync(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-ss",
      start.toFixed(3),
      "-i",
      filePath,
      "-t",
      String(CLIP_SECONDS),
      "-map",
      "0:v:0",
      "-map",
      "0:a:0?",
      ...videoEncodeArgs(CLIP_HEIGHT),
      ...audioEncodeArgs,
      "-movflags",
      "+faststart",
      "-f",
      "mp4",
      "-y",
      temporary,
    ],
    { encoding: "utf8" },
  );
  if (error || status !== 0) {
    fs.rmSync(temporary, { force: true });
    throw error || new Error(stderr || `FFmpeg exited: ${status}`);
  }
  fs.renameSync(temporary, clipPath);
};

// Returns what happened: "created", "existing" or "skipped".
const generatePreview = (folder) => {
  const video = getPreviewSource(folder.treePath);
  if (!video) {
    if (isTvTitle(folder.treePath)) reportNoGoodPreview(folder);
    else console.log("  Skipped: no playable video.");
    return "skipped";
  }
  const clipPath = getClipPath(video);
  if (!FORCE && fs.existsSync(clipPath)) return "existing";
  const startRange = getClipStartRange(getVideoDuration(video.treePath));
  if (!startRange) {
    console.log("  Skipped: video is too short.");
    return "skipped";
  }
  const sceneChange = findSceneChange(video.path, startRange);
  if (sceneChange === null) {
    console.log("  No scene change found: using the start of the range.");
  }
  encodeClip(video.path, sceneChange ?? startRange.earliest, clipPath);
  return "created";
};

const generatePreviews = async () => {
  if (!PREVIEW_CLIPS_DIR) {
    throw new Error("Set previewClipsDir in secret.config.js");
  }
  fs.mkdirSync(PREVIEW_CLIPS_DIR, { recursive: true });
  fs.writeFileSync(NO_GOOD_PREVIEW_FILE, "");
  await initMedia();
  const counts = { created: 0, existing: 0, skipped: 0, failed: 0 };
  for (const folder of listTitleFolders()) {
    console.log(`Preview: ${folder.treePath}`);
    try {
      counts[generatePreview(folder)]++;
    } catch (err) {
      counts.failed++;
      console.error("  Failed:", err.message);
    }
  }
  console.log("Previews complete:", counts);
};

await generatePreviews();
