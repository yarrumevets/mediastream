const elWatchList = document.getElementById("watchList");
const LIST_ID = new URLSearchParams(window.location.search).get("id") || "default";
const playlistVideoUrl = ({ treePath, name, mediaId, listId }) =>
  `/${PLAYER_PAGE}?${new URLSearchParams({ path: treePath, name, id: mediaId, list: listId })}`;
const createControlButton = (label, title, onClick, disabled = false) => {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.title = title;
  button.disabled = disabled;
  button.addEventListener("click", onClick);
  return button;
};
const createBadge = (text) => {
  const badge = document.createElement("small");
  badge.classList.add("listBadge");
  badge.textContent = text;
  return badge;
};
const updateList = async (endpoint, method, body) => {
  elWatchList.querySelectorAll(".listControls button").forEach((b) => (b.disabled = true));
  try {
    await listRequest(endpoint, method, body);
  } catch (err) {
    console.error("Failed to update list: ", err);
    alert("Could not update the list. Please try again.");
  }
  await renderList();
};
const createControls = (list, item, index) => {
  const endpoint = `/${list.id}/items/${item.itemId}`;
  const move = (direction) => updateList(endpoint, "PATCH", { direction });
  const remove = () => {
    if (confirm(`Remove "${item.name}" from the list?`)) updateList(endpoint, "DELETE");
  };
  const controls = document.createElement("div");
  controls.classList.add("listControls");
  controls.append(
    createControlButton("▲", "Move up", () => move("up"), index === 0),
    createControlButton("▼", "Move down", () => move("down"), index === list.items.length - 1),
    createControlButton("🗑", "Remove from list", remove),
  );
  return controls;
};
const createWatchListItem = (list, item, index) => {
  const elItem = document.createElement("li");
  elItem.classList.add("fileWrapper");
  elItem.classList.toggle("isCurrent", item.isCurrent);
  const link = createFolderLink(item);
  if (item.play) link.href = playlistVideoUrl(item.play);
  elItem.append(link);
  if (item.isCurrent) elItem.append(createBadge("▶ Current"));
  if (item.isLastWatched) elItem.append(createBadge("🕘 Last watched"));
  if (typeof item.favorite === "boolean") {
    elItem.append(createFavoriteButton(item.treePath, item.favorite));
  }
  elItem.append(createControls(list, item, index));
  return elItem;
};
const renderList = async () => {
  try {
    const list = await listRequest(`/${LIST_ID}`);
    elWatchList.replaceChildren(
      ...list.items.map((item, index) => createWatchListItem(list, item, index)),
    );
  } catch (err) {
    console.error("Failed to load list: ", err);
    elWatchList.textContent = "Error loading list.";
  }
};
window.addEventListener("pageshow", renderList);
