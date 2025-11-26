import { createTool } from '@mastra/core/tools';
import { z } from 'zod';

const PaxelsVideoSchema = z.object({
  id: z.number(),
  pageUrl: z.string().url(),
  videoUrl: z.string().url(),
  image: z.string().url().optional(),
  duration: z.number().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  user: z
    .object({
      id: z.number(),
      name: z.string(),
      url: z.string().url().optional(),
    })
    .optional(),
});

const PaxelsVideoSearchOutputSchema = z.object({
  query: z.string(),
  page: z.number(),
  perPage: z.number(),
  totalResults: z.number().optional(),
  videos: z.array(PaxelsVideoSchema),
});

type PaxelsVideoSearchOutput = z.infer<typeof PaxelsVideoSearchOutputSchema>;

interface PaxelsVideoFile {
  link: string;
  width?: number;
  height?: number;
  quality?: string;
  file_type?: string;
}

interface PaxelsVideoUser {
  id: number;
  name: string;
  url?: string;
}

interface PaxelsVideoItem {
  id: number;
  url: string;
  image?: string;
  duration?: number;
  width?: number;
  height?: number;
  user?: PaxelsVideoUser;
  video_files?: PaxelsVideoFile[];
}

interface PaxelsVideoSearchResponse {
  page?: number;
  per_page?: number;
  total_results?: number;
  videos?: PaxelsVideoItem[];
}

export const paxelsVideoSearchTool = createTool({
  id: 'paxels-video-search',
  description:
    'Search Pexels (Paxels) videos for B-roll matching a given topic or storyboard section.',
  inputSchema: z.object({
    query: z
      .string()
      .min(3)
      .describe('Video search query based on the storyboard section theme'),
    perPage: z
      .number()
      .int()
      .min(1)
      .max(20)
      .default(5),
    page: z.number().int().min(1).default(1),
  }),
  outputSchema: PaxelsVideoSearchOutputSchema,
  execute: async ({ context }): Promise<PaxelsVideoSearchOutput> => {
    const { query, perPage, page } = context;

    const apiKey = process.env.PAXELS_API_KEY;
    if (!apiKey) {
      throw new Error('Missing PAXELS_API_KEY environment variable.');
    }

    const url = new URL('https://api.pexels.com/videos/search');
    url.searchParams.set('query', query);
    url.searchParams.set('per_page', String(perPage));
    url.searchParams.set('page', String(page));

    const response = await fetch(url.toString(), {
      headers: {
        Authorization: apiKey,
      },
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Paxels API error: ${response.status} ${response.statusText} - ${text}`);
    }

    const data = (await response.json()) as PaxelsVideoSearchResponse;

    const videos = (data.videos ?? []).map((v) => {
      const files = v.video_files ?? [];
      const sorted = files
        .filter((f) => f.link && (f.file_type?.includes('mp4') ?? true))
        .sort((a, b) => (b.width ?? 0) - (a.width ?? 0));
      const best = sorted[0] ?? files[0];

      return {
        id: v.id,
        pageUrl: v.url,
        videoUrl: best?.link ?? v.url,
        image: v.image,
        duration: v.duration,
        width: best?.width ?? v.width,
        height: best?.height ?? v.height,
        user: v.user,
      };
    });

    return {
      query,
      page: data.page ?? page,
      perPage: data.per_page ?? perPage,
      totalResults: data.total_results,
      videos,
    };
  },
});
