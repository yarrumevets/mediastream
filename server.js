import express from "express";
import cookieParser from "cookie-parser";
import secretConfig from "./secret.config.js";

import {
  createUser,
  authenticateUser,
  requireAuth,
  AUTH_COOKIE_NAME,
  AUTH_COOKIE_OPTIONS,
} from "./auth.js";

import {
  initMedia,
  getDirContents,
  getFilePath,
  getNextVideo,
  getSubtitles,
  getTitleFolder,
} from "./media.js";

import { TMDB_TYPES, searchTmdb, toTitleSummary } from "./tmdb.js";
import { getVerifiedTitle, verifyTmdbTitle } from "./tmdbMetadata.js";
import { getSuggestedPicks } from "./suggestedPicks.js";

import {
  getCurrentVideo,
  getProgress,
  saveProgress,
  updatePlaybackControl,
  selectVideo,
  startPlaybackPersistence,
  getWatchedTreePaths,
  exitPlaybackList,
} from "./playback.js";

import {
  MOVE_OFFSETS,
  resolveList,
  markListed,
  addItem,
  moveItem,
  removeItem,
  getListEntries,
  getNextInList,
  clearListPosition,
  setCurrentVideo,
} from "./lists.js";

import { streamVideo, clearStreamCache } from "./stream.js";
import { markFavorites, getFavoriteFolders, setFavorite } from "./favorites.js";
import { markWatched } from "./watched.js";
import { getSegments } from "./segments.js";
import { normalizeSearchQuery, searchSubtitles } from "./subtitleSearch.js";
import { toLanguageTag } from "./language.js";
import { markPreviews, getPreviewClipPath } from "./previews.js";

await initMedia(); // @TODO - refactor - this is probably a useless function and should just be moved here so the server can dictate which init calls are made.
startPlaybackPersistence();

const app = express();
app.use(express.json());
app.use(cookieParser(secretConfig.cookieSecret));

// -------------------------------[ AUTH ]----------------------------------//

app.post("/signup", (req, res) => {
  const { username, password } = req.body;
  createUser(username, password);
  res.json({ ok: true });
});

app.post("/login", (req, res) => {
  const { username, password } = req.body;
  const user = authenticateUser(username, password);
  if (!user) return res.sendStatus(401);
  res.cookie(AUTH_COOKIE_NAME, String(user.id), AUTH_COOKIE_OPTIONS);
  res.json({ ok: true });
});

app.use(requireAuth); // everything after this line requires authentication...

app.post("/logout", (req, res) => {
  res.clearCookie(AUTH_COOKIE_NAME);
  res.json({ ok: true });
});

// video.html was merged into videostream.html; keep old links and bookmarks working.
app.get("/video.html", (req, res) => {
  res.redirect(req.originalUrl.replace("/video.html", "/videostream.html"));
});

// serve static files
app.use(express.static("public"));

// -------------------------------[ MEDIA ]----------------------------------//

app.get("/dirtree", (req, res) => {
  const contents = getDirContents(req.query.path);
  const files = markPreviews(
    markListed(
      req.userId,
      markWatched(req.userId, markFavorites(req.userId, contents.files)),
    ),
  );
  res.json({ ...contents, files });
});

app.get("/file", (req, res) => {
  const filePath = getFilePath(req.query.path);
  if (!filePath) return res.json({ msg: "File not found." });
  res.sendFile(filePath);
});

app.get("/stream", streamVideo);
app.get("/preview", (req, res) => {
  const { path } = req.query;
  const clipPath = typeof path === "string" ? getPreviewClipPath(path) : null;
  if (!clipPath) return res.sendStatus(404);
  res.sendFile(clipPath);
});

app.get("/next-video", (req, res) => {
  const { path, listId } = req.query;
  const list = listId ? resolveList(req.userId, listId) : null;
  // Outside a list, or at its end, fall back to library order.
  const video = (list && getNextInList(list, path)) ?? getNextVideo(path);
  res.json({ video });
});

app.get("/subtitles", (req, res) => {
  res.json({ subtitles: getSubtitles(req.query.path) });
});

app.get("/segments", (req, res) => {
  const { mediaId } = req.query;
  if (typeof mediaId !== "string") return res.status(400).json({ ok: false });
  res.json(getSegments(mediaId));
});
// -------------------------------[ PLAYBACK ]----------------------------------//

app.post("/select-video", (req, res) => {
  const { mediaId, path, name, listId, untracked } = req.body;
  const list = listId ? resolveList(req.userId, listId) : null;
  const validList = list && setCurrentVideo(list, mediaId, path);
  selectVideo(
    req.userId,
    mediaId,
    path,
    name,
    validList ? list.id : null,
    untracked !== true,
  );
  clearStreamCache(getWatchedTreePaths()); // After selectVideo, so the new video's cache is kept.
  res.json({ ok: true });
});

app.post("/exit-list", (req, res) => {
  const { mediaId, path, listId, endOfList } = req.body;
  const list = listId ? resolveList(req.userId, listId) : null;
  if (!list) return res.sendStatus(404);
  if (endOfList && getNextInList(list, path)) {
    return res.sendStatus(409);
  }
  if (!exitPlaybackList(req.userId, mediaId, list.id)) {
    return res.sendStatus(409);
  }
  if (endOfList) {
    clearListPosition(list, mediaId);
  }
  res.json({ ok: true });
});

app.get("/progress", (req, res) => {
  res.json(getProgress(req.userId, req.query.mediaId));
});

// 💗 Heartbeat
app.post("/progress", (req, res) => {
  const { mediaId, position, controlSeq } = req.body;
  res.json(saveProgress(req.userId, mediaId, position, controlSeq));
});

app.post("/control", (req, res) => {
  const { mediaId, clientId, paused, position } = req.body;
  const controlSeq = updatePlaybackControl(req.userId, mediaId, {
    clientId,
    paused,
    position,
  });
  const updateSuccess = controlSeq !== null;
  res.status(updateSuccess ? 200 : 409).json({ ok: updateSuccess, controlSeq });
});

app.listen(secretConfig.port, () => {
  console.log(`Server running on http://localhost:${secretConfig.port}`);
});

app.get("/current-video", (req, res) => {
  const currentVideo = getCurrentVideo(req.userId);
  res.json({ video: currentVideo });
});

// -------------------------------[ FAVORITES ]----------------------------------//

app.get("/favorites", (req, res) => {
  res.json({ folders: getFavoriteFolders(req.userId) });
});

app.put("/favorites", (req, res) => {
  const { path, favorite } = req.body;
  if (typeof path !== "string" || typeof favorite !== "boolean") {
    return res.status(400).json({ ok: false });
  }
  const saved = setFavorite(req.userId, path, favorite);
  res.status(saved ? 200 : 404).json({ ok: saved });
});

// --------------------------------[ TMDB ]-------------------------------//
app.get("/tmdb", async (req, res) => {
  const { type, title, year } = req.query;
  if (
    !TMDB_TYPES.includes(type) ||
    typeof title !== "string" ||
    !title.trim()
  ) {
    return res.status(400).json({ error: "Invalid type or title" });
  }
  try {
    const response = await searchTmdb(type, title, year);
    const data = await response.json();
    if (!response.ok) return res.status(response.status).json(data);
    res.json({
      results: (data.results ?? []).map((result) =>
        toTitleSummary(type, result),
      ),
    });
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: "TMDB request failed" });
  }
});
app.get("/tmdb/verified", (req, res) => {
  const { path } = req.query;
  if (typeof path !== "string")
    return res.status(400).json({ error: "Invalid path" });
  res.json({ title: getVerifiedTitle(path) });
});
app.put("/tmdb/verified", async (req, res) => {
  const { path, type, tmdbId } = req.body;
  if (
    typeof path !== "string" ||
    !getTitleFolder(path) ||
    !TMDB_TYPES.includes(type) ||
    !Number.isInteger(tmdbId) ||
    tmdbId <= 0
  ) {
    return res.status(400).json({ error: "Invalid path, type or TMDB id" });
  }
  try {
    res.json({ title: await verifyTmdbTitle(path, type, tmdbId) });
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: "TMDB verification failed" });
  }
});

// --------------------------------[ SUGGESTED PICKS ]-------------------------------//
app.get("/suggestions", (req, res) => {
  const { path } = req.query;
  if (typeof path !== "string")
    return res.status(400).json({ error: "Invalid path" });
  const isAvailable = (treePath) => Boolean(getTitleFolder(treePath));
  // Folder entries (with favorite / watched marks) plus what each pick shares with this title.
  const toEntries = (picks) => {
    const sharedByPath = new Map(
      picks.map((pick) => [pick.treePath, pick.shared]),
    );
    const folders = picks.map((pick) => getTitleFolder(pick.treePath));
    return markPreviews(
      markWatched(req.userId, markFavorites(req.userId, folders)),
    ).map((entry) => ({
      ...entry,
      shared: sharedByPath.get(entry.treePath),
    }));
  };
  const picksByCriterion = getSuggestedPicks(path, isAvailable);
  res.json({
    picks: Object.fromEntries(
      Object.entries(picksByCriterion).map(([id, picks]) => [
        id,
        toEntries(picks),
      ]),
    ),
  });
});

// --------------------------------[ LISTS ]-------------------------------//
app.param("listId", (req, res, next, listId) => {
  req.list = resolveList(req.userId, listId);
  if (!req.list) return res.sendStatus(404);
  next();
});

app.get("/lists/:listId", (req, res) => {
  const entries = getListEntries(req.list);
  res.json({
    id: req.list.id,
    name: req.list.name,
    items: markWatched(req.userId, markFavorites(req.userId, entries)),
  });
});

app.post("/lists/:listId/items", (req, res) => {
  const { path } = req.body;
  const ok = typeof path === "string" && addItem(req.list, path);
  res.status(ok ? 200 : 400).json({ ok });
});

app.patch("/lists/:listId/items/:itemId", (req, res) => {
  const { direction } = req.body;
  const ok =
    Object.hasOwn(MOVE_OFFSETS, direction) &&
    moveItem(req.list, Number(req.params.itemId), direction);
  res.status(ok ? 200 : 400).json({ ok });
});

app.delete("/lists/:listId/items/:itemId", (req, res) => {
  const ok = removeItem(req.list, Number(req.params.itemId));
  res.status(ok ? 200 : 404).json({ ok });
});

// --------------------------------[ SUBTITLE SEARCH ]-------------------------------//

app.get("/subtitle-search", (req, res) => {
  const query = normalizeSearchQuery(req.query.q);
  if (!query) return res.status(400).json({ error: "Invalid query" });
  const language = toLanguageTag(req.query.language);
  res.json({ results: searchSubtitles(query, language) });
});
