#!/usr/bin/env node
/**
 * IAS Florida brand assets generator.
 *
 * Run from ias-app/:   npx tsx scripts/brand-assets.mjs
 * (tsx is a repo devDependency: the script imports the TypeScript brand module
 *  so every raster asset is rendered from exactly what the apps draw.)
 *
 * What it does
 * 1. Outlines the wordmark from the self-hosted variable Manrope font
 *    ("IAS" at weight 800, "FLORIDA LLC" at weight 700, see docs/DESIGN.md
 *    § Brand) and writes the logo geometry, as paths in lockup units, to
 *      packages/ui/src/brand/logo-geometry.ts   (apps, stickers, static SVG)
 *      apps/api/src/lib/brand-geometry.ts        (PDF header, pdfkit paths)
 * 2. Renders every raster asset with sharp:
 *    - iOS app icon (1024, opaque, square) and splash screens, both apps
 *    - Android launcher icons (legacy, round, adaptive foreground),
 *      notification icon (white), splash screens, both apps
 *    - Web: favicon.svg/.ico, icon-192/512 (+ maskable), apple-touch-icon
 *    - E-mail: the mark as a small PNG data URI
 *      (apps/api/src/modules/notifications/templates/brand-mark.ts)
 *    - docs/brand/: logo SVGs (dark, on light, mono) + 2000 px PNGs for the owner
 *
 * The official reference is docs/brand/logo-official.jpg (1280 × 640). The
 * proportions below were measured on it: mark 234 px square, arms 22 px, a
 * 5 × 197 px orange bar 28 px after the mark, "IAS" cap height 146 px starting
 * 50 px after the bar, "FLORIDA LLC" cap height 39 px, both left-aligned.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as fontkit from 'fontkit';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rel = (p) => path.join(ROOT, p);

// ─────────────────────────────────────────────────────────────── 1. Geometry

/** Lockup units: the mark is a 100 × 100 square; everything else is relative to it. */
const SPEC = {
  mark: 100,
  /** Arm thickness (measured 0.094 of the mark; 0.1 keeps the arms crisp at 32 px). */
  arm: 10,
  gapMarkBar: 12,
  bar: { width: 2.6, top: 4.5, bottom: 88.3 },
  gapBarText: 21,
  /** "IAS": Manrope 800, emboldened with a same-colour stroke and widened a little
   *  to reach the weight and width of the original (stems ≈ 0.25 of the cap height). */
  ias: {
    text: 'IAS',
    weight: 800,
    cap: 62.4,
    baseline: 65,
    tracking: 0.04,
    scaleX: 1.12,
    stroke: 0.062,
  },
  /** "FLORIDA LLC": Manrope 700, wide tracking like the original (≈ 0.3 em). */
  florida: {
    text: 'FLORIDA LLC',
    weight: 700,
    cap: 16.7,
    baseline: 88.3,
    tracking: 0.3,
    scaleX: 1,
    stroke: 0.038,
  },
};

const FONT_FILE = rel(
  'node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2',
);
const fontBuffer = fs.readFileSync(FONT_FILE);
/** Default instance: character map, kerning and glyph point data. */
const baseFont = fontkit.create(fontBuffer);
const UPM = baseFont.unitsPerEm; // 2000
const CAP_UNITS = baseFont.capHeight; // 1440

/**
 * fontkit can't instantiate a variable WOFF2 (`getVariation()` re-reads the
 * decompressed stream as a TTF), but its variation processor works on any
 * glyph's points: take the default-instance points of the WOFF2 glyph, apply the
 * gvar deltas for the wanted weight, and let the glyph build its own path.
 */
function variedGlyphs(text, weight) {
  const varied = fontkit.create(fontBuffer);
  varied.variationCoords = [weight];
  const processor = varied._variationProcessor;
  const run = baseFont.layout(text);
  return run.glyphs.map((glyph, index) => {
    const data = glyph._decode();
    let pathObj = null;
    if (data && data.points && data.points.length) {
      if (data.numberOfContours < 0)
        throw new Error(`Composite glyph not supported: ${glyph.name}`);
      const Point = Object.getPrototypeOf(data.points[0]).constructor;
      const points = data.points.map((p) => new Point(p.onCurve, p.endContour, p.x, p.y));
      points.push(...glyph._getPhantomPoints(data));
      processor.transformPoints(glyph.id, points);
      const decode = glyph._decode;
      glyph._decode = () => ({ ...data, points: points.slice(0, -4) });
      pathObj = glyph._getPath();
      glyph._decode = decode;
    }
    return {
      name: glyph.name,
      path: pathObj,
      advance: glyph.advanceWidth + processor.getAdvanceAdjustment(glyph.id, varied.HVAR),
      kern: run.positions[index].xAdvance - glyph.advanceWidth,
    };
  });
}

const fmt = (n) => {
  const s = (Math.round(n * 100) / 100).toFixed(2);
  return s.replace(/\.?0+$/, '').replace(/^-0$/, '0');
};

/** Path commands → compact SVG path data. */
function toPathData(pathObj) {
  let d = '';
  for (const { command, args } of pathObj.commands) {
    switch (command) {
      case 'moveTo':
        d += `M${fmt(args[0])} ${fmt(args[1])}`;
        break;
      case 'lineTo':
        d += `L${fmt(args[0])} ${fmt(args[1])}`;
        break;
      case 'quadraticCurveTo':
        d += `Q${fmt(args[0])} ${fmt(args[1])} ${fmt(args[2])} ${fmt(args[3])}`;
        break;
      case 'bezierCurveTo':
        d += `C${args.map(fmt).join(' ')}`;
        break;
      case 'closePath':
        d += 'Z';
        break;
      default:
        throw new Error(`Unknown path command ${command}`);
    }
  }
  return d;
}

/**
 * One line of the wordmark in lockup units: ink left edge at `x`, baseline at
 * `line.baseline`. Returns the baked path and its ink box.
 */
function outlineLine(line, x) {
  const s = line.cap / CAP_UNITS; // font units → lockup units
  const sx = s * line.scaleX;
  const stroke = line.stroke * line.cap;
  const glyphs = variedGlyphs(line.text, line.weight);
  // Advance of every glyph in lockup units (kerning + tracking included).
  let pen = 0;
  const placed = glyphs.map((g) => {
    const at = pen;
    pen += (g.advance + g.kern + line.tracking * UPM) * sx;
    return { ...g, at };
  });
  const inked = placed.filter((g) => g.path);
  const first = inked[0];
  const last = inked[inked.length - 1];
  const inkLeft = first.at + first.path.bbox.minX * sx - stroke / 2;
  const shift = x - inkLeft;
  let d = '';
  for (const g of inked) {
    const baked = g.path.transform(sx, 0, 0, -s, shift + g.at, line.baseline);
    d += toPathData(baked);
  }
  const inkRight = shift + last.at + last.path.bbox.maxX * sx + stroke / 2;
  return {
    path: d,
    strokeWidth: fmt(stroke),
    left: fmt(x),
    right: fmt(inkRight),
    width: fmt(inkRight - x),
    top: fmt(line.baseline - line.cap - stroke / 2),
    baseline: line.baseline,
  };
}

/** The asterisk: four identical bars (0°, 45°, 90°, 135°) as one nonzero-filled path. */
function markPath(size, arm) {
  const c = size / 2;
  const half = arm / 2;
  let d = '';
  for (const deg of [0, 45, 90, 135]) {
    const a = (deg * Math.PI) / 180;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    const vx = -uy;
    const vy = ux;
    const corners = [
      [c - c * ux - half * vx, c - c * uy - half * vy],
      [c + c * ux - half * vx, c + c * uy - half * vy],
      [c + c * ux + half * vx, c + c * uy + half * vy],
      [c - c * ux + half * vx, c - c * uy + half * vy],
    ];
    d += `M${corners.map(([x, y]) => `${fmt(x)} ${fmt(y)}`).join('L')}Z`;
  }
  return d;
}

/** "T" for the IAS Team app-icon badge, centred in a 100 × 100 box. */
function badgeT() {
  const [glyph] = variedGlyphs('T', 800);
  const cap = 56;
  const s = cap / CAP_UNITS;
  const width = (glyph.path.bbox.maxX - glyph.path.bbox.minX) * s;
  const x = 50 - width / 2 - glyph.path.bbox.minX * s;
  return toPathData(glyph.path.transform(s, 0, 0, -s, x, 50 + cap / 2));
}

function buildGeometry() {
  const barX = SPEC.mark + SPEC.gapMarkBar;
  const textX = barX + SPEC.bar.width + SPEC.gapBarText;
  const ias = outlineLine(SPEC.ias, textX);
  const florida = outlineLine(SPEC.florida, textX);
  const textRight = Math.max(Number(ias.right), Number(florida.right));
  return {
    mark: { size: SPEC.mark, arm: SPEC.arm, path: markPath(SPEC.mark, SPEC.arm) },
    bar: {
      x: fmt(barX),
      y: SPEC.bar.top,
      width: SPEC.bar.width,
      height: fmt(SPEC.bar.bottom - SPEC.bar.top),
    },
    ias: { ...ias, left: undefined, right: undefined },
    florida: { ...florida, left: undefined, right: undefined },
    text: {
      x: fmt(textX),
      width: fmt(textRight - textX),
      top: ias.top,
      bottom: SPEC.florida.baseline,
    },
    lockup: { width: fmt(textRight), height: SPEC.mark },
    badgeT: badgeT(),
  };
}

function geometryModule(geometry, who) {
  const json = JSON.stringify(
    geometry,
    (_k, v) => (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v),
    2,
  );
  return `/**
 * GENERATED by scripts/brand-assets.mjs — do not edit by hand.
 * ${who}
 *
 * The official IAS Florida logo in "lockup units": the asterisk mark is a
 * 100 × 100 square at the origin, the orange bar and the two wordmark lines sit
 * to its right. Wordmark glyphs are Manrope outlines (800 for "IAS", 700 for
 * "FLORIDA LLC") with the layout baked in, so they draw the same everywhere.
 * \`strokeWidth\` is a same-colour stroke that gives the letters the weight of
 * the original (stroke-linejoin: round).
 */
export const LOGO_GEOMETRY = ${json} as const;

export type LogoGeometry = typeof LOGO_GEOMETRY;
`;
}

// ───────────────────────────────────────────────────────── 2. Raster helpers

async function png(svg, file, options = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const image = sharp(Buffer.from(svg), { density: options.density ?? 72 });
  await image
    .png({ compressionLevel: 9, palette: options.palette ?? false, ...(options.png ?? {}) })
    .toFile(file);
}

/** ICO container with PNG entries (what every current browser reads). */
function icoFromPngs(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  const dir = Buffer.alloc(16 * entries.length);
  let offset = 6 + dir.length;
  entries.forEach(({ size, data }, i) => {
    dir.writeUInt8(size >= 256 ? 0 : size, i * 16);
    dir.writeUInt8(size >= 256 ? 0 : size, i * 16 + 1);
    dir.writeUInt8(0, i * 16 + 2);
    dir.writeUInt8(0, i * 16 + 3);
    dir.writeUInt16LE(1, i * 16 + 4);
    dir.writeUInt16LE(32, i * 16 + 6);
    dir.writeUInt32LE(data.length, i * 16 + 8);
    dir.writeUInt32LE(offset, i * 16 + 12);
    offset += data.length;
  });
  return Buffer.concat([header, dir, ...entries.map((e) => e.data)]);
}

const APPS = {
  client: { dir: 'apps/client', background: '#050b14', badge: false, name: 'IAS Florida' },
  team: { dir: 'apps/team', background: '#0a1929', badge: true, name: 'IAS Team' },
};

const ANDROID_DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
const ANDROID_SPLASH = {
  drawable: [480, 320],
  'drawable-land-mdpi': [480, 320],
  'drawable-land-hdpi': [800, 480],
  'drawable-land-xhdpi': [1280, 720],
  'drawable-land-xxhdpi': [1600, 960],
  'drawable-land-xxxhdpi': [1920, 1280],
  'drawable-port-mdpi': [320, 480],
  'drawable-port-hdpi': [480, 800],
  'drawable-port-xhdpi': [720, 1280],
  'drawable-port-xxhdpi': [960, 1600],
  'drawable-port-xxxhdpi': [1280, 1920],
};

async function renderApp(key, brand) {
  const app = APPS[key];
  const badge = app.badge ? 'team' : undefined;
  const res = `${app.dir}/android/app/src/main/res`;

  // iOS: one 1024 px icon (opaque, square: iOS rounds it), splash 2732 (×3 scales, same file).
  await png(
    brand.iasAppIconSvg({ size: 1024, background: app.background, badge }),
    rel(`${app.dir}/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png`),
  );
  const iosSplash = brand.iasSplashSvg({
    width: 2732,
    height: 2732,
    background: app.background,
    markScale: 0.24,
  });
  for (const suffix of ['', '-1', '-2'])
    await png(
      iosSplash,
      rel(`${app.dir}/ios/App/App/Assets.xcassets/Splash.imageset/splash-2732x2732${suffix}.png`),
    );

  // Android launcher icons.
  for (const [density, scale] of Object.entries(ANDROID_DENSITIES)) {
    const size = 48 * scale;
    await png(
      brand.iasAppIconSvg({
        size,
        background: app.background,
        badge,
        shape: 'rounded',
        inset: 0.04,
      }),
      rel(`${res}/mipmap-${density}/ic_launcher.png`),
    );
    await png(
      brand.iasAppIconSvg({
        size,
        background: app.background,
        badge,
        shape: 'circle',
        inset: 0.04,
      }),
      rel(`${res}/mipmap-${density}/ic_launcher_round.png`),
    );
    // Adaptive foreground: 108 dp canvas, content inside the 66 dp safe circle.
    await png(
      brand.iasAppIconSvg({
        size: 108 * scale,
        background: null,
        badge,
        markScale: 0.42,
        badgeScale: 0.2,
      }),
      rel(`${res}/mipmap-${density}/ic_launcher_foreground.png`),
    );
    // Notification icon: white silhouette on transparent, 24 dp.
    await png(
      brand.iasMarkSvg({ size: 24 * scale, mode: 'mono', color: '#ffffff', padding: 6 }),
      rel(`${res}/drawable-${density}/ic_stat_ias.png`),
    );
  }
  for (const [folder, [w, h]] of Object.entries(ANDROID_SPLASH))
    await png(
      brand.iasSplashSvg({ width: w, height: h, background: app.background, markScale: 0.24 }),
      rel(`${res}/${folder}/splash.png`),
    );

  // Web (public/).
  const pub = `${app.dir}/public`;
  const favicon = brand.iasAppIconSvg({
    size: 64,
    background: app.background,
    badge,
    shape: 'rounded',
    radius: 0.22,
    markScale: 0.7,
    badgeScale: 0.34,
  });
  fs.writeFileSync(rel(`${pub}/${key === 'team' ? 'icon.svg' : 'favicon.svg'}`), favicon + '\n');
  const icoEntries = [];
  for (const size of [16, 32, 48]) {
    // Below 32 px the official 10 % arms are thinner than a pixel: thicker arms keep the asterisk readable.
    const arm = size <= 16 ? 14 : size <= 32 ? 12 : undefined;
    const data = await sharp(
      Buffer.from(
        brand.iasAppIconSvg({
          size,
          background: app.background,
          badge,
          shape: 'rounded',
          radius: 0.22,
          markScale: 0.7,
          badgeScale: 0.34,
          arm,
        }),
      ),
    )
      .png({ compressionLevel: 9 })
      .toBuffer();
    icoEntries.push({ size, data });
  }
  fs.writeFileSync(rel(`${pub}/favicon.ico`), icoFromPngs(icoEntries));
  await png(
    brand.iasAppIconSvg({ size: 180, background: app.background, badge }),
    rel(`${pub}/apple-touch-icon.png`),
  );
  await png(
    brand.iasAppIconSvg({ size: 192, background: app.background, badge }),
    rel(`${pub}/icon-192.png`),
  );
  await png(
    brand.iasAppIconSvg({ size: 512, background: app.background, badge }),
    rel(`${pub}/icon-512.png`),
  );
  await png(
    brand.iasAppIconSvg({
      size: 512,
      background: app.background,
      badge,
      markScale: 0.44,
      badgeScale: 0.2,
    }),
    rel(`${pub}/icon-512-maskable.png`),
  );
}

async function renderEmailMark(brand) {
  const file = rel('apps/api/src/modules/notifications/templates/brand-mark.ts');
  const buffer = await sharp(
    Buffer.from(brand.iasMarkSvg({ size: 96, mode: 'onDark', padding: 2 })),
  )
    .png({ compressionLevel: 9, palette: true, colors: 48, dither: 0.4 })
    .toBuffer();
  if (buffer.length > 6 * 1024)
    throw new Error(`E-mail mark PNG is ${buffer.length} bytes (limit 6 KB)`);
  fs.writeFileSync(
    file,
    `/**
 * GENERATED by scripts/brand-assets.mjs — do not edit by hand.
 * The IAS mark as a small PNG (96 × 96, transparent) for e-mail headers, where
 * inline SVG is unreliable. ${buffer.length} bytes.
 */
export const BRAND_MARK_PNG = 'data:image/png;base64,${buffer.toString('base64')}';
`,
  );
  return buffer.length;
}

async function renderDocs(brand) {
  const dir = rel('docs/brand');
  fs.mkdirSync(dir, { recursive: true });
  const files = {
    'logo-official.svg': brand.iasLogoSvg({
      mode: 'onDark',
      height: 640,
      background: '#050b14',
      padding: 20,
    }),
    'logo-on-light.svg': brand.iasLogoSvg({ mode: 'onLight', height: 640, padding: 20 }),
    'logo-mono-black.svg': brand.iasLogoSvg({
      mode: 'mono',
      color: '#000000',
      height: 640,
      padding: 20,
    }),
    'logo-mono-white.svg': brand.iasLogoSvg({
      mode: 'mono',
      color: '#ffffff',
      height: 640,
      padding: 20,
    }),
    'mark.svg': brand.iasMarkSvg({ size: 640, mode: 'onDark', padding: 4 }),
    'app-icon.svg': brand.iasAppIconSvg({
      size: 1024,
      background: '#050b14',
      shape: 'rounded',
      radius: 0.2237,
    }),
  };
  for (const [name, svg] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), svg + '\n');
    const base = name.replace(/\.svg$/, '');
    const isMark = name.startsWith('mark') || name.startsWith('app-icon');
    const resized = svg.replace(
      /^<svg([^>]*?) width="[^"]*" height="[^"]*"/,
      (_m, attrs) =>
        `<svg${attrs} width="2000" height="${isMark ? 2000 : Math.round(2000 / brand.logoAspect(20))}"`,
    );
    await png(resized, path.join(dir, `${base}-2000.png`));
  }
}

// ──────────────────────────────────────────────────────────────── 3. Run

async function main() {
  const geometry = buildGeometry();
  fs.writeFileSync(
    rel('packages/ui/src/brand/logo-geometry.ts'),
    geometryModule(geometry, 'Used by @ias/ui (Logo, stickers, static SVG strings).'),
  );
  fs.writeFileSync(
    rel('apps/api/src/lib/brand-geometry.ts'),
    geometryModule(
      geometry,
      'Used by apps/api/src/lib/pdf.ts (document header, drawn with pdfkit paths).',
    ),
  );
  console.log(
    `geometry: lockup ${geometry.lockup.width} × ${geometry.lockup.height}, IAS ${geometry.ias.width} wide, FLORIDA LLC ${geometry.florida.width} wide`,
  );

  const brand = await import(pathToFileURL(rel('packages/ui/src/brand/ias-logo-svg.ts')).href);
  for (const key of Object.keys(APPS)) {
    await renderApp(key, brand);
    console.log(`${APPS[key].name}: icons, splash screens and web icons written`);
  }
  const bytes = await renderEmailMark(brand);
  console.log(`e-mail mark PNG: ${bytes} bytes`);
  await renderDocs(brand);
  console.log('docs/brand: SVGs and 2000 px PNGs written');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
