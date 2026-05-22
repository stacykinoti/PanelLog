const SUBREDDITS = ['comicbooks', 'Marvel', 'DCcomics'];
const POSTS_PER_SUB = 6;

// In dev, requests go through the Vite proxy to avoid CORS issues.
// In production (Vercel), Reddit's public JSON API supports CORS directly.
const REDDIT_BASE = import.meta.env.DEV
  ? '/reddit-api'
  : 'https://www.reddit.com';

const fetchSubredditHot = async (subreddit, signal) => {
  const res = await fetch(
    `${REDDIT_BASE}/r/${subreddit}/hot.json?limit=${POSTS_PER_SUB}&raw_json=1`,
    { signal }
  );
  if (!res.ok) throw new Error(`r/${subreddit}: ${res.status}`);
  const json = await res.json();

  return (json?.data?.children || []).map(({ data: p }) => ({
    id: p.id,
    title: p.title,
    url: `https://www.reddit.com${p.permalink}`,
    score: p.score,
    numComments: p.num_comments,
    subreddit: p.subreddit,
    author: p.author,
    createdUtc: p.created_utc,
    thumbnail:
      p.thumbnail && !['self', 'nsfw', 'default', 'spoiler', ''].includes(p.thumbnail)
        ? p.thumbnail
        : null,
  }));
};

/**
 * Fetch hot posts from several comic subreddits and merge them
 * into a single list sorted by upvote score.
 * Gracefully skips any subreddit that fails (rate-limit, network, etc.).
 */
export const fetchRedditTrendingComics = async (signal) => {
  const results = await Promise.allSettled(
    SUBREDDITS.map((sub) => fetchSubredditHot(sub, signal))
  );

  const posts = [];
  results.forEach((r) => {
    if (r.status === 'fulfilled') posts.push(...r.value);
  });

  const seen = new Set();
  return posts
    .filter((p) => {
      if (seen.has(p.id)) return false;
      seen.add(p.id);
      return true;
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 12);
};

export const formatRedditAge = (utc) => {
  if (!utc) return '';
  const diff = Math.floor((Date.now() / 1000) - utc);
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
};

export const formatScore = (n) => {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
};
