import type { StyleKey } from '../core/types';
import {
  BuildingSpec,
  BuildingType,
  BusinessType,
  GroundFloor,
  RoofType,
  defaultTenant,
  isSingleStory,
  minFrontage,
  normalizeSpec,
  seeded,
  usesTenant,
} from '../project/procedural';
import { GROUND_STORY_H, UPPER_STORY_H } from '../project/generator';
import {
  BridgeDef,
  LandmarkDef,
  ParcelZone,
  RiverDef,
  SettlementParams,
  SettlementParcel,
  SettlementSpec,
  UrbanBlock,
  sampleRiverCenterZ,
} from './types';

type Pt2 = [number, number];

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));
}

function snapHalf(v: number): number {
  return Math.round(v * 2) / 2;
}

function pickWeighted<T>(rng: () => number, entries: [T, number][]): T {
  let total = 0;
  for (const [, w] of entries) total += w;
  let roll = rng() * total;
  for (const [val, w] of entries) {
    roll -= w;
    if (roll <= 0) return val;
  }
  return entries[entries.length - 1][0];
}

// === 2D CONVEX POLYGON GEOMETRY (BSP SPLITTING, INSETTING, POINT-IN-POLY) ===

function polySignedArea(poly: Pt2[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, z0] = poly[i];
    const [x1, z1] = poly[(i + 1) % poly.length];
    a += x0 * z1 - x1 * z0;
  }
  return a * 0.5;
}

function ensureCCW(poly: Pt2[]): Pt2[] {
  // In (X, Z) plane, ensure positive signed area (counter-clockwise in X-right, Z-down math)
  return polySignedArea(poly) < 0 ? [...poly].reverse() : poly;
}

function polyCentroid(poly: Pt2[]): Pt2 {
  let cx = 0;
  let cz = 0;
  for (const [x, z] of poly) {
    cx += x;
    cz += z;
  }
  const inv = 1 / Math.max(1, poly.length);
  return [cx * inv, cz * inv];
}

function polyBounds(poly: Pt2[]): { minX: number; maxX: number; minZ: number; maxZ: number } {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of poly) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { minX, maxX, minZ, maxZ };
}

/** Clip a convex polygon against half-plane nx*(x - px) + nz*(z - pz) >= 0 */
function clipConvexPoly(poly: Pt2[], px: number, pz: number, nx: number, nz: number): Pt2[] {
  const out: Pt2[] = [];
  const n = poly.length;
  if (n < 3) return out;

  const dist = (p: Pt2) => (p[0] - px) * nx + (p[1] - pz) * nz;

  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const da = dist(a);
    const db = dist(b);
    const inA = da >= -1e-6;
    const inB = db >= -1e-6;

    if (inA && inB) {
      out.push(b);
    } else if (inA && !inB) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    } else if (!inA && inB) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      out.push(b);
    }
  }
  return cleanPoly(out);
}

function cleanPoly(poly: Pt2[]): Pt2[] {
  const res: Pt2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const prev = res[res.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 0.15) {
      res.push(p);
    }
  }
  if (res.length > 2 && Math.hypot(res[0][0] - res[res.length - 1][0], res[0][1] - res[res.length - 1][1]) < 0.15) {
    res.pop();
  }
  return res.length >= 3 ? res : [];
}

/** Inset a convex CCW polygon inward by `inset` meters along every edge */
function insetConvexPoly(poly: Pt2[], inset: number): Pt2[] {
  let cur = ensureCCW(poly);
  const n = cur.length;
  const orig = [...cur];
  for (let i = 0; i < n; i++) {
    const a = orig[i];
    const b = orig[(i + 1) % n];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) continue;
    // Inward normal for CCW polygon (signedArea > 0): (-dz/len, dx/len)
    const inx = -dz / len;
    const inz = dx / len;
    cur = clipConvexPoly(cur, a[0] + inx * inset, a[1] + inz * inset, inx, inz);
    if (cur.length < 3) return [];
  }
  return cur;
}

function pointInConvexPoly(poly: Pt2[], px: number, pz: number, margin = 0): boolean {
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    const inx = -dz / len;
    const inz = dx / len;
    if ((px - a[0]) * inx + (pz - a[1]) * inz < margin) return false;
  }
  return true;
}

// === 2D OBB SAT COLLISION ===
interface OBB2 {
  cx: number;
  cz: number;
  hw: number;
  hd: number;
  ux: number;
  uz: number;
  vx: number;
  vz: number;
}

function makeOBB(cx: number, cz: number, width: number, depth: number, rotY: number): OBB2 {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  return { cx, cz, hw: width * 0.5, hd: depth * 0.5, ux: c, uz: -s, vx: s, vz: c };
}

function obbCorners(o: OBB2): Pt2[] {
  return [
    [o.cx - o.ux * o.hw - o.vx * o.hd, o.cz - o.uz * o.hw - o.vz * o.hd],
    [o.cx + o.ux * o.hw - o.vx * o.hd, o.cz + o.uz * o.hw - o.vz * o.hd],
    [o.cx + o.ux * o.hw + o.vx * o.hd, o.cz + o.uz * o.hw + o.vz * o.hd],
    [o.cx - o.ux * o.hw + o.vx * o.hd, o.cz - o.uz * o.hw + o.vz * o.hd],
  ];
}

function obbsOverlap(a: OBB2, b: OBB2, pad = 0): boolean {
  const dx = b.cx - a.cx;
  const dz = b.cz - a.cz;
  const axes: Pt2[] = [
    [a.ux, a.uz],
    [a.vx, a.vz],
    [b.ux, b.uz],
    [b.vx, b.vz],
  ];
  for (const [ax, az] of axes) {
    const dist = Math.abs(dx * ax + dz * az);
    const ra = (a.hw + pad) * Math.abs(a.ux * ax + a.uz * az) + (a.hd + pad) * Math.abs(a.vx * ax + a.vz * az);
    const rb = b.hw * Math.abs(b.ux * ax + b.uz * az) + b.hd * Math.abs(b.vx * ax + b.vz * az);
    if (dist >= ra + rb) return false;
  }
  return true;
}

// === RECURSIVE ORGANIC BLOCK BSP SUBDIVISION (PARIS / EUROPEAN URBAN FABRIC) ===

interface RawBlock {
  outer: Pt2[];
  depth: number;
  streetInset: number;
}

function subdivideBlockBSP(
  poly: Pt2[],
  rng: () => number,
  depth: number,
  maxDepth: number,
  targetArea: number,
  minSpan: number,
  isVillage: boolean,
  out: RawBlock[]
): void {
  const ccw = ensureCCW(poly);
  const area = Math.abs(polySignedArea(ccw));
  const b = polyBounds(ccw);
  const spanX = b.maxX - b.minX;
  const spanZ = b.maxZ - b.minZ;
  const maxSpan = Math.max(spanX, spanZ);
  const minDim = Math.min(spanX, spanZ);

  if (depth >= maxDepth || (area < targetArea && maxSpan < minSpan * 1.45) || minDim < minSpan * 0.65) {
    // Street half-width: narrower alleys for deep subdivisions, wider boulevards for shallow ones
    const halfStreet = isVillage
      ? depth <= 1 ? 3.4 : 2.6
      : depth <= 1 ? 4.8 : depth === 2 ? 3.8 : 3.0;
    out.push({ outer: ccw, depth, streetInset: halfStreet });
    return;
  }

  // Pick the longest edge (or one of the top 2 edges) to cut roughly across — producing natural angled streets & T-junctions!
  let bestIdx = 0;
  let bestLen = -1;
  for (let i = 0; i < ccw.length; i++) {
    const p0 = ccw[i];
    const p1 = ccw[(i + 1) % ccw.length];
    const l = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    if (l > bestLen) {
      bestLen = l;
      bestIdx = i;
    }
  }

  const e0 = ccw[bestIdx];
  const e1 = ccw[(bestIdx + 1) % ccw.length];
  const ex = e1[0] - e0[0];
  const ez = e1[1] - e0[1];
  const eLen = Math.hypot(ex, ez) || 1;
  // Unit vector along longest edge
  const tx = ex / eLen;
  const tz = ez / eLen;

  // Organic split point along the edge (0.38..0.62) and organic angle jitter (±14°..24° like real historic streets!)
  const splitT = 0.38 + rng() * 0.24;
  const px = e0[0] + ex * splitT;
  const pz = e0[1] + ez * splitT;

  const angleJitter = (rng() - 0.5) * (isVillage ? 0.52 : 0.42);
  const c = Math.cos(angleJitter);
  const s = Math.sin(angleJitter);
  // Normal of the cutting line (roughly along the longest edge, jittered so blocks become organic trapezoids & pentagons!)
  const nx = tx * c - tz * s;
  const nz = tx * s + tz * c;

  const left = clipConvexPoly(ccw, px, pz, nx, nz);
  const right = clipConvexPoly(ccw, px, pz, -nx, -nz);

  if (left.length < 3 || right.length < 3) {
    out.push({ outer: ccw, depth, streetInset: 3.4 });
    return;
  }

  const leftArea = Math.abs(polySignedArea(left));
  const rightArea = Math.abs(polySignedArea(right));
  if (leftArea < 240 || rightArea < 240) {
    out.push({ outer: ccw, depth, streetInset: 3.4 });
    return;
  }

  subdivideBlockBSP(left, rng, depth + 1, maxDepth, targetArea, minSpan, isVillage, out);
  subdivideBlockBSP(right, rng, depth + 1, maxDepth, targetArea, minSpan, isVillage, out);
}

// === BUILDING SPEC SELECTION ===

function pickSettlementBusiness(
  rng: () => number,
  zone: ParcelZone,
  style: StyleKey,
  avoid?: BusinessType
): BusinessType {
  const isTokyo = style === 'style-c';
  const isParis = style === 'style-a';
  const pool: [BusinessType, number][] =
    zone === 'core' || zone === 'commercial'
      ? isTokyo
        ? [
            ['Coffee shop', 2.2],
            ['Ramen shop', 2.4],
            ['Sushi bar', 1.8],
            ['Izakaya', 1.8],
            ['Bakery', 1.6],
            ['Bookstore', 1.5],
            ['Convenience store', 1.5],
            ['Clothing store', 1.4],
            ['Pharmacy', 1.2],
          ]
        : [
            ['Coffee shop', 2.8],
            ['Bakery', 2.3],
            ['Patisserie', isParis ? 2.6 : 1.1],
            ['Restaurant', 2.2],
            ['Bookstore', 1.8],
            ['Clothing store', 1.7],
            ['Pharmacy', 1.4],
            ['Pub', 1.6],
            ['Deli', 1.4],
            ['Market', 1.0],
          ]
      : [
          ['Bakery', 2.2],
          ['Coffee shop', 2.2],
          ['Pub', 1.5],
          ['Deli', 1.3],
          ['Pharmacy', 1.3],
          ['Bookstore', 1.2],
          ['Convenience store', isTokyo ? 2.0 : 1.0],
        ];

  for (let i = 0; i < 5; i++) {
    const picked = pickWeighted(rng, pool);
    if (picked !== avoid) return picked;
  }
  return pickWeighted(rng, pool);
}

function buildParcelSpec(
  rng: () => number,
  seed: number,
  scale: SettlementParams['scale'],
  zone: ParcelZone,
  style: StyleKey,
  neonMode: SettlementParams['neon'],
  baseWeathering: number,
  targetW: number,
  targetD: number,
  forceHotel: boolean,
  prevBusiness?: BusinessType
): BuildingSpec {
  const isVillage = scale === 'Village';

  let type: BuildingType;
  if (forceHotel) {
    type = 'Hotel';
  } else if (isVillage) {
    type =
      zone === 'core'
        ? pickWeighted(rng, [
            ['Mixed-use', 2.8],
            ['Townhouse', 2.6],
            ['Single-story shop', 2.0],
            ['Detached house', 1.6],
          ])
        : pickWeighted(rng, [
            ['Detached house', 3.4],
            ['Townhouse', 2.8],
            ['Mixed-use', 1.2],
            ['Single-story shop', 0.8],
          ]);
  } else {
    // Real Parisian / dense town fabric: continuous 3-5F mixed-use & apartment blocks!
    type =
      zone === 'core'
        ? pickWeighted(rng, [
            ['Mixed-use', 4.4],
            ['Apartment', 2.4],
            ['Townhouse', 2.0],
            ['Hotel', 0.4],
          ])
        : zone === 'commercial' || zone === 'riverside'
          ? pickWeighted(rng, [
              ['Mixed-use', 3.8],
              ['Apartment', 2.4],
              ['Townhouse', 2.2],
            ])
          : pickWeighted(rng, [
              ['Townhouse', 3.2],
              ['Apartment', 2.8],
              ['Mixed-use', 1.8],
              ['Detached house', 1.2],
            ]);
  }

  let groundFloor: GroundFloor = 'Default';
  if (type === 'Hotel') {
    groundFloor = rng() < 0.55 ? 'Lobby and storefront' : 'Default';
  } else if (zone === 'core' || zone === 'commercial' || zone === 'riverside') {
    groundFloor = rng() < 0.78 ? 'Commercial storefront' : 'Default';
  } else {
    groundFloor = rng() < 0.3 ? 'Commercial storefront' : 'Default';
  }

  const needsTenant = usesTenant(type, groundFloor);
  const business: BusinessType = needsTenant
    ? pickSettlementBusiness(rng, zone, style, prevBusiness)
    : defaultTenant(type) !== 'None' && groundFloor === 'Default'
      ? pickSettlementBusiness(rng, zone, style, prevBusiness)
      : 'None';

  let minF = 1;
  let maxF = 2;
  if (isVillage) {
    minF = zone === 'core' ? 2 : 1;
    maxF = zone === 'core' ? 3 : 2;
  } else {
    if (zone === 'core') {
      minF = style === 'style-e' ? 2 : 4;
      maxF = style === 'style-e' ? 3 : style === 'style-d' || style === 'style-g' ? 6 : 5;
    } else if (zone === 'commercial' || zone === 'riverside') {
      minF = style === 'style-e' ? 2 : 3;
      maxF = style === 'style-e' ? 3 : 5;
    } else {
      minF = style === 'style-e' ? 1 : 2;
      maxF = style === 'style-e' ? 3 : 4;
    }
  }
  const floors = isSingleStory(type) ? 1 : minF + Math.floor(rng() * (maxF - minF + 1));

  const minW = minFrontage(type, groundFloor);
  const width = snapHalf(clamp(targetW, minW, Math.max(minW, isVillage ? 10.5 : 13.0)));
  const depth = snapHalf(clamp(targetD, 5.5, isVillage ? 9.0 : 10.5));

  let roof: RoofType = 'Regional';
  if (isVillage && (type === 'Detached house' || type === 'Townhouse') && style !== 'style-e' && rng() < 0.68) {
    roof = 'Gabled';
  }

  let neon: BuildingSpec['neon'] = 'Off';
  let randomNeon = false;
  let neonRoll = 0;
  let neonHeight = 4.5;
  const neonChance =
    neonMode === 'Off'
      ? 0
      : isVillage
        ? neonMode === 'Vibrant' ? 0.18 : 0.05
        : zone === 'core' || zone === 'commercial'
          ? neonMode === 'Vibrant' ? 0.55 : 0.22
          : 0.04;
  if (neonChance > 0 && (business !== 'None' || type === 'Hotel') && rng() < neonChance) {
    neon = 'Regional';
    randomNeon = neonMode === 'Vibrant' ? rng() < 0.65 : rng() < 0.28;
    neonRoll = Math.floor(rng() * 8);
    neonHeight = snapHalf(clamp(3.5 + rng() * 3.0, 3, Math.max(3.5, floors * 1.5)));
  }

  const weathering = Math.round(clamp(baseWeathering + (rng() - 0.5) * 24, 0, 100));

  return normalizeSpec({
    type,
    groundFloor,
    business,
    seed,
    floors,
    width,
    depth,
    roof,
    weathering,
    neon,
    neonHeight,
    randomNeon,
    neonRoll,
    signage: true,
  });
}

function landmarkKindForStyle(style: StyleKey, isVillage: boolean): { kind: LandmarkDef['kind']; label: string } {
  if (style === 'style-c') return { kind: 'shrine', label: isVillage ? 'Village Shrine' : 'Town Shrine' };
  if (style === 'style-g') return { kind: 'pagoda', label: isVillage ? 'River Pavilion' : 'Town Pagoda' };
  if (style === 'style-a' || style === 'style-h') {
    return { kind: 'bell_tower', label: isVillage ? 'Campanile' : 'Civic Belfry' };
  }
  return { kind: 'clock_tower', label: isVillage ? 'Village Chapel' : 'Town Clock Tower' };
}

export function createSettlementSpec(params: SettlementParams, style: StyleKey): SettlementSpec {
  const seed = Math.floor(clamp(params.seed, 0, 2147483647));
  const weathering = Math.round(clamp(params.weathering, 0, 100));
  const rng = seeded(seed ^ 0x4b91d7);
  const isVillage = params.scale === 'Village';

  const sizeMul = params.size === 'Compact' ? 0.82 : params.size === 'Sprawling' ? 1.18 : 1.0;
  const halfX = Math.round((isVillage ? 58 : 88) * sizeMul);
  const halfZ = Math.round((isVillage ? 48 : 74) * sizeMul);

  const riverDef: RiverDef = {
    enabled: params.river,
    baseZ: isVillage ? 16 : 22,
    amplitude: isVillage ? 4.5 : 6.0,
    frequency: isVillage ? 0.028 : 0.020,
    phase: rng() * Math.PI * 2,
    halfWidth: isVillage ? 5.5 : 8.2,
    xMin: -320,
    xMax: 320,
  };

  // === 1. BUILD ORGANIC POLYGONAL BANK HULLS (NORTH BANK + SOUTH BANK) ===
  const urbanHulls: Pt2[][] = [];
  const rawBlocks: RawBlock[] = [];

  const maxDepth = isVillage ? 3 : params.size === 'Sprawling' ? 5 : 4;
  const targetArea = isVillage ? 950 : 1150;
  const minSpan = isVillage ? 28 : 34;

  if (riverDef.enabled) {
    // Compute safe riverbank z-line for north & south hulls (gently angled to follow river trend!)
    const rzL = sampleRiverCenterZ(riverDef, -halfX);
    const rzR = sampleRiverCenterZ(riverDef, halfX);
    const riverMargin = riverDef.halfWidth + 5.5;

    // North Bank: organic chamfered 6-sided urban hull!
    const northHull = ensureCCW([
      [-halfX + 10, -halfZ],
      [halfX - 12, -halfZ + 4],
      [halfX + 4, -halfZ * 0.35],
      [halfX - 4, rzR - riverMargin],
      [-halfX + 4, rzL - riverMargin],
      [-halfX - 4, -halfZ * 0.42],
    ]);
    // South Bank: organic chamfered urban quarter across the river!
    const southHull = ensureCCW([
      [-halfX * 0.92, rzL + riverMargin],
      [halfX * 0.92, rzR + riverMargin],
      [halfX * 0.84, halfZ - 4],
      [-halfX * 0.82, halfZ],
    ]);

    urbanHulls.push(northHull, southHull);
    subdivideBlockBSP(northHull, rng, 0, maxDepth, targetArea, minSpan, isVillage, rawBlocks);
    subdivideBlockBSP(southHull, rng, 0, Math.max(2, maxDepth - 1), targetArea * 1.1, minSpan, isVillage, rawBlocks);
  } else {
    const fullHull = ensureCCW([
      [-halfX + 12, -halfZ],
      [halfX - 10, -halfZ + 4],
      [halfX + 4, 0],
      [halfX - 12, halfZ],
      [-halfX + 10, halfZ - 4],
      [-halfX - 4, -4],
    ]);
    urbanHulls.push(fullHull);
    subdivideBlockBSP(fullHull, rng, 0, maxDepth, targetArea, minSpan, isVillage, rawBlocks);
  }

  // === 2. INSET EACH BSP POLYGON TO FORM SEAMLESS URBAN BLOCKS + STREET NETWORK ===
  const blocks: UrbanBlock[] = [];
  for (let i = 0; i < rawBlocks.length; i++) {
    const rb = rawBlocks[i];
    const insetPoly = insetConvexPoly(rb.outer, rb.streetInset);
    if (insetPoly.length < 3) continue;
    const area = Math.abs(polySignedArea(insetPoly));
    if (area < 140) continue;

    // Ensure no vertex encroaches on the river
    if (riverDef.enabled) {
      const touchesRiver = insetPoly.some(([x, z]) => Math.abs(z - sampleRiverCenterZ(riverDef, x)) < riverDef.halfWidth + 2.0);
      if (touchesRiver) continue;
    }

    const [cx, cz] = polyCentroid(insetPoly);
    const distCenter = Math.hypot(cx, cz + 8);
    const nearRiver = riverDef.enabled && Math.abs(cz - sampleRiverCenterZ(riverDef, cx)) < riverDef.halfWidth + 22;
    const zone: ParcelZone =
      distCenter < (isVillage ? 28 : 42)
        ? 'core'
        : nearRiver
          ? 'riverside'
          : distCenter < (isVillage ? 46 : 68)
            ? 'commercial'
            : 'residential';

    blocks.push({
      id: `blk_${blocks.length + 1}`,
      poly: insetPoly,
      outerPoly: rb.outer,
      cx,
      cz,
      area,
      kind: 'urban',
      zone,
    });
  }

  // Designate 1 central block as the Market Square / Village Green, and 1 riverside/outer block as a Park
  const northBlocks = blocks.filter((b) => !riverDef.enabled || b.cz < sampleRiverCenterZ(riverDef, b.cx));
  northBlocks.sort((a, b) => Math.hypot(a.cx, a.cz + 6) - Math.hypot(b.cx, b.cz + 6));
  const squareBlock = northBlocks[0];
  if (squareBlock) {
    squareBlock.kind = 'square';
    squareBlock.hasFountain = true;
  }
  const parkBlock = northBlocks.find((b) => b !== squareBlock && b.area >= 320 && Math.abs(b.cx) > 22);
  if (parkBlock) {
    parkBlock.kind = 'park';
  }

  // === 3. BRIDGES & CIVIC LANDMARK ===
  const bridges: BridgeDef[] = [];
  if (riverDef.enabled) {
    const bridgeXs = isVillage ? [0] : [-26, 26];
    bridgeXs.forEach((bx, idx) => {
      const rz = sampleRiverCenterZ(riverDef, bx);
      bridges.push({
        id: `br_${idx + 1}`,
        x: bx,
        zStart: rz - riverDef.halfWidth - 4.2,
        zEnd: rz + riverDef.halfWidth + 4.2,
        width: isVillage ? 7.6 : 9.4,
        rotY: 0,
      });
    });
  }

  const landmarks: LandmarkDef[] = [];
  const occupiedOBBs: OBB2[] = [];
  if (squareBlock) {
    const lm = landmarkKindForStyle(style, isVillage);
    // Place civic landmark on the north edge of the central square block
    const b = polyBounds(squareBlock.poly);
    const lmX = squareBlock.cx;
    const lmZ = b.minZ + 5.8;
    landmarks.push({
      id: 'lm_main',
      x: lmX,
      z: lmZ,
      rotY: 0,
      width: isVillage ? 7.5 : 9.5,
      depth: isVillage ? 7.5 : 9.5,
      height: style === 'style-c' ? (isVillage ? 11.5 : 15.0) : isVillage ? 15.5 : 21.0,
      kind: lm.kind,
      label: lm.label,
    });
    occupiedOBBs.push(makeOBB(lmX, lmZ, (isVillage ? 7.5 : 9.5) + 2.0, (isVillage ? 7.5 : 9.5) + 2.0, 0));
  }

  // === 4. PACK DENSE PERIMETER BUILDINGS ALONG EVERY EDGE OF EVERY URBAN BLOCK ===
  const parcels: SettlementParcel[] = [];
  let parcelCounter = 1;
  let placedHotel = false;

  for (const blk of blocks) {
    if (blk.kind !== 'urban') continue;
    const poly = blk.poly;
    const n = poly.length;
    // Slight sidewalk setback from block curb edge to building facade
    const sidewalkSetback = isVillage ? 1.5 : 2.1;

    for (let e = 0; e < n; e++) {
      const p0 = poly[e];
      const p1 = poly[(e + 1) % n];
      const ex = p1[0] - p0[0];
      const ez = p1[1] - p0[1];
      const edgeLen = Math.hypot(ex, ez);
      if (edgeLen < 6.5) continue;

      const tx = ex / edgeLen;
      const tz = ez / edgeLen;
      // Inward normal for CCW polygon: (-tz, tx). Outward facing normal toward street: (tz, -tx)
      const inx = -tz;
      const inz = tx;
      const outx = tz;
      const outz = -tx;
      const rotY = Math.atan2(outx, outz);

      const dense = !isVillage;
      let cursor = 1.2;
      let prevBiz: BusinessType | undefined;
      const edgeParcels: SettlementParcel[] = [];

      while (cursor < edgeLen - 5.2) {
        const remaining = edgeLen - cursor - 1.0;
        const targetW = snapHalf(
          Math.min(
            remaining,
            isVillage ? 6.0 + rng() * 3.2 : 6.5 + rng() * 3.8
          )
        );
        if (targetW < 4.5) break;

        const targetD = snapHalf(isVillage ? 6.0 + rng() * 2.2 : 6.8 + rng() * 2.6);
        const bSeed = Math.floor(rng() * 2147483646) + 1;
        const wantsHotel = !placedHotel && blk.zone === 'core' && targetW >= 9.0;

        const spec = buildParcelSpec(
          rng,
          bSeed,
          params.scale,
          blk.zone,
          style,
          params.neon,
          weathering,
          targetW,
          targetD,
          wantsHotel,
          prevBiz
        );

        const midS = cursor + spec.width * 0.5;
        if (midS + spec.width * 0.5 > edgeLen - 0.4) break;

        const setback = sidewalkSetback + (dense ? rng() * 0.15 : rng() * 0.8);
        const cx = p0[0] + tx * midS + inx * (setback + spec.depth * 0.5);
        const cz = p0[1] + tz * midS + inz * (setback + spec.depth * 0.5);
        const obb = makeOBB(cx, cz, spec.width, spec.depth, rotY);

        // Verify all 4 corners lie inside this block polygon (with small curb margin) and don't collide with other buildings!
        const corners = obbCorners(obb);
        const insideBlock = corners.every(([qx, qz]) => pointInConvexPoly(poly, qx, qz, 0.35));
        const collides = !insideBlock || occupiedOBBs.some((other) => obbsOverlap(obb, other, dense ? -0.04 : 0.75));

        if (!collides) {
          if (wantsHotel) placedHotel = true;
          const slot: SettlementParcel = {
            id: `p_${parcelCounter++}`,
            blockId: blk.id,
            x: Math.round(cx * 100) / 100,
            z: Math.round(cz * 100) / 100,
            rotY,
            width: spec.width,
            depth: spec.depth,
            zone: blk.zone,
            attachLeft: false,
            attachRight: false,
            spec,
          };
          edgeParcels.push(slot);
          occupiedOBBs.push(obb);
          if (spec.business !== 'None') prevBiz = spec.business;
          const gap = dense ? 0.05 : 1.4 + rng() * 1.6;
          cursor += spec.width + gap;
        } else {
          cursor += 2.2;
        }
      }

      // Wire party-wall attachment between adjacent buildings along the same block edge!
      if (dense && edgeParcels.length > 1) {
        const hOf = (s: SettlementParcel) => GROUND_STORY_H + Math.max(0, s.spec.floors - 1) * UPPER_STORY_H;
        for (let i = 0; i < edgeParcels.length; i++) {
          const cur = edgeParcels[i];
          const prev = i > 0 ? edgeParcels[i - 1] : undefined;
          const next = i < edgeParcels.length - 1 ? edgeParcels[i + 1] : undefined;
          if (prev && Math.hypot(cur.x - prev.x, cur.z - prev.z) < (cur.width + prev.width) * 0.5 + 0.35) {
            cur.attachRight = true;
            cur.neighborRightHeight = hOf(prev);
            cur.neighborRightDepth = prev.depth;
          }
          if (next && Math.hypot(next.x - cur.x, next.z - cur.z) < (cur.width + next.width) * 0.5 + 0.35) {
            cur.attachLeft = true;
            cur.neighborLeftHeight = hOf(next);
            cur.neighborLeftDepth = next.depth;
          }
        }
      }

      parcels.push(...edgeParcels);
    }
  }

  return {
    ...params,
    seed,
    weathering,
    bounds: { minX: -halfX, maxX: halfX, minZ: -halfZ, maxZ: halfZ },
    urbanHulls,
    blocks,
    riverDef,
    bridges,
    landmarks,
    parcels,
  };
}
