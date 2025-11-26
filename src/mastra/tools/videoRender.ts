import { createTool } from '@mastra/core/tools';
import { z } from 'zod';

const RenderOptionsSchema = z.object({
  resolution: z.string().default('1920x1080'),
  fps: z.number().int().min(15).max(60).default(30),
  format: z.enum(['mp4', 'mov', 'mkv']).default('mp4'),
  audioTrackUrl: z.string().url().optional(),
});

const RenderTimelineClipSchema = z.object({
  sectionIndex: z.number().int().min(1),
  videoUrl: z.string().url(),
  startTimeSec: z.number().min(0),
  endTimeSec: z.number().min(0),
  clipTrimStartSec: z.number().min(0).optional(),
  clipTrimEndSec: z.number().min(0).optional(),
});

const RenderSubtitleEntrySchema = z.object({
  index: z.number().int().min(1),
  startTimeSec: z.number().min(0),
  endTimeSec: z.number().min(0),
  text: z.string().min(1),
  sectionIndex: z.number().int().min(1),
});

export const VideoRenderInputSchema = z.object({
  topic: z.string(),
  overview: z.string(),
  timeline: z.array(RenderTimelineClipSchema).min(1),
  subtitles: z.array(RenderSubtitleEntrySchema).min(1),
  options: RenderOptionsSchema.optional(),
});

export const VideoRenderOutputSchema = z.object({
  videoUrl: z.string().url(),
  subtitleUrl: z.string().url(),
  format: z.string(),
  durationSec: z.number().min(0),
  sizeBytes: z.number().int().min(0).optional(),
});

export type VideoRenderInput = z.infer<typeof VideoRenderInputSchema>;
export type VideoRenderOutput = z.infer<typeof VideoRenderOutputSchema>;

interface RenderApiResponse {
  videoUrl: string;
  subtitleUrl: string;
  format: string;
  durationSec: number;
  sizeBytes?: number;
}

export const videoRenderTool = createTool({
  id: 'video-render',
  description:
    'Render a merged video with subtitles from a storyboard timeline and subtitle spec, returning URLs ready for upload.',
  inputSchema: VideoRenderInputSchema,
  outputSchema: VideoRenderOutputSchema,
  execute: async ({ context }): Promise<VideoRenderOutput> => {
    const endpoint = process.env.RENDER_API_ENDPOINT;
    const apiKey = process.env.RENDER_API_KEY;

    if (!endpoint) {
      throw new Error('Missing RENDER_API_ENDPOINT environment variable.');
    }

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify(context),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Video render API error: ${response.status} ${response.statusText} - ${text}`);
    }

    const data = (await response.json()) as RenderApiResponse;

    return VideoRenderOutputSchema.parse(data);
  },
});
