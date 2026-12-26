// Prints how accurate video tracking is against known movements. Run: npm run accuracy
import { makeTrials, evaluateTrial, summarise } from './evaluate.mjs';
const t0 = performance.now();
const trials = makeTrials();
const res = trials.map((t) => ({ ...evaluateTrial(t), id: t.clip.id, view: t.view, pan: t.pan }));
const s = summarise(res);
console.log(`${trials.length} trials in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
console.log(JSON.stringify(s, (k, v) => (typeof v === 'number' ? +v.toFixed(3) : v)));
for (const v of ['side', 'front', 'oblique', 'back']) console.log(v, JSON.stringify(summarise(res.filter((r) => r.view === v)), (k, x) => (typeof x === 'number' ? +x.toFixed(2) : x)));
const worst = res.filter((r) => !r.failed).sort((a, b) => b.angleRmse - a.angleRmse).slice(0, 5);
console.log('worst', worst.map((r) => `${r.id}/${r.view}${r.pan ? '/pan' : ''} ang ${r.angleRmse.toFixed(1)} head ${r.headingErr.toFixed(0)} con ${(r.contactAcc * 100).toFixed(0)}% spd ${r.speedOut.toFixed(1)}/${r.speedTrue.toFixed(1)}`).join('\n  '));
const failed = res.filter((r) => r.failed); if (failed.length) console.log('failed', failed.map((r) => r.id + ' ' + r.error).join('; '));
