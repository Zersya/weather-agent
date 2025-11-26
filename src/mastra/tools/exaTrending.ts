import { createTool } from '@mastra/core/tools';
import { z } from 'zod';

const ExaDocSchema = z.object({
  id: z.string(),
  title: z.string().optional(),
  url: z.string().url(),
  snippet: z.string().optional(),
});

const ExaTrendingOutputSchema = z.object({
  topic: z.string(),
  docs: z.array(ExaDocSchema),
});

type ExaTrendingOutput = z.infer<typeof ExaTrendingOutputSchema>;

interface ExaSearchResponseDoc {
  id?: string;
  title?: string;
  url?: string;
  snippet?: string;
}

interface ExaSearchResponse {
  results?: ExaSearchResponseDoc[];
}

export const exaTrendingTool = createTool({
  id: 'exa-trending',
  description:
    'Search trending or representative documents about a topic using the EXA API to inform video outlines.',
  inputSchema: z.object({
    topic: z
      .string()
      .min(3)
      .describe('Core topic, e.g. "AI in education"'),
    maxResults: z
      .number()
      .int()
      .min(3)
      .max(20)
      .default(8)
      .describe('Number of trending documents to inspect'),
  }),
  outputSchema: ExaTrendingOutputSchema,
  execute: async ({ context }): Promise<ExaTrendingOutput> => {
    const { topic, maxResults } = context;

    const apiKey = process.env.EXA_API_KEY;
    if (!apiKey) {
      throw new Error('Missing EXA_API_KEY environment variable.');
    }

    const body = {
      query: topic,
      numResults: maxResults,
    };

    const response = await fetch('https://api.exa.ai/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`EXA API error: ${response.status} ${response.statusText} - ${text}`);
    }

    const data = (await response.json()) as ExaSearchResponse;

    const docs = (data.results ?? [])
      .filter((r): r is Required<Pick<ExaSearchResponseDoc, 'url'>> & ExaSearchResponseDoc => !!r.url)
      .map((r, index) => ({
        id: r.id ?? String(index),
        title: r.title,
        url: r.url!,
        snippet: r.snippet,
      }));

    return {
      topic,
      docs,
    };
  },
});
