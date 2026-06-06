export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const q = String(req.query.q || '').trim();
  if (q.length < 2) {
    return res.status(200).json({ results: [] });
  }

  const apiKey = process.env.COMICVINE_API_KEY;
  if (!apiKey) {
    return res.status(200).json({ results: [], error: 'API key not configured' });
  }

  const url = new URL('https://comicvine.gamespot.com/api/search/');
  url.searchParams.set('api_key', apiKey);
  url.searchParams.set('format', 'json');
  url.searchParams.set('query', q);
  url.searchParams.set('resources', 'volume');
  url.searchParams.set('limit', '10');
  url.searchParams.set('field_list', 'id,name,image,publisher,start_year,count_of_issues');

  try {
    const response = await fetch(url.toString(), {
      headers: { 'User-Agent': 'PanelLog/1.0' },
    });

    if (!response.ok) {
      return res.status(200).json({ results: [] });
    }

    const data = await response.json();

    const results = (data.results || []).map((item) => ({
      id: String(item.id),
      title: item.name || '',
      coverUrl: item.image?.medium_url || item.image?.small_url || '',
      publisher: item.publisher?.name || '',
      year: item.start_year || '',
      issueCount: Number(item.count_of_issues) || 0,
    }));

    return res.status(200).json({ results });
  } catch {
    return res.status(200).json({ results: [] });
  }
}
