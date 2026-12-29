export const rnd = (a: number, b: number) => a + Math.random() * (b - a);
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Fine white/grey speckle that makes settled snow look granular. */
export function snowTexture() {
  const tex = document.createElement("canvas");
  tex.width = tex.height = 160;
  const g = tex.getContext("2d");
  if (!g) return tex;
  for (let i = 0; i < 2600; i++) {
    g.fillStyle =
      Math.random() < 0.45
        ? `rgba(120,118,114,${rnd(0.03, 0.13)})`
        : `rgba(255,255,255,${rnd(0.3, 0.9)})`;
    g.beginPath();
    g.arc(rnd(0, 160), rnd(0, 160), rnd(0.4, 1.3), 0, 7);
    g.fill();
  }
  return tex;
}
