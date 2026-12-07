// Encoding settings shared by everything that transcodes for browser playback (HLS segments, preview clips).
export const QUALITY_HEIGHTS = { "480p": 480, "720p": 720 };

export const videoEncodeArgs = (height) => [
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
];

export const audioEncodeArgs = ["-c:a", "aac", "-ac", "2", "-ar", "48000"];
