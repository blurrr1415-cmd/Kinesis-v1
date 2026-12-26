// Lightweight canvas line charts with playhead, events, target bands and A/B overlay.
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export class LineChart {
  constructor(canvas, { onScrub } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.data = null;
    this.onScrub = onScrub;
    this._ro = new ResizeObserver(() => this.draw());
    this._ro.observe(canvas);
    const scrub = (e) => {
      if (!this.data || !this.onScrub) return;
      const r = canvas.getBoundingClientRect();
      const x = (e.clientX - r.left - this.pad.l) / (r.width - this.pad.l - this.pad.r);
      this.onScrub(Math.max(0, Math.min(1, x)));
    };
    canvas.addEventListener('pointerdown', (e) => { this._drag = true; canvas.setPointerCapture(e.pointerId); scrub(e); });
    canvas.addEventListener('pointermove', (e) => { if (this._drag) scrub(e); });
    canvas.addEventListener('pointerup', () => { this._drag = false; });
    this.pad = { l: 40, r: 10, t: 10, b: 18 };
  }

  /**
   * series: [{ values: Float32Array, color, dash?, width? }], x is 0..1 across each series' own length
   * events: [{ x: 0..1, label }], band: [lo, hi], playhead: 0..1, unit
   */
  set(data) { this.data = data; this.draw(); }

  draw() {
    const c = this.canvas, ctx = this.ctx;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = c.clientWidth, H = c.clientHeight;
    if (!W || !H) return;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const d = this.data;
    if (!d || !d.series?.length) return;
    const { l, r, t, b } = this.pad;
    const pw = W - l - r, ph = H - t - b;
    let lo = Infinity, hi = -Infinity;
    for (const s of d.series) for (const v of s.values) { if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }
    if (d.band) { lo = Math.min(lo, d.band[0]); hi = Math.max(hi, d.band[1]); }
    if (d.zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
    if (!Number.isFinite(lo)) return;
    if (hi - lo < 1e-6) { hi += 1; lo -= 1; }
    const padv = (hi - lo) * 0.08; lo -= padv; hi += padv;
    const X = (x) => l + x * pw;
    const Yv = (v) => t + (1 - (v - lo) / (hi - lo)) * ph;
    const grid = css('--line') || '#232a33', muted = css('--muted') || '#8a94a3';

    // band
    if (d.band) {
      ctx.fillStyle = css('--band') || 'rgba(79,209,197,0.08)';
      const y0 = Yv(Math.min(hi, d.band[1])), y1 = Yv(Math.max(lo, d.band[0]));
      ctx.fillRect(l, y0, pw, y1 - y0);
    }
    // grid + ticks
    ctx.font = '10px ' + (css('--font-ui') || 'system-ui');
    ctx.fillStyle = muted;
    ctx.strokeStyle = grid;
    ctx.lineWidth = 1;
    const ticks = niceTicks(lo, hi, 4);
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (const v of ticks) {
      const y = Math.round(Yv(v)) + 0.5;
      ctx.beginPath(); ctx.moveTo(l, y); ctx.lineTo(W - r, y); ctx.stroke();
      ctx.fillText(fmtTick(v), l - 6, y);
    }
    if (lo < 0 && hi > 0) {
      ctx.strokeStyle = muted; ctx.globalAlpha = 0.5;
      const y = Math.round(Yv(0)) + 0.5;
      ctx.beginPath(); ctx.moveTo(l, y); ctx.lineTo(W - r, y); ctx.stroke();
      ctx.globalAlpha = 1;
    }
    // events
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    for (const e of d.events || []) {
      const x = Math.round(X(e.x)) + 0.5;
      ctx.strokeStyle = e.color || muted; ctx.setLineDash([2, 3]);
      ctx.beginPath(); ctx.moveTo(x, t); ctx.lineTo(x, t + ph); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = e.color || muted;
      ctx.fillText(e.label, x + 3, t + 1);
    }
    // series
    for (const s of d.series) {
      const n = s.values.length;
      if (n < 2) continue;
      ctx.strokeStyle = s.color; ctx.lineWidth = s.width || 1.6; ctx.setLineDash(s.dash || []);
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const x = X(i / (n - 1)), y = Yv(s.values[i]);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      if (s.dots) {
        ctx.fillStyle = s.color;
        for (const p of s.dots) { ctx.beginPath(); ctx.arc(X(p.x), Yv(p.v), 3, 0, Math.PI * 2); ctx.fill(); }
      }
    }
    // playhead
    if (d.playhead !== undefined) {
      const x = Math.round(X(d.playhead)) + 0.5;
      ctx.strokeStyle = css('--text') || '#e6e9ee'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, t); ctx.lineTo(x, t + ph); ctx.stroke();
      for (const s of d.series) {
        if (s.noMarker) continue;
        const n = s.values.length;
        const i = Math.round(d.playhead * (n - 1));
        const v = s.values[i];
        if (!Number.isFinite(v)) continue;
        ctx.fillStyle = s.color;
        ctx.beginPath(); ctx.arc(x, Yv(v), 3.2, 0, Math.PI * 2); ctx.fill();
      }
    }
    // x axis label
    ctx.fillStyle = muted; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
    ctx.fillText(d.xLabel || '', W - r, H - 2);
  }
}

function niceTicks(lo, hi, count) {
  const span = hi - lo;
  const step0 = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const err = step0 / mag;
  const step = (err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1) * mag;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}
function fmtTick(v) {
  const a = Math.abs(v);
  return a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(0) : a >= 1 ? v.toFixed(1) : v.toFixed(2);
}
