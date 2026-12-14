import db from "./db.js";
import { getVideoDuration } from "./media.js";
import {
  loadWatchSession,
  recordPlayback,
  persistWatchSession,
} from "./watched.js";

// const DB_SAVE_INTERVAL_MS = 10_000;
const PERSIST_INTERVAL_MS = 20_000;
const WATCHING_NOW_MS = 60_000; // 1 minutes or less since last heartbeat = watching.

// One active playback state per user.
const activePlaybackState = new Map();

// ------------------ remove cache stuff -------------

// Tree paths of every video in an active playback state, across all users.
const getWatchedTreePaths = () =>
  [...activePlaybackState.values()].map((state) => state.treePath);

// --------------- Exclusion Stuff -------------------

// Exclusion thresholds for persisting progress.
// const minPlayTimeSeconds = 120;
const startExclusionSeconds = 180;
const endExclusionSeconds = 300;
const endExclusionPercent = 5;

const inExclusionZone = ({ position, duration }) => {
  if (position < startExclusionSeconds) return true;
  if (!duration) return false;
  const endZoneSeconds = Math.min(
    endExclusionSeconds,
    duration * (endExclusionPercent / 100),
  );
  return position > duration - endZoneSeconds;
};
//const hasPlayedEnough = (state) => state.playedMs >= minPlayTimeSeconds * 1000;
//const canPersist = (state) => hasPlayedEnough(state) && !inExclusionZone(state);

// ---------------- DB Helper Functions ----------------

// Retrieve a video's saved position.
const getPersistedProgress = (userId, mediaId) => {
  const row = db
    .prepare(
      "SELECT position FROM user_media_state WHERE user_id = ? AND media_id = ?",
    )
    .get(userId, mediaId);
  return row?.position ?? 0;
};

// Persist a video's position to SQLite.
const persistProgress = (userId, mediaId, position) => {
  db.prepare(
    `
    INSERT INTO user_media_state (user_id, media_id, position, last_watched_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id, media_id) DO UPDATE SET
      position = excluded.position,
      last_watched_at = excluded.last_watched_at
  `,
  ).run(userId, mediaId, Math.floor(position), new Date().toISOString());
};

// Persist a state's watch progress and position. Untracked playback is never persisted.
const persistPlaybackState = (userId, state) => {
  if (!state.tracked) return;
  persistWatchSession(state.watch);
  try {
    const positionToPersist = inExclusionZone(state) ? 0 : state.position;
    persistProgress(userId, state.mediaId, positionToPersist);
  } catch (err) {
    console.error("Failed to persist:", {
      userId,
      mediaId: state.mediaId,
      position: state.position,
      error: err.message,
    });
  }
};

// ---------------- State Helper Functions ----------------

// Create a playback state
const newPlaybackState = (
  mediaId,
  treePath,
  name,
  position,
  duration,
  tracked,
) => ({
  mediaId,
  treePath,
  name,
  position,
  paused: false,
  updatedAt: Date.now(),
  duration,
  tracked, // false: nothing about this playback is saved (position, watch progress, list history).
  controlSeq: 0,
  controlPosition: position, // Clients already on this video (tracking changed) follow to the start position.
  controlClientId: null,
});

// Explicitly select a video, creating its state if necessary.
const selectVideo = (
  userId,
  mediaId,
  treePath,
  name,
  listId = null,
  tracked = true,
) => {
  let state = activePlaybackState.get(userId);
  // Switching between tracked and untracked playback of the same video also starts a new state,
  // so the tracked position is saved before, and restored after, an untracked visit.
  const isSamePlayback =
    state?.mediaId === mediaId && state.tracked === tracked;
  if (!isSamePlayback) {
    // Force persisting the state we're switching from, as it only persists periodically.
    if (state) persistPlaybackState(userId, state);
    const position = getPersistedProgress(userId, mediaId);
    state = newPlaybackState(
      mediaId,
      treePath,
      name,
      position,
      getVideoDuration(treePath),
      tracked,
    );

    state.watch = loadWatchSession(userId, mediaId, state.duration);
    state.controlSeq = activePlaybackState.get(userId)?.controlSeq + 1 || 0;

    // get video duration. @TODO: persist the duration when found, and get from db if persisted (on scan job?)

    activePlaybackState.set(userId, state);
  }
  state.treePath = treePath;
  state.name = name;
  state.listId = listId;
  state.listWatchRecorded = false;
  return state;
};

// Retrieve existing state without modifying it.
const getPlaybackState = (userId, mediaId) => {
  const state = activePlaybackState.get(userId);
  return state?.mediaId === mediaId ? state : null;
};

// Return only the fields needed by the video player.
const toPlayerState = (state) => ({
  position: state.position,
  paused: state.paused,
  seq: state.controlSeq,
  controlPosition: state.controlPosition ?? null,
  controlClientId: state.controlClientId ?? null,
});

// ---------------- DB PERSISTANCE ----------------

// Get the current playback state or the saved position from SQLite.
const getProgress = (userId, mediaId) => {
  const state = activePlaybackState.get(userId);
  if (state?.mediaId === mediaId) {
    return toPlayerState(state);
  }
  return toPlayerState({
    position: getPersistedProgress(userId, mediaId),
    paused: false,
    controlSeq: 0,
  });
};

// ---------------- PERIODIC PERSISTENCE ----------------
// Persist every tracked user's current position, then drop the state of inactive users.
const persistActivePlaybackStates = () => {
  const now = Date.now();
  for (const [userId, state] of activePlaybackState) {
    persistPlaybackState(userId, state);
    if (now - state.updatedAt > WATCHING_NOW_MS) {
      activePlaybackState.delete(userId);
    }
  }
};
const startPlaybackPersistence = () =>
  setInterval(persistActivePlaybackStates, PERSIST_INTERVAL_MS);

// ----------------------- STATE ------------------
// 💗 Heartbeat: update in-memory position.
const saveProgress = (userId, mediaId, position, controlSeq) => {
  const state = activePlaybackState.get(userId);
  if (!state) return null; // No active state for this user to update.
  const now = Date.now();
  if (state.mediaId === mediaId && controlSeq === state.controlSeq) {
    // Track how much has played.
    if (state.tracked && !state.paused) {
      const delta = position - state.position;
      if (
        state.listId &&
        !state.listWatchRecorded &&
        delta > 0 &&
        delta <= ((now - state.updatedAt) / 1000) * 2 + 0.5
      ) {
        db.prepare(
          `
          UPDATE user_lists SET last_watched_media_id = ?
          WHERE id = ? AND user_id = ? AND current_media_id = ?
        `,
        ).run(mediaId, state.listId, userId, mediaId);
        state.listWatchRecorded = true;
      }
      recordPlayback(
        state.watch,
        state.position,
        position,
        now - state.updatedAt,
      );
    }
    // Only update the same video's state, and only when the controlSeq is not stale.
    // Heartbeats must prove they've received the most recent control before they can update progress.
    state.position = position;
    state.updatedAt = now;
  }
  return {
    ...toPlayerState(state),
    mediaId: state.mediaId,
    treePath: state.treePath,
    name: state.name,
    listId: state.listId,
  };
};

// Updates in-memory state with control commands: play, pause, or seek command.
const updatePlaybackControl = (
  userId,
  mediaId,
  { clientId, paused, position },
) => {
  const state = getPlaybackState(userId, mediaId);
  if (!state) return null; // video might have switched and this update is stale now.
  Object.assign(state, {
    paused,
    position,
    controlPosition: position,
    controlClientId: clientId,
    controlSeq: state.controlSeq + 1,
    updatedAt: Date.now(),
  });
  return state.controlSeq; // Only the init function in video.html needs this returned.
};

// Leave playlist mode without changing the saved playlist position.
const exitPlaybackList = (userId, mediaId, listId) => {
  const state = getPlaybackState(userId, mediaId);
  if (!state || state.listId !== listId) return false;
  state.listId = null;
  return true;
};

// Returns the CURRENT video being watched.
const getCurrentVideo = (userId) => {
  const state = activePlaybackState.get(userId);
  // If no video in the in-mem state for this user at all.
  if (!state) return null;
  // If there has been no update (heartbeat) in a while.
  if (Date.now() - state.updatedAt > WATCHING_NOW_MS) return null;
  return {
    mediaId: state.mediaId,
    name: state.name,
    treePath: state.treePath,
  };
};

export {
  getProgress,
  saveProgress,
  updatePlaybackControl,
  getCurrentVideo,
  selectVideo,
  startPlaybackPersistence,
  getWatchedTreePaths,
  exitPlaybackList,
};
