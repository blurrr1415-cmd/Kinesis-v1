// Checks a video and says how far its measurements can be trusted.
// Accuracy figures come from simulated filming of known movements (npm run accuracy). Real footage can be worse.

export const ACCURACY = {
  side: { angles: 5.9, valgus: null, contacts: 74, speed: 34 },
  front: { angles: 11.0, valgus: 1.6, contacts: 84, speed: 12 }, // filmed from behind is similar
  oblique: { angles: 10.6, valgus: 2.0, contacts: 77, speed: 34 },
};

/** Before tracking: what the file itself tells us. */
export function precheck({ width, height, duration }) {
  const out = [];
  const short = Math.min(width, height);
  out.push(short >= 720 ? { status: 'pass', label: `Resolution ${width}×${height}` } : short >= 480 ? { status: 'warn', label: `Resolution ${width}×${height}`, advice: 'Usable, but 720p or higher tracks small details (feet, hands) better.' } : { status: 'fail', label: `Resolution ${width}×${height}`, advice: 'Too low for reliable tracking. Record at 720p or higher.' });
  out.push(duration <= 30 ? { status: 'pass', label: `Length ${duration.toFixed(1)} s` } : { status: 'warn', label: `Length ${duration.toFixed(1)} s`, advice: 'Long clip: set Start/End to just the movement (2–8 s) for faster, cleaner results.' });
  if (width < height) out.push({ status: 'warn', label: 'Portrait video', advice: 'Landscape gives the athlete room to move side to side. Portrait is fine for jumps, squats and landings filmed front-on.' });
  return out;
}

/** After tracking. q = clip.quality from the tracker. */
export function assessClip(clip) {
  const q = clip.quality || {};
  const checks = [];
  const add = (status, label, advice) => checks.push({ status, label, advice });
  const fps = q.fps || clip.fps;
  if (fps < 20) add('fail', `${fps} frames per second`, 'Too few frames to follow the movement.');
  if (q.vh) {
    const short = Math.min(q.vw, q.vh);
    if (short >= 720) add('pass', `Resolution ${q.vw}×${q.vh}`);
    else add(short >= 480 ? 'warn' : 'fail', `Resolution ${q.vw}×${q.vh}`, 'Record at 720p or higher.');
  }
  if (q.bodyFrac !== undefined) {
    const pct = Math.round(q.bodyFrac * 100);
    if (q.bodyFrac >= 0.4) add('pass', `Athlete fills ${pct}% of the frame height`);
    else if (q.bodyFrac >= 0.25) add('warn', `Athlete fills only ${pct}% of the frame height`, 'Move the camera closer or zoom in so the athlete is at least half the frame height.');
    else add('fail', `Athlete fills only ${pct}% of the frame height`, 'The athlete is too small for reliable joint tracking. Aim for half the frame height.');
  }
  if (q.edgeFrac !== undefined) {
    const pct = Math.round(q.edgeFrac * 100);
    if (q.edgeFrac < 0.05) add('pass', 'Whole body stays in frame');
    else add(q.edgeFrac < 0.2 ? 'warn' : 'fail', `Body touches the frame edge in ${pct}% of frames`, 'Feet or head are cut off at times. Step back so the whole movement stays in shot, including the take-off and landing.');
  }
  if (q.visibility !== undefined) {
    const pct = Math.round(q.visibility * 100);
    if (q.visibility >= 0.8) add('pass', `Tracking confidence ${pct}%`);
    else add(q.visibility >= 0.6 ? 'warn' : 'fail', `Tracking confidence ${pct}%`, 'Joints were hard to see: improve lighting, avoid baggy clothing and busy backgrounds, and keep other people out of shot.');
  }
  if (q.frames) {
    const gap = q.filled / q.frames;
    if (gap < 0.05) add('pass', 'Athlete found in every frame');
    else add(gap < 0.15 ? 'warn' : 'fail', `Athlete lost in ${Math.round(gap * 100)}% of frames (gaps filled)`, 'The athlete went out of view or was hidden. Keep a clear line of sight.');
  }
  if (q.swaps > 2) add('warn', `Left and right were swapped ${q.swaps} times (repaired)`, 'Common when the athlete faces away or limbs cross. A side-on or front-on view with contrasting shoes helps.');
  if (q.headingFixes && q.frames && q.headingFixes / q.frames > 0.3) add('warn', 'Body orientation was corrected in many frames', 'The camera angle made depth hard to read. Film exactly side-on or front-on.');
  if (q.camera && /panning/.test(q.camera)) add('warn', 'Camera moved to follow the athlete', 'Handled, but speed and distance read about 20–30% low. Use a tripod and let the athlete cross the frame.');
  else if (q.camera) add('pass', 'Camera held still');
  const dur = (clip.frames.length - 1) / clip.fps;
  if (dur < 0.8) add('warn', `Very short clip (${dur.toFixed(1)} s)`, 'Include a moment before and after the movement so events are detected cleanly.');

  // viewing angle → what can be trusted
  const frontal = q.frontal ?? clip.fppa2d?.frontal ?? 0;
  // same rule as the analysis: valgus only when at least half the frames face the camera
  const valgusOk = frontal >= 0.5;
  const view = frontal >= 0.75 ? 'front' : frontal >= 0.35 ? 'oblique' : 'side';
  const A = ACCURACY[view];
  const viewLabel = { side: 'Side-on', front: 'Front- or back-on', oblique: valgusOk ? 'Angled (oblique)' : 'Angled, mostly side-on' }[view];
  const trust = [
    { what: 'Knee, hip, ankle and trunk angles', ok: view !== 'front', detail: view === 'front' ? 'can read far too low from this angle, because joints bend towards the camera. Film from the side for knee and hip bend' : view === 'oblique' ? 'a rough guide from this angle. Film exactly from the side for the best result' : `about ±${Math.round(A.angles)}° in simulated tests, and real footage can be further out` },
    { what: 'Knees moving in or out', ok: valgusOk, detail: valgusOk ? `about ±${A.valgus || ACCURACY.oblique.valgus}° while the foot is on the ground` : 'not measurable from this angle: add a front-on clip' },
    { what: 'Foot contacts and key moments', ok: true, detail: `${A.contacts}% of frames agree with ground truth` },
    { what: 'Speed and distance', ok: !(q.camera && /panning/.test(q.camera)), detail: `about ±${A.speed}%${q.camera && /panning/.test(q.camera) ? ', reads low with a moving camera' : ''}` },
  ];
  const fails = checks.filter((c) => c.status === 'fail').length, warns = checks.filter((c) => c.status === 'warn').length;
  const verdict = fails ? 'Re-film recommended' : warns > 2 ? 'Usable with caveats' : warns ? 'Good, with notes' : 'Good clip';
  return { verdict, tone: fails ? 'bad' : warns > 2 ? 'warn' : 'ok', checks, view, viewLabel, trust };
}
