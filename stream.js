import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getFilePath, getVideoDuration } from "./media.js";

const QUALITY_HEIGHTS = { "480p": 480, "720p": 720 };
const DEFAULT_QUALITY = "480p";

let activeTreePaths = null; // for cache cleanup

// Thrown by a transcode that was stopped because its video was switched away from.
class TranscodeCancelledError extends Error {}
const cancelTranscodes = (state) => {
  for (const ffmpeg of state.processes) ffmpeg.kill("SIGTERM");
};

// --------------------------------------------------

const SEGMENT_SECONDS = 6;
const cache = new Map();
// const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "mediastream-"));
const cacheDir = "/Volumes/Expansion1/mediastream-cache";
fs.mkdirSync(cacheDir, { recursive: true });

// --------------------------- removing cache (must come after fs.mkdirsync(...) ) ---------------

const CACHE_DIR_PREFIX = "video-";
// Deletes a cache directory. Logs failures instead of throwing, so cleanup can't crash the server.
const removeCacheDir = (dir) => {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
    return true;
  } catch (err) {
    console.error(`Failed to delete cache: ${dir}`, err.message);
    return false;
  }
};
// Caches from a previous run (e.g. after a crash) are never reused, so remove them on startup.
const removeOrphanedCaches = () => {
  const orphans = fs
    .readdirSync(cacheDir)
    .filter((name) => name.startsWith(CACHE_DIR_PREFIX));
  const removedCount = orphans.filter((name) =>
    removeCacheDir(path.join(cacheDir, name)),
  ).length;
  console.log(`Deleted ${removedCount} orphaned cache(s) from a previous run.`);
};
removeOrphanedCaches();

// ----------------- clean cache with checks ----------------- //

// A cache entry stays on disk while anything (a request or an FFmpeg job) holds a lease on it.
// Returns a function that releases the lease; safe to call more than once.
const acquireLease = (state) => {
  let released = false;
  state.leases++;
  return () => {
    if (released) return;
    released = true;
    state.leases--;
    removeIfUnused(state);
  };
};
// Deletes a retired entry's directory once nothing is using it.
const removeIfUnused = (state) => {
  if (!state.retired || state.leases > 0) return;
  if (removeCacheDir(state.dir)) {
    console.log(
      `Deleted cache: ${state.treePath} (${path.basename(state.dir)})`,
    );
  }
};
// Retires the cache of every video not in keepTreePaths.
// Entries still in use are deleted as soon as their last lease is released.
export const clearStreamCache = (keepTreePaths) => {
  const keep = new Set(keepTreePaths);
  activeTreePaths = keep;
  for (const [cacheKey, state] of cache) {
    if (keep.has(state.treePath)) continue;
    cache.delete(cacheKey);
    state.retired = true;
    cancelTranscodes(state);
    removeIfUnused(state);
  }
};

// --------------------------------------------

const transcodeSegment = (filePath, index, state) => {
  const { duration, dir, height, processes } = state;
  const target = path.join(dir, `${index}.ts`);
  if (fs.existsSync(target)) return Promise.resolve(target);

  const temporary = `${target}.part`;
  const start = index * SEGMENT_SECONDS;
  const length = Math.min(SEGMENT_SECONDS, duration - start);

  return new Promise((resolve, reject) => {
    const ffmpeg = spawn("ffmpeg", [
      "-hide_banner",
      "-loglevel",
      "error",
      "-ss",
      String(start),
      "-i",
      filePath,
      "-t",
      String(length),
      "-map",
      "0:v:0",
      "-map",
      "0:a:0?",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-profile:v",
      "main",
      "-pix_fmt",
      "yuv420p",
      "-vf",
      `scale=-2:${height}`,
      "-force_key_frames",
      "0",
      "-c:a",
      "aac",
      "-ac",
      "2",
      "-ar",
      "48000",
      "-f",
      "mpegts",
      "-y",
      temporary,
    ]);

    processes.add(ffmpeg);

    let error = "";

    ffmpeg.stderr.on("data", (data) => {
      error += data.toString();
    });

    let spawnError;

    ffmpeg.on("error", (err) => {
      spawnError = err;
    });

    ffmpeg.on("close", (code) => {
      processes.delete(ffmpeg);

      try {
        if (state.retired) throw new TranscodeCancelledError();

        if (spawnError || code !== 0) {
          throw spawnError || new Error(error || `FFmpeg exited: ${code}`);
        }

        fs.renameSync(temporary, target);
        resolve(target);
      } catch (err) {
        fs.rmSync(temporary, { force: true });
        reject(err);
      }
    });
  });
};

export const streamVideo = async (req, res) => {
  const treePath = req.query.path;
  const quality = req.query.quality ?? DEFAULT_QUALITY;
  if (
    typeof treePath !== "string" ||
    !Object.hasOwn(QUALITY_HEIGHTS, quality)
  ) {
    return res.sendStatus(400);
  }

  if (activeTreePaths && !activeTreePaths.has(treePath)) {
    return res.sendStatus(409);
  }

  const filePath = getFilePath(treePath);
  if (!filePath) return res.sendStatus(404);

  try {
    const cacheKey = `${quality}:${filePath}`; // Each quality has its own segments.
    if (!cache.has(cacheKey)) {
      const duration = getVideoDuration(treePath);
      const dir = fs.mkdtempSync(path.join(cacheDir, CACHE_DIR_PREFIX));
      cache.set(cacheKey, {
        treePath,
        duration,
        dir,
        height: QUALITY_HEIGHTS[quality],
        segments: new Map(),
        leases: 0, // safe cache cleanup
        retired: false, // safe cache cleanup
        processes: new Set(), // running FFmpeg processes, killed on retire
        transcodeTimes: [], // track time to transcode sequences. (Note: existing segments will have near-zero time, throwing off averages.)
      });
    }
    const state = cache.get(cacheKey);
    res.on("close", acquireLease(state)); // Held until the response is finished or aborted.
    const { duration, dir, segments } = state;
    const count = Math.ceil(duration / SEGMENT_SECONDS);

    if (req.query.segment === undefined) {
      const playlist = [
        "#EXTM3U",
        "#EXT-X-VERSION:3",
        `#EXT-X-TARGETDURATION:${SEGMENT_SECONDS}`,
        "#EXT-X-PLAYLIST-TYPE:VOD",
        "#EXT-X-MEDIA-SEQUENCE:0",
      ];

      for (let i = 0; i < count; i++) {
        const length = Math.min(
          SEGMENT_SECONDS,
          duration - i * SEGMENT_SECONDS,
        );

        // Each segment is independently transcoded.
        if (i > 0) playlist.push("#EXT-X-DISCONTINUITY");

        playlist.push(
          `#EXTINF:${length.toFixed(3)},`,
          `/stream?path=${encodeURIComponent(treePath)}&quality=${quality}&segment=${i}`,
        );
      }

      playlist.push("#EXT-X-ENDLIST");

      return res
        .type("application/vnd.apple.mpegurl")
        .send(playlist.join("\n"));
    }

    const index = Number(req.query.segment);

    if (!Number.isInteger(index) || index < 0 || index >= count) {
      return res.sendStatus(400);
    }

    if (!segments.has(index)) {
      const releaseJob = acquireLease(state);
      const start = performance.now();
      const job = transcodeSegment(filePath, index, state);

      segments.set(index, job);

      job
        .then(() => {
          if (state.retired) return;

          const ms = performance.now() - start;
          const times = state.transcodeTimes;

          times.push(ms);
          if (times.length > 10) times.shift();

          const avg = times.reduce((sum, t) => sum + t, 0) / times.length;

          console.log(
            `Transcode: ${ms.toFixed(0)}ms | Average (${times.length}): ${avg.toFixed(0)}ms`,
          );
        })
        .catch(() => segments.delete(index))
        .finally(releaseJob);
    }

    const target = await segments.get(index);
    return res.type("video/mp2t").sendFile(target);
  } catch (err) {
    if (err instanceof TranscodeCancelledError) {
      if (!res.headersSent) res.sendStatus(409);
      return;
    }
    console.error("Stream error:", err);
    if (!res.headersSent) res.sendStatus(500);
  }
};
