// 2D landmarks for the skeleton drawn over the athlete's own video. Nothing is stored or sent anywhere.
// MediaPipe's 33 image landmarks per frame, normalised 0–1, packed as integers (0–10000) to keep storage small.
export function pack2d(rawFrames) {
  const t = [], p = [];
  for (const r of rawFrames || []) {
    if (!r?.image) continue;
    t.push(+r.t.toFixed(4));
    p.push(r.image.flatMap((q, j) => [Math.round(q.x * 10000), Math.round(q.y * 10000), Math.round((r.vis?.[j] ?? 1) * 100)]));
  }
  return t.length ? { t, p } : null;
}
/** Landmarks nearest to video time `time` (seconds). Returns [{x,y,v}] or null. */
export function lm2dAt(lm, time) {
  if (!lm?.t?.length) return null;
  let lo = 0, hi = lm.t.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (lm.t[mid] <= time) lo = mid; else hi = mid; }
  const i = Math.abs(lm.t[hi] - time) < Math.abs(lm.t[lo] - time) ? hi : lo;
  if (Math.abs(lm.t[i] - time) > 0.25) return null;
  const a = lm.p[i], out = [];
  for (let k = 0; k < a.length; k += 3) out.push({ x: a[k] / 10000, y: a[k + 1] / 10000, v: a[k + 2] / 100 });
  return out;
}

// MediaPipe pose topology (indices into the 33 landmarks), grouped so each side can be coloured.
export const POSE_LINKS = {
  mid: [[11, 12], [23, 24], [11, 23], [12, 24]],
  L: [[11, 13], [13, 15], [23, 25], [25, 27], [27, 29], [29, 31], [27, 31]],
  R: [[12, 14], [14, 16], [24, 26], [26, 28], [28, 30], [30, 32], [28, 32]],
};
