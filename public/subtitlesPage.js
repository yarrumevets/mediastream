const elForm = document.getElementById("subtitleSearchForm");
const elQuery = document.getElementById("subtitleQuery");
const elSearchButton = document.getElementById("subtitleSearchButton");
const elStatus = document.getElementById("subtitleStatus");
const elResults = document.getElementById("subtitleResults");
const getSelectedLanguage = () => new FormData(elForm).get("language") ?? "";

const MIN_QUERY_CHARS = 3; // Non-whitespace characters needed to search.
const SEARCH_COOLDOWN_MS = 2000; // The button stays disabled at least this long after a search starts.

const pad2 = (n) => String(n).padStart(2, "0");

// h:mm:ss
const formatTimestamp = (totalSeconds) => {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = Math.floor(totalSeconds % 60);
  return `${hours}:${pad2(minutes)}:${pad2(seconds)}`;
};

// Opens at the matched line, in HLS from the start (no time to switch if native audio fails),
// and untracked: the saved position and watch history are left alone.
const watchUrl = ({ treePath, name, mediaId, seconds }) => {
  const params = new URLSearchParams({
    path: treePath,
    name,
    id: mediaId,
    autoplay: 1,
    t: seconds,
    player: "hls",
    untracked: 1,
  });
  return `/${PLAYER_PAGE}?${params}`;
};

const createTitleLink = ({ title, folderTreePath }) => {
  const elLink = document.createElement("a");
  elLink.href = `/?path=${encodeURIComponent(folderTreePath)}`;
  elLink.textContent = title;
  return elLink;
};

const createWatchLink = (result) => {
  const elLink = document.createElement("a");
  elLink.href = watchUrl(result);
  elLink.textContent = "watch";
  return elLink;
};

const createSnippet = ({ before, match, after }) => {
  const elMatch = document.createElement("strong");
  elMatch.textContent = match;
  const elSnippet = document.createElement("span");
  elSnippet.append('"...', before, elMatch, after, '..."');
  return elSnippet;
};

// 1) Title - "...before match after..." - h:mm:ss - watch
const createResultItem = (result, index) => {
  const elItem = document.createElement("li");
  elItem.append(
    `${index + 1}) `,
    createTitleLink(result),
    " - ",
    createSnippet(result),
    ` - ${formatTimestamp(result.seconds)} - `,
    createWatchLink(result),
  );
  return elItem;
};

const renderResults = (results) => {
  elResults.replaceChildren(...results.map(createResultItem));
  elStatus.textContent = results.length ? "" : "No results";
};

const searchSubtitles = async (query, language) => {
  const params = new URLSearchParams({ q: query, language });
  const res = await fetch(`/subtitle-search?${params}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()).results;
};

const isSearchable = (query) =>
  [...query.replace(/\s/g, "")].length >= MIN_QUERY_CHARS;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let isSearching = false; // From submit until the results are in and the cooldown has passed.

const renderSearchButton = () => {
  elSearchButton.disabled = isSearching || !isSearchable(elQuery.value);
};

const setSearching = (searching) => {
  isSearching = searching;
  renderSearchButton();
};

elForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const query = elQuery.value.trim();
  if (isSearching || !isSearchable(query)) return;
  setSearching(true);
  const cooldown = wait(SEARCH_COOLDOWN_MS);
  elStatus.textContent = "Searching...";
  try {
    renderResults(await searchSubtitles(query, getSelectedLanguage()));
  } catch (err) {
    console.error("Subtitle search failed: ", err);
    elResults.replaceChildren();
    elStatus.textContent = "Search failed. Please try again.";
  } finally {
    await cooldown;
    setSearching(false);
  }
});

elQuery.addEventListener("input", renderSearchButton);

// On load, and when the browser restores a query (reload, back / forward).
window.addEventListener("pageshow", renderSearchButton);
