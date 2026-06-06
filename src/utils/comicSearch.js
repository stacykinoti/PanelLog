import { searchComics } from '../firebase/services';

/**
 * Search for comics via the ComicVine API proxy, with fallback to the
 * community-seeded Firestore index when the API is unavailable (e.g. local dev
 * without vercel dev, or before an API key is configured).
 */
export async function searchComicsApi(query) {
  if (!query || query.trim().length < 2) return [];

  try {
    const res = await fetch(`/api/comics-search?q=${encodeURIComponent(query.trim())}`);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.results) && data.results.length > 0) {
        return data.results;
      }
    }
  } catch {
    // network error or local dev without vercel dev — fall through
  }

  // Fallback: community-seeded Firestore index
  try {
    return await searchComics(query);
  } catch {
    return [];
  }
}
