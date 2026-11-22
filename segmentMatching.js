// Finds the longest stretch of audio two chromaprint fingerprints share, tolerating noise and quality differences.
const SECONDS_PER_POINT = 0.1238; // Chromaprint's default algorithm: 11025 Hz, 4096-sample frames, 2/3 overlap.
const MAX_BIT_DIFFERENCE = 6; // Of 32 bits; aligned points within this still match.
const MAX_GAP_POINTS = Math.round(3.5 / SECONDS_PER_POINT); // Unmatched stretch (noise, dropouts) a clip may bridge.
const MAX_VALUE_OCCURRENCES = 10; // Values repeated more often (silence, hum) can't locate a clip.
const MIN_SHIFT_VOTES = 5;
const CANDIDATE_SHIFT_COUNT = 10;
const MIN_DISTINCT_RATIO = 0.3; // Shared "clips" below this are mostly silence or a drone.
// Number of set bits in a 32-bit integer.
const popcount = (n) => {
  n -= (n >>> 1) & 0x55555555;
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
  return Math.imul((n + (n >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
};
// A fingerprint's points plus a value → positions index, built once and reused for every comparison.
const prepareFingerprint = (points) => {
  const index = new Map();
  points.forEach((value, position) => {
    if (!index.has(value)) index.set(value, []);
    index.get(value).push(position);
  });
  return { points, index };
};
// A point value and every value one bit away from it, so noisy copies still line up.
const withNeighbors = (value) => [
  value,
  ...Array.from({ length: 32 }, (_, bit) => (value ^ (1 << bit)) >>> 0),
];
// Alignments (b position − a position) backed by the most near-identical points.
const findCandidateShifts = (a, b) => {
  const votes = new Map();
  a.points.forEach((value, i) => {
    for (const neighbor of withNeighbors(value)) {
      const positions = b.index.get(neighbor) ?? [];
      if (positions.length > MAX_VALUE_OCCURRENCES) continue;
      for (const j of positions) votes.set(j - i, (votes.get(j - i) ?? 0) + 1);
    }
  });
  return [...votes]
    .filter(([, count]) => count >= MIN_SHIFT_VOTES)
    .sort(([, x], [, y]) => y - x)
    .slice(0, CANDIDATE_SHIFT_COUNT)
    .map(([shift]) => shift);
};
// Longest run of matching points at one alignment, bridging short gaps: { startA, startB, length } or null.
const findLongestRun = (a, b, shift) => {
  const first = Math.max(0, -shift);
  const last = Math.min(a.length, b.length - shift);
  let best = null;
  let runStart = -1;
  let lastMatch = -Infinity;
  for (let i = first; i < last; i++) {
    if (popcount(a[i] ^ b[i + shift]) > MAX_BIT_DIFFERENCE) continue;
    if (i - lastMatch > MAX_GAP_POINTS) runStart = i;
    lastMatch = i;
    const length = i - runStart + 1;
    if (!best || length > best.length) {
      best = { startA: runStart, startB: runStart + shift, length };
    }
  }
  return best;
};
const isInformative = (points) =>
  new Set(points).size / points.length >= MIN_DISTINCT_RATIO;
const toSeconds = (start, length) => ({
  start: start * SECONDS_PER_POINT,
  end: (start + length) * SECONDS_PER_POINT,
});
// The longest clip (at least minSeconds) both fingerprints share, in seconds from each one's start: { a, b } or null.
const matchFingerprints = (a, b, minSeconds) => {
  const minLength = minSeconds / SECONDS_PER_POINT;
  const best = findCandidateShifts(a, b)
    .map((shift) => findLongestRun(a.points, b.points, shift))
    .filter(
      (run) =>
        run &&
        run.length >= minLength &&
        isInformative(a.points.subarray(run.startA, run.startA + run.length)),
    )
    .reduce(
      (longest, run) =>
        !longest || run.length > longest.length ? run : longest,
      null,
    );
  return (
    best && {
      a: toSeconds(best.startA, best.length),
      b: toSeconds(best.startB, best.length),
    }
  );
};
export { prepareFingerprint, matchFingerprints };
