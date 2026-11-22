// Audio fingerprints via ffmpeg's chromaprint muxer (ffmpeg must be built with --enable-chromaprint).
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
// True if the installed ffmpeg can produce chromaprint fingerprints.
const hasChromaprint = async () => {
  try {
    const { stdout } = await run("ffmpeg", ["-hide_banner", "-muxers"]);
    return /\bchromaprint\b/.test(stdout);
  } catch {
    return false;
  }
};
// Raw chromaprint points for `length` seconds of audio starting at `start` seconds.
const extractFingerprint = async (filePath, start, length) => {
  const { stdout } = await run(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-ss",
      String(start),
      "-t",
      String(length),
      "-i",
      filePath,
      "-vn",
      "-sn",
      "-dn",
      "-ac",
      "1",
      "-f",
      "chromaprint",
      "-fp_format",
      "raw",
      "-",
    ],
    { encoding: "buffer", maxBuffer: MAX_OUTPUT_BYTES },
  );
  return Uint32Array.from({ length: Math.floor(stdout.length / 4) }, (_, i) =>
    stdout.readUInt32LE(i * 4),
  );
};
export { hasChromaprint, extractFingerprint };
