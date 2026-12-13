import { useEffect, useRef } from 'react';
import { getSpectrum } from './tauri';
import type { SpectrumFrame } from './types';

/*
 * Neutrino's live visualizer, ported from the Vanguard Arts flagship music
 * player. Neutrino plays audio natively (rodio + symphonia) so there is no Web
 * Audio `AnalyserNode`; instead the Rust engine taps the decoded PCM and FFTs
 * it, and this component polls the resulting frames via `getSpectrum()`.
 *
 * Three styles share one signal pipeline:
 *  - Halo        four-way mirrored radial bars + rising embers, artwork centred
 *  - Oscilloscope a scrolling time-domain trace with afterglow
 *  - Spectrum    mirrored log-frequency bars with falling peak caps
 */

export type VisualizerStyle = 'halo' | 'oscilloscope' | 'spectrum';

type Props = {
  style: VisualizerStyle;
  /** True while a track is actually playing (drives the poll loop + decay). */
  live: boolean;
  /** Artwork data URL shown at the centre of the Halo. */
  artwork: string | null;
};

type Ember = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  hue: number;
  seed: number;
};

type Hsl = { h: number; s: number; l: number };

const BANDS = 64;
const WAVE = 512;
const MAX_EMBERS = 90;

// ---- colour ---------------------------------------------------------------
//
// The flagship visualizer read `--primary` as an HSL triple. Neutrino's accent
// is stored as an Oklch colour, and canvas `fillStyle` with `oklch()` is
// unreliable in WebKit, so we convert it to a plain HSL triple here and reuse
// the flagship's `hsla(l, a, hueShift)` helper verbatim.

function parseOklch(raw: string): Hsl | null {
  const m = raw.match(/oklch\(\s*([.\d]+)\s+([.\d]+)\s+([.\d-]+)\s*\)/i);
  if (!m) return null;
  const L = parseFloat(m[1]);
  const C = parseFloat(m[2]);
  const H = parseFloat(m[3]);
  if (![L, C, H].every(Number.isFinite)) return null;
  return oklchToHsl(L, C, H);
}

/** Björn Ottosson's OKLab → linear sRGB (and on to sRGB). */
function oklchToSrgb(L: number, C: number, H: number): [number, number, number] {
  const hr = (H * Math.PI) / 180;
  const a = C * Math.cos(hr);
  const b = C * Math.sin(hr);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const lin: [number, number, number] = [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  const gam = (c: number) => {
    const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
    return Math.max(0, Math.min(1, v));
  };
  return [gam(lin[0]), gam(lin[1]), gam(lin[2])];
}

function oklchToHsl(L: number, C: number, H: number): Hsl {
  const [r, g, b] = oklchToSrgb(L, C, H);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  let s = 0;
  if (d > 0) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return { h, s: s * 100, l: l * 100 };
}

/** Read the accent (dark variant, so it stays bright over the dark canvas). */
function readAccent(): Hsl {
  try {
    const dark = getComputedStyle(document.documentElement)
      .getPropertyValue('--brand-primary-dark')
      .trim();
    const parsed = parseOklch(dark);
    if (parsed) return parsed;
  } catch {
    /* fall through */
  }
  return { h: 284, s: 40, l: 72 }; // Neutrino default violet
}

// ---- component ------------------------------------------------------------

export function Visualizer({ style, live, artwork }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLCanvasElement>(null);
  const front = useRef<HTMLCanvasElement>(null);
  const propsRef = useRef({ style, live, artwork });
  propsRef.current = { style, live, artwork };

  const frameRef = useRef<SpectrumFrame>({ bands: [], wave: [], bass: 0, sampleRate: 0 });
  const kick = useRef<() => void>(() => {});
  const art = useRef<{ src: string | null; img: HTMLImageElement | null }>({
    src: null,
    img: null,
  });

  // Keep the Halo artwork loaded.
  useEffect(() => {
    if (art.current.src === artwork) return;
    art.current = { src: artwork, img: null };
    if (!artwork) return;
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (art.current.src === artwork) {
        art.current.img = img;
        kick.current();
      }
    };
    img.src = artwork;
  }, [artwork]);

  // Poll the native spectrum pipeline while a track is playing.
  useEffect(() => {
    if (!live) return;
    let cancelled = false;
    // Skip a tick while the previous request is still in flight, so a slow
    // IPC round-trip can't pile up requests at 30 Hz.
    let inFlight = false;
    const poll = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const frame = await getSpectrum();
        if (!cancelled) frameRef.current = frame;
      } catch {
        /* transient — the visualizer just rests */
      } finally {
        inFlight = false;
      }
    };
    void poll();
    const id = setInterval(poll, 33); // ~30 Hz
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [live]);

  useEffect(() => {
    const container = wrap.current;
    const bg = back.current;
    const fx = front.current;
    if (!container || !bg || !fx) return;
    const b = bg.getContext('2d');
    const c = fx.getContext('2d');
    if (!b || !c) return;

    const accent = readAccent();
    const hsla = (dl: number, a: number, dh = 0, s = accent.s) =>
      `hsla(${accent.h + dh}, ${s}%, ${Math.max(0, Math.min(100, accent.l + dl))}%, ${Math.max(
        0,
        Math.min(1, a),
      )})`;

    let W = 0;
    let H = 0;
    let dpr = 1;
    const target = new Float32Array(BANDS);
    const bands = new Float32Array(BANDS);
    const wave = new Float32Array(WAVE);
    const waveSmooth = new Float32Array(WAVE);
    const caps = new Float32Array(BANDS);
    let bass = 0;
    let embers: Ember[] = [];
    let spawn = 0;
    let lastStyle = propsRef.current.style;
    const t0 = performance.now();

    const resize = () => {
      const rect = container.getBoundingClientRect();
      dpr = Math.min(2, window.devicePixelRatio || 1);
      W = Math.max(1, Math.round(rect.width * dpr));
      H = Math.max(1, Math.round(rect.height * dpr));
      for (const cv of [bg, fx]) {
        cv.width = W;
        cv.height = H;
      }
      drawBack();
      kick.current();
    };

    function drawBack() {
      const { style: st } = propsRef.current;
      b!.clearRect(0, 0, W, H);
      const base = b!.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.72);
      base.addColorStop(0, 'hsl(260, 9%, 10%)');
      base.addColorStop(1, 'hsl(260, 10%, 4%)');
      b!.fillStyle = base;
      b!.fillRect(0, 0, W, H);
      b!.lineWidth = Math.max(1, dpr * 0.75);
      if (st === 'oscilloscope') {
        const cols = 10;
        const rows = 8;
        b!.strokeStyle = hsla(0, 0.06);
        b!.beginPath();
        for (let i = 1; i < cols; i++) {
          const x = Math.round((W * i) / cols) + 0.5;
          b!.moveTo(x, 0);
          b!.lineTo(x, H);
        }
        for (let i = 1; i < rows; i++) {
          const y = Math.round((H * i) / rows) + 0.5;
          b!.moveTo(0, y);
          b!.lineTo(W, y);
        }
        b!.stroke();
        b!.strokeStyle = hsla(0, 0.2);
        b!.beginPath();
        b!.moveTo(0, Math.round(H / 2) + 0.5);
        b!.lineTo(W, Math.round(H / 2) + 0.5);
        for (let i = 0; i <= cols * 5; i++) {
          const x = Math.round((W * i) / (cols * 5)) + 0.5;
          const t = (i % 5 === 0 ? 5 : 2.5) * dpr;
          b!.moveTo(x, H / 2 - t);
          b!.lineTo(x, H / 2 + t);
        }
        b!.stroke();
      } else if (st === 'spectrum') {
        b!.strokeStyle = hsla(0, 0.05);
        b!.beginPath();
        for (const f of [0.25, 0.5, 0.75]) {
          for (const y of [H / 2 - H * 0.38 * f, H / 2 + H * 0.38 * f]) {
            b!.moveTo(W * 0.07, Math.round(y) + 0.5);
            b!.lineTo(W * 0.93, Math.round(y) + 0.5);
          }
        }
        b!.stroke();
        b!.strokeStyle = hsla(0, 0.22);
        b!.beginPath();
        b!.moveTo(W * 0.05, Math.round(H / 2) + 0.5);
        b!.lineTo(W * 0.95, Math.round(H / 2) + 0.5);
        b!.stroke();
      }
      const v = b!.createRadialGradient(
        W / 2,
        H / 2,
        Math.min(W, H) * 0.35,
        W / 2,
        H / 2,
        Math.max(W, H) * 0.75,
      );
      v.addColorStop(0, 'rgba(0,0,0,0)');
      v.addColorStop(1, 'rgba(0,0,0,0.55)');
      b!.fillStyle = v;
      b!.fillRect(0, 0, W, H);
    }

    function sample(): boolean {
      const p = propsRef.current;
      if (!p.live) return false;
      const f = frameRef.current;
      if (!f.bands.length) return false;
      for (let i = 0; i < BANDS; i++) target[i] = Math.min(1, f.bands[i] ?? 0);
      for (let i = 0; i < WAVE; i++) wave[i] = f.wave[i] ?? 0;
      bass = Math.min(1, f.bass ?? 0);
      return true;
    }

    function drawHalo(dt: number, now: number, active: boolean) {
      const S = Math.min(W, H);
      const cx = W / 2;
      const cy = H / 2;
      const R = S * 0.25;
      const ring = R * 1.14;
      const maxLen = S * 0.17;
      c!.globalCompositeOperation = 'lighter';
      const bloom = c!.createRadialGradient(cx, cy, R * 0.9, cx, cy, ring + maxLen * (0.7 + bass));
      bloom.addColorStop(0, hsla(0, 0));
      bloom.addColorStop(0.3, hsla(0, 0.06 + 0.22 * bass));
      bloom.addColorStop(1, hsla(0, 0));
      c!.fillStyle = bloom;
      c!.fillRect(0, 0, W, H);

      const quarter = 24;
      const n = quarter * 4;
      const turn = ((now - t0) / 1000) * 0.03;
      const width = Math.max(1.5 * dpr, ((Math.PI * 2 * ring) / n) * 0.42);
      c!.lineCap = 'round';
      for (let k = 0; k < n; k++) {
        const q = k % (quarter * 2);
        const idx = q < quarter ? q : quarter * 2 - 1 - q;
        const v = bands[Math.min(BANDS - 1, Math.floor((idx * BANDS) / quarter))] ?? 0;
        const ang = turn - Math.PI / 2 + ((k + 0.5) / n) * Math.PI * 2;
        const len = 2 * dpr + Math.min(1, v * 0.85 + bass * 0.2) * maxLen;
        const cos = Math.cos(ang);
        const sin = Math.sin(ang);
        c!.beginPath();
        c!.moveTo(cx + cos * ring, cy + sin * ring);
        c!.lineTo(cx + cos * (ring + len), cy + sin * (ring + len));
        c!.strokeStyle = hsla(0, 0.06 + 0.2 * v);
        c!.lineWidth = width * 3;
        c!.stroke();
        c!.strokeStyle = hsla(6, 0.4 + 0.6 * v, 4);
        c!.lineWidth = width;
        c!.stroke();
      }

      spawn += active ? (bass * bass * 2.6 + 0.06) * dt * 60 : 0;
      while (spawn >= 1 && embers.length < MAX_EMBERS) {
        spawn -= 1;
        const ang = Math.random() * Math.PI * 2;
        const r = ring + Math.random() * maxLen * 0.6;
        const speed = S * (0.0007 + Math.random() * 0.0018 + bass * 0.0022);
        const max = 1.2 + Math.random() * 1.8;
        embers.push({
          x: cx + Math.cos(ang) * r,
          y: cy + Math.sin(ang) * r,
          vx: Math.cos(ang) * speed,
          vy: Math.sin(ang) * speed - S * 0.0005,
          life: max,
          max,
          size: (0.5 + Math.random() * 1.4) * dpr,
          hue: Math.random(),
          seed: Math.random() * 10,
        });
      }
      if (spawn > 1) spawn = 1;
      const step = dt * 60;
      embers = embers.filter((e) => (e.life -= dt) > 0);
      for (const e of embers) {
        e.x += e.vx * step;
        e.y += e.vy * step;
        e.vy -= S * 0.000018 * step;
        const flicker = 0.55 + 0.45 * Math.sin(now / 50 + e.seed * 7);
        c!.fillStyle = `hsla(${accent.h - 22 + e.hue * 16}, 80%, ${58 + e.hue * 12}%, ${
          (e.life / e.max) * flicker * 0.9
        })`;
        c!.beginPath();
        c!.arc(e.x, e.y, e.size, 0, Math.PI * 2);
        c!.fill();
      }

      c!.globalCompositeOperation = 'source-over';
      // The artwork breathes gently with the bass in the centre.
      const r = R * (1 + 0.03 * bass);
      c!.save();
      c!.beginPath();
      c!.arc(cx, cy, r, 0, Math.PI * 2);
      c!.clip();
      const img = art.current.img;
      if (img && img.naturalWidth) {
        const m = Math.min(img.naturalWidth, img.naturalHeight);
        c!.drawImage(
          img,
          (img.naturalWidth - m) / 2,
          (img.naturalHeight - m) / 2,
          m,
          m,
          cx - r,
          cy - r,
          r * 2,
          r * 2,
        );
      } else {
        c!.fillStyle = 'hsl(260, 10%, 7%)';
        c!.fillRect(cx - r, cy - r, r * 2, r * 2);
      }
      const shade = c!.createRadialGradient(cx, cy, r * 0.55, cx, cy, r);
      shade.addColorStop(0, 'rgba(0,0,0,0)');
      shade.addColorStop(1, 'rgba(0,0,0,0.35)');
      c!.fillStyle = shade;
      c!.fillRect(cx - r, cy - r, r * 2, r * 2);
      c!.restore();
      c!.beginPath();
      c!.arc(cx, cy, r, 0, Math.PI * 2);
      c!.strokeStyle = hsla(0, 0.55);
      c!.lineWidth = Math.max(1, dpr);
      c!.stroke();
    }

    function drawScope() {
      const mix = 0.8;
      for (let i = 0; i < WAVE; i++)
        waveSmooth[i] = (waveSmooth[i] ?? 0) + ((wave[i] ?? 0) - (waveSmooth[i] ?? 0)) * mix;
      const m = W * 0.05;
      const amp = H * 0.34;
      const trace = () => {
        c!.beginPath();
        for (let i = 0; i < WAVE; i++) {
          const x = m + (i / (WAVE - 1)) * (W - m * 2);
          const y = H / 2 + Math.max(-1, Math.min(1, (waveSmooth[i] ?? 0) * 1.35)) * amp;
          if (i) c!.lineTo(x, y);
          else c!.moveTo(x, y);
        }
      };
      c!.globalCompositeOperation = 'lighter';
      c!.lineJoin = 'round';
      trace();
      c!.strokeStyle = hsla(0, 0.08);
      c!.lineWidth = 7 * dpr;
      c!.stroke();
      c!.strokeStyle = hsla(2, 0.3);
      c!.lineWidth = 2.6 * dpr;
      c!.stroke();
      c!.strokeStyle = hsla(12, 0.95, 6, 70);
      c!.lineWidth = 1.1 * dpr;
      c!.stroke();
      c!.globalCompositeOperation = 'source-over';
    }

    function drawSpectrum(dt: number) {
      const n = W / dpr < 420 ? 36 : 48;
      const area = W * 0.86;
      const slot = area / n;
      const bw = Math.max(1, slot * 0.58);
      const left = (W - area) / 2;
      const top = H * 0.38;
      const gap = 2 * dpr;
      const cy = H / 2;
      const up = c!.createLinearGradient(0, cy, 0, cy - top);
      up.addColorStop(0, hsla(8, 0.95, 4));
      up.addColorStop(0.55, hsla(0, 0.85));
      up.addColorStop(1, hsla(-8, 0.5));
      const down = c!.createLinearGradient(0, cy, 0, cy + top * 0.8);
      down.addColorStop(0, hsla(0, 0.38));
      down.addColorStop(1, hsla(0, 0));
      for (let i = 0; i < n; i++) {
        const v = bands[Math.min(BANDS - 1, Math.floor((i * BANDS) / n))] ?? 0;
        const h = Math.max(1.5 * dpr, v * top);
        const x = left + i * slot + (slot - bw) / 2;
        c!.globalCompositeOperation = 'lighter';
        c!.fillStyle = hsla(0, 0.07 * v);
        c!.fillRect(x - bw * 0.6, cy - h - 4 * dpr, bw * 2.2, h + 4 * dpr);
        c!.globalCompositeOperation = 'source-over';
        c!.fillStyle = up;
        c!.fillRect(x, cy - h - gap / 2, bw, h);
        c!.fillStyle = down;
        c!.fillRect(x, cy + gap / 2, bw, h * 0.8);
        caps[i] = Math.max((caps[i] ?? 0) - top * 0.5 * dt, h);
        if ((caps[i] ?? 0) < 3 * dpr) continue;
        c!.fillStyle = hsla(14, 0.85, 6);
        c!.fillRect(x, cy - (caps[i] ?? 0) - gap / 2 - 3 * dpr, bw, Math.max(1, 1.2 * dpr));
      }
    }

    let raf = 0;
    let running = false;
    let last = 0;
    let quiet = 0;

    const tick = (now: number) => {
      const p = propsRef.current;
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      if (p.style !== lastStyle) {
        lastStyle = p.style;
        embers = [];
        caps.fill(0);
        waveSmooth.fill(0);
        drawBack();
        c!.clearRect(0, 0, W, H);
      }
      const active = sample();
      if (!active) {
        target.fill(0);
        wave.fill(0);
        bass *= 0.9;
      }
      const attack = 0.55;
      const release = 0.14;
      let energy = 0;
      for (let i = 0; i < BANDS; i++) {
        const v = target[i] ?? 0;
        bands[i] =
          (bands[i] ?? 0) + (v - (bands[i] ?? 0)) * (v > (bands[i] ?? 0) ? attack : release);
        energy = Math.max(energy, bands[i] ?? 0);
      }
      for (let i = 0; i < WAVE; i++) energy = Math.max(energy, Math.abs(waveSmooth[i] ?? 0));

      if (p.style === 'oscilloscope') {
        // Afterglow: fade instead of clearing.
        c!.globalCompositeOperation = 'destination-out';
        c!.fillStyle = 'rgba(0,0,0,0.26)';
        c!.fillRect(0, 0, W, H);
        c!.globalCompositeOperation = 'source-over';
      } else {
        c!.clearRect(0, 0, W, H);
      }

      if (p.style === 'halo') drawHalo(dt, now, active);
      else if (p.style === 'oscilloscope') drawScope();
      else drawSpectrum(dt);

      quiet = active || energy > 0.004 ? 0 : quiet + 1;
      const settlingS = quiet < 30 || embers.length > 0 || caps.some((v) => v > 1.6 * dpr);
      if (active || settlingS) raf = requestAnimationFrame(tick);
      else running = false;
    };

    const start = () => {
      if (running || !W) return;
      running = true;
      last = performance.now();
      raf = requestAnimationFrame(tick);
    };
    kick.current = start;

    const ro = new ResizeObserver(resize);
    ro.observe(container);
    resize();
    return () => {
      cancelAnimationFrame(raf);
      running = false;
      ro.disconnect();
      kick.current = () => {};
    };
  }, []);

  useEffect(() => {
    kick.current();
  }, [style, live, artwork]);

  return (
    <div ref={wrap} className="absolute inset-0" aria-hidden>
      <canvas ref={back} className="absolute inset-0 h-full w-full" />
      <canvas ref={front} className="absolute inset-0 h-full w-full" />
    </div>
  );
}
