// Re-fetch verified TMDB titles saved with older details (e.g. before genres/keywords). Run: node refreshTmdbTitles.js
import { listOutdatedTitles, refreshTmdbTitle } from "./tmdbMetadata.js";
const refreshOutdatedTitles = async () => {
  const titles = listOutdatedTitles();
  console.log(`${titles.length} TMDB titles to refresh...`);
  for (const { type, tmdbId, title } of titles) {
    try {
      await refreshTmdbTitle(type, tmdbId);
      console.log(`Refreshed: ${title}`);
    } catch (err) {
      console.error(`Failed to refresh (skipped): ${title}`, err.message);
    }
  }
  console.log("TMDB refresh complete.");
};
await refreshOutdatedTitles();
