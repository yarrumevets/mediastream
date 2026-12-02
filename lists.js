// Per-user video lists. Each item is a title folder; its videos play in natural order.
import db from "./db.js";
import secretConfig from "./secret.config.js";
import { getTitleFolder, getDescendantVideos } from "./media.js";

const DEFAULT_LIST_NAME = "Watch List";
export const MOVE_OFFSETS = { up: -1, down: 1 };
const LIST_COLUMNS = `id, name, current_media_id AS currentMediaId,
  last_watched_media_id AS lastWatchedMediaId`;
const selectList = db.prepare(
  `SELECT ${LIST_COLUMNS} FROM user_lists WHERE user_id = ? AND id = ?`,
);
const selectListByName = db.prepare(
  `SELECT ${LIST_COLUMNS} FROM user_lists WHERE user_id = ? AND name = ?`,
);
const insertList = db.prepare(
  "INSERT OR IGNORE INTO user_lists (user_id, name, created_at) VALUES (?, ?, ?)",
);
const updateCurrent = db.prepare(
  "UPDATE user_lists SET current_media_id = ? WHERE id = ?",
);
const selectItems = db.prepare(`
  SELECT id, tree_path AS treePath, position, added_at AS addedAt
  FROM user_list_items WHERE list_id = ? ORDER BY position, id
`);
const selectListedPaths = db
  .prepare("SELECT tree_path FROM user_list_items WHERE list_id = ?")
  .pluck();
const insertItem = db.prepare(`
  INSERT OR IGNORE INTO user_list_items (list_id, item_type, tree_path, position, added_at)
  VALUES (@listId, @itemType, @treePath,
    (SELECT COALESCE(MAX(position), 0) + 1 FROM user_list_items WHERE list_id = @listId),
    @addedAt)
`);
const updatePosition = db.prepare("UPDATE user_list_items SET position = ? WHERE id = ?");
const deleteItem = db.prepare("DELETE FROM user_list_items WHERE id = ?");

// ------------------------------[ Lists ]------------------------------
const getDefaultList = (userId) => {
  const existing = selectListByName.get(userId, DEFAULT_LIST_NAME);
  if (existing) return existing;
  insertList.run(userId, DEFAULT_LIST_NAME, new Date().toISOString());
  return selectListByName.get(userId, DEFAULT_LIST_NAME);
};
export const resolveList = (userId, listId) =>
  listId === "default"
    ? getDefaultList(userId)
    : (selectList.get(userId, Number(listId)) ?? null);

// ------------------------------[ Items ]------------------------------
const getItemType = (treePath) => {
  const section = treePath.split("/")[0];
  const match = Object.entries(secretConfig.listSections ?? { movie: ["movies"] })
    .find(([, sections]) => sections.includes(section));
  return match?.[0] ?? null;
};
const isListable = (treePath) =>
  Boolean(getItemType(treePath) && getTitleFolder(treePath));
const getItems = (list) =>
  selectItems.all(list.id).flatMap((item) => {
    const folder = getTitleFolder(item.treePath);
    return folder ? [{ ...item, folder, videos: getDescendantVideos(item.treePath) }] : [];
  });
export const markListed = (userId, entries) => {
  const listed = new Set(selectListedPaths.all(getDefaultList(userId).id));
  return entries.map((entry) =>
    isListable(entry.treePath) ? { ...entry, listed: listed.has(entry.treePath) } : entry,
  );
};
export const addItem = (list, treePath) => {
  if (!isListable(treePath)) return false;
  insertItem.run({ listId: list.id, itemType: getItemType(treePath), treePath,
    addedAt: new Date().toISOString() });
  return true;
};
export const moveItem = db.transaction((list, itemId, direction) => {
  const items = getItems(list);
  const index = items.findIndex((item) => item.id === itemId);
  const item = items[index];
  const neighbor = items[index + MOVE_OFFSETS[direction]];
  if (!item || !neighbor) return false;
  updatePosition.run(neighbor.position, item.id);
  updatePosition.run(item.position, neighbor.id);
  return true;
});

// ------------------------------[ Position ]------------------------------
const toSequence = (items) => items.flatMap((item) => item.videos);
const toPlayable = (video, list) => ({
  mediaId: video.id, name: video.name, treePath: video.treePath, listId: list.id,
});
const isCurrentVideo = (list) => (video) => video.id === list.currentMediaId;
export const setCurrentVideo = (list, mediaId, treePath) => {
  const isInList = toSequence(getItems(list))
    .some((video) => video.id === mediaId && video.treePath === treePath);
  if (!isInList) return false;
  updateCurrent.run(mediaId, list.id);
  return true;
};
export const clearListPosition = (list, mediaId) => {
  db.prepare(`UPDATE user_lists SET current_media_id = NULL
    WHERE id = ? AND current_media_id = ?`).run(list.id, mediaId);
};
export const removeItem = db.transaction((list, itemId) => {
  const items = getItems(list);
  const index = items.findIndex((item) => item.id === itemId);
  if (index === -1) return false;
  if (items[index].videos.some(isCurrentVideo(list))) {
    const next = items.slice(index + 1).flatMap((item) => item.videos)[0];
    updateCurrent.run(next?.id ?? null, list.id);
  }
  if (items[index].videos.some((video) => video.id === list.lastWatchedMediaId)) {
    db.prepare("UPDATE user_lists SET last_watched_media_id = NULL WHERE id = ?").run(list.id);
  }
  deleteItem.run(itemId);
  return true;
});
export const getListEntries = (list) =>
  getItems(list).map(({ id, folder, videos }) => {
    const currentVideo = videos.find(isCurrentVideo(list));
    const video = currentVideo ?? videos[0];
    return {
      ...folder, itemId: id, isCurrent: Boolean(currentVideo),
      isLastWatched: videos.some((video) => video.id === list.lastWatchedMediaId),
      play: video ? toPlayable(video, list) : null,
    };
  });
export const getNextInList = (list, treePath) => {
  const videos = toSequence(getItems(list));
  const index = videos.findIndex((video) => video.treePath === treePath);
  const next = index === -1 ? videos.find(isCurrentVideo(list)) : videos[index + 1];
  return next ? toPlayable(next, list) : null;
};
