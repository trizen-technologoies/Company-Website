import { clamp, rnd } from "./snowTexture";

/** What the balls need from the pile they roll on. */
export type Pile = {
  width: () => number;
  height: () => number;
  depth: (x: number) => number;
  /** Scoops snow around x and returns the area removed. */
  scoop: (x: number, halfWidth: number, share: number) => number;
  heap: (x: number, amount: number, width: number) => void;
  /** Dumps an area of snow at x, piling higher than snowfall alone can. */
  mound: (x: number, area: number, halfWidth: number) => void;
  puff: (x: number, y: number, dir: number, count: number) => void;
};

type Ball = {
  x: number; y: number; r: number; vx: number; vy: number; rot: number;
  roll: number; // px still to roll by itself
  free: number; // seconds before it may stack again, after a tumble
  dents: { a: number; d: number; r: number }[];
};
/** Stacked balls, bottom to top. `fall` counts down once there are too many. */
type Man = { balls: Ball[]; age: number; fall: number | null; lean: number };
type Grab = {
  id: number; touch: boolean; startX: number; startY: number;
  x: number; y: number; dx: number; dy: number;
  px: number; py: number; vx: number; vy: number; // smoothed pointer speed
  ball: Ball | null; // null until a press on the pile turns into a roll
  whole: boolean; // moving the whole snowman
  lifted: boolean; moved: boolean;
};

const MAX_LOOSE = 6;
const MAX_STACK = 3;
const WOBBLE = 0.9; // seconds an overloaded stack sways before it falls
const GRAVITY = 1500;
const TIP = 0.4; // radians a snowman can lean before it goes over
const LINKS = "a,button,input,textarea,select,label,summary,[role=button],header";

/**
 * Snowballs made from the pile: press and drag to roll one, lift it, and drop
 * it on another to stack them. Two or three stacked balls become a snowman, each
 * the size it was rolled; a fourth brings the lot down into a mound of snow.
 * Things have momentum: flung balls fly and roll on, and a snowman dragged too
 * fast tips over backwards into loose balls.
 * Page controls always win over the snow, and vertical swipes still scroll.
 */
export function createSnowballs(pile: Pile, texture: HTMLCanvasElement) {
  let loose: Ball[] = [];
  let men: Man[] = []; // oldest first
  let tumbling: Ball[] = []; // falling from a collapsed snowman
  let grab: Grab | null = null;
  let played = false;
  let suppressClick = false;
  let pattern: CanvasPattern | null = null;

  const maxR = () => (pile.width() < 700 ? 28 : 44);
  /** Drag speed in px/s per radian of lean; small screens leave less run-up. */
  const tipSpeed = () => (pile.width() < 700 ? 1200 : 2000);
  const maxMen = () => (pile.width() < 700 ? 4 : 8);
  const restY = (b: Ball) => pile.height() - pile.depth(b.x) - b.r * 0.8;
  /** How far the face, arms and scarf have faded in. */
  const dress = (m: Man) =>
    m.fall !== null ? 1 : clamp((m.age - (m.balls.length === MAX_STACK ? 0.4 : 2.5)) / 0.6, 0, 1);

  const makeBall = (x: number, r: number): Ball => {
    const b: Ball = {
      x, y: 0, r, vx: 0, vy: 0, rot: 0, roll: 0, free: 0,
      dents: Array.from({ length: 7 }, () => ({ a: rnd(0, 6.3), d: rnd(0.2, 0.8), r: rnd(0.08, 0.2) })),
    };
    b.y = restY(b);
    return b;
  };

  const crumble = (b: Ball) => {
    loose = loose.filter((o) => o !== b);
    pile.heap(b.x, b.r * 0.5, Math.max(3, b.r / 4));
    pile.puff(b.x, b.y, rnd(-1, 1), 8);
  };

  const rollBy = (b: Ball, dx: number, grow: boolean) => {
    b.x = clamp(b.x + dx, b.r, pile.width() - b.r);
    b.rot += dx / b.r;
    if (!grow || b.r >= maxR()) return;
    const area = pile.scoop(b.x, Math.max(6, b.r * 0.8), Math.min(0.6, Math.abs(dx) / 14));
    b.r = Math.min(maxR(), Math.sqrt(b.r * b.r + (area * 0.85) / Math.PI));
  };

  const hitBall = (x: number, y: number, pad: number) => {
    const hit = (b: Ball) => Math.hypot(b.x - x, b.y - y) < b.r + pad;
    for (let i = loose.length - 1; i >= 0; i--) if (hit(loose[i])) return { ball: loose[i], man: null };
    for (let i = men.length - 1; i >= 0; i--) {
      const ball = men[i].fall === null && [...men[i].balls].reverse().find(hit);
      if (ball) return { ball, man: men[i] };
    }
    return null;
  };
  const onPile = (x: number, y: number) => {
    const d = pile.depth(x);
    return d > 2 && y > pile.height() - Math.max(d, 10) - 4;
  };
  const blocked = (target: EventTarget | null) =>
    document.body.style.overflow === "hidden" || (target instanceof Element && !!target.closest(LINKS));

  /** Joins a falling ball to the snowman or loose ball it lands on. */
  const tryStack = (b: Ball) => {
    const landsOn = (o: Ball) =>
      o !== b && o !== grab?.ball && Math.abs(b.x - o.x) < o.r * 0.9 + 6 && b.y < o.y && b.y + b.r * 0.6 >= o.y - o.r;

    let man = men.find((m) => m.fall === null && landsOn(m.balls[m.balls.length - 1]));
    if (man) {
      man.balls.push(b);
    } else {
      const under = loose.find(landsOn);
      if (!under) return false;
      loose = loose.filter((o) => o !== under);
      man = { balls: [under, b], age: 0, fall: null, lean: 0 };
      men.push(man);
      // Room for only so many: the oldest turns back into snow
      if (men.length > maxMen()) collapse(men[0]);
    }
    loose = loose.filter((o) => o !== b);
    man.balls.forEach((o) => (o.vx = o.vy = 0));
    man.age = 0;
    if (man.balls.length > MAX_STACK) {
      man.fall = WOBBLE; // one too many: it sways, then comes down
    } else {
      // Largest at the bottom, whatever order they were stacked in
      const { x } = man.balls[0];
      man.balls.sort((p, q) => q.r - p.r);
      man.balls[0].x = x;
    }
    pile.puff(b.x, b.y + b.r, 0, 8);
    return true;
  };

  /** Breaks a snowman up; its balls tumble down and burst into a mound. */
  const collapse = (man: Man) => {
    men = men.filter((m) => m !== man);
    if (grab && man.balls.includes(grab.ball as Ball)) release();
    const dir = Math.random() < 0.5 ? -1 : 1;
    man.balls.forEach((b, i) => {
      b.vx = dir * i * rnd(28, 45);
      b.vy = i ? -rnd(30, 90) : 0;
      tumbling.push(b);
    });
  };

  /** Tips a snowman over sideways; its balls survive and roll apart. */
  const topple = (man: Man, dir: number) => {
    men = men.filter((m) => m !== man);
    if (grab?.ball === man.balls[0]) release();
    man.balls.forEach((b, i) => {
      b.vx = dir * i * rnd(110, 150);
      b.vy = i ? 1 : 0;
      b.free = 1.5;
      loose.push(b);
    });
    while (loose.length > MAX_LOOSE) crumble(loose.reduce((a, b) => (b.r < a.r ? b : a)));
  };

  const release = () => {
    const g = grab;
    grab = null;
    if (!g) return;
    document.documentElement.classList.remove("snow-grabbing");
    if (g.moved) {
      suppressClick = true;
      window.setTimeout(() => (suppressClick = false), 0);
    }
    const b = g.ball;
    if (!b || g.whole) return;
    if (b.r < 6) {
      crumble(b);
      return;
    }
    // Let go mid-swing and it keeps going
    b.vx = clamp(g.vx * 0.8, -1100, 1100);
    b.vy = g.lifted ? clamp(g.vy * 0.8, -800, 800) : 0;
  };

  /** A press on the pile becomes a roll once it moves sideways. */
  const drag = (x: number, y: number) => {
    const g = grab;
    if (!g) return;
    g.x = x;
    g.y = y;
    const dx = x - g.startX;
    const dy = y - g.startY;
    if (!g.moved && Math.hypot(dx, dy) > 3) g.moved = true;
    if (g.ball || Math.hypot(dx, dy) < 5) return;
    if (g.touch && Math.abs(dy) > Math.abs(dx)) {
      grab = null; // a vertical swipe: let the page scroll
      return;
    }
    if (loose.length >= MAX_LOOSE) crumble(loose.reduce((a, b) => (b.r < a.r ? b : a)));
    g.ball = makeBall(g.startX, 4);
    loose.push(g.ball);
  };

  const onDown = (e: PointerEvent) => {
    if (grab || e.button !== 0 || blocked(e.target)) return;
    const touch = e.pointerType !== "mouse";
    const hit = hitBall(e.clientX, e.clientY, touch ? 10 : 3);
    if (!hit && !onPile(e.clientX, e.clientY)) return;
    played = true;
    let ball = hit?.ball ?? null;
    let whole = false;
    if (hit?.man) {
      const { man } = hit;
      if (dress(man) === 0 && ball === man.balls[man.balls.length - 1]) {
        // Not a snowman yet: the top ball can be taken off again
        man.balls.pop();
        man.age = 0;
        if (man.balls.length === 1) {
          loose.push(man.balls[0]);
          men = men.filter((m) => m !== man);
        }
        loose.push(hit.ball);
      } else {
        whole = true;
        ball = man.balls[0];
      }
    }
    if (ball) {
      ball.roll = 0;
      ball.free = 0;
      ball.vx = ball.vy = 0;
    }
    grab = {
      id: e.pointerId, touch, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY,
      dx: ball ? ball.x - e.clientX : 0, dy: ball ? ball.y - e.clientY : 0,
      px: e.clientX, py: e.clientY, vx: 0, vy: 0,
      ball, whole, lifted: false, moved: false,
    };
    document.documentElement.classList.add("snow-grabbing");
  };
  const onMove = (e: PointerEvent) => {
    if (grab) {
      if (e.pointerId !== grab.id) return;
      if (!grab.touch && e.buttons === 0) release();
      else drag(e.clientX, e.clientY);
      return;
    }
    if (e.pointerType !== "mouse") return;
    const can = !blocked(e.target) && (!!hitBall(e.clientX, e.clientY, 3) || onPile(e.clientX, e.clientY));
    document.documentElement.classList.toggle("snow-grab", can);
  };
  const onUp = (e: PointerEvent) => {
    if (grab && e.pointerId === grab.id) release();
  };
  // Stops text selection and focus changes while snow is held
  const onMouseDown = (e: MouseEvent) => {
    if (grab) e.preventDefault();
  };
  // Runs before the browser commits to scrolling, so it decides scroll or roll
  const onTouchMove = (e: TouchEvent) => {
    if (!grab?.touch) return;
    const t = e.touches[0];
    if (!grab.ball && t) drag(t.clientX, t.clientY);
    if (grab?.ball && e.cancelable) e.preventDefault();
  };
  const onClick = (e: MouseEvent) => {
    if (!suppressClick) return;
    suppressClick = false;
    e.preventDefault();
    e.stopPropagation();
  };

  window.addEventListener("pointerdown", onDown);
  window.addEventListener("pointermove", onMove, { passive: true });
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
  window.addEventListener("blur", release);
  window.addEventListener("mousedown", onMouseDown);
  window.addEventListener("touchmove", onTouchMove, { passive: false });
  window.addEventListener("click", onClick, true);

  const step = (dt: number) => {
    if (dt <= 0) return;
    // One small ball rolls by itself once, to show the snow can be played with
    if (!played && pile.depth(pile.width() * 0.62) > 5) {
      played = true;
      const b = makeBall(pile.width() * 0.62, 5);
      b.roll = Math.min(150, pile.width() * 0.25);
      loose.push(b);
    }

    const g = grab;
    const held = g?.ball ?? null;
    if (g) {
      const k = 1 - Math.exp(-14 * dt);
      g.vx += ((g.x - g.px) / dt - g.vx) * k;
      g.vy += ((g.y - g.py) / dt - g.vy) * k;
      g.px = g.x;
      g.py = g.y;
    }
    if (g && held) {
      const tx = clamp(g.x + g.dx, held.r, pile.width() - held.r);
      const ty = g.y + g.dy;
      const rest = restY(held);
      if (!g.lifted && ty < rest - 18) g.lifted = true;
      else if (g.lifted && ty > rest - 4) g.lifted = false;
      const follow = 1 - Math.exp(-22 * dt);
      const dx = (tx - held.x) * follow;
      if (g.lifted) {
        held.x += dx;
        held.y += (ty - held.y) * follow;
      } else {
        // Short hops, so a fast drag still collects snow all along its path
        const hops = Math.max(1, Math.ceil(Math.abs(dx) / 8));
        for (let i = 0; i < hops; i++) rollBy(held, dx / hops, !g.whole);
        held.y += (restY(held) - held.y) * follow;
      }
      held.vx = held.vy = 0;
    }

    const bases = new Set(men.map((m) => m.balls[0]));
    for (const b of [...loose, ...bases]) {
      if (b === held) continue;
      b.free = Math.max(0, b.free - dt);
      if (b.roll > 0) {
        const d = Math.min(b.roll, (25 + b.roll * 0.5) * dt);
        b.roll = b.roll < 0.5 ? 0 : b.roll - d;
        rollBy(b, d, true);
      }
      const rest = restY(b);
      const inAir = b.y < rest - 1 || b.vy < 0;
      if (b.vx) {
        if (inAir) {
          b.x += b.vx * dt;
          b.rot += (b.vx / b.r) * dt;
        } else {
          rollBy(b, b.vx * dt, !bases.has(b));
          b.vx *= Math.exp(-2.4 * dt);
          if (Math.abs(b.vx) < 6) b.vx = 0;
        }
        // Soft bounce off the sides of the screen
        const wall = clamp(b.x, b.r, pile.width() - b.r);
        if (b.x !== wall || ((wall === b.r || wall === pile.width() - b.r) && b.vx * (wall - pile.width() / 2) > 0)) {
          b.x = wall;
          b.vx *= -0.4;
        }
      }
      if (inAir) {
        b.vy += GRAVITY * dt;
        b.y += b.vy * dt;
        if (!bases.has(b) && b.vy > 0 && b.free === 0 && tryStack(b)) continue;
        const ground = restY(b);
        if (b.y >= ground) {
          if (b.vy > 250) pile.puff(b.x, pile.height() - pile.depth(b.x), Math.sign(b.vx), 10);
          b.y = ground;
          b.vy = 0;
        }
      } else {
        b.y = restY(b);
        b.vy = 0;
      }
    }

    // Balls on the ground push each other apart instead of overlapping
    const ground = [...loose, ...men.map((m) => m.balls[0])];
    for (let i = 0; i < ground.length; i++) {
      for (let j = i + 1; j < ground.length; j++) {
        const a = ground[i];
        const b = ground[j];
        const gap = a.r + b.r - Math.hypot(a.x - b.x, a.y - b.y);
        const airborne = (o: Ball) => (o === held ? !!g?.lifted : o.y < restY(o) - 2);
        if (gap <= 0 || airborne(a) || airborne(b)) continue;
        const dir = a.x < b.x ? 1 : -1;
        const push = Math.min(gap, 240 * dt);
        const fixed = (o: Ball) => o === held || (held !== null && bases.has(o));
        if (!fixed(a)) rollBy(a, (-dir * push) / (fixed(b) ? 1 : 2), false);
        if (!fixed(b)) rollBy(b, (dir * push) / (fixed(a) ? 1 : 2), false);
      }
    }

    const settle = 1 - Math.exp(-16 * dt);
    for (const man of [...men]) {
      man.age += dt;
      if (man.fall !== null && (man.fall -= dt) <= 0) {
        collapse(man);
        continue;
      }
      // Dragged one way, the top lags behind and leans the other way
      const speed = g?.whole && held === man.balls[0] ? g.vx : 0;
      man.lean += (-speed / tipSpeed() - man.lean) * (1 - Math.exp(-9 * dt));
      if (Math.abs(man.lean) > TIP) {
        topple(man, Math.sign(man.lean));
        continue;
      }
      const sway = man.fall === null ? 0 : Math.sin(man.age * 13) * man.age * 9;
      for (let i = 1; i < man.balls.length; i++) {
        const under = man.balls[i - 1];
        const b = man.balls[i];
        const gap = (under.r + b.r) * 0.82;
        const lean = man.lean * (0.5 + i * 0.5);
        b.x += (under.x + Math.sin(lean) * gap + sway - b.x) * settle;
        b.y += (under.y - Math.cos(lean) * gap - b.y) * settle;
        b.rot *= 1 - settle;
      }
    }

    tumbling = tumbling.filter((b) => {
      b.vy += GRAVITY * dt;
      b.x = clamp(b.x + b.vx * dt, b.r, pile.width() - b.r);
      b.y += b.vy * dt;
      b.rot += (b.vx / b.r) * dt;
      if (b.y < restY(b)) return true;
      pile.mound(b.x, Math.PI * b.r * b.r, b.r * 1.5);
      pile.puff(b.x, pile.height() - pile.depth(b.x), 0, 14);
      return false;
    });
  };

  const drawBall = (cx: CanvasRenderingContext2D, b: Ball) => {
    cx.save();
    cx.translate(b.x, b.y);
    cx.fillStyle = "rgba(58,52,44,0.12)";
    cx.beginPath();
    cx.arc(0, 1.5, b.r + 2, 0, 7);
    cx.fill();
    // Lit from the upper left, like the pile
    const g = cx.createRadialGradient(-b.r * 0.35, -b.r * 0.4, b.r * 0.1, 0, 0, b.r);
    g.addColorStop(0, "#ffffff");
    g.addColorStop(0.55, "#f7f7f6");
    g.addColorStop(1, "#cfcecb");
    cx.fillStyle = g;
    cx.beginPath();
    cx.arc(0, 0, b.r, 0, 7);
    cx.fill();
    cx.clip();
    cx.rotate(b.rot);
    cx.fillStyle = "rgba(110,107,102,0.035)";
    for (const d of b.dents) {
      cx.beginPath();
      cx.arc(Math.cos(d.a) * d.d * b.r, Math.sin(d.a) * d.d * b.r, d.r * b.r, 0, 7);
      cx.fill();
    }
    pattern ??= cx.createPattern(texture, "repeat");
    if (pattern) {
      cx.globalAlpha = 0.5;
      cx.fillStyle = pattern;
      cx.fillRect(-b.r, -b.r, b.r * 2, b.r * 2);
    }
    cx.restore();
  };

  const dot = (cx: CanvasRenderingContext2D, x: number, y: number, r: number) => {
    cx.beginPath();
    cx.arc(x, y, r, 0, 7);
    cx.fill();
  };

  const drawArms = (cx: CanvasRenderingContext2D, body: Ball) => {
    cx.strokeStyle = "#6b4a2f";
    cx.lineCap = "round";
    for (const s of [-1, 1]) {
      const at = (u: number, v: number): [number, number] => [body.x + s * body.r * u, body.y - body.r * v];
      cx.lineWidth = Math.max(1.5, body.r * 0.11);
      cx.beginPath();
      cx.moveTo(...at(0.7, 0.2));
      cx.lineTo(...at(1.95, 0.85));
      cx.stroke();
      cx.lineWidth *= 0.7;
      cx.beginPath();
      cx.moveTo(...at(1.6, 0.67));
      cx.lineTo(...at(1.75, 1.1));
      cx.moveTo(...at(1.7, 0.72));
      cx.lineTo(...at(2.1, 0.6));
      cx.stroke();
    }
  };

  const drawFace = (cx: CanvasRenderingContext2D, head: Ball, body: Ball) => {
    const { x, y, r } = head;
    cx.fillStyle = "#2a2622";
    for (const v of [0.05, 0.42]) dot(cx, body.x, body.y + body.r * v, Math.max(1.2, body.r * 0.08));
    // Scarf in the brand gold
    const neck = y + r * 0.74;
    const gold = cx.createLinearGradient(x - r, 0, x + r, 0);
    gold.addColorStop(0, "#d9a044");
    gold.addColorStop(0.6, "#c6892c");
    gold.addColorStop(1, "#a85221");
    cx.fillStyle = gold;
    cx.save();
    cx.translate(x + r * 0.42, neck);
    cx.rotate(-0.18);
    cx.fillRect(-r * 0.17, 0, r * 0.36, r * 0.95);
    cx.restore();
    cx.beginPath();
    cx.ellipse(x, neck, r * 0.86, r * 0.24, 0, 0, 7);
    cx.fill();

    cx.fillStyle = "#2a2622";
    for (const s of [-1, 1]) dot(cx, x + s * r * 0.3, y - r * 0.22, Math.max(1.3, r * 0.1));
    for (let i = -2; i <= 2; i++) dot(cx, x + i * r * 0.15, y + r * (0.42 - i * i * 0.035), Math.max(0.8, r * 0.05));
    cx.fillStyle = "#e0822a";
    cx.beginPath();
    cx.moveTo(x - r * 0.04, y - r * 0.08);
    cx.lineTo(x + r * 0.72, y + r * 0.12);
    cx.lineTo(x - r * 0.04, y + r * 0.16);
    cx.closePath();
    cx.fill();
  };

  const draw = (cx: CanvasRenderingContext2D) => {
    for (const man of men) {
      const shown = dress(man);
      const head = Math.min(man.balls.length, MAX_STACK) - 1;
      cx.globalAlpha = shown;
      drawArms(cx, man.balls[head - 1]);
      cx.globalAlpha = 1;
      for (const b of man.balls) drawBall(cx, b);
      cx.globalAlpha = shown;
      drawFace(cx, man.balls[head], man.balls[head - 1]);
      cx.globalAlpha = 1;
    }
    for (const b of [...tumbling, ...loose]) drawBall(cx, b);
  };

  const destroy = () => {
    window.removeEventListener("pointerdown", onDown);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
    window.removeEventListener("blur", release);
    window.removeEventListener("mousedown", onMouseDown);
    window.removeEventListener("touchmove", onTouchMove);
    window.removeEventListener("click", onClick, true);
    document.documentElement.classList.remove("snow-grab", "snow-grabbing");
  };

  /** Keeps everything on screen after the window changes width. */
  const resize = () => {
    for (const b of [...loose, ...men.flatMap((m) => m.balls)]) {
      b.r = Math.min(b.r, maxR());
      b.x = clamp(b.x, b.r, pile.width() - b.r);
    }
  };

  return { step, draw, destroy, resize, holding: () => grab !== null };
}
