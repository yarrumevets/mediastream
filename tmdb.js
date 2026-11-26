import secretConfig from "./secret.config.js";
const TMDB_API_URL = "https://api.themoviedb.org/3";
export const TMDB_TYPES = ["movie", "tv"];
// tv uses aggregate_credits: cast and crew across every season, not just the latest.
const CREDITS_KEY = { movie: "credits", tv: "aggregate_credits" };
const tmdbFetch = (endpoint, params) =>
  fetch(`${TMDB_API_URL}${endpoint}?${params}`, {
    headers: {
      Authorization: `Bearer ${secretConfig.tmdbToken}`,
    },
  });
// First page of results only.
export async function searchTmdb(type, title, year) {
  const params = new URLSearchParams({ query: title });
  if (year) {
    params.set(type === "movie" ? "year" : "first_air_date_year", year);
  }
  return tmdbFetch(`/search/${type}`, params);
}

// A title's full details, with its credits appended.
export async function getTmdbDetails(type, tmdbId) {
  const params = new URLSearchParams({
    append_to_response: `${CREDITS_KEY[type]},keywords`,
  });
  const response = await tmdbFetch(`/${type}/${tmdbId}`, params);
  if (!response.ok) {
    throw new Error(`TMDB details request failed: HTTP ${response.status}`);
  }
  return response.json();
}

// ----------------------[ TMDB responses → app shapes ]----------------------
// Movies and tv use different key names; this is the shared shape the app stores and displays.
export const toTitleSummary = (type, result) => ({
  type,
  tmdbId: result.id,
  title: result.title ?? result.name,
  originalTitle: result.original_title ?? result.original_name ?? null,
  originalLanguage: result.original_language ?? null,
  originCountry: result.origin_country?.join(", ") || null,
  releaseDate:
    (type === "movie" ? result.release_date : result.first_air_date) || null,
  overview: result.overview || null,
  posterPath: result.poster_path ?? null,
});
const toPerson = ({ id, name, profile_path }) => ({
  id,
  name,
  profilePath: profile_path ?? null,
});
const toCompany = ({ id, name, origin_country, logo_path }) => ({
  id,
  name,
  originCountry: origin_country || null,
  logoPath: logo_path ?? null,
});
// The credit role a crew job is saved under, or null if it isn't kept.
const crewRole = (department, job) => {
  if (job === "Director") return "director";
  if (department === "Writing") return "writer";
  if (department === "Production" && /Producer$/.test(job)) return "producer";
  return null;
};

// Movie credits hold one character / job per entry; tv aggregate credits hold several.
const charactersOf = (member) =>
  member.roles?.map((role) => role.character) ?? [member.character];
const jobsOf = (member) => member.jobs?.map((job) => job.job) ?? [member.job];
const toCastCredits = (cast) =>
  cast.flatMap((member) =>
    charactersOf(member).map((character) => ({
      personId: member.id,
      role: "cast",
      detail: character ?? "",
      creditOrder: member.order ?? null,
    })),
  );
const toCrewCredits = (crew) =>
  crew
    .flatMap((member) =>
      jobsOf(member).map((job) => ({
        personId: member.id,
        role: crewRole(member.department, job),
        detail: job ?? "",
        creditOrder: null,
      })),
    )
    .filter((credit) => credit.role);
const toCreatorCredits = (creators) =>
  creators.map(({ id }) => ({
    personId: id,
    role: "creator",
    detail: "",
    creditOrder: null,
  }));

// People, their credits, and production companies from a title's details.
export const toTitleCredits = (type, details) => {
  const { cast = [], crew = [] } = details[CREDITS_KEY[type]] ?? {};
  const creators = details.created_by ?? [];
  const everyone = [...cast, ...crew, ...creators];
  return {
    people: [
      ...new Map(
        everyone.map((person) => [person.id, toPerson(person)]),
      ).values(),
    ],
    credits: [
      ...toCastCredits(cast),
      ...toCrewCredits(crew),
      ...toCreatorCredits(creators),
    ],
    companies: (details.production_companies ?? []).map(toCompany),
  };
};

const toTag = ({ id, name }) => ({ id, name });
// Genres and keywords; movies list keywords under `keywords`, tv under `results`.
export const toTitleTags = (details) => ({
  genres: (details.genres ?? []).map(toTag),
  keywords: (details.keywords?.keywords ?? details.keywords?.results ?? []).map(
    toTag,
  ),
});

// Everything saved for a title, from its details.
export const toTitleRecord = (type, details) => ({
  summary: toTitleSummary(type, details),
  ...toTitleCredits(type, details),
  ...toTitleTags(details),
});
