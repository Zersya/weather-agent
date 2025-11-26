import http from 'http';
import https from 'https';
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

interface TimelineClip {
  sectionIndex: number;
  videoUrl: string;
  startTimeSec: number;
  endTimeSec: number;
  clipTrimStartSec?: number;
  clipTrimEndSec?: number;
}

interface SubtitleEntry {
  index: number;
  startTimeSec: number;
  endTimeSec: number;
  text: string;
  sectionIndex: number;
}

interface RenderRequestBody {
  topic: string;
  overview: string;
  timeline: TimelineClip[];
  subtitles: SubtitleEntry[];
  options?: {
    resolution?: string;
    fps?: number;
    format?: string;
    audioTrackUrl?: string;
  };
}

interface RenderResponseBody {
  videoUrl: string;
  subtitleUrl: string;
  format: string;
  durationSec: number;
  sizeBytes?: number;
}

const PORT = Number(process.env.RENDER_PORT || 4000);

function downloadFile(url: string, dest: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);
    const client = url.startsWith('https') ? https : http;

    const request = client.get(url, (response) => {
      if (response.statusCode !== 200) {
        reject(new Error(`Failed to download ${url}: ${response.statusCode}`));
        return;
      }
      response.pipe(file);
      file.on('finish', () => file.close(() => resolve()));
    });

    request.on('error', (err) => {
      file.close(() => reject(err));
    });
  });
}

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const ff = spawn('ffmpeg', ['-y', ...args], { stdio: 'inherit' });
    ff.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}`));
    });
  });
}

function buildSrt(subtitles: SubtitleEntry[]): string {
  const toTimestamp = (sec: number) => {
    const ms = Math.round(sec * 1000);
    const h = Math.floor(ms / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    const s = Math.floor((ms % 60000) / 1000);
    const msR = ms % 1000;
    const pad = (n: number, w: number) => n.toString().padStart(w, '0');
    return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)},${pad(msR, 3)}`;
  };

  return subtitles
    .sort((a, b) => a.startTimeSec - b.startTimeSec)
    .map((s, idx) => {
      return [
        String(idx + 1),
        `${toTimestamp(s.startTimeSec)} --> ${toTimestamp(s.endTimeSec)}`,
        s.text,
        ''
      ].join('\n');
    })
    .join('\n');
}

async function handleRender(body: RenderRequestBody): Promise<RenderResponseBody> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'render-'));

  // 1) Download all unique video URLs
  const uniqueUrls = Array.from(new Set(body.timeline.map((t) => t.videoUrl)));
  const urlToFile: Record<string, string> = {};
  await Promise.all(
    uniqueUrls.map(async (url, idx) => {
      const dest = path.join(tmpDir, `clip-${idx}.mp4`);
      await downloadFile(url, dest);
      urlToFile[url] = dest;
    })
  );

  // 2) Create per-clip trimmed files using ffmpeg
  const ordered = [...body.timeline].sort((a, b) => a.startTimeSec - b.startTimeSec);
  const partFiles: string[] = [];
  for (let i = 0; i < ordered.length; i += 1) {
    const clip = ordered[i];
    const inputFile = urlToFile[clip.videoUrl];
    if (!inputFile || !fs.existsSync(inputFile)) {
      throw new Error(`Input file for clip not found: ${inputFile} (videoUrl: ${clip.videoUrl})`);
    }
    const outFile = path.join(tmpDir, `part-${i}.mp4`);
    const trimStart = clip.clipTrimStartSec ?? 0;
    const duration = (clip.clipTrimEndSec ?? clip.endTimeSec) - (clip.clipTrimStartSec ?? 0);
    const safeDuration = Math.max(duration, 0.1);
    const args = [
      '-ss', String(trimStart),
      '-t', String(safeDuration),
      '-i', inputFile,
      '-c:v', 'libx264',
      '-c:a', 'aac',
      outFile,
    ];
    await runFfmpeg(args);
    partFiles.push(outFile);
  }

  if (partFiles.length === 0) {
    throw new Error('No video parts were generated; check videoUrl values and download step.');
  }

  // 3) Build concat file
  const concatListPath = path.join(tmpDir, 'concat.txt');
  fs.writeFileSync(concatListPath, partFiles.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'));

  // 4) Build SRT
  const srtContent = buildSrt(body.subtitles);
  const srtPath = path.join(tmpDir, 'subtitles.srt');
  fs.writeFileSync(srtPath, srtContent, 'utf8');

  // 5) Run ffmpeg concat with burned-in subtitles
  const format = body.options?.format || 'mp4';
  const outputPath = path.join(tmpDir, `output.${format}`);
  const subtitlesFilterPath = srtPath.replace(/\\/g, '/');
  await runFfmpeg([
    '-f', 'concat',
    '-safe', '0',
    '-i', concatListPath,
    '-vf', `subtitles=${subtitlesFilterPath}`,
    '-c:v', 'libx264',
    '-c:a', 'aac',
    '-shortest',
    outputPath,
  ]);

  const stats = fs.statSync(outputPath);
  const totalDuration = Math.max(...body.timeline.map((t) => t.endTimeSec));

  // For simplicity in this demo service, we expose file paths as URLs;
  // in production you would upload to object storage and return public URLs.
  return {
    videoUrl: outputPath,
    subtitleUrl: srtPath,
    format,
    durationSec: totalDuration,
    sizeBytes: stats.size,
  };
}

const server = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/api/render-video') {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
    });
    req.on('end', async () => {
      try {
        const body = JSON.parse(data) as RenderRequestBody;
        const result = await handleRender(body);
        const json = JSON.stringify(result);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(json);
      } catch (err: any) {
        console.error('Render error', err);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err?.message || 'Render failed' }));
      }
    });
  } else {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  }
});

server.listen(PORT, () => {
  console.log(`Render service listening on port ${PORT}`);
});
