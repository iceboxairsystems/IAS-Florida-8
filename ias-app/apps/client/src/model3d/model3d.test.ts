import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PortalModel3dDto } from '@ias/shared';
import { buildModel3dData, homeModelAnchor, unitUrl } from './data';
import { mountModel3d, type Model3dData } from './model3d';

/** A 2D context that records the filled polygons (enough to find where each unit is drawn). */
function fakeCanvas(width = 358, height = 340) {
  const fills: { color: string; points: [number, number][] }[] = [];
  let path: [number, number][] = [];
  const ctx = {
    setTransform: () => {},
    clearRect: () => {},
    beginPath: () => {
      path = [];
    },
    moveTo: (x: number, y: number) => path.push([x, y]),
    lineTo: (x: number, y: number) => path.push([x, y]),
    closePath: () => {},
    fill: () => fills.push({ color: ctx.fillStyle, points: path }),
    stroke: () => {},
    fillRect: () => {},
    fillText: () => {},
    measureText: () => ({ width: 80 }),
    fillStyle: '',
    strokeStyle: '',
    shadowBlur: 0,
    shadowColor: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
  };
  const canvas = document.createElement('canvas');
  canvas.getContext = (() => ctx) as unknown as HTMLCanvasElement['getContext'];
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width, height, right: width, bottom: height, x: 0, y: 0, toJSON: () => ({}) });
  canvas.setPointerCapture = () => {};
  return { canvas, ctx, fills };
}

function pointer(type: string, x: number, y: number): Event {
  const event = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  return event;
}

const HOUSE: Model3dData = {
  shape: 'house',
  floors: 1,
  units: [
    { id: 'a', name: 'Air handler', where: 'Garage', spot: 'inside', floor: 1, condition: 'good', label: 'Good', url: '/equipment/a' },
    { id: 'b', name: 'Condenser', where: 'Side yard', spot: 'outside', floor: 1, condition: 'repair', label: 'Needs repair', url: '/equipment/b' },
  ],
};

function reducedMotion(on: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({ matches: on && query.includes('reduce'), media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList,
  );
}

afterEach(() => vi.restoreAllMocks());

describe('mountModel3d (port of docs/model3d-kit/model3d.js)', () => {
  it('draws once with reduced motion, and a tap on a unit opens its page', () => {
    reducedMotion(true);
    const raf = vi.spyOn(window, 'requestAnimationFrame');
    const { canvas, fills } = fakeCanvas();
    const onOpen = vi.fn();
    const dispose = mountModel3d(canvas, HOUSE, { onOpen });
    expect(raf).not.toHaveBeenCalled();
    expect(canvas.width).toBe(358 * Math.min(2, window.devicePixelRatio || 1));

    // The condenser is the red box (#f43f5e, lit): tap the middle of one of its faces.
    const red = fills.find((f) => {
      const m = /^rgba\((\d+),(\d+),(\d+),0\.97\)$/.exec(f.color);
      return Boolean(m && Number(m[1]) > 2 * Number(m[2]) && Number(m[3]) > Number(m[2]));
    });
    expect(red).toBeDefined();
    const cx = red!.points.reduce((a, p) => a + p[0], 0) / red!.points.length;
    const cy = red!.points.reduce((a, p) => a + p[1], 0) / red!.points.length;
    canvas.dispatchEvent(pointer('pointerdown', cx, cy));
    canvas.dispatchEvent(pointer('pointerup', cx, cy));
    expect(onOpen).toHaveBeenCalledWith('/equipment/b');

    // A drag is not a tap.
    onOpen.mockClear();
    canvas.dispatchEvent(pointer('pointerdown', cx, cy));
    canvas.dispatchEvent(pointer('pointermove', cx + 40, cy));
    canvas.dispatchEvent(pointer('pointerup', cx + 40, cy));
    expect(onOpen).not.toHaveBeenCalled();

    // Disposed: taps do nothing any more.
    dispose();
    canvas.dispatchEvent(pointer('pointerdown', cx, cy));
    canvas.dispatchEvent(pointer('pointerup', cx, cy));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('animates with requestAnimationFrame and cancels it on dispose', () => {
    reducedMotion(false);
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 42);
    const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    const { canvas } = fakeCanvas();
    const dispose = mountModel3d(canvas, HOUSE, { onOpen: () => {} });
    expect(raf).toHaveBeenCalledTimes(1);
    dispose();
    expect(cancel).toHaveBeenCalledWith(42);
  });

  it('does nothing without a 2D context', () => {
    const canvas = document.createElement('canvas');
    canvas.getContext = (() => null) as unknown as HTMLCanvasElement['getContext'];
    expect(() => mountModel3d(canvas, HOUSE, { onOpen: () => {} })()).not.toThrow();
  });
});

describe('buildModel3dData', () => {
  it('adds labels in the customer language and links, nothing else', () => {
    const model: PortalModel3dDto = {
      shape: 'townhouse',
      floors: 2,
      units: [
        { id: 'u1', name: null, where: 'Attic', spot: 'attic', floor: 2, condition: 'watch' },
        { id: 'u2', name: 'Condenser', where: null, spot: 'outside', floor: 1, condition: '' },
      ],
    };
    const data = buildModel3dData(
      model,
      { good: 'Bien', watch: 'Hay que vigilarlo', repair: 'Necesita reparación', '': 'Aún sin revisar' },
      () => 'Manejadora',
    );
    expect(data).toEqual({
      shape: 'townhouse',
      floors: 2,
      units: [
        { id: 'u1', name: 'Manejadora', where: 'Attic', spot: 'attic', floor: 2, condition: 'watch', label: 'Hay que vigilarlo', url: '/equipment/u1' },
        { id: 'u2', name: 'Condenser', where: null, spot: 'outside', floor: 1, condition: '', label: 'Aún sin revisar', url: '/equipment/u2' },
      ],
    });
    expect(unitUrl('x')).toBe('/equipment/x');
    expect(homeModelAnchor('p1')).toBe('home-p1');
  });
});
