// Kinesis: load a video, see the movement in 3D, read the joint angles, compare two clips.
import { Viewer, SIDE_COLOUR } from './viewer.js';
import { LineChart } from './chart.js';
import { METRICS, metricSeries } from './analysis.js';
import { INFO, MOMENTS } from './learn.js';
import { openClip, keep, listExamples, overlay, toCsv } from './clips.js';
import { trackVideo, trackingAvailable } from './tracking.js';
import { pack2d, lm2dAt, POSE_LINKS } from './media.js';
import { precheck, assessClip } from './quality.js';

const $ = (id) => document.getElementById(id);
const make = (tag, props = {}, ...kids) => { const el = Object.assign(document.createElement(tag), props); el.append(...kids); return el; };
const GHOST = '#b9aaf0';

const state = { A: null, B: null, pos: 0, playing: false, metric: 'kneeFlex', mine: [] };
let viewer;
try { viewer = new Viewer($('view3d')); } catch (e) {
  // no 3D graphics in this browser: say so, and keep the numbers, graph and video working
  console.warn(e);
  viewer = { show() {}, view() {}, setLook() {} };
  $('view3d').replaceChildren(make('p', { className: 'no3d', textContent: 'This browser can’t show 3D, so only the numbers and graph are available here. Try Chrome or Safari, or turn on hardware acceleration in your browser’s settings.' }));
  document.querySelector('.viewbar').hidden = true;
}
const chart = new LineChart($('chart'), { onScrub: (x) => { setPlaying(false); seek(x); } });
const video = $('video');

// ---------------------------------------------------------------- choosing clips
const examples = await listExamples();
function fillPickers() {
  const groups = [['Your videos', state.mine], ['Motion capture', examples.mocap], ['Example movements', examples.library]].filter(([, list]) => list.length);
  const options = () => groups.map(([label, list]) => { const g = make('optgroup', { label }); g.append(...list.map((c) => new Option(c.name, c.id))); return g; });
  $('clipA').replaceChildren(...options());
  $('clipB').replaceChildren(new Option('Nothing', ''), ...options());
  if (state.A) $('clipA').value = state.A.id;
  $('clipB').value = state.B?.id || '';
}
async function choose(slot, id) {
  try { state[slot] = id ? await openClip(id) : null; } catch (e) { say(e.message); fillPickers(); return; }
  if (slot === 'A') {
    const { A } = state;
    say(A.source === 'video' ? clipAdvice(A) : '');
    $('viewVideo').hidden = !A.video;
    if (A.video) { if (video.src !== A.video.url) video.src = A.video.url; } else video.removeAttribute('src');
    $('moments').replaceChildren();
    moments(A);
    viewer.show('A', A.frames[0], A.height);
    // your own videos open from the side they were filmed from, where one camera is most reliable
    viewer.view(A.source !== 'video' ? 'angle' : A.quality.frontal >= 0.5 ? 'front' : A.quality.frontal < 0.35 ? 'side' : 'angle', A.frames[0]);
    state.pos = 0;
    // some measurements are blank from some camera sides: start on one that this video has
    const has = (id) => metricSeries(id).some((k) => A.an.S[k].some(Number.isFinite));
    if (!has(state.metric)) state.metric = has('fppa') ? 'fppa' : 'trunkFlex';
  }
  fillPickers();
  draw();
}
$('clipA').onchange = (e) => choose('A', e.target.value);
$('clipB').onchange = (e) => choose('B', e.target.value);

function say(text) { $('note').textContent = text; $('note').hidden = !text; }
function clipAdvice(clip) {
  const c = assessClip(clip);
  const problem = c.checks.find((k) => k.status === 'fail') || c.checks.find((k) => k.status === 'warn');
  const angles = c.trust[0];
  return `${c.viewLabel} video. Joint angles: ${angles.detail}.${c.view === 'side' ? ' Sideways lean can’t be read from the side.' : ''}${problem ? ` ${problem.label}: ${problem.advice}` : ''}`;
}
/** Key moments above the timeline. Where two would overlap, the later one (the strike, not the plant foot) wins. */
function moments(A) {
  const room = 100 / Math.max(3, $('moments').parentElement.clientWidth / 115);
  const placed = [];
  for (const [id, frame] of Object.entries(A.an.events).sort((a, b) => b[1] - a[1])) {
    const at = frame / (A.an.n - 1), x = at * 100;
    if (!MOMENTS[id] || placed.some((p) => Math.abs(p - x) < room)) continue;
    placed.push(x);
    const b = make('button', { type: 'button', textContent: MOMENTS[id], onclick: () => { setPlaying(false); seek(at); } });
    b.style.left = `clamp(48px, ${x}%, calc(100% - 48px))`;
    $('moments').prepend(b);
  }
}

// ---------------------------------------------------------------- measurements
const fmt = (id, v) => (Number.isFinite(v) ? (METRICS[id].unit === '°' ? String(Math.round(v) || 0) : v.toFixed(METRICS[id].unit === 'm' ? 2 : 1)) : '–');
const cells = {};
for (const [id, m] of Object.entries(METRICS)) {
  const tr = make('tr', { onclick: () => pick(id) }, make('th', { scope: 'row' }, make('button', { type: 'button', textContent: m.label })));
  cells[id] = metricSeries(id).map(() => { const td = make('td'); if (!m.sided) td.colSpan = 2; tr.append(td); return td; });
  tr.dataset.id = id;
  $('rows').append(tr);
}
function pick(id) { state.metric = id; draw(); }

const frameOf = (clip) => Math.round(state.pos * (clip.an.n - 1));
function draw() {
  const { A, B, metric } = state;
  if (!A) return;
  const i = frameOf(A), JA = A.frames[i];
  viewer.show('A', JA, A.height);
  viewer.show('B', B ? overlay(B.frames[frameOf(B)], JA) : null, B?.height);

  for (const id in cells) cells[id].forEach((td, s) => {
    const key = metricSeries(id)[s], v = A.an.S[key][i];
    td.replaceChildren(fmt(id, v), ...(Number.isFinite(v) ? [make('small', { textContent: (METRICS[id].unit === '°' ? '' : ' ') + METRICS[id].unit })] : []));
    if (B) td.append(make('span', { className: 'b', textContent: fmt(id, B.an.S[key][frameOf(B)]) }));
  });
  for (const tr of $('rows').children) tr.setAttribute('aria-selected', tr.dataset.id === metric);

  const m = METRICS[metric], keys = metricSeries(metric);
  const colour = (s) => (m.sided ? [SIDE_COLOUR.L, SIDE_COLOUR.R][s] : SIDE_COLOUR.mid);
  $('graphTitle').replaceChildren(`${m.label} through the movement`, ...(B ? [make('span', { className: 'key', textContent: ' (dashed: comparison)' })] : []));
  $('explain').textContent = INFO[metric];
  chart.set({
    playhead: state.pos,
    series: [
      ...keys.map((k, s) => ({ values: A.an.S[k], color: colour(s), width: 2 })),
      ...(B ? keys.map((k, s) => ({ values: B.an.S[k], color: m.sided ? colour(s) : GHOST, dash: [4, 4], width: 1.4, noMarker: true })) : []),
    ],
  });
  $('time').value = Math.round(state.pos * 1000);
  $('clock').textContent = `${(state.pos * A.an.dur).toFixed(2)} / ${A.an.dur.toFixed(2)} s`;
  drawVideo();
}

// ---------------------------------------------------------------- the athlete's own video, with the tracked joints on top
const videoTime = () => state.A.video.start + state.pos * state.A.an.dur;
function drawVideo() {
  const { A } = state;
  if (!A?.video) return;
  if (!state.playing && Math.abs(video.currentTime - videoTime()) > 0.01) video.currentTime = videoTime();
  const c = $('overlay'), dpr = Math.min(2, devicePixelRatio), W = c.clientWidth, H = c.clientHeight;
  c.width = W * dpr; c.height = H * dpr;
  const g = c.getContext('2d');
  g.scale(dpr, dpr);
  const pts = lm2dAt(A.lm2d, videoTime());
  if (!pts) return;
  const k = Math.min(W / A.video.width, H / A.video.height), w = A.video.width * k, h = A.video.height * k;
  const at = (p) => [(W - w) / 2 + p.x * w, (H - h) / 2 + p.y * h];
  g.lineWidth = 3; g.lineCap = 'round';
  for (const side of ['mid', 'L', 'R']) {
    g.strokeStyle = SIDE_COLOUR[side];
    g.beginPath();
    for (const [a, b] of POSE_LINKS[side]) { g.moveTo(...at(pts[a])); g.lineTo(...at(pts[b])); }
    g.stroke();
  }
}
new ResizeObserver(() => { if (state.A) drawVideo(); }).observe($('viewVideo'));

// ---------------------------------------------------------------- playing
const ICON = { play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4l13 8-13 8z"/></svg>', pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>' };
let lastTick = 0;
function setPlaying(on) {
  state.playing = on;
  $('play').innerHTML = on ? ICON.pause : ICON.play;
  $('play').setAttribute('aria-label', on ? 'Pause' : 'Play');
  if (state.A?.video) {
    if (on) { video.currentTime = videoTime(); video.playbackRate = +$('speed').value; video.play().catch(() => {}); } else video.pause();
  }
  if (on) { lastTick = performance.now(); requestAnimationFrame(tick); }
}
function seek(x) { state.pos = Math.max(0, Math.min(1, x)); draw(); }
function tick(now) {
  if (!state.playing) return;
  const { A } = state;
  const next = state.pos + (((now - lastTick) / 1000) * +$('speed').value) / A.an.dur;
  lastTick = now;
  if (next > 1) { state.pos = 0; if (A.video) video.currentTime = A.video.start; } else state.pos = next;
  // keep the video in step with the 3D without constant seeking
  if (A.video && !video.seeking && Math.abs(video.currentTime - videoTime()) > 0.12) video.currentTime = videoTime();
  draw();
  requestAnimationFrame(tick);
}
$('play').onclick = () => setPlaying(!state.playing);
$('time').oninput = (e) => { setPlaying(false); seek(e.target.value / 1000); };
$('speed').onchange = () => { video.playbackRate = +$('speed').value; };
addEventListener('keydown', (e) => {
  if ($('dialog').open || e.target.closest?.('input, select, button')) return;
  if (e.key === ' ') { e.preventDefault(); setPlaying(!state.playing); }
  const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (step) { e.preventDefault(); setPlaying(false); seek(state.pos + step / (state.A.an.n - 1)); }
});
for (const b of document.querySelectorAll('[data-view]')) b.onclick = () => viewer.view(b.dataset.view, state.A.frames[frameOf(state.A)]);
for (const b of document.querySelectorAll('[data-look]')) b.onclick = () => {
  viewer.setLook(b.dataset.look);
  for (const o of document.querySelectorAll('[data-look]')) o.setAttribute('aria-pressed', o === b);
};
$('csv').onclick = () => {
  const url = URL.createObjectURL(new Blob([toCsv(state.A)], { type: 'text/csv' }));
  make('a', { href: url, download: `${state.A.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'movement'}.csv` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
};

// ---------------------------------------------------------------- loading a video
let file = null, abort = null, ready = false;
const status = (...kids) => $('status').replaceChildren(...kids);
const msg = (text, bad) => make('p', { className: 'msg' + (bad ? ' bad' : ''), textContent: text });

$('load').onclick = async () => {
  setPlaying(false);
  $('dialog').showModal();
  ready = await trackingAvailable();
  $('notReady').hidden = ready;
  $('go').disabled = !(ready && file);
};
function take(f) {
  if (!f) return;
  if (f.type && !f.type.startsWith('video/')) { status(msg('That file isn’t a video. Choose an MP4, MOV or WebM file.', true)); return; }
  if (!Number.isFinite(f.size) || f.size <= 0) { status(msg('That file is empty. Choose a different video.', true)); return; }
  file = f;
  $('dropText').textContent = f.name;
  const p = $('preview');
  if (p.src) URL.revokeObjectURL(p.src);
  p.src = URL.createObjectURL(f);
  p.hidden = false;
  p.onloadedmetadata = () => {
    $('start').value = 0;
    $('end').value = Math.min(p.duration, 8).toFixed(1);
    status(...precheck({ width: p.videoWidth, height: p.videoHeight, duration: p.duration }).filter((c) => c.status !== 'pass').map((c) => msg(`${c.label}. ${c.advice}`, c.status === 'fail')));
    $('go').disabled = !ready;
  };
  p.onerror = () => { status(msg('This browser can’t open that video. Try an MP4 (H.264) or WebM file.', true)); $('go').disabled = true; };
}
$('file').onchange = (e) => take(e.target.files[0]);
$('drop').ondragover = (e) => { e.preventDefault(); $('drop').classList.add('over'); };
$('drop').ondragleave = () => $('drop').classList.remove('over');
$('drop').ondrop = (e) => { e.preventDefault(); $('drop').classList.remove('over'); take(e.dataTransfer.files[0]); };
$('cancel').onclick = () => $('dialog').close();
$('dialog').onclose = () => abort?.abort();
$('form').onsubmit = async (e) => {
  e.preventDefault();
  const start = +$('start').value || 0, end = $('end').value === '' ? null : +$('end').value;
  if (end !== null && end - start < 0.5) { status(msg('Choose at least half a second of video.', true)); return; }
  $('go').disabled = true;
  $('preview').pause();
  const bar = make('progress', { max: 1, value: 0 }), text = msg('Getting ready…');
  status(bar, text);
  const run = abort = new AbortController();
  try {
    const clip = await trackVideo(file, { height: +$('height').value / 100, fps: $('fast').checked ? 60 : 30, start, end, signal: run.signal, onProgress: (f) => { bar.value = f; text.textContent = `Finding the joints: ${Math.round(f * 100)}%`; } });
    clip.lm2d = pack2d(clip.raw.frames);
    delete clip.raw;
    keep(clip);
    state.mine.unshift({ id: clip.id, name: clip.name });
    status();
    $('dialog').close();
    await choose('A', clip.id);
  } catch (err) {
    status(...(run.signal.aborted ? [] : [msg(err.message || String(err), true)]));
  } finally { $('go').disabled = !ready; abort = null; }
};

setPlaying(false);
await choose('A', 'mc:mc-kick-10_01');
if (!state.A) await choose('A', 'lib:fb-shot');
