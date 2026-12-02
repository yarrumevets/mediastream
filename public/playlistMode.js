(() => {
  const create = ({ banner, exitButton, initialListId, onExit }) => {
    let listId = initialListId;
    banner.hidden = !listId;
    const setListId = (nextListId) => {
      nextListId = nextListId || null;
      if (nextListId === listId) return;
      listId = nextListId;
      banner.hidden = !listId;
      const url = new URL(window.location.href);
      if (listId) url.searchParams.set("list", listId);
      else url.searchParams.delete("list");
      window.history.replaceState({}, "", url);
    };
    const exit = async (endOfList = false) => {
      if (!listId) return;
      await onExit(listId, endOfList);
      setListId(null);
    };
    exitButton.addEventListener("click", async () => {
      if (!confirm("Exit the Watch List?")) return;
      try {
        await exit();
      } catch (err) {
        console.error("Playlist Error: ", err);
      }
    });
    return { getListId: () => listId, sync: setListId, exit };
  };
  window.PlaylistMode = { create };
})();
