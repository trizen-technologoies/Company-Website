"use client";

import { useEffect, useRef, type RefObject } from "react";
import { useSnow } from "@/lib/winter";
import { clamp, snowTexture } from "./snowTexture";

const TICK = 120; // ms between repaints while snow is settling
const SETTLE = 45; // seconds of watching until fully covered

/**
 * Snow that settles on the real letter tops of the footer wordmark, building
 * from nothing while it is on screen. `word` is the element holding the text;
 * the canvas overlays its positioned parent.
 */
export default function WordmarkSnow({ word }: { word: RefObject<HTMLElement | null> }) {
  const snow = useSnow();
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const el = word.current;
    const cx = canvas?.getContext("2d");
    if (!snow || !canvas || !el || !cx) return;

    const pattern = cx.createPattern(snowTexture(), "repeat");
    let W = 0, H = 0, D = 1, fs = 0, cover = 0, timer = 0;
    let runs: [number, number][][] = [];

    // Trace the top edge of the rendered letters, column by column
    const trace = () => {
      const text = el.firstChild;
      if (!text?.textContent) return;
      const cs = getComputedStyle(el);
      fs = parseFloat(cs.fontSize);
      D = Math.min(window.devicePixelRatio || 1, 2);
      W = canvas.clientWidth;
      H = canvas.clientHeight;
      canvas.width = W * D;
      canvas.height = H * D;
      const box = canvas.getBoundingClientRect();
      const off = document.createElement("canvas");
      off.width = Math.ceil(W);
      off.height = Math.ceil(H);
      const g = off.getContext("2d", { willReadFrequently: true });
      if (!g || !off.width || !off.height) return;
      g.font = `${cs.fontWeight} ${fs}px ${cs.fontFamily}`;
      const range = document.createRange();
      Array.from(text.textContent).forEach((ch, i) => {
        range.setStart(text, i);
        range.setEnd(text, i + 1);
        const r = range.getBoundingClientRect();
        g.fillText(ch, r.left - box.left, r.top - box.top + g.measureText(ch).fontBoundingBoxAscent);
      });
      const px = g.getImageData(0, 0, off.width, off.height).data;
      runs = [];
      let run: [number, number][] | null = null;
      let prev = 0;
      for (let x = 0; x < off.width; x++) {
        let y = 0;
        while (y < off.height && px[(y * off.width + x) * 4 + 3] < 128) y++;
        if (y >= off.height) {
          run = null;
          continue;
        }
        if (!run || Math.abs(y - prev) > fs * 0.02) {
          run = [];
          runs.push(run);
        }
        run.push([x, y]);
        prev = y;
      }
      runs = runs.filter((r) => r.length > fs * 0.05);
      draw();
    };

    const draw = () => {
      cx.setTransform(D, 0, 0, D, 0, 0);
      cx.clearRect(0, 0, W, H);
      if (cover <= 0) return;
      for (const r of runs) {
        const n = r.length;
        const full = fs * 0.066 * clamp(n / (fs * 0.22), 0.5, 1);
        const thick = (i: number) => {
          const end = Math.max(0, Math.min(1, i / (fs * 0.05), (n - 1 - i) / (fs * 0.05)));
          const u = (r[0][0] + i) / fs;
          const late = 0.5 + 0.3 * Math.sin(u * 9 + 1) + 0.2 * Math.sin(u * 23);
          return (
            full * clamp(cover * 1.7 - late * 0.7, 0, 1) * Math.sqrt(end) *
            (0.82 + 0.12 * Math.sin(u * 17) + 0.06 * Math.sin(u * 47))
          );
        };
        cx.beginPath();
        r.forEach(([x, y], i) => (i ? cx.lineTo(x, y - thick(i)) : cx.moveTo(x, y - thick(i))));
        for (let i = n - 1; i >= 0; i--) {
          cx.lineTo(r[i][0], r[i][1] + thick(i) * (0.35 + 0.2 * Math.sin(((r[0][0] + i) / fs) * 34)));
        }
        cx.closePath();
        cx.fillStyle = "#fff";
        cx.fill();
        if (pattern) {
          cx.fillStyle = pattern;
          cx.fill();
        }
      }
    };

    const stop = () => window.clearInterval(timer);
    const io = new IntersectionObserver(([entry]) => {
      stop();
      if (!entry.isIntersecting) return;
      timer = window.setInterval(() => {
        if (document.hidden) return;
        cover = Math.min(1, cover + TICK / 1000 / SETTLE);
        draw();
        if (cover === 1) stop();
      }, TICK);
    });
    io.observe(canvas);
    const ro = new ResizeObserver(trace);
    ro.observe(canvas);
    let alive = true;
    document.fonts.ready.then(() => alive && trace());

    return () => {
      alive = false;
      stop();
      io.disconnect();
      ro.disconnect();
    };
  }, [snow, word]);

  if (!snow) return null;
  // Extra height above the letters leaves room for the snow on top
  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 bottom-0 w-full"
      style={{ height: "calc(100% + 2.5vw)" }}
    />
  );
}
