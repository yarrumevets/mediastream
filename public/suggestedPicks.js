// "Suggested Picks" on title folder pages: related local titles (via TMDB data), shown as cover pics.
(() => {
  // Display rows; groups in the same row sit side by side.
  const ROWS = [
    [
      { id: "company", heading: "Same Production Company" },
      { id: "director", heading: "Same Director" },
    ],
    [{ id: "cast", heading: "Shared Cast" }],
    [{ id: "sameGenres", heading: "Similar Genres & Keywords" }],
    [{ id: "diffGenres", heading: "Different Genres, Similar Keywords" }],
  ];
  const SHARED_LABELS = {
    directors: "Directors",
    companies: "Companies",
    cast: "Cast",
    genres: "Genres",
    keywords: "Keywords",
  };
  const MAX_SHARED_NAMES = 5;

  const suggestionsSection = document.getElementById("suggestionsSection");
  const suggestionRows = document.getElementById("suggestionRows");
  let current = null; // { path, buildItem }
  const formatNames = (names) => {
    const shown = names.slice(0, MAX_SHARED_NAMES).join(", ");
    const extra = names.length - MAX_SHARED_NAMES;
    return extra > 0 ? `${shown} +${extra} more` : shown;
  };
  // Small lines listing what the pick shares with the current title.
  const createSharedDetails = (shared = {}) => {
    const details = document.createElement("div");
    details.classList.add("sharedDetails");
    for (const [key, names] of Object.entries(shared)) {
      if (!names.length) continue;
      const line = document.createElement("small");
      line.textContent = `${SHARED_LABELS[key]}: ${formatNames(names)}`;
      details.append(line);
    }
    return details;
  };
  // The folder item, with its shared details just below the title.
  const createPickItem = (entry, buildItem) => {
    const item = buildItem(entry);
    item?.querySelector("a")?.after(createSharedDetails(entry.shared));
    return item;
  };
  const createGroup = ({ heading }, entries, buildItem) => {
    const group = document.createElement("div");
    const title = document.createElement("h3");
    title.textContent = heading;
    const list = document.createElement("ul");
    list.classList.add("coverList");
    for (const entry of entries) {
      const item = createPickItem(entry, buildItem);
      if (item) list.append(item);
    }
    group.append(title, list);
    return group;
  };
  const createRow = (groups, picks, buildItem) => {
    const row = document.createElement("div");
    row.classList.add("suggestionRow");
    for (const group of groups) {
      if (picks[group.id]?.length)
        row.append(createGroup(group, picks[group.id], buildItem));
    }
    return row;
  };
  const render = (picks, buildItem) => {
    const rows = ROWS.map((groups) =>
      createRow(groups, picks, buildItem),
    ).filter((row) => row.childElementCount);
    suggestionRows.replaceChildren(...rows);
    suggestionsSection.hidden = !rows.length;
  };
  // buildItem(entry) returns the list item for a folder entry (same as the folder listing).
  const show = async (path, buildItem) => {
    current = { path, buildItem };
    suggestionsSection.hidden = true;
    if (!path) return;
    try {
      const res = await fetch(`/suggestions?${new URLSearchParams({ path })}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { picks } = await res.json();
      if (current.path === path) render(picks, buildItem);
    } catch (err) {
      console.error("Suggested Picks Error: ", err);
    }
  };
  // A newly verified match makes this page's suggestions available.
  document.addEventListener("tmdb-verified", ({ detail }) => {
    if (current?.path === detail.treePath)
      show(current.path, current.buildItem);
  });
  window.SuggestedPicks = { show };
})();
