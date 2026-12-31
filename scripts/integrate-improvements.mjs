import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = process.cwd();
const read = (path) => readFile(resolve(root, path), 'utf8');
const write = (path, value) => writeFile(resolve(root, path), value, 'utf8');

const trackingPath = 'src/tracking.js';
let tracking = await read(trackingPath);

const helperImport = "import { createTrackingAbortError, seekVideo, validateTrackingOptions, waitForVideoData } from './video-input.js';";
if (!tracking.includes(helperImport)) {
  const anchor = "import { TRACKING } from './tracking-config.js';";
  if (!tracking.includes(anchor)) throw new Error(`Could not find import anchor in ${trackingPath}; no files were changed.`);
  tracking = tracking.replace(anchor, `${anchor}\n${helperImport}`);
}

if (tracking.includes('function seek(video, t) {')) {
  const start = tracking.indexOf('function seek(video, t) {');
  const endMarker = '\n}\n\n/**\n * Track a video file.';
  const end = tracking.indexOf(endMarker, start);
  if (end < 0) throw new Error(`Could not identify the old seek helper in ${trackingPath}; no files were changed.`);
  tracking = tracking.slice(0, start) + tracking.slice(end + 3);
}

const replacement = `export async function trackVideo(file, options = {}) {
  const validated = validateTrackingOptions(file, options);
  const { fps, model, height, start, end, hfov } = validated;
  const { onProgress, signal } = options ?? {};
  if (signal?.aborted) throw createTrackingAbortError();

  const lm = await getLandmarker(model);
  if (signal?.aborted) throw createTrackingAbortError();

  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  let keepUrl = false;

  try {
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    const ready = waitForVideoData(video, { signal });
    video.src = url;
    await ready;

    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0 || !video.videoWidth || !video.videoHeight) {
      throw new Error('The selected file does not contain a readable video stream.');
    }
    if (start >= duration) {
      throw new RangeError('The selected start time is beyond the end of the video.');
    }
    const t1 = Math.min(end ?? duration, duration);
    if (t1 - start < 0.5) {
      throw new RangeError('The selected video section is shorter than half a second.');
    }

    const raw = [];
    const step = 1 / fps;
    const timestampOrigin = performance.now();
    for (let t = start; t <= t1 + 1e-6; t += step) {
      if (signal?.aborted) throw createTrackingAbortError();
      await seekVideo(video, Math.min(t, duration - 0.001), { signal });
      // Derive timestamps from elapsed video time to avoid cumulative rounding drift at 30/60/120 fps.
      const timestamp = Math.round(timestampOrigin + (t - start) * 1000);
      const result = lm.detectForVideo(video, timestamp);
      if (result.worldLandmarks?.[0] && result.landmarks?.[0]) {
        const vis = result.landmarks[0].map((point) => point.visibility ?? 1);
        raw.push({ t, world: result.worldLandmarks[0], image: result.landmarks[0], vis });
      } else {
        raw.push(null);
      }
      onProgress?.(
        (t - start) / (t1 - start || 1),
        raw[raw.length - 1] ? toJoints(raw[raw.length - 1].world) : null,
      );
    }

    if (signal?.aborted) throw createTrackingAbortError();
    const clip = postProcess(raw, {
      fps,
      height,
      hfov,
      vw: video.videoWidth,
      vh: video.videoHeight,
    });
    clip.raw = { frames: raw, vw: video.videoWidth, vh: video.videoHeight };
    clip.video = { url, start: clip.t0, duration, width: video.videoWidth, height: video.videoHeight };
    clip.name = (file.name || 'movement').replace(/\\.[^.]+$/, '');

    // The returned clip owns this object URL so the UI can replay the original video.
    keepUrl = true;
    return clip;
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    if (!keepUrl) URL.revokeObjectURL(url);
  }
}`;

const trackPattern = /export async function trackVideo\(file, \{[\s\S]*?\n\}\n\n(?=\/\*\*\n \* Clinical 2D)/;
if (trackPattern.test(tracking)) {
  tracking = tracking.replace(trackPattern, `${replacement}\n\n`);
} else if (!tracking.includes('export async function trackVideo(file, options = {})')) {
  throw new Error(`Could not identify trackVideo() in ${trackingPath}; no files were changed.`);
}

// Keep all writes until every required source transformation has succeeded.
const textPaths = ['README.md', 'index.html', 'lib/package.json', 'lib/README.md', 'src/main.js'];
const pending = new Map([[trackingPath, tracking]]);
for (const path of textPaths) {
  let content;
  try { content = await read(path); } catch { continue; }
  const next = content
    .replaceAll('https://blurrr1415-cmd.github.io/Kinesis-v1/', 'https://elitegradesocial.github.io/Kinesis-v2/')
    .replaceAll('https://github.com/blurrr1415-cmd/Kinesis-v1', 'https://github.com/elitegradesocial/Kinesis-v2')
    .replaceAll('Kinesis 1:', 'Kinesis:')
    .replaceAll('This is Kinesis 1, the free and open version. A larger version is developed separately.', 'This repository contains the open-source Kinesis application.');
  let finalContent = next;
  if (path === 'README.md') finalContent = finalContent.replaceAll('cd Kinesis-v1', 'cd Kinesis-v2');
  if (path === 'src/main.js') {
    finalContent = finalContent.replace(
      "if (!f.type.startsWith('video/')) { status(msg('That file isn’t a video. Choose an MP4, MOV or WebM file.', true)); return; }",
      "if (f.type && !f.type.startsWith('video/')) { status(msg('That file isn’t a video. Choose an MP4, MOV or WebM file.', true)); return; }\n  if (!Number.isFinite(f.size) || f.size <= 0) { status(msg('That file is empty. Choose a different video.', true)); return; }",
    );
  }
  pending.set(path, finalContent);
}

for (const [path, content] of pending) await write(path, content);
console.log('Kinesis V2 improvements integrated. Run: npm test && npm run build && npm run build:lib');
