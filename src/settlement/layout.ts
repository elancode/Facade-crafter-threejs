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
  LandmarkDef,
  ParcelZone,
  RiverDef,
  SettlementParams,
  SettlementParcel,
  SettlementSpec,
  SuperStadiumDef,
  UrbanBlock,
  sampleRiverCenterZ,
} from './types';
import { generateParishMullerRoadGraph, type Pt2 } from './roadLSystem';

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

function polySignedArea(poly: Pt2[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, z0] = poly[i];
    const [x1, z1] = poly[(i + 1) % poly.length];
    a += x0 * z1 - x1 * z0;
  }
  return a * 0.5;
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

/** General polygon inset (works for convex & mildly concave CCW polygons) */
function insetPolygon(poly: Pt2[], inset: number, minArea = 8): Pt2[] {
  const n = poly.length;
  if (n < 3) return [];
  const out: Pt2[] = [];
  for (let i = 0; i < n; i++) {
    const prev = poly[(i - 1 + n) % n];
    const curr = poly[i];
    const next = poly[(i + 1) % n];

    const e1x = curr[0] - prev[0];
    const e1z = curr[1] - prev[1];
    const l1 = Math.hypot(e1x, e1z) || 1;
    const n1x = -e1z / l1;
    const n1z = e1x / l1;

    const e2x = next[0] - curr[0];
    const e2z = next[1] - curr[1];
    const l2 = Math.hypot(e2x, e2z) || 1;
    const n2x = -e2z / l2;
    const n2z = e2x / l2;

    // Intersect shifted line 1 and shifted line 2
    const p1x = prev[0] + n1x * inset;
    const p1z = prev[1] + n1z * inset;
    const p2x = curr[0] + n2x * inset;
    const p2z = curr[1] + n2z * inset;

    const denom = e1x * e2z - e1z * e2x;
    if (Math.abs(denom) < 1e-4) {
      out.push([curr[0] + (n1x + n2x) * 0.5 * inset, curr[1] + (n1z + n2z) * 0.5 * inset]);
    } else {
      const t = ((p2x - p1x) * e2z - (p2z - p1z) * e2x) / denom;
      const ix = p1x + e1x * t;
      const iz = p1z + e1z * t;
      // Clamp extreme miter spikes on acute wedges
      const d = Math.hypot(ix - curr[0], iz - curr[1]);
      if (d > inset * 3.2) {
        const bx = (n1x + n2x) * 0.5;
        const bz = (n1z + n2z) * 0.5;
        const bl = Math.hypot(bx, bz) || 1;
        out.push([curr[0] + (bx / bl) * inset * 1.6, curr[1] + (bz / bl) * inset * 1.6]);
      } else {
        out.push([ix, iz]);
      }
    }
  }
  if (polySignedArea(out) < minArea) return [];
  return out;
}

/** Bevel/chamfer sharp polygon corners so street sidewalks have realistic rounded/chamfered curbs */
function chamferPolygon(poly: Pt2[], chamferDist: number): Pt2[] {
  const n = poly.length;
  if (n < 3) return poly;
  const out: Pt2[] = [];
  for (let i = 0; i < n; i++) {
    const prev = poly[(i - 1 + n) % n];
    const curr = poly[i];
    const next = poly[(i + 1) % n];

    const v1x = prev[0] - curr[0];
    const v1z = prev[1] - curr[1];
    const l1 = Math.hypot(v1x, v1z);
    const v2x = next[0] - curr[0];
    const v2z = next[1] - curr[1];
    const l2 = Math.hypot(v2x, v2z);

    if (l1 < 1.2 || l2 < 1.2) {
      out.push(curr);
      continue;
    }

    const d = Math.min(chamferDist, l1 * 0.24, l2 * 0.24);
    const pA: Pt2 = [curr[0] + (v1x / l1) * d, curr[1] + (v1z / l1) * d];
    const pB: Pt2 = [curr[0] + (v2x / l2) * d, curr[1] + (v2z / l2) * d];
    out.push(pA, pB);
  }
  return out.length >= 3 ? out : poly;
}

/** Ray-casting point-in-polygon test (works for both convex & concave polygons) */
function pointInPoly(poly: Pt2[], px: number, pz: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    const intersect = zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distPtToSegSq(px: number, pz: number, x0: number, z0: number, x1: number, z1: number): number {
  const vx = x1 - x0;
  const vz = z1 - z0;
  const lenSq = vx * vx + vz * vz;
  if (lenSq < 1e-6) return (px - x0) ** 2 + (pz - z0) ** 2;
  const t = clamp(((px - x0) * vx + (pz - z0) * vz) / lenSq, 0, 1);
  return (px - (x0 + vx * t)) ** 2 + (pz - (z0 + vz * t)) ** 2;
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
  prevBusiness?: BusinessType,
  heightScale = 100
): BuildingSpec {
  const isVillage = scale === 'Village';
  const isCity = scale === 'City';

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
    type =
      zone === 'core'
        ? pickWeighted(rng, [
            ['Mixed-use', 4.0],
            ['Office', isCity ? 2.6 : 0.4],
            ['Apartment', 2.4],
            ['Townhouse', isCity ? 0.6 : 2.0],
            ['Hotel', 0.55],
          ])
        : zone === 'commercial' || zone === 'riverside'
          ? pickWeighted(rng, [
              ['Mixed-use', 3.8],
              ['Apartment', 2.4],
              ['Office', isCity ? 1.4 : 0.2],
              ['Townhouse', 2.0],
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
    groundFloor = rng() < 0.28 ? 'Commercial storefront' : 'Default';
  }

  const needsTenant = usesTenant(type, groundFloor);
  const business: BusinessType = needsTenant
    ? pickSettlementBusiness(rng, zone, style, prevBusiness)
    : defaultTenant(type) !== 'None' && groundFloor === 'Default'
      ? pickSettlementBusiness(rng, zone, style, prevBusiness)
      : 'None';

  let minF = 1;
  let maxF = 2;
  const isHistoricLowRise = style === 'style-a' || style === 'style-h';
  if (isVillage) {
    minF = zone === 'core' ? 2 : 1;
    maxF = zone === 'core' ? 3 : 2;
  } else if (isCity) {
    if (zone === 'core') {
      minF = isHistoricLowRise ? 5 : style === 'style-e' ? 4 : style === 'style-i' ? 9 : 7;
      maxF = isHistoricLowRise ? 7 : style === 'style-e' ? 8 : style === 'style-i' ? 18 : style === 'style-d' || style === 'style-c' || style === 'style-g' ? 16 : 12;
    } else if (zone === 'commercial' || zone === 'riverside') {
      minF = isHistoricLowRise ? 4 : style === 'style-i' ? 5 : 4;
      maxF = isHistoricLowRise ? 6 : style === 'style-i' ? 11 : style === 'style-d' || style === 'style-g' ? 9 : 7;
    } else {
      minF = style === 'style-i' ? 3 : 2;
      maxF = isHistoricLowRise ? 5 : style === 'style-i' ? 7 : 5;
    }
  } else {
    if (zone === 'core') {
      minF = style === 'style-e' ? 2 : style === 'style-i' ? 5 : 4;
      maxF = style === 'style-e' ? 3 : style === 'style-i' ? 9 : style === 'style-d' || style === 'style-g' ? 6 : 5;
    } else if (zone === 'commercial' || zone === 'riverside') {
      minF = style === 'style-e' ? 2 : style === 'style-i' ? 4 : 3;
      maxF = style === 'style-e' ? 3 : style === 'style-i' ? 7 : 5;
    } else {
      minF = style === 'style-e' ? 1 : 2;
      maxF = style === 'style-e' ? 3 : 4;
    }
  }
  let rawFloors = isSingleStory(type) ? 1 : minF + Math.floor(rng() * (maxF - minF + 1));
  // Occasional taller corner/accent building or lower historic infill for realistic undulating roofline
  if (!isSingleStory(type)) {
    const varRoll = rng();
    if (varRoll < 0.14) rawFloors += isCity ? 2 : 1;
    else if (varRoll > 0.88 && rawFloors > 2) rawFloors -= 1;
  }
  const floors = isSingleStory(type) ? 1 : clamp(Math.round(rawFloors * (heightScale / 100)), 1, isCity ? 20 : 10);

  const minW = minFrontage(type, groundFloor);
  const width = snapHalf(clamp(targetW, minW, Math.max(minW, isVillage ? 10.5 : 14.5)));
  const depth = snapHalf(clamp(targetD, 5.2, isVillage ? 8.8 : 10.5));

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

function religiousLandmarkForStyle(style: StyleKey, isVillage: boolean): { kind: LandmarkDef['kind']; label: string } {
  if (style === 'style-a') return { kind: 'cathedral', label: isVillage ? 'Parish Church' : 'Gothic Cathedral' };
  if (style === 'style-h') return { kind: 'cathedral', label: isVillage ? 'Chiesa' : 'Basilica Cathedral' };
  if (style === 'style-c') return { kind: 'shrine', label: isVillage ? 'Shinto Shrine' : 'Japanese Temple' };
  if (style === 'style-g') return { kind: 'pagoda', label: isVillage ? 'Temple Pavilion' : 'Chinese Temple' };
  if (style === 'style-i') return { kind: 'pagoda', label: 'Neo-Cyber Pagoda' };
  if (style === 'style-f') return { kind: 'hindu_temple', label: isVillage ? 'Village Mandir' : 'Hindu Temple' };
  if (style === 'style-e') return { kind: 'church', label: 'Spanish Mission Church' };
  return { kind: 'church', label: isVillage ? 'Parish Church' : 'Historic Church' };
}

export function createSettlementSpec(params: SettlementParams, style: StyleKey): SettlementSpec {
  const seed = Math.floor(clamp(params.seed, 0, 2147483647));
  const weathering = Math.round(clamp(params.weathering, 0, 100));
  const rng = seeded(seed ^ 0x4b91d7);
  const isVillage = params.scale === 'Village';
  const isCity = params.scale === 'City';

  const riverDef: RiverDef = {
    enabled: params.river,
    baseZ: isVillage ? 16 : isCity ? 30 : 22,
    amplitude: isVillage ? 5.5 : isCity ? 10.5 : 8.0,
    frequency: isVillage ? 0.028 : isCity ? 0.015 : 0.020,
    phase: rng() * Math.PI * 2,
    halfWidth: isVillage ? 5.5 : isCity ? 10.5 : 8.2,
    xMin: -420,
    xMax: 420,
  };

  const densityNorm = clamp(params.density ?? 80, 20, 100) / 100;
  const blockSize = clamp(params.blockSize ?? 34, 22, 48);
  const heightScale = clamp(params.heightScale ?? 100, 60, 160);

  // === 1. RUN PARISH & MÜLLER (2001) EXTENDED L-SYSTEM ROAD GRAPH ===
  const graph = generateParishMullerRoadGraph(
    seed,
    params.scale,
    params.size,
    params.pattern,
    style,
    riverDef,
    blockSize
  );

  const [centerX, centerZ] = graph.center;

  // Compute organic world bounds from actual grown road nodes
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const n of graph.nodes) {
    if (n.x < minX) minX = n.x;
    if (n.x > maxX) maxX = n.x;
    if (n.z < minZ) minZ = n.z;
    if (n.z > maxZ) maxZ = n.z;
  }
  if (!Number.isFinite(minX)) {
    minX = -50; maxX = 50; minZ = -50; maxZ = 50;
  }
  minX -= 14; maxX += 14; minZ -= 14; maxZ += 14;

  // === 2. INSET PLANAR CYCLES INTO ORGANIC URBAN BLOCKS + TRAFFIC ISLANDS ===
  const blockInset = isVillage ? 2.4 : isCity ? 3.4 : 2.9;
  const cornerChamfer = isVillage ? 1.5 : isCity ? 2.2 : 1.9;
  const blocks: UrbanBlock[] = [];
  for (const cyc of graph.cycles) {
    if (riverDef.enabled && cyc.some(([x, z]) => Math.abs(z - sampleRiverCenterZ(riverDef, x)) < riverDef.halfWidth + 1.0)) {
      continue;
    }
    const rawInset = insetPolygon(cyc, blockInset, 10);
    const rawArea = rawInset.length >= 3 ? Math.abs(polySignedArea(rawInset)) : 0;

    if (rawArea < 95) {
      // Small triangular intersection island — NEVER leave a bare green hole in the middle of roads!
      const islandPoly = rawArea >= 14 ? chamferPolygon(rawInset, 1.1) : [];
      const [cx, cz] = polyCentroid(islandPoly.length >= 3 ? islandPoly : cyc);
      blocks.push({
        id: `blk_${blocks.length + 1}`,
        poly: islandPoly,
        rawInsetPoly: rawInset.length >= 3 ? rawInset : undefined,
        outerPoly: cyc,
        cx,
        cz,
        area: rawArea,
        kind: 'island',
        zone: 'civic',
      });
      continue;
    }

    if (riverDef.enabled && rawInset.some(([x, z]) => Math.abs(z - sampleRiverCenterZ(riverDef, x)) < riverDef.halfWidth + 1.5)) {
      continue;
    }
    const chamfered = chamferPolygon(rawInset, cornerChamfer);
    const area = Math.abs(polySignedArea(chamfered));
    const [cx, cz] = polyCentroid(chamfered);
    const distCenter = Math.hypot(cx - centerX, cz - centerZ);
    const nearRiver = riverDef.enabled && Math.abs(cz - sampleRiverCenterZ(riverDef, cx)) < riverDef.halfWidth + 24;
    const zone: ParcelZone =
      distCenter < (isVillage ? 28 : isCity ? 64 : 44)
        ? 'core'
        : nearRiver
          ? 'riverside'
          : distCenter < (isVillage ? 52 : isCity ? 115 : 78)
            ? 'commercial'
            : 'residential';

    blocks.push({
      id: `blk_${blocks.length + 1}`,
      poly: chamfered,
      rawInsetPoly: rawInset,
      outerPoly: cyc,
      cx,
      cz,
      area,
      kind: 'urban',
      zone,
    });
  }

  // Assign civic & recreation blocks: Central Square, Religious Precinct, Park, Sports Stadium & Tennis Club
  const urbanCandidates = blocks
    .filter((b) => b.kind === 'urban')
    .sort((a, b) => Math.hypot(a.cx - centerX, a.cz - centerZ) - Math.hypot(b.cx - centerX, b.cz - centerZ));
  const usedCivic = new Set<UrbanBlock>();

  const squareBlock = urbanCandidates.find((b) => b.area >= 240) ?? urbanCandidates[0];
  if (squareBlock) {
    squareBlock.kind = 'square';
    squareBlock.hasFountain = true;
    usedCivic.add(squareBlock);
  }

  // Dedicated religious precinct (Cathedral, Church, Temple, Shrine, Mandir) in Town & City
  const religiousBlock = !isVillage
    ? urbanCandidates.find(
        (b) =>
          !usedCivic.has(b) &&
          b.area >= 260 &&
          (!squareBlock || Math.hypot(b.cx - squareBlock.cx, b.cz - squareBlock.cz) >= 28)
      ) ?? urbanCandidates.find((b) => !usedCivic.has(b) && b.area >= 260)
    : undefined;
  if (religiousBlock) {
    religiousBlock.kind = 'square';
    usedCivic.add(religiousBlock);
  }

  const parkBlock = urbanCandidates.find(
    (b) => !usedCivic.has(b) && b.area >= 260 && Math.hypot(b.cx - centerX, b.cz - centerZ) > 22
  );
  if (parkBlock) {
    parkBlock.kind = 'park';
    usedCivic.add(parkBlock);
  }

  // Municipal Sports Stadium on the outskirts (farthest large block from center; City gets the outskirt Super Bowl Mega-Stadium)
  const distFromCenter = (b: { cx: number; cz: number }) => Math.hypot(b.cx - centerX, b.cz - centerZ);
  const maxBlockDist = urbanCandidates.reduce((m, b) => Math.max(m, distFromCenter(b)), 0);
  const outskirtMinDist = maxBlockDist * 0.55;

  const stadiumBlock = !isVillage && !isCity
    ? [...urbanCandidates]
        .filter((b) => !usedCivic.has(b) && b.area >= 320 && distFromCenter(b) >= outskirtMinDist)
        .sort((a, b) => distFromCenter(b) - distFromCenter(a) || b.area - a.area)[0] ??
      [...urbanCandidates]
        .filter((b) => !usedCivic.has(b) && b.area >= 320)
        .sort((a, b) => distFromCenter(b) - distFromCenter(a))[0]
    : undefined;
  if (stadiumBlock) {
    stadiumBlock.kind = 'stadium';
    usedCivic.add(stadiumBlock);
  }

  // Tennis Club (2-court clay/hardcourt complex) pushed to the outskirts, never in the downtown core
  const tennisBlock =
    [...urbanCandidates]
      .filter((b) => !usedCivic.has(b) && b.area >= 200 && distFromCenter(b) >= outskirtMinDist)
      .sort((a, b) => distFromCenter(b) - distFromCenter(a))[0] ??
    [...urbanCandidates]
      .filter((b) => !usedCivic.has(b) && b.area >= 200)
      .sort((a, b) => distFromCenter(b) - distFromCenter(a))[0];
  if (tennisBlock) {
    tennisBlock.kind = 'tennis';
    usedCivic.add(tennisBlock);
  }

  // === 3. CIVIC & REGIONAL RELIGIOUS LANDMARKS ===
  const landmarks: LandmarkDef[] = [];
  const occupiedOBBs: OBB2[] = [];

  // Super Bowl Mega-Stadium District for City scale (monumental 68m x 52m elliptical bowl on the city edge)
  let superStadium: SuperStadiumDef | undefined;
  if (isCity) {
    const rx = 34;
    const rz = 26;
    const sx = maxX + rx + 18;
    const northZ = minZ + (maxZ - minZ) * 0.22;
    const southZ = maxZ - (maxZ - minZ) * 0.22;
    let sz = northZ;
    if (riverDef.enabled) {
      const rZ = sampleRiverCenterZ(riverDef, sx);
      const dNorth = Math.abs(northZ - rZ);
      const dSouth = Math.abs(southZ - rZ);
      sz = dNorth >= dSouth ? Math.min(northZ, rZ - riverDef.halfWidth - rz - 18) : Math.max(southZ, rZ + riverDef.halfWidth + rz + 18);
    }
    superStadium = { x: Math.round(sx * 10) / 10, z: Math.round(sz * 10) / 10, rotY: 0, rx, rz };
    occupiedOBBs.push(makeOBB(superStadium.x, superStadium.z, rx * 2 + 12, rz * 2 + 12, 0));
    // Expand settlement bounds so camera, 2D map & distant hills frame the stadium cleanly
    maxX = Math.max(maxX, superStadium.x + rx + 10);
    minZ = Math.min(minZ, superStadium.z - rz - 10);
    maxZ = Math.max(maxZ, superStadium.z + rz + 10);
  }
  if (squareBlock && isVillage) {
    // In Village, place the regional religious landmark in the village square; Town/City squares stay open civic plazas (no standalone clock tower)
    const lm = religiousLandmarkForStyle(style, true);
    const lmW = 7.4;
    const lmD = lm.kind === 'cathedral' || lm.kind === 'church' ? lmW * 1.35 : lmW;
    landmarks.push({
      id: 'lm_main',
      x: squareBlock.cx,
      z: squareBlock.cz - 2.2,
      rotY: 0,
      width: lmW,
      depth: lmD,
      height: style === 'style-c' ? 11.5 : 15.5,
      kind: lm.kind,
      label: lm.label,
    });
    occupiedOBBs.push(makeOBB(squareBlock.cx, squareBlock.cz - 2.2, lmW + 2.2, lmD + 2.2, 0));
  }

  if (religiousBlock) {
    const rel = religiousLandmarkForStyle(style, false);
    const isLong = rel.kind === 'cathedral' || rel.kind === 'church';
    const rW = isLong ? (isCity ? 10.6 : 9.4) : 9.2;
    const rD = isLong ? (isCity ? 15.5 : 13.2) : 9.2;
    const rH = rel.kind === 'cathedral' ? (isCity ? 26.0 : 23.0) : rel.kind === 'hindu_temple' ? 21.5 : 19.5;
    landmarks.push({
      id: 'lm_religious',
      x: religiousBlock.cx,
      z: religiousBlock.cz,
      rotY: 0,
      width: rW,
      depth: rD,
      height: rH,
      kind: rel.kind,
      label: rel.label,
    });
    occupiedOBBs.push(makeOBB(religiousBlock.cx, religiousBlock.cz, rW + 2.0, rD + 2.0, 0));
  }

  const isClearOfRoadsAndRiver = (obb: OBB2, extraRoadPad = 0.15): boolean => {
    const corners = obbCorners(obb);
    const pts: Pt2[] = [
      ...corners,
      [(corners[0][0] + corners[1][0]) * 0.5, (corners[0][1] + corners[1][1]) * 0.5],
      [(corners[1][0] + corners[2][0]) * 0.5, (corners[1][1] + corners[2][1]) * 0.5],
      [(corners[2][0] + corners[3][0]) * 0.5, (corners[2][1] + corners[3][1]) * 0.5],
      [(corners[3][0] + corners[0][0]) * 0.5, (corners[3][1] + corners[0][1]) * 0.5],
      [obb.cx, obb.cz],
    ];
    if (riverDef.enabled) {
      for (const [px, pz] of pts) {
        if (Math.abs(pz - sampleRiverCenterZ(riverDef, px)) < riverDef.halfWidth + 2.2) return false;
      }
    }
    for (const e of graph.edges) {
      const na = graph.nodes[e.a];
      const nb = graph.nodes[e.b];
      const clearSq = (e.width * 0.5 + extraRoadPad) ** 2;
      for (const [px, pz] of pts) {
        if (distPtToSegSq(px, pz, na.x, na.z, nb.x, nb.z) < clearSq) return false;
      }
    }
    return true;
  };

  // === 4. PACK DENSE PERIMETER BUILDINGS ALONG EVERY EDGE OF EVERY URBAN BLOCK ===
  const parcels: SettlementParcel[] = [];
  let parcelCounter = 1;
  let placedHotel = false;
  const dense = densityNorm >= 0.65;
  const parcelGap = dense ? (1 - densityNorm) * 1.4 : 1.0 + (1 - densityNorm) * 4.5;

  for (const blk of blocks) {
    if (blk.kind !== 'urban') continue;
    const poly = blk.rawInsetPoly ?? blk.poly;
    const n = poly.length;
    const sidewalkSetback = isVillage ? 0.8 : 0.95;

    for (let e = 0; e < n; e++) {
      const p0 = poly[e];
      const p1 = poly[(e + 1) % n];
      const ex = p1[0] - p0[0];
      const ez = p1[1] - p0[1];
      const edgeLen = Math.hypot(ex, ez);
      if (edgeLen < 5.0) continue;

      const tx = ex / edgeLen;
      const tz = ez / edgeLen;
      const inx = -tz;
      const inz = tx;
      const outx = tz;
      const outz = -tx;
      const rotY = Math.atan2(outx, outz);

      let cursor = 0.5;
      let prevBiz: BusinessType | undefined;
      const edgeParcels: SettlementParcel[] = [];

      while (cursor < edgeLen - 4.4) {
        if (densityNorm < 0.7 && rng() > densityNorm + 0.25) {
          cursor += 5.5;
          continue;
        }
        const remaining = edgeLen - cursor - 0.4;
        // Mix narrow townhouses (4.5-6m), medium shops (6.5-9.5m), and wide urban blocks (10.5-14.5m)
        const wRoll = rng();
        const rawW = isVillage
          ? 4.8 + rng() * 4.8
          : wRoll < 0.28
            ? 4.6 + rng() * 1.8
            : wRoll < 0.78
              ? 6.4 + rng() * 3.4
              : 10.2 + rng() * 4.2;
        const targetW = snapHalf(Math.min(remaining, rawW));
        if (targetW < 4.4) break;

        // Adaptive depth: try normal depth first, then shallower depth for narrow/radial wedges!
        const depthCandidates = [snapHalf(isVillage ? 6.0 + rng() * 2.0 : 6.8 + rng() * 2.4), 5.0, 4.2];
        let placed = false;

        for (const tryD of depthCandidates) {
          const bSeed = Math.floor(rng() * 2147483646) + 1;
          const wantsHotel = !placedHotel && blk.zone === 'core' && targetW >= 8.5 && tryD >= 6.0;
          const spec = buildParcelSpec(
            rng,
            bSeed,
            params.scale,
            blk.zone,
            style,
            params.neon,
            weathering,
            targetW,
            tryD,
            wantsHotel,
            prevBiz,
            heightScale
          );

          const midS = cursor + spec.width * 0.5;
          if (midS + spec.width * 0.5 > edgeLen - 0.2) break;

          const setback = sidewalkSetback + (dense ? rng() * 0.12 : rng() * 0.65);
          const cx = p0[0] + tx * midS + inx * (setback + spec.depth * 0.5);
          const cz = p0[1] + tz * midS + inz * (setback + spec.depth * 0.5);
          const obb = makeOBB(cx, cz, spec.width, spec.depth, rotY);

          const corners = obbCorners(obb);
          const insideBlock = corners.every(([qx, qz]) => pointInPoly(blk.poly, qx, qz));
          const collides =
            !insideBlock ||
            !isClearOfRoadsAndRiver(obb, 0.2) ||
            occupiedOBBs.some((other) => obbsOverlap(obb, other, dense ? -0.05 : 0.6));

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
            cursor += spec.width + parcelGap;
            placed = true;
            break;
          }
        }
        if (!placed) cursor += 1.8;
      }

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

  // === 5. POPULATE OUTER STREET EDGES (ORGANIC RAGGED TOWN OUTSKIRTS) ===
  for (const e of graph.edges) {
    if (e.isBridge) continue;
    const na = graph.nodes[e.a];
    const nb = graph.nodes[e.b];
    const ex = nb.x - na.x;
    const ez = nb.z - na.z;
    const edgeLen = Math.hypot(ex, ez);
    if (edgeLen < 9) continue;
    const tx = ex / edgeLen;
    const tz = ez / edgeLen;

    for (const side of [-1, 1] as const) {
      const nx = -tz * side;
      const nz = tx * side;
      const rotY = Math.atan2(-nx, -nz);
      const midX = (na.x + nb.x) * 0.5 + nx * (e.width * 0.5 + 4.5);
      const midZ = (na.z + nb.z) * 0.5 + nz * (e.width * 0.5 + 4.5);
      if (blocks.some((blk) => pointInPoly(blk.outerPoly, midX, midZ))) continue;

      let cursor = 1.6;
      while (cursor < edgeLen - 5.5) {
        if (rng() > densityNorm + 0.15) {
          cursor += 6.0;
          continue;
        }
        const targetW = snapHalf(5.5 + rng() * 3.2);
        const targetD = snapHalf(5.6 + rng() * 2.2);
        const bSeed = Math.floor(rng() * 2147483646) + 1;
        const spec = buildParcelSpec(
          rng,
          bSeed,
          params.scale,
          'residential',
          style,
          params.neon,
          weathering,
          targetW,
          targetD,
          false,
          undefined,
          heightScale
        );
        const s = cursor + spec.width * 0.5;
        if (s + spec.width * 0.5 > edgeLen - 1.2) break;
        const cx = na.x + tx * s + nx * (e.width * 0.5 + 1.4 + spec.depth * 0.5);
        const cz = na.z + tz * s + nz * (e.width * 0.5 + 1.4 + spec.depth * 0.5);
        const obb = makeOBB(cx, cz, spec.width, spec.depth, rotY);

        const collides =
          !isClearOfRoadsAndRiver(obb, 0.7) ||
          occupiedOBBs.some((other) => obbsOverlap(obb, other, 0.8));

        if (!collides) {
          parcels.push({
            id: `p_${parcelCounter++}`,
            blockId: 'outer',
            x: Math.round(cx * 100) / 100,
            z: Math.round(cz * 100) / 100,
            rotY,
            width: spec.width,
            depth: spec.depth,
            zone: 'residential',
            attachLeft: false,
            attachRight: false,
            spec,
          });
          occupiedOBBs.push(obb);
          cursor += spec.width + 1.2 + (1 - densityNorm) * 3.5;
        } else {
          cursor += 2.8;
        }
      }
    }
  }

  return {
    ...params,
    seed,
    weathering,
    bounds: { minX, maxX, minZ, maxZ },
    nodes: graph.nodes,
    edges: graph.edges,
    blocks,
    riverDef,
    bridges: graph.bridges,
    landmarks,
    superStadium,
    parcels,
  };
}
