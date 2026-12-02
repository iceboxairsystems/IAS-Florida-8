/**
 * The IAS 3D model of a home or building: a TypeScript port of the owner's
 * reference code, docs/model3d-kit/model3d.js (see docs/model3d-kit/SPEC.md).
 * Every number, color, formula and behavior is the reference's. The only
 * changes are mechanical, so it fits a single-page React app:
 *
 *  1. `mountModel3d(canvas, data, { onOpen })` takes the canvas and the data
 *     instead of reading #model and #model-data from the document once.
 *  2. It returns `dispose()`, which cancels the animation frame and removes
 *     every listener it added (pages unmount in the app).
 *  3. A tap calls `onOpen(unit.url)` instead of setting `location.href`, so the
 *     app navigates with React Router.
 *  4. Types for TypeScript; the reference's unused `flat()` helper is left out;
 *     a missing 2D context makes it do nothing (like a missing element did).
 *
 * Reduced motion behaves the same: no turning by itself and no pulsing glow;
 * it draws once, and again on mouse move and resize.
 */

export type Model3dSpot = 'inside' | 'attic' | 'outside' | 'roof';
export type Model3dConditionKey = 'good' | 'watch' | 'repair' | '';

export interface Model3dUnit {
  id: string | number;
  name: string;
  where: string | null;
  spot: Model3dSpot;
  floor: number;
  condition: Model3dConditionKey;
  /** Condition in the customer's language, shown on hover ("name: label"). */
  label: string;
  /** Opened on tap. */
  url: string;
}

export interface Model3dData {
  shape: string;
  floors: number;
  units: Model3dUnit[];
}

export interface Model3dOptions {
  /** Called with the tapped unit's url. */
  onOpen: (url: string) => void;
}

type Point = [number, number, number];
type Projected = [number, number, number];

interface Face {
  pts: Point[];
  color: string;
  alpha: number;
  edge: string;
  n: [number, number, number];
  floor?: boolean;
  deco?: boolean;
  unit?: Model3dUnit;
}
type FaceOptions = Partial<Omit<Face, 'pts' | 'color'>>;

interface Hit {
  q: Projected[];
  u: Model3dUnit;
}

/** Same colors as the reference: good green, watch amber, repair red, not checked grey. */
export const LAMP: Record<string, string> = { good: '#10b981', watch: '#f59e0b', repair: '#f43f5e', '': '#94a3b8' };

export function mountModel3d(canvas: HTMLCanvasElement, data: Model3dData, { onOpen }: Model3dOptions): () => void {
  const context = canvas.getContext('2d');
  if (!context) return () => {};
  const ctx: CanvasRenderingContext2D = context;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let yaw = -0.65,
    pitch = 0.5,
    faces: Face[] = [],
    hits: Hit[] = [];

  // ---- shapes ----
  function poly(pts: Point[], color: string, o: FaceOptions & { n: Face['n'] }) {
    faces.push(Object.assign({ pts, color, alpha: 1, edge: 'rgba(186,230,253,.35)' }, o));
  }
  function box(x: number, y: number, z: number, w: number, d: number, h: number, color: string, o: FaceOptions) {
    const X = x + w,
      Y = y + d,
      Z = z + h,
      p = (a: number, b: number, c: number): Point => [a, b, c];
    poly([p(x, y, z), p(X, y, z), p(X, y, Z), p(x, y, Z)], color, { n: [0, -1, 0], ...o });
    poly([p(X, y, z), p(X, Y, z), p(X, Y, Z), p(X, y, Z)], color, { n: [1, 0, 0], ...o });
    poly([p(X, Y, z), p(x, Y, z), p(x, Y, Z), p(X, Y, Z)], color, { n: [0, 1, 0], ...o });
    poly([p(x, Y, z), p(x, y, z), p(x, y, Z), p(x, Y, Z)], color, { n: [-1, 0, 0], ...o });
    poly([p(x, y, Z), p(X, y, Z), p(X, Y, Z), p(x, Y, Z)], color, { n: [0, 0, 1], ...o });
  }
  function gable(x: number, y: number, z: number, w: number, d: number, h: number, color: string) {
    const m = y + d / 2,
      X = x + w,
      Y = y + d,
      o = { alpha: 0.5 };
    poly([[x, y, z], [X, y, z], [X, m, z + h], [x, m, z + h]], color, { n: [0, -0.8, 0.6], ...o });
    poly([[X, Y, z], [x, Y, z], [x, m, z + h], [X, m, z + h]], color, { n: [0, 0.8, 0.6], ...o });
    poly([[x, Y, z], [x, y, z], [x, m, z + h]], color, { n: [-1, 0, 0], ...o });
    poly([[X, y, z], [X, Y, z], [X, m, z + h]], color, { n: [1, 0, 0], ...o });
  }

  const S = data.shape,
    floors = Math.max(1, data.floors);
  const shown = Math.min(floors, 14),
    per = floors / shown; // a 40-floor tower is drawn with 14 slabs
  const sizes: Record<string, [number, number, number]> = {
    house: [7, 5.4, 2.3],
    townhouse: [4, 6, 2.3],
    condo: [5.4, 4.6, 1.9],
    office: [8, 6, 1.9],
    tower: [5, 5, 1],
    store: [8.5, 5.5, 2.8],
    warehouse: [10, 6.5, 3.2],
  };
  const size = sizes[S] || [7, 5.4, 2.3];
  const [W, D] = size,
    H = shown > 4 ? Math.max(0.8, 9 / shown) : size[2],
    top = H * shown;
  const x0 = -W / 2,
    y0 = -D / 2;

  function build() {
    faces = [];
    const R = Math.max(W, D) * 0.85;
    poly([[-R, -R, -0.06], [R, -R, -0.06], [R, R, -0.06], [-R, R, -0.06]], '#0f3a2e', {
      alpha: 0.55,
      edge: 'rgba(125,211,252,.18)',
      n: [0, 0, 1],
      floor: true,
    });
    for (let f = 0; f < shown; f++) {
      box(x0, y0, f * H, W, D, H - 0.06, S === 'tower' || S === 'office' ? '#2b6cb0' : '#e2e8f0', { alpha: 0.26 });
      // windows and doors
      const n = Math.max(2, Math.round(W / 1.7)),
        z = f * H + H * 0.34,
        zt = f * H + H * 0.76;
      for (let i = 0; i < n; i++) {
        const a = x0 + (W * (i + 0.25)) / n,
          b = x0 + (W * (i + 0.75)) / n;
        if (f === 0 && i === Math.floor(n / 2)) {
          poly([[a, y0 - 0.02, 0], [b, y0 - 0.02, 0], [b, y0 - 0.02, H * 0.72], [a, y0 - 0.02, H * 0.72]], '#fb923c', {
            alpha: 0.85,
            n: [0, -1, 0],
            deco: true,
          });
          continue;
        }
        poly([[a, y0 - 0.02, z], [b, y0 - 0.02, z], [b, y0 - 0.02, zt], [a, y0 - 0.02, zt]], '#7dd3fc', { alpha: 0.75, n: [0, -1, 0], deco: true });
        poly([[a, -y0 + 0.02, z], [b, -y0 + 0.02, z], [b, -y0 + 0.02, zt], [a, -y0 + 0.02, zt]], '#7dd3fc', { alpha: 0.6, n: [0, 1, 0], deco: true });
      }
    }
    const peaked = S === 'house' || S === 'townhouse';
    if (peaked) gable(x0 - 0.3, y0 - 0.3, top, W + 0.6, D + 0.6, 1.9, '#c2410c');
    else if (S !== 'condo') box(x0 - 0.1, y0 - 0.1, top - 0.02, W + 0.2, D + 0.2, 0.16, '#475569', { alpha: 0.55 });
    // units
    const groups: Record<string, Model3dUnit[]> = {};
    data.units.forEach((u) => {
      const k = u.spot + (u.spot === 'inside' ? u.floor : '');
      (groups[k] = groups[k] || []).push(u);
    });
    Object.values(groups).forEach((list) =>
      list.forEach((u, i) => {
        const n = list.length,
          cols = Math.max(1, Math.ceil(Math.sqrt((n * W) / D))),
          rows = Math.ceil(n / cols);
        const cx = x0 + (W * ((i % cols) + 0.5)) / cols,
          cy = y0 + (D * (Math.floor(i / cols) + 0.5)) / rows,
          s = Math.min(0.95, (W / cols) * 0.55);
        let z = 0,
          x = cx,
          y = cy;
        if (u.spot === 'outside') {
          x = x0 + W + 0.9 + Math.floor(i / 4) * 1.2;
          y = y0 + 0.5 + (i % 4) * 1.25;
        } else if (u.spot === 'roof') z = top + (peaked ? 1.9 : 0.16);
        else if (u.spot === 'attic') z = peaked ? top + 0.25 : top - H * 0.4;
        else z = Math.min(shown - 1, Math.floor((Math.min(u.floor, floors) - 1) / per)) * H + 0.05;
        box(x - s / 2, y - s / 2, z, s, s, Math.min(s, H * 0.75), LAMP[u.condition] || LAMP['']!, { alpha: 0.97, unit: u, edge: '#fff' });
      }),
    );
  }

  // ---- drawing ----
  let scale = 1,
    cx = 0,
    cy = 0;
  function project(p: Point): Projected {
    const c = Math.cos(yaw),
      s = Math.sin(yaw),
      x = p[0] * c - p[1] * s,
      y = p[0] * s + p[1] * c,
      z = p[2] - top / 2;
    const cp = Math.cos(pitch),
      sp = Math.sin(pitch);
    return [cx + x * scale, cy - (z * cp + y * sp) * scale + 0, y * cp - z * sp];
  }
  const mix = (hex: string, k: number): [number, number, number] => {
    const n = parseInt(hex.slice(1), 16),
      f = (v: number) => Math.max(0, Math.min(255, Math.round(v * k)));
    return [f(n >> 16), f((n >> 8) & 255), f(n & 255)];
  };
  function draw(t: number) {
    const r = canvas.getBoundingClientRect(),
      dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(r.width * dpr) || canvas.height !== Math.round(r.height * dpr)) {
      canvas.width = Math.round(r.width * dpr);
      canvas.height = Math.round(r.height * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, r.width, r.height);
    const extra = data.units.some((u) => u.spot === 'outside') ? 2 : 0;
    scale = Math.min(r.width / (Math.hypot(W, D) + 1.2 + extra), r.height / (top + Math.hypot(W, D) * 0.62 + 3));
    cx = r.width / 2 - extra * 0.2 * scale;
    cy = r.height / 2 + scale * 0.4;
    hits = [];
    const list = faces
      .map((f) => {
        const q = f.pts.map(project),
          depth = q.reduce((a, p) => a + p[2], 0) / q.length;
        const c = Math.cos(yaw),
          s = Math.sin(yaw),
          ny = f.n[0] * s + f.n[1] * c,
          nz = f.n[2];
        return {
          f,
          q,
          depth: depth + (f.floor ? 1000 : 0) - (f.unit ? 0.9 : 0) - (f.deco ? 0.02 : 0),
          facing: ny * Math.cos(pitch) - nz * Math.sin(pitch),
        };
      })
      .filter((o) => o.f.floor || (o.f.unit || o.f.deco ? o.facing < 0 : true))
      .sort((a, b) => b.depth - a.depth);
    list.forEach((o) => {
      const { f, q } = o,
        light = 0.62 + 0.38 * Math.max(0, -o.facing) + (f.n[2] > 0.5 ? 0.12 : 0),
        [R, G, B] = mix(f.color, light);
      ctx.beginPath();
      q.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
      ctx.closePath();
      ctx.shadowBlur = 0;
      if (f.unit && f.unit.condition === 'repair' && !calm) {
        ctx.shadowColor = '#f43f5e';
        ctx.shadowBlur = 12 + 9 * Math.sin((t || 0) / 320);
      }
      ctx.fillStyle = `rgba(${R},${G},${B},${f.alpha})`;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = f.unit ? 1.4 : 0.8;
      ctx.strokeStyle = f.edge;
      ctx.stroke();
      if (f.unit) hits.push({ q, u: f.unit });
    });
    if (over) {
      ctx.font = '600 14px Manrope, system-ui, sans-serif';
      const text = `${over.name}: ${over.label}`,
        w = ctx.measureText(text).width + 22;
      ctx.fillStyle = 'rgba(5,11,20,.94)';
      ctx.fillRect(r.width / 2 - w / 2, 12, w, 32);
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.fillText(text, r.width / 2, 33);
      ctx.textAlign = 'left';
    }
  }

  // ---- touch ----
  let down: [number, number, number, number] | null = null,
    over: Model3dUnit | null = null,
    moved = 0,
    idle = true;
  const inside = (q: Projected[], x: number, y: number) => {
    let a = false;
    for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
      const qi = q[i]!,
        qj = q[j]!;
      if (qi[1] > y !== qj[1] > y && x < ((qj[0] - qi[0]) * (y - qi[1])) / (qj[1] - qi[1]) + qi[0]) a = !a;
    }
    return a;
  };
  const spot = (e: PointerEvent): Model3dUnit | undefined => {
    const r = canvas.getBoundingClientRect(),
      x = e.clientX - r.left,
      y = e.clientY - r.top;
    let best = hits
      .slice()
      .reverse()
      .find((h) => inside(h.q, x, y));
    if (!best) {
      let d = 26;
      hits.forEach((h) => {
        const mx = h.q.reduce((a, p) => a + p[0], 0) / h.q.length,
          my = h.q.reduce((a, p) => a + p[1], 0) / h.q.length,
          k = Math.hypot(mx - x, my - y);
        if (k < d) {
          d = k;
          best = h;
        }
      });
    }
    return best && best.u;
  };

  const onDown = (e: PointerEvent) => {
    down = [e.clientX, e.clientY, yaw, pitch];
    moved = 0;
    idle = false;
    canvas.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    if (!down) {
      over = spot(e) || null;
      return;
    }
    moved = Math.max(moved, Math.hypot(e.clientX - down[0], e.clientY - down[1]));
    yaw = down[2] + (e.clientX - down[0]) / 130;
    pitch = Math.max(0.15, Math.min(1.2, down[3] + (e.clientY - down[1]) / 220));
  };
  const onUp = (e: PointerEvent) => {
    const tap = down && moved < 7;
    down = null;
    if (tap) {
      const u = spot(e);
      if (u) onOpen(u.url);
    }
  };
  const onCancel = () => {
    down = null;
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  build();

  let frame = 0;
  let once: (() => void) | null = null;
  if (calm) {
    once = () => draw(0);
    once();
    canvas.addEventListener('pointermove', once);
    window.addEventListener('resize', once);
  } else {
    let lastT = 0;
    const loop = (t: number) => {
      if (idle && !document.hidden) yaw += Math.min(40, t - lastT) * 0.00013;
      lastT = t;
      draw(t);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
  }

  return () => {
    cancelAnimationFrame(frame);
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('pointercancel', onCancel);
    if (once) {
      canvas.removeEventListener('pointermove', once);
      window.removeEventListener('resize', once);
    }
  };
}
