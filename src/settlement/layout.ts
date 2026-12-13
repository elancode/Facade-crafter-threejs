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
import {
  BridgeDef,
  LandmarkDef,
  ParcelZone,
  PlazaDef,
  RiverDef,
  RoadJunction,
  RoadKind,
  RoadPolyline,
  SettlementParams,
  SettlementParcel,
  SettlementSpec,
  sampleRiverCenterZ,
} from './types';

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

// === 2D ORIENTED BOUNDING BOX (OBB) SAT COLLISION ===
interface OBB2 {
  cx: number;
  cz: number;
  hw: number;
  hd: number;
  ux: number; // local +X axis (right)
  uz: number;
  vx: number; // local +Z axis (front)
  vz: number;
}

function makeOBB(cx: number, cz: number, width: number, depth: number, rotY: number): OBB2 {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  // Three.js rotation.y: local (1,0,0) -> (c, 0, -s), local (0,0,1) -> (s, 0, c)
  return {
    cx,
    cz,
    hw: width * 0.5,
    hd: depth * 0.5,
    ux: c,
    uz: -s,
    vx: s,
    vz: c,
  };
}

function obbCorners(o: OBB2, pad = 0): [number, number][] {
  const hw = o.hw + pad;
  const hd = o.hd + pad;
  return [
    [o.cx - o.ux * hw - o.vx * hd, o.cz - o.uz * hw - o.vz * hd],
    [o.cx + o.ux * hw - o.vx * hd, o.cz + o.uz * hw - o.vz * hd],
    [o.cx + o.ux * hw + o.vx * hd, o.cz + o.uz * hw + o.vz * hd],
    [o.cx - o.ux * hw + o.vx * hd, o.cz - o.uz * hw + o.vz * hd],
  ];
}

function obbsOverlap(a: OBB2, b: OBB2, pad = 0): boolean {
  const dx = b.cx - a.cx;
  const dz = b.cz - a.cz;
  const axes: [number, number][] = [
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

function distPtToSegSq(px: number, pz: number, x0: number, z0: number, x1: number, z1: number): number {
  const vx = x1 - x0;
  const vz = z1 - z0;
  const lenSq = vx * vx + vz * vz;
  if (lenSq < 1e-6) return (px - x0) ** 2 + (pz - z0) ** 2;
  const t = clamp(((px - x0) * vx + (pz - z0) * vz) / lenSq, 0, 1);
  const cx = x0 + vx * t;
  const cz = z0 + vz * t;
  return (px - cx) ** 2 + (pz - cz) ** 2;
}

function sampleQuadBezier(
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  segs: number
): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const it = 1 - t;
    pts.push([
      it * it * p0[0] + 2 * it * t * p1[0] + t * t * p2[0],
      it * it * p0[1] + 2 * it * t * p1[1] + t * t * p2[1],
    ]);
  }
  return pts;
}

function sampleCubicBezier(
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  p3: [number, number],
  segs: number
): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const it = 1 - t;
    pts.push([
      it ** 3 * p0[0] + 3 * it * it * t * p1[0] + 3 * it * t * t * p2[0] + t ** 3 * p3[0],
      it ** 3 * p0[1] + 3 * it * it * t * p1[1] + 3 * it * t * t * p2[1] + t ** 3 * p3[1],
    ]);
  }
  return pts;
}

function segIntersect2D(
  a0: [number, number],
  a1: [number, number],
  b0: [number, number],
  b1: [number, number]
): [number, number] | null {
  const rX = a1[0] - a0[0];
  const rZ = a1[1] - a0[1];
  const sX = b1[0] - b0[0];
  const sZ = b1[1] - b0[1];
  const denom = rX * sZ - rZ * sX;
  if (Math.abs(denom) < 1e-5) return null;
  const qpX = b0[0] - a0[0];
  const qpZ = b0[1] - a0[1];
  const t = (qpX * sZ - qpZ * sX) / denom;
  const u = (qpX * rZ - qpZ * rX) / denom;
  if (t >= -0.02 && t <= 1.02 && u >= -0.02 && u <= 1.02) {
    return [a0[0] + t * rX, a0[1] + t * rZ];
  }
  return null;
}

function detectJunctions(roads: RoadPolyline[]): RoadJunction[] {
  const raw: { x: number; z: number; r: number; cobble: boolean }[] = [];
  for (let i = 0; i < roads.length; i++) {
    const ra = roads[i];
    for (let j = i + 1; j < roads.length; j++) {
      const rb = roads[j];
      for (let sa = 0; sa < ra.pts.length - 1; sa++) {
        for (let sb = 0; sb < rb.pts.length - 1; sb++) {
          const hit = segIntersect2D(ra.pts[sa], ra.pts[sa + 1], rb.pts[sb], rb.pts[sb + 1]);
          if (hit) {
            const r = Math.max(ra.roadWidth, rb.roadWidth) * 0.56 + 1.0;
            raw.push({
              x: hit[0],
              z: hit[1],
              r,
              cobble: Boolean(ra.cobblestone && rb.cobblestone),
            });
          }
        }
      }
    }
  }
  // Cluster nearby hits into single clean junctions
  const junctions: RoadJunction[] = [];
  for (const cand of raw) {
    const existing = junctions.find((j) => Math.hypot(j.x - cand.x, j.z - cand.z) < Math.max(j.radius, cand.r) * 1.15);
    if (existing) {
      existing.x = (existing.x + cand.x) * 0.5;
      existing.z = (existing.z + cand.z) * 0.5;
      existing.radius = Math.max(existing.radius, cand.r);
    } else {
      junctions.push({
        id: `j_${junctions.length + 1}`,
        x: cand.x,
        z: cand.z,
        radius: cand.r,
        cobblestone: cand.cobble,
      });
    }
  }
  return junctions;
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
            ['Coffee shop', 2.6],
            ['Bakery', 2.3],
            ['Patisserie', isParis ? 2.4 : 1.1],
            ['Restaurant', 2.1],
            ['Bookstore', 1.8],
            ['Clothing store', 1.7],
            ['Pharmacy', 1.4],
            ['Pub', 1.6],
            ['Deli', 1.4],
            ['Market', 1.1],
          ]
      : [
          ['Bakery', 2.2],
          ['Coffee shop', 2.2],
          ['Pub', 1.6],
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
  isCorner: boolean,
  forceHotel: boolean,
  prevBusiness?: BusinessType
): BuildingSpec {
  const isVillage = scale === 'Village';

  let type: BuildingType;
  if (forceHotel) {
    type = 'Hotel';
  } else if (isVillage) {
    if (zone === 'core') {
      type = pickWeighted(rng, [
        ['Mixed-use', 2.8],
        ['Single-story shop', 2.2],
        ['Townhouse', 2.2],
        ['Detached house', 1.8],
        ['Market hall', 0.55],
      ]);
    } else {
      type = pickWeighted(rng, [
        ['Detached house', 4.0],
        ['Townhouse', 2.6],
        ['Single-story shop', 0.9],
        ['Mixed-use', 0.8],
      ]);
    }
  } else {
    if (zone === 'core') {
      type = pickWeighted(rng, [
        ['Mixed-use', 4.0],
        ['Townhouse', 2.0],
        ['Apartment', 1.8],
        ['Hotel', 0.45],
        ...(isCorner ? ([['Corner building', 1.8]] as [BuildingType, number][]) : []),
      ]);
    } else if (zone === 'commercial' || zone === 'riverside') {
      type = pickWeighted(rng, [
        ['Mixed-use', 3.4],
        ['Townhouse', 2.4],
        ['Apartment', 1.8],
        ['Single-story shop', 1.1],
      ]);
    } else {
      type = pickWeighted(rng, [
        ['Townhouse', 3.6],
        ['Detached house', 2.6],
        ['Apartment', 2.2],
        ['Mixed-use', 1.0],
      ]);
    }
  }

  let groundFloor: GroundFloor = 'Default';
  if (type === 'Hotel') {
    groundFloor = rng() < 0.55 ? 'Lobby and storefront' : 'Default';
  } else if (zone === 'core' || zone === 'commercial') {
    if (type === 'Mixed-use' || type === 'Corner building') {
      groundFloor = rng() < 0.2 && targetW >= 10 ? 'Multiple storefronts' : 'Commercial storefront';
    } else if (type === 'Townhouse' || type === 'Apartment') {
      groundFloor = rng() < 0.65 ? 'Commercial storefront' : 'Default';
    }
  } else if (zone === 'riverside') {
    groundFloor = rng() < 0.52 ? 'Commercial storefront' : 'Default';
  } else {
    groundFloor = rng() < 0.16 ? 'Commercial storefront' : 'Default';
  }

  const needsTenant = usesTenant(type, groundFloor);
  const business: BusinessType = needsTenant
    ? pickSettlementBusiness(rng, zone, style, prevBusiness)
    : defaultTenant(type) !== 'None' && groundFloor === 'Default'
      ? pickSettlementBusiness(rng, zone, style, prevBusiness)
      : 'None';
  const secondBusiness: BusinessType | undefined =
    groundFloor === 'Multiple storefronts'
      ? pickSettlementBusiness(rng, zone, style, business)
      : undefined;

  let minF = 1;
  let maxF = 2;
  if (isVillage) {
    minF = 1;
    maxF = 2;
    if (type === 'Hotel') minF = 2;
  } else {
    if (zone === 'core') {
      minF = style === 'style-e' ? 2 : 3;
      maxF = style === 'style-e' ? 3 : style === 'style-d' || style === 'style-g' ? 5 : 4;
    } else if (zone === 'commercial' || zone === 'riverside') {
      minF = style === 'style-e' ? 1 : 2;
      maxF = style === 'style-e' ? 3 : 4;
    } else {
      minF = 1;
      maxF = style === 'style-e' ? 2 : 3;
    }
  }
  const floors = isSingleStory(type) ? 1 : minF + Math.floor(rng() * (maxF - minF + 1));

  const minW = minFrontage(type, groundFloor);
  const width = snapHalf(clamp(targetW, minW, Math.max(minW, isVillage ? 10.5 : 13.5)));
  const depth = snapHalf(clamp(targetD, 5.5, isVillage ? 9.5 : 11.5));

  let roof: RoofType = 'Regional';
  if (isVillage && (type === 'Detached house' || type === 'Townhouse') && style !== 'style-e' && rng() < 0.72) {
    roof = 'Gabled';
  } else if (zone === 'residential' && type === 'Detached house' && style !== 'style-e' && rng() < 0.6) {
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
        ? neonMode === 'Vibrant'
          ? 0.22
          : 0.06
        : zone === 'core' || zone === 'commercial'
          ? neonMode === 'Vibrant'
            ? 0.62
            : 0.26
          : 0.05;
  if (neonChance > 0 && (business !== 'None' || type === 'Hotel') && rng() < neonChance) {
    neon = 'Regional';
    randomNeon = neonMode === 'Vibrant' ? rng() < 0.65 : rng() < 0.3;
    neonRoll = Math.floor(rng() * 8);
    neonHeight = snapHalf(clamp(3.5 + rng() * 3.0, 3, Math.max(3.5, floors * 1.5)));
  }

  const weathering = Math.round(clamp(baseWeathering + (rng() - 0.5) * 24, 0, 100));

  return normalizeSpec({
    type,
    groundFloor,
    business,
    secondBusiness,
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
  const isHistoricCobble = isVillage || style === 'style-a' || style === 'style-h';

  const sizeMul = params.size === 'Compact' ? 0.8 : params.size === 'Sprawling' ? 1.2 : 1.0;
  const halfX = Math.round((isVillage ? 58 : 88) * sizeMul);
  const halfZ = Math.round((isVillage ? 48 : 74) * sizeMul);

  const riverDef: RiverDef = {
    enabled: params.river,
    baseZ: isVillage ? 16 : 24,
    amplitude: isVillage ? 5.5 : 7.5,
    frequency: isVillage ? 0.032 : 0.022,
    phase: rng() * Math.PI * 2,
    halfWidth: isVillage ? 5.5 : 8.0,
    xMin: -320,
    xMax: 320,
  };

  const roads: RoadPolyline[] = [];
  const plazas: PlazaDef[] = [];
  const bridges: BridgeDef[] = [];
  const landmarks: LandmarkDef[] = [];
  const parcels: SettlementParcel[] = [];
  const occupiedOBBs: OBB2[] = [];

  const pushRoad = (
    id: string,
    pts: [number, number][],
    roadWidth: number,
    sidewalkWidth: number,
    kind: RoadKind,
    cobblestone?: boolean
  ) => {
    roads.push({ id, pts, roadWidth, sidewalkWidth, kind, cobblestone });
  };

  // === 1. ORGANIC CURVED ROAD GRAPH ===
  const bendA = (rng() - 0.5) * 14;
  const bendB = (rng() - 0.5) * 14;

  if (isVillage) {
    // Meandering Village High Lane (curves gently through the village)
    const highPts = sampleCubicBezier(
      [-halfX - 18, -14 + bendA * 0.6],
      [-halfX * 0.35, -20 - bendA * 0.4],
      [halfX * 0.35, -10 + bendB * 0.5],
      [halfX + 18, -18 - bendB * 0.4],
      16
    );
    pushRoad('r_high', highPts, 5.4, 1.8, 'street', true);

    // Curved River-Crossing Bridge Lane (angled slightly, not 90°!)
    const bx = (rng() - 0.5) * 8;
    const rzB = sampleRiverCenterZ(riverDef, bx);
    const bridgeRoadPts = sampleCubicBezier(
      [bx - 8 + bendB * 0.3, -halfZ - 14],
      [bx - 2, -16],
      [bx + 1, rzB],
      [bx + 7 - bendA * 0.3, halfZ + 14],
      14
    );
    pushRoad('r_bridge', bridgeRoadPts, 5.2, 1.7, 'street', true);

    // Riverside Footpath / Quai curving parallel to the north river bank
    if (riverDef.enabled) {
      const quayPts: [number, number][] = [];
      for (let i = 0; i <= 14; i++) {
        const x = -halfX * 0.92 + (i / 14) * (halfX * 1.84);
        quayPts.push([x, sampleRiverCenterZ(riverDef, x) - riverDef.halfWidth - 4.4]);
      }
      pushRoad('r_quai', quayPts, 3.8, 1.1, 'riverside', true);
    }

    // Winding North-West Back Alley
    const alleyPts = sampleQuadBezier(
      [-halfX * 0.62, -16 + bendA * 0.25],
      [-halfX * 0.38, -32],
      [bx - 3, -34],
      10
    );
    pushRoad('r_alley_nw', alleyPts, 3.6, 0.9, 'alley', true);

    // South Bank Hamlet Lane curving along the south bank
    const southPts: [number, number][] = [];
    for (let i = 0; i <= 12; i++) {
      const x = -halfX * 0.85 + (i / 12) * (halfX * 1.7);
      const rz = riverDef.enabled ? sampleRiverCenterZ(riverDef, x) + riverDef.halfWidth + 11.5 : 32;
      southPts.push([x, rz + Math.sin(i * 0.5) * 2.2]);
    }
    pushRoad('r_south', southPts, 4.6, 1.4, 'alley', true);

    // Village Green near the curve
    plazas.push({
      id: 'plaza_green',
      cx: bx - 15,
      cz: -4,
      width: 15,
      depth: 12,
      rotY: (rng() - 0.5) * 0.16,
      kind: 'green',
      hasFountain: true,
    });

    // Civic Landmark overlooking the Village Green
    const lm = landmarkKindForStyle(style, true);
    const lmX = bx - 16;
    const lmZ = -26;
    landmarks.push({
      id: 'lm_village',
      x: lmX,
      z: lmZ,
      rotY: 0.08,
      width: 7.5,
      depth: 7.5,
      height: style === 'style-c' ? 11.5 : 15.5,
      kind: lm.kind,
      label: lm.label,
    });
    occupiedOBBs.push(makeOBB(lmX, lmZ, 9.5, 9.5, 0.08));

    if (riverDef.enabled) {
      bridges.push({
        id: 'br_main',
        x: bx,
        zStart: rzB - riverDef.halfWidth - 2.4,
        zEnd: rzB + riverDef.halfWidth + 2.4,
        width: 7.4,
        rotY: 0,
      });
    }
  } else {
    // === TOWN: Meandering High Street + River-Following Quai + 2 Angled Bridge Avenues + Winding Side Lanes & Alleys ===
    const highPts = sampleCubicBezier(
      [-halfX - 20, -14 + bendA * 0.7],
      [-halfX * 0.35, -20 - bendA * 0.35],
      [halfX * 0.35, -13 + bendB * 0.4],
      [halfX + 20, -18 - bendB * 0.5],
      18
    );
    pushRoad('r_high', highPts, 7.2, 2.6, 'boulevard', isHistoricCobble);

    // River-following North Embankment Boulevard (Quai)
    if (riverDef.enabled) {
      const quaiPts: [number, number][] = [];
      for (let i = 0; i <= 18; i++) {
        const x = -halfX - 18 + (i / 18) * (halfX * 2 + 36);
        quaiPts.push([x, sampleRiverCenterZ(riverDef, x) - riverDef.halfWidth - 5.2]);
      }
      pushRoad('r_quai_n', quaiPts, 5.8, 2.0, 'riverside', true);
    }

    // Winding North Ring / Old Quarter Street
    const northPts = sampleCubicBezier(
      [-halfX - 14, -44 - bendB * 0.5],
      [-halfX * 0.3, -49 + bendA * 0.4],
      [halfX * 0.3, -42 - bendA * 0.35],
      [halfX + 14, -47 + bendB * 0.4],
      16
    );
    pushRoad('r_north', northPts, 5.8, 2.1, 'street', isHistoricCobble);

    // West & East Bridge Avenues — gently curved & angled (not 90° ruler lines!)
    const wBridgeX = -28 + (rng() - 0.5) * 4;
    const eBridgeX = 29 + (rng() - 0.5) * 4;
    const rzW = sampleRiverCenterZ(riverDef, wBridgeX);
    const rzE = sampleRiverCenterZ(riverDef, eBridgeX);

    const westAvePts = sampleCubicBezier(
      [wBridgeX - 10, -halfZ - 16],
      [wBridgeX - 4, -22],
      [wBridgeX, rzW],
      [wBridgeX + 7, halfZ + 16],
      16
    );
    pushRoad('r_west', westAvePts, 6.8, 2.4, 'boulevard', isHistoricCobble);

    const eastAvePts = sampleCubicBezier(
      [eBridgeX + 9, -halfZ - 16],
      [eBridgeX + 3, -20],
      [eBridgeX, rzE],
      [eBridgeX - 6, halfZ + 16],
      16
    );
    pushRoad('r_east', eastAvePts, 6.8, 2.4, 'boulevard', isHistoricCobble);

    // Diagonal / Curved Old-Town Alleys cutting through blocks!
    const alleyW = sampleQuadBezier(
      [-halfX * 0.72, -16 + bendA * 0.3],
      [-halfX * 0.58, -32],
      [wBridgeX - 7, -46],
      10
    );
    pushRoad('r_alley_w', alleyW, 3.8, 0.9, 'alley', true);

    const alleyE = sampleQuadBezier(
      [eBridgeX + 4, -15 + bendB * 0.25],
      [halfX * 0.56, -28],
      [halfX * 0.68, -46],
      10
    );
    pushRoad('r_alley_e', alleyE, 3.8, 0.9, 'alley', true);

    const alleyCore = sampleQuadBezier(
      [wBridgeX - 2, -32],
      [0, -34 + bendA * 0.25],
      [eBridgeX + 2, -31],
      10
    );
    pushRoad('r_alley_core', alleyCore, 3.8, 0.9, 'alley', true);

    // South Bank Street curving along the south side of the river
    const southPts: [number, number][] = [];
    for (let i = 0; i <= 16; i++) {
      const x = -halfX - 12 + (i / 16) * (halfX * 2 + 24);
      const rz = riverDef.enabled ? sampleRiverCenterZ(riverDef, x) + riverDef.halfWidth + 14.5 : 42;
      southPts.push([x, rz + Math.sin(i * 0.45) * 2.5]);
    }
    pushRoad('r_south', southPts, 5.8, 2.1, 'street', isHistoricCobble);

    // Central Town Square (slightly angled to match High Street)
    plazas.push({
      id: 'plaza_square',
      cx: 0,
      cz: -2,
      width: 30,
      depth: 16,
      rotY: (rng() - 0.5) * 0.1,
      kind: 'square',
      hasFountain: true,
    });

    // Riverside Park on the west bank
    plazas.push({
      id: 'plaza_park',
      cx: -54,
      cz: 2,
      width: 22,
      depth: 15,
      rotY: (rng() - 0.5) * 0.12,
      kind: 'park',
      hasFountain: false,
    });

    // Civic Landmark overlooking the Town Square
    const lm = landmarkKindForStyle(style, false);
    const lmX = 0;
    const lmZ = -26.5;
    landmarks.push({
      id: 'lm_town',
      x: lmX,
      z: lmZ,
      rotY: 0,
      width: 9.5,
      depth: 9.5,
      height: style === 'style-c' ? 15.0 : 21.0,
      kind: lm.kind,
      label: lm.label,
    });
    occupiedOBBs.push(makeOBB(lmX, lmZ, 11.2, 11.2, 0));

    if (riverDef.enabled) {
      bridges.push(
        {
          id: 'br_west',
          x: wBridgeX,
          zStart: rzW - riverDef.halfWidth - 2.6,
          zEnd: rzW + riverDef.halfWidth + 2.6,
          width: 9.2,
          rotY: 0,
        },
        {
          id: 'br_east',
          x: eBridgeX,
          zStart: rzE - riverDef.halfWidth - 2.6,
          zEnd: rzE + riverDef.halfWidth + 2.6,
          width: 9.2,
          rotY: 0,
        }
      );
    }
  }

  // Detect all organic road junctions so sidewalks trim cleanly & intersections pave smoothly
  const junctions = detectJunctions(roads);

  // Precompute plaza OBBs
  const plazaOBBs = plazas.map((pl) => makeOBB(pl.cx, pl.cz, pl.width + 1.2, pl.depth + 1.2, pl.rotY));

  // === 2. COLLISION PREDICATES (OBB vs RIVER, ROADS, PLAZAS, EXISTING BUILDINGS) ===
  const obbClear = (obb: OBB2, pad = 0.25): boolean => {
    const corners = obbCorners(obb, 0.0);
    const samplePts: [number, number][] = [...corners, [obb.cx, obb.cz]];

    // Keep inside settlement bounds
    for (const [px, pz] of corners) {
      if (px < -halfX - 2 || px > halfX + 2 || pz < -halfZ - 2 || pz > halfZ + 2) return false;
    }

    // River clearance
    if (riverDef.enabled) {
      for (const [px, pz] of samplePts) {
        const rz = sampleRiverCenterZ(riverDef, px);
        if (Math.abs(pz - rz) < riverDef.halfWidth + 2.8) return false;
      }
    }

    // Plaza clearance
    for (const po of plazaOBBs) {
      if (obbsOverlap(obb, po, 0.2)) return false;
    }

    // Road ribbon clearance (test every corner & midpoint against every road polyline segment)
    const testPts: [number, number][] = [
      ...corners,
      [(corners[0][0] + corners[1][0]) * 0.5, (corners[0][1] + corners[1][1]) * 0.5],
      [(corners[1][0] + corners[2][0]) * 0.5, (corners[1][1] + corners[2][1]) * 0.5],
      [(corners[2][0] + corners[3][0]) * 0.5, (corners[2][1] + corners[3][1]) * 0.5],
      [(corners[3][0] + corners[0][0]) * 0.5, (corners[3][1] + corners[0][1]) * 0.5],
      [obb.cx, obb.cz],
    ];
    for (const rd of roads) {
      const clearDist = rd.roadWidth * 0.5 + rd.sidewalkWidth - 0.15;
      const clearSq = clearDist * clearDist;
      for (let s = 0; s < rd.pts.length - 1; s++) {
        const [x0, z0] = rd.pts[s];
        const [x1, z1] = rd.pts[s + 1];
        for (const [px, pz] of testPts) {
          if (distPtToSegSq(px, pz, x0, z0, x1, z1) < clearSq) return false;
        }
      }
    }

    // Existing building OBB clearance
    for (const ex of occupiedOBBs) {
      if (obbsOverlap(obb, ex, pad)) return false;
    }
    return true;
  };

  // === 3. WALK EVERY CURVED ROAD & ALLEY, PACKING ORIENTED BUILDINGS ON BOTH SIDES ===
  let parcelCounter = 1;
  let placedHotel = false;

  const zoneForPoint = (x: number, z: number, rd: RoadPolyline): ParcelZone => {
    const distCenter = Math.hypot(x, z + 10);
    if (rd.kind === 'riverside') return 'riverside';
    if (distCenter < (isVillage ? 28 : 42)) return 'core';
    if (rd.kind === 'boulevard') return 'commercial';
    if (rd.kind === 'alley' && distCenter < 50) return 'commercial';
    return 'residential';
  };

  const populateRoadSide = (rd: RoadPolyline, side: 1 | -1) => {
    const frontOffset = rd.roadWidth * 0.5 + rd.sidewalkWidth + 0.15;
    // Compute cumulative arc length along polyline
    const cumLen: number[] = [0];
    for (let i = 1; i < rd.pts.length; i++) {
      const dl = Math.hypot(rd.pts[i][0] - rd.pts[i - 1][0], rd.pts[i][1] - rd.pts[i - 1][1]);
      cumLen.push(cumLen[i - 1] + dl);
    }
    const totalLen = cumLen[cumLen.length - 1];
    if (totalLen < 10) return;

    const sampleAt = (dist: number): { x: number; z: number; tx: number; tz: number } => {
      const d = clamp(dist, 0, totalLen);
      let idx = 0;
      while (idx < cumLen.length - 2 && cumLen[idx + 1] < d) idx++;
      const segL = Math.max(1e-4, cumLen[idx + 1] - cumLen[idx]);
      const t = (d - cumLen[idx]) / segL;
      const [x0, z0] = rd.pts[idx];
      const [x1, z1] = rd.pts[idx + 1];
      return {
        x: x0 + (x1 - x0) * t,
        z: z0 + (z1 - z0) * t,
        tx: (x1 - x0) / segL,
        tz: (z1 - z0) / segL,
      };
    };

    let s = 4.0;
    let prevBiz: BusinessType | undefined;

    while (s < totalLen - 4.0) {
      const probe = sampleAt(s);
      // Normal pointing from road centerline toward building site
      const nx = -probe.tz * side;
      const nz = probe.tx * side;
      // Building faces TOWARD the road: facing direction = (-nx, -nz)
      const rotY = Math.atan2(-nx, -nz);

      const zone = zoneForPoint(probe.x, probe.z, rd);
      const dense = !isVillage && (zone === 'core' || zone === 'commercial' || rd.kind === 'boulevard');

      const targetW = snapHalf(
        isVillage
          ? 6.0 + rng() * 3.5
          : rd.kind === 'alley'
            ? 5.5 + rng() * 2.5
            : 6.5 + rng() * 4.0
      );
      const targetD = snapHalf(isVillage ? 6.0 + rng() * 2.5 : 6.8 + rng() * 2.8);
      const setbackJitter = dense ? rng() * 0.35 : 0.4 + rng() * 1.4;

      const bSeed = Math.floor(rng() * 2147483646) + 1;
      const wantsHotel = !placedHotel && zone === 'core' && targetW >= 9.0 && Math.abs(probe.x) < 24;
      const spec = buildParcelSpec(
        rng,
        bSeed,
        params.scale,
        zone,
        style,
        params.neon,
        weathering,
        targetW,
        targetD,
        false,
        wantsHotel,
        prevBiz
      );

      const centerDist = frontOffset + setbackJitter + spec.depth * 0.5;
      const cx = probe.x + nx * centerDist;
      const cz = probe.z + nz * centerDist;
      const obb = makeOBB(cx, cz, spec.width, spec.depth, rotY);

      if (obbClear(obb, dense ? 0.12 : 0.9)) {
        if (wantsHotel) placedHotel = true;
        parcels.push({
          id: `p_${parcelCounter++}`,
          x: Math.round(cx * 100) / 100,
          z: Math.round(cz * 100) / 100,
          rotY,
          width: spec.width,
          depth: spec.depth,
          zone,
          attachLeft: false,
          attachRight: false,
          spec,
        });
        occupiedOBBs.push(obb);
        if (spec.business !== 'None') prevBiz = spec.business;
        const gap = dense ? 0.35 + rng() * 0.45 : isVillage ? 1.8 + rng() * 2.2 : 1.0 + rng() * 1.4;
        s += spec.width + gap;
      } else {
        s += 2.6;
      }
    }
  };

  // Populate primary roads first so High Street & Quai get the best frontages, then side streets & alleys
  const sortedRoads = [...roads].sort((a, b) => {
    const rank = (k: RoadKind) => (k === 'boulevard' ? 0 : k === 'riverside' ? 1 : k === 'street' ? 2 : 3);
    return rank(a.kind) - rank(b.kind);
  });
  for (const rd of sortedRoads) {
    populateRoadSide(rd, 1);
    populateRoadSide(rd, -1);
  }

  return {
    ...params,
    seed,
    weathering,
    bounds: { minX: -halfX, maxX: halfX, minZ: -halfZ, maxZ: halfZ },
    riverDef,
    bridges,
    roads,
    junctions,
    plazas,
    landmarks,
    parcels,
  };
}
