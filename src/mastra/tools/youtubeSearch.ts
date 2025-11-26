import { createTool } from '@mastra/core/tools';
import { z } from 'zod';

const YoutubeSearchResultSchema = z.object({
  videoId: z.string(),
  title: z.string(),
  channelTitle: z.string().optional(),
  pageUrl: z.string().url(),
  thumbnailUrl: z.string().url().optional(),
});

const YoutubeSearchOutputSchema = z.object({
  query: z.string(),
  results: z.array(YoutubeSearchResultSchema),
});

type YoutubeSearchOutput = z.infer<typeof YoutubeSearchOutputSchema>;

interface YoutubeSearchItem {
  id?: { videoId?: string };
  snippet?: {
    title?: string;
    channelTitle?: string;
    thumbnails?: {
      default?: { url?: string };
      medium?: { url?: string };
      high?: { url?: string };
    };
  };
}

interface YoutubeSearchResponse {
  items?: YoutubeSearchItem[];
}

export const youtubeSearchTool = createTool({
  id: 'youtube-search',
  description:
    'Search YouTube videos (biased to Indonesian region) to find relevant clips for storyboard sections.',
  inputSchema: z.object({
    query: z.string().min(3),
    maxResults: z.number().int().min(1).max(10).default(5),
    regionCode: z.string().default('ID'),
    language: z.string().default('id'),
  }),
  outputSchema: YoutubeSearchOutputSchema,
  execute: async ({ context }): Promise<YoutubeSearchOutput> => {
    const apiKey = process.env.YOUTUBE_API_KEY;
    if (!apiKey) {
      throw new Error('Missing YOUTUBE_API_KEY environment variable.');
    }

    const { query, maxResults, regionCode, language } = context;
    const url = new URL('https://www.googleapis.com/youtube/v3/search');
    url.searchParams.set('part', 'snippet');
    url.searchParams.set('type', 'video');
    url.searchParams.set('q', query);
    url.searchParams.set('maxResults', String(maxResults));
    url.searchParams.set('regionCode', regionCode);
    url.searchParams.set('relevanceLanguage', language);
    url.searchParams.set('key', apiKey);

    const response = await fetch(url.toString());
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`YouTube API error: ${response.status} ${response.statusText} - ${text}`);
    }

    const data = (await response.json()) as YoutubeSearchResponse;

    const results = (data.items ?? [])
      .map((item) => {
        const videoId = item.id?.videoId;
        const snippet = item.snippet;
        if (!videoId || !snippet) return null;
        const thumb =
          snippet.thumbnails?.high?.url ||
          snippet.thumbnails?.medium?.url ||
          snippet.thumbnails?.default?.url;
        return {
          videoId,
          title: snippet.title ?? '',
          channelTitle: snippet.channelTitle,
          pageUrl: `https://www.youtube.com/watch?v=${videoId}`,
          thumbnailUrl: thumb,
        };
      })
      .filter((r): r is YoutubeSearchOutput['results'][number] => r !== null);

    return {
      query,
      results,
    };
  },
});
