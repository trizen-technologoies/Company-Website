"use client";

import { useEffect, useRef } from "react";
import { useSnow } from "@/lib/winter";
import { clamp, rnd, snowTexture } from "./snowTexture";
import { createSnowballs } from "./snowballs";

const STEP = 4; // px between height samples of the pile
const PILE_H = 96; // height of the pile canvas
const MOUND_MAX = 80; // tallest a collapsed snowman can leave
const PILE_MS = 100; // the pile changes slowly, so it repaints less often

type Flake = {
  x: number; y: number; z: number; near: boolean; sprite: HTMLCanvasElement;
  r: number; v: number; phase: number; freq: number; sway: number;
  rot: number; spin: number; alpha: number;
};
type Puff = { x: number; y: number; vx: number; vy: number; r: number; life: number; sprite: HTMLCanvasElement };

/** An irregular clump of crystals. A faint neutral shade keeps white visible on ivory. */
function clump(soft: boolean) {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  if (!g) return c;
  const blobs = Array.from({ length: soft ? 3 : 7 }, () => {
    const a = rnd(0, 6.3);
    const d = rnd(0, soft ? 4 : 10);
    return { x: 32 + Math.cos(a) * d, y: 32 + Math.sin(a) * d, r: soft ? rnd(15, 19) : rnd(6, 11) };
  });
  const layer = (rgb: string, alpha: number, grow: number, dy: number) => {
    for (const b of blobs) {
      const q = g.createRadialGradient(b.x, b.y + dy, 0, b.x, b.y + dy, b.r + grow);
      q.addColorStop(0, `rgba(${rgb},${alpha})`);
      q.addColorStop(soft ? 0.2 : 0.55, `rgba(${rgb},${alpha * 0.8})`);
      q.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = q;
      g.fillRect(0, 0, 64, 64);
    }
  };
  layer("58,54,48", soft ? 0.07 : 0.13, soft ? 5 : 6, 2);
  layer("255,255,255", soft ? 0.6 : 1, 0, 0);
  return c;
}

/**
 * Site-wide snowfall. The pile along the bottom starts empty and is made only
 * of flakes that land. The cursor brushes it aside, and pressing on it rolls
 * snowballs that stack into a snowman (see snowballs.ts). The canvases never
 * take pointer events, sit under the navbar, fade out over forms and stop while
 * the tab is hidden.
 */
export default function WinterSnow() {
  const snow = useSnow();
  const airRef = useRef<HTMLCanvasElement>(null);
  const pileRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const air = airRef.current;
    const pile = pileRef.current;
    const ax = air?.getContext("2d");
    const px = pile?.getContext("2d");
    if (!snow || !air || !pile || !ax || !px) return;

    // Gives the footer room so the pile never hides its last line
    document.documentElement.classList.add("snowing");

    const sharp = Array.from({ length: 8 }, () => clump(false));
    const soft = [clump(true), clump(true)];
    const pick = (a: HTMLCanvasElement[]) => a[Math.floor(Math.random() * a.length)];
    const texture = snowTexture();
    const pattern = px.createPattern(texture, "repeat");

    let W = 0, H = 0, D = 1;
    let h: number[] = [];
    let goal: number[] = [];
    let grains: { x: number; d: number; r: number; a: number; min: number }[] = [];
    let flakes: Flake[] = [];
    let puffs: Puff[] = [];
    let scooped = false;

    const newFlake = (anywhere: boolean): Flake => {
      const z = Math.random() ** 1.7;
      const near = Math.random() < 0.05;
      return {
        x: rnd(-20, W + 20), y: anywhere ? rnd(-20, H) : rnd(-70, -10), z, near,
        sprite: pick(near ? soft : sharp),
        r: near ? rnd(9, 14) : 2.2 + z * 5,
        v: near ? rnd(95, 125) : 26 + z * 52,
        phase: rnd(0, 6.3), freq: rnd(0.5, 1.3), sway: rnd(8, 22),
        rot: rnd(0, 6.3), spin: rnd(-0.8, 0.8), alpha: near ? 0.5 : 0.7 + z * 0.3,
      };
    };

    const size = () => {
      const w = air.clientWidth;
      const hh = air.clientHeight;
      if (!w || !hh) return;
      D = Math.min(window.devicePixelRatio || 1, 1.5);
      air.width = w * D;
      air.height = hh * D;
      pile.width = w * D;
      pile.height = PILE_H * D;
      H = hh;
      if (w !== W) {
        W = w;
        const old = h;
        const n = Math.ceil(W / STEP) + 2;
        const max = W < 700 ? 26 : 40;
        goal = Array.from({ length: n }, (_, i) => {
          const x = i * STEP;
          return max * (0.6 + 0.24 * Math.sin(x / 210 + 1) + 0.12 * Math.sin(x / 83 + 4) + 0.04 * Math.sin(x / 31));
        });
        h = goal.map((_, i) => (old.length ? old[Math.min(old.length - 1, Math.round((i * old.length) / n))] : 0));
        grains = Array.from({ length: Math.round(W * 1.6) }, () => ({
          x: Math.random() * W, d: Math.random() ** 2 * 5 - 1, r: rnd(0.5, 1.5), a: rnd(0.5, 1), min: rnd(0.1, 2.5),
        }));
        flakes = Array.from({ length: W < 700 ? 60 : 140 }, () => newFlake(true));
      }
      drawPile();
    };

    const depth = (x: number) => h[clamp(Math.round(x / STEP), 0, h.length - 1)] || 0;
    const heap = (x: number, amount: number, width: number) => {
      const c = x / STEP;
      const from = Math.max(0, Math.floor(c - width * 2.5));
      const to = Math.min(h.length - 1, c + width * 2.5);
      for (let i = from; i <= to; i++) {
        // A mound may already stand higher than snowfall builds; leave it be
        const top = Math.max(h[i], goal[i] * 1.12);
        h[i] = Math.min(top, h[i] + amount * Math.exp(-(((i - c) / width) ** 2)));
      }
    };

    const drawPile = () => {
      px.setTransform(D, 0, 0, D, 0, 0);
      px.clearRect(0, 0, W, PILE_H);
      const m = Math.max(0, ...h);
      if (m < 0.15) return;
      const y = (i: number) => PILE_H + 1.5 - h[i];
      px.beginPath();
      px.moveTo(-4, PILE_H + 4);
      px.lineTo(-4, y(0));
      for (let i = 1; i < h.length; i++) {
        px.quadraticCurveTo((i - 1) * STEP, y(i - 1), (i - 0.5) * STEP, (y(i - 1) + y(i)) / 2);
      }
      px.lineTo(W + 8, y(h.length - 1));
      px.lineTo(W + 8, PILE_H + 4);
      px.closePath();
      const g = px.createLinearGradient(0, PILE_H - Math.max(m, 14), 0, PILE_H);
      g.addColorStop(0, "#ffffff");
      g.addColorStop(0.4, "#f8f8f7");
      g.addColorStop(1, "#dedddb");
      px.save();
      px.shadowColor = "rgba(58,52,44,0.34)";
      px.shadowBlur = 8 * D;
      px.fillStyle = g;
      px.fill();
      px.restore();

      px.save();
      px.clip();
      if (pattern) {
        px.fillStyle = pattern;
        px.fillRect(0, 0, W, PILE_H);
      }
      // Light from the upper left: slopes facing right fall into soft shade
      for (let i = 1; i < h.length - 1; i++) {
        const k = (h[i - 1] - h[i + 1]) / (2 * STEP);
        if (k > 0.04) {
          px.fillStyle = `rgba(105,102,98,${Math.min(0.2, k * 0.32)})`;
          px.fillRect((i - 0.5) * STEP, y(i) - 3, STEP, h[i] * 0.7 + 3);
        }
      }
      px.restore();

      px.fillStyle = "#fff";
      for (const q of grains) {
        const v = depth(q.x);
        if (v < q.min) continue;
        px.globalAlpha = q.a;
        px.beginPath();
        px.arc(q.x, PILE_H + 1.5 - v + q.d, q.r, 0, 7);
        px.fill();
      }
      px.globalAlpha = 1;
    };

    const puff = (x: number, y: number, dir: number, count: number) => {
      for (let i = 0; i < count && puffs.length < 70; i++) {
        puffs.push({
          x: x + rnd(-10, 10), y, vx: dir ? dir * rnd(15, 70) : rnd(-70, 70), vy: -rnd(30, 95),
          r: rnd(2, 4.5), life: 1, sprite: pick(sharp),
        });
      }
    };
    const balls = createSnowballs(
      {
        width: () => W,
        height: () => H,
        depth: (x) => depth(x),
        heap: (x, amount, width) => heap(x, amount, width),
        puff,
        mound: (x, area, half) => {
          const peak = area / (half * Math.sqrt(Math.PI));
          for (let i = 0; i < h.length; i++) {
            const add = peak * Math.exp(-(((i * STEP - x) / half) ** 2));
            if (add > 0.05) h[i] = Math.max(h[i], Math.min(MOUND_MAX, h[i] + add));
          }
          brushedAt = performance.now();
        },
        scoop: (x, half, share) => {
          let area = 0;
          scooped = true;
          const from = Math.max(0, Math.floor((x - half) / STEP));
          const to = Math.min(h.length - 1, Math.ceil((x + half) / STEP));
          for (let i = from; i <= to; i++) {
            const take = h[i] * share;
            h[i] -= take;
            area += take * STEP;
          }
          brushedAt = performance.now();
          return area;
        },
      },
      texture
    );

    let raf = 0, last = 0, pileAt = 0, brushedAt = -1e9, formsAt = -1e9;
    let forms: HTMLElement[] = [];

    const frame = (t: number) => {
      const dt = Math.min(0.05, Math.max(0, t - last) / 1000);
      last = t;
      if (t - formsAt > 1000) {
        forms = Array.from(document.querySelectorAll<HTMLElement>("main form"));
        formsAt = t;
      }
      const clear = forms.map((f) => f.getBoundingClientRect()).filter((r) => r.bottom > 0 && r.top < H);

      ax.setTransform(D, 0, 0, D, 0, 0);
      ax.clearRect(0, 0, W, H);
      const sprite = (img: HTMLCanvasElement, x: number, y: number, r: number, rot: number) => {
        ax.translate(x, y);
        ax.rotate(rot);
        ax.drawImage(img, -r * 1.6, -r * 1.6, r * 3.2, r * 3.2);
        ax.setTransform(D, 0, 0, D, 0, 0);
      };

      const wind = Math.sin(t / 9000) * 16 + Math.sin(t / 3700 + 2) * 8;
      for (let n = 0; n < flakes.length; n++) {
        const f = flakes[n];
        f.y += f.v * dt;
        f.x += (wind * (0.4 + f.z) + Math.sin((t / 1000) * f.freq + f.phase) * f.sway) * dt;
        f.rot += f.spin * dt;
        if (f.x < -24) f.x = W + 20;
        else if (f.x > W + 24) f.x = -20;
        if (f.y > H - depth(f.x) + (f.near ? 16 : 0)) {
          if (!f.near && f.x >= 0 && f.x <= W) {
            const i = clamp(Math.round(f.x / STEP), 0, h.length - 1);
            const full = h[i] / goal[i];
            // Bare ground fills quicker, and quicker still once someone is
            // rolling snow, so there is always enough to play with
            const early = 1 + (scooped ? 5 : 1.4) * Math.max(0, 1 - full * 2.5);
            heap(f.x, (1.5 + f.z * 4) * early * clamp(1.15 - full, 0.03, 1), 2.6 + f.z * 2);
          }
          flakes[n] = newFlake(false);
          continue;
        }
        let alpha = f.alpha;
        for (const r of clear) {
          const away = Math.max(r.left - f.x, f.x - r.right, r.top - f.y, f.y - r.bottom);
          alpha *= clamp(away / 50, 0, 1);
        }
        if (alpha < 0.01) continue;
        ax.globalAlpha = alpha;
        sprite(f.sprite, f.x, f.y, f.r, f.rot);
      }

      // Steep sides slip, as real snow does; gentle bumps stay
      for (let i = 1; i < h.length; i++) {
        const d = h[i] - h[i - 1];
        const over = Math.abs(d) - STEP * 0.42;
        if (over > 0) {
          const k = over * 0.25 * Math.sign(d);
          h[i] -= k;
          h[i - 1] += k;
        }
      }
      // Snowfall settles slowly; a dumped mound rounds off sooner
      for (let i = 1; i < h.length - 1; i++) {
        const rate = h[i] > goal[i] * 1.15 ? 5 : 0.12;
        h[i] += (h[i - 1] + h[i + 1] - 2 * h[i]) * rate * dt;
      }

      puffs = puffs.filter((p) => (p.life -= dt * 1.3) > 0 && p.y < H);
      for (const p of puffs) {
        p.vy += 150 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        ax.globalAlpha = p.life;
        sprite(p.sprite, p.x, p.y, p.r, 0);
      }
      ax.globalAlpha = 1;
      balls.step(dt);
      balls.draw(ax);

      if (t - pileAt > PILE_MS || t - brushedAt < 400) {
        pileAt = t;
        drawPile();
      }
      raf = requestAnimationFrame(frame);
    };

    let mx: number | null = null;
    const onMove = (e: PointerEvent) => {
      const vx = mx === null ? 0 : e.clientX - mx;
      mx = e.clientX;
      if (balls.holding()) return;
      const deep = depth(mx);
      if (deep < 1 || H - e.clientY > deep + 8 || Math.abs(vx) < 1) return;
      const c = mx / STEP;
      const dir = Math.sign(vx);
      let moved = 0;
      for (let i = Math.max(0, Math.floor(c - 14)); i <= Math.min(h.length - 1, c + 14); i++) {
        const take = h[i] * Math.exp(-(((i - c) / 6) ** 2)) * 0.12;
        h[i] -= take;
        moved += take;
      }
      heap(mx + dir * 56, moved * 0.045, 9);
      brushedAt = performance.now();
      if (deep > 4) puff(mx, H - deep * 0.75, dir, 2);
    };

    const play = () => {
      cancelAnimationFrame(raf);
      if (document.hidden) return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };

    size();
    play();
    const ro = new ResizeObserver(() => {
      size();
      balls.resize();
    });
    ro.observe(air);
    window.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("visibilitychange", play);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      balls.destroy();
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("visibilitychange", play);
      document.documentElement.classList.remove("snowing");
    };
  }, [snow]);

  if (!snow) return null;
  return (
    <>
      <canvas ref={airRef} aria-hidden="true" className="pointer-events-none fixed inset-0 z-30 h-full w-full" />
      <canvas
        ref={pileRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-30 w-full"
        style={{ height: PILE_H }}
      />
    </>
  );
}
