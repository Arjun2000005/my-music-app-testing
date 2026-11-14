/**
 * Genius Lyrics Provider
 *
 * Current app: src/main/backend/services/lyrics/lyrics.service.ts queryGeniusResult()
 *
 * Endpoint differences fixed:
 * - Search: https://genius.com/api/search/song?q={query}&per_page=5
 * - Lyrics page scraping from song URL
 */

import type { LyricsProvider, TrackQuery } from '../types';

export const GeniusProvider = {
  name: 'Genius',

  isEnabled(): boolean {
    return true;
  },

  async getLyrics(query: TrackQuery, signal?: AbortSignal): Promise<string | null> {
    const { title, artist } = query;
    if (!title || !artist) return null;

    const controller = new AbortController();
    if (signal) {
      signal.addEventListener('abort', () => controller.abort());
    }

    try {
      const searchQuery = `${artist} ${title}`.trim();
      if (!searchQuery) return null;

      const searchRes = await fetch(
        `https://genius.com/api/search/song?q=${encodeURIComponent(searchQuery)}&per_page=5`,
        {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          },
          signal,
        }
      );

      if (!searchRes.ok) return null;
      const data: any = await searchRes.json();
      const hits = data?.response?.sections?.[0]?.hits;
      if (!Array.isArray(hits) || hits.length === 0) return null;

      const songUrl = hits[0]?.result?.url;
      if (!songUrl) return null;

      const pageRes = await fetch(songUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
        signal,
      });

      if (!pageRes.ok) return null;
      const html = await pageRes.text();
      const cheerio = await import('cheerio');
      const $ = cheerio.load(html.split('<br/>').join('\n'));

      const lyricsDiv = $('div.lyrics');
      if (lyricsDiv.length > 0) {
        const text = lyricsDiv.text().trim();
        if (text) {
          return text;
        }
      }

      const containers = $('div[data-lyrics-container="true"]');
      if (containers.length > 0) {
        const sections: string[] = [];
        containers.each((_, el) => {
          $(el).find('[data-exclude-from-selection="true"]').remove();
          const t = $(el).text().trim();
          if (t) sections.push(t);
        });
        const combined = sections.join('\n\n').trim();
        if (combined) {
          return combined;
        }
      }
    } catch (e) {
      // Ignore
    }
    return null;
  },
};

export default GeniusProvider;