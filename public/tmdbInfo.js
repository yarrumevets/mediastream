// TMDB section on title folder pages: search, verify a match (saved with its credits), or show the saved match.
(() => {
  const SECTION_TYPES = { movies: "movie", tv: "tv" };
  const SUMMARY_FIELDS = [
    ["Title", "title"],
    ["Original title", "originalTitle"],
    ["Origin country", "originCountry"],
    ["Original language", "originalLanguage"],
    ["Release date", "releaseDate"],
    ["Genres", "genres"],
    ["Directors", "directors"],
    ["Top cast", "cast"],
    ["Production companies", "companies"],
    ["Keywords", "keywords"],
    ["Overview", "overview"],
  ];
  const tmdbSection = document.getElementById("tmdbSection");
  const tmdbButton = document.getElementById("tmdbButton");
  const tmdbInfoView = document.getElementById("tmdbInfo");
  let selectedTitle = null; // { treePath, type, title, year? }
  // The TMDB query for a title folder in a TMDB-backed section, otherwise null.
  const parseTitleFolder = (path) => {
    const parts = path.split("/");
    const type = SECTION_TYPES[parts[0]];
    if (parts.length !== 2 || !type) return null;
    const match = parts[1].match(/^(.*?)\s*\((\d{4})\)$/);
    return match
      ? { treePath: path, type, title: match[1], year: match[2] }
      : { treePath: path, type, title: parts[1] };
  };
  // Guards against responses arriving after the user has navigated elsewhere.
  const isCurrent = (treePath) => selectedTitle?.treePath === treePath;

  const formatValue = (value) =>
    Array.isArray(value) ? value.join(", ") : value;
  const formatSummary = (summary) =>
    SUMMARY_FIELDS.map(([label, key]) => [label, formatValue(summary[key])])
      .filter(([, value]) => value)
      .map(([label, value]) => `${label}: ${value}`)
      .join("\n");

  const showVerified = (summary) => {
    tmdbButton.hidden = true;
    tmdbInfoView.textContent = `✔ Verified TMDB match\n\n${formatSummary(summary)}`;
  };
  const verifyResult = async (treePath, result) => {
    const confirmed = confirm(
      `Use "${result.title}" (${result.releaseDate ?? "no date"}) as the TMDB match for "${selectedTitle.title}"?\n\nThis cannot be undone.`,
    );

    if (!confirmed) return;
    const buttons = [...tmdbInfoView.querySelectorAll("button")];
    buttons.forEach((button) => (button.disabled = true));
    try {
      const res = await fetch("/tmdb/verified", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          path: treePath,
          type: result.type,
          tmdbId: result.tmdbId,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { title } = await res.json();
      if (isCurrent(treePath)) showVerified(title);
      document.dispatchEvent(
        new CustomEvent("tmdb-verified", { detail: { treePath } }),
      );
    } catch (err) {
      alert(`Verification failed: ${err.message}`);
      buttons.forEach((button) => (button.disabled = false));
    }
  };

  const createResultElement = (treePath, result) => {
    const wrapper = document.createElement("div");
    const details = document.createElement("div");
    details.textContent = formatSummary(result);
    const verifyButton = document.createElement("button");
    verifyButton.type = "button";
    verifyButton.textContent = "✔ Verify match";
    verifyButton.addEventListener("click", () =>
      verifyResult(treePath, result),
    );
    wrapper.append(details, verifyButton);
    return wrapper;
  };
  const showSearchResults = (treePath, results) => {
    if (!results.length) {
      tmdbInfoView.textContent = "No results";
      return;
    }
    tmdbInfoView.replaceChildren();
    results.forEach((result, i) => {
      if (i > 0) tmdbInfoView.append(document.createElement("br"));
      tmdbInfoView.append(createResultElement(treePath, result));
    });
  };
  const searchTmdb = async () => {
    if (!selectedTitle) return;
    const { treePath, type, title, year } = selectedTitle;
    try {
      const params = new URLSearchParams({ type, title });
      if (year) params.set("year", year);
      const res = await fetch(`/tmdb?${params}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { results } = await res.json();
      if (isCurrent(treePath)) showSearchResults(treePath, results);
    } catch (err) {
      if (isCurrent(treePath)) tmdbInfoView.textContent = err.message;
    }
  };
  tmdbButton.addEventListener("click", searchTmdb);
  // Sets up the section for a page: the saved match if verified, otherwise the Fetch button.
  const show = async (path) => {
    selectedTitle = parseTitleFolder(path);
    tmdbSection.hidden = !selectedTitle;
    tmdbButton.hidden = true;
    tmdbInfoView.textContent = "...";
    if (!selectedTitle) return;
    const { treePath } = selectedTitle;
    try {
      const res = await fetch(
        `/tmdb/verified?${new URLSearchParams({ path: treePath })}`,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { title } = await res.json();
      if (!isCurrent(treePath)) return;
      if (title) showVerified(title);
      else tmdbButton.hidden = false;
    } catch (err) {
      console.error("TMDB Verified Lookup Error: ", err);
      if (isCurrent(treePath)) tmdbButton.hidden = false;
    }
  };
  window.TmdbInfo = { show };
})();
