// Finds a folder's recurring intro and outro by comparing its episodes' audio.
import { extractFingerprint } from "./fingerprint.js";
import { prepareFingerprint, matchFingerprints } from "./segmentMatching.js";
const MIN_EPISODES = 3; // Fewer can't separate a real intro from coincidence.
const SHARED_PERCENT = 80; // Episodes that must contain a segment; the rest (one-offs) keep theirs.
const WINDOW_MAX_SECONDS = 600;
const WINDOW_RATIO = 0.25;
const AGREEMENT_TOLERANCE_SECONDS = 3; // Matches anchored this close are the same clip.
const OUTRO_END_TOLERANCE_SECONDS = 10; // Outros must run to (nearly) the end of the video.
const windowLength = (duration) =>
  Math.min(WINDOW_MAX_SECONDS, duration * WINDOW_RATIO);
// How each segment type is searched for and validated.
const SEGMENT_TYPES = {
  intro: {
    minSeconds: 5,
    window: (duration) => ({ start: 0, length: windowLength(duration) }),
    anchor: "start",
    isValid: () => true,
  },
  outro: {
    minSeconds: 10,
    window: (duration) => ({
      start: duration - windowLength(duration),
      length: windowLength(duration),
    }),
    anchor: "end",
    isValid: (episode, range) =>
      range.end >= episode.duration - OUTRO_END_TOLERANCE_SECONDS,
  },
};
const median = (values) => {
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
// Adds each segment type's fingerprinted search window: episode.windows[type] = { start, fingerprint }.
const fingerprintEpisode = async (episode) => {
  const windows = {};
  for (const [type, { window }] of Object.entries(SEGMENT_TYPES)) {
    const { start, length } = window(episode.duration);
    const points = await extractFingerprint(episode.path, start, length);
    windows[type] = { start, fingerprint: prepareFingerprint(points) };
  }
  return { ...episode, windows };
};
// Failed episodes are left out, so they (and their folder) are retried on the next run.
const fingerprintEpisodes = async (episodes) => {
  const fingerprinted = [];
  for (const episode of episodes) {
    try {
      fingerprinted.push(await fingerprintEpisode(episode));
    } catch (err) {
      console.error(
        `Failed to fingerprint (skipped): ${episode.path}`,
        err.message,
      );
    }
  }
  return fingerprinted;
};
// Per episode, the clip it shares with each other episode, in absolute seconds: ranges[i] = [{ start, end }].
const collectSharedRanges = (episodes, type) => {
  const { minSeconds } = SEGMENT_TYPES[type];
  const toAbsolute = (episode, { start, end }) => ({
    start: episode.windows[type].start + start,
    end: episode.windows[type].start + end,
  });
  const ranges = episodes.map(() => []);
  for (let i = 0; i < episodes.length; i++) {
    for (let j = i + 1; j < episodes.length; j++) {
      const match = matchFingerprints(
        episodes[i].windows[type].fingerprint,
        episodes[j].windows[type].fingerprint,
        minSeconds,
      );
      if (!match) continue;
      ranges[i].push(toAbsolute(episodes[i], match.a));
      ranges[j].push(toAbsolute(episodes[j], match.b));
    }
  }
  return ranges;
};
// The largest set of ranges anchored at (nearly) the same time: one clip matched across episodes.
const largestAgreeingGroup = (ranges, anchor) =>
  ranges
    .map((range) =>
      ranges.filter(
        (other) =>
          Math.abs(other[anchor] - range[anchor]) <=
          AGREEMENT_TOLERANCE_SECONDS,
      ),
    )
    .reduce(
      (largest, group) => (group.length > largest.length ? group : largest),
      [],
    );
// Media ID → { start, end } for episodes sharing the segment; empty if too few episodes share it.
const findSharedSegments = (episodes, type) => {
  if (episodes.length < MIN_EPISODES) return new Map();
  const { anchor, isValid } = SEGMENT_TYPES[type];
  const requiredEpisodes = Math.ceil((episodes.length * SHARED_PERCENT) / 100);
  const ranges = collectSharedRanges(episodes, type);
  const segments = new Map();
  episodes.forEach((episode, i) => {
    const validRanges = ranges[i].filter((range) => isValid(episode, range));
    const group = largestAgreeingGroup(validRanges, anchor);
    if (group.length < requiredEpisodes - 1) return; // Must match every other episode sharing it.
    segments.set(episode.id, {
      start: median(group.map((range) => range.start)),
      end: median(group.map((range) => range.end)),
    });
  });
  return segments.size >= requiredEpisodes ? segments : new Map();
};
const toSegmentRow = (episode, intro, outro) => ({
  mediaId: episode.id,
  introStart: intro?.start ?? null,
  introEnd: intro?.end ?? null,
  outroStart: outro?.start ?? null,
});
// Segment rows for a folder's episodes ([{ id, path, duration }]); nulls where nothing recurring was found.
const detectFolderSegments = async (episodes) => {
  if (episodes.length < MIN_EPISODES)
    return episodes.map((episode) => toSegmentRow(episode));
  const fingerprinted = await fingerprintEpisodes(episodes);
  const intros = findSharedSegments(fingerprinted, "intro");
  const outros = findSharedSegments(fingerprinted, "outro");
  return fingerprinted.map((episode) =>
    toSegmentRow(episode, intros.get(episode.id), outros.get(episode.id)),
  );
};
export { detectFolderSegments };
