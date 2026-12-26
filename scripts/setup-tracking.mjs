// One-off setup for video tracking.
// 1. Copies MediaPipe's WebAssembly runtime out of node_modules into public/ so it is served locally.
// 2. Downloads Google's official pose model into public/models/ (only from storage.googleapis.com).
// Run once: npm run setup:tracking (~9 MB)
import { cp, mkdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wasmSrc = join(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const wasmDst = join(root, 'public/mediapipe/wasm');
const modelsDir = join(root, 'public/models');

const MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task';

const exists = (p) => stat(p).then(() => true, () => false);

await mkdir(wasmDst, { recursive: true });
await cp(wasmSrc, wasmDst, { recursive: true });
console.log('✓ MediaPipe runtime copied to public/mediapipe/wasm');

await mkdir(modelsDir, { recursive: true });
const out = join(modelsDir, 'pose_landmarker_full.task');
if (await exists(out)) console.log('✓ pose model already present');
else {
  process.stdout.write('↓ downloading the pose model… ');
  const res = await fetch(MODEL);
  if (!res.ok) throw new Error(`Download failed (${res.status}) for ${MODEL}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await writeFile(out, buf);
  console.log(`${(buf.length / 1e6).toFixed(1)} MB`);
}
console.log('Tracking ready. Start Kinesis with: npm run dev');
