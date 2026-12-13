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
  PlazaDef,
  RiverDef,
  RoadSegment,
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

interface Rect2 {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function rectsOverlap(a: Rect2, b: Rect2, pad = 0): boolean {
  return (
    a.minX < b.maxX + pad &&
    a.maxX > b.minX - pad &&
    a.minZ < b.maxZ + pad &&
    a.maxZ > b.minZ - pad
  );
}

function parcelWorldRect(x: number, z: number, width: number, depth: number, rotY: number): Rect2 {
  const c = Math.abs(Math.cos(rotY));
  const s = Math.abs(Math.sin(rotY));
  const hx = (width * c + depth * s) * 0.5;
  const hz = (width * s + depth * c) * 0.5;
  return { minX: x - hx, maxX: x + hx, minZ: z - hz, maxZ: z + hz };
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
  maxWidth: number,
  maxDepth: number,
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
        ['Townhouse', 2.0],
        ['Detached house', 1.8],
        ['Market hall', 0.65],
      ]);
    } else {
      type = pickWeighted(rng, [
        ['Detached house', 4.2],
        ['Townhouse', 2.4],
        ['Single-story shop', 1.0],
        ['Mixed-use', 0.8],
      ]);
    }
  } else {
    // Town
    if (zone === 'core') {
      type = pickWeighted(rng, [
        ['Mixed-use', 4.0],
        ['Townhouse', 1.8],
        ['Apartment', 1.8],
        ['Hotel', 0.45],
        ...(isCorner ? ([['Corner building', 2.2]] as [BuildingType, number][]) : []),
      ]);
    } else if (zone === 'commercial' || zone === 'riverside') {
      type = pickWeighted(rng, [
        ['Mixed-use', 3.4],
        ['Townhouse', 2.2],
        ['Apartment', 1.8],
        ['Single-story shop', 1.2],
        ...(isCorner ? ([['Corner building', 1.8]] as [BuildingType, number][]) : []),
      ]);
    } else {
      type = pickWeighted(rng, [
        ['Townhouse', 3.4],
        ['Detached house', 2.8],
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
      groundFloor = rng() < 0.22 && maxWidth >= 10 ? 'Multiple storefronts' : 'Commercial storefront';
    } else if (type === 'Townhouse' || type === 'Apartment') {
      groundFloor = rng() < 0.68 ? 'Commercial storefront' : 'Default';
    }
  } else if (zone === 'riverside') {
    groundFloor = rng() < 0.5 ? 'Commercial storefront' : 'Default';
  } else {
    groundFloor = rng() < 0.14 ? 'Commercial storefront' : 'Default';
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
    maxF = zone === 'core' || type === 'Hotel' ? 2 : 2;
    if (type === 'Hotel') minF = 2;
  } else {
    // Town skyline: taller in core, stepping down toward residential edges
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
  const width = snapHalf(clamp(maxWidth, minW, Math.max(minW, isVillage ? 11.5 : 14.5)));
  const depth = snapHalf(clamp(maxDepth, 5.5, isVillage ? 10 : 12.5));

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
          ? 0.25
          : 0.08
        : zone === 'core' || zone === 'commercial'
          ? neonMode === 'Vibrant'
            ? 0.65
            : 0.28
          : 0.06;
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

  const sizeMul = params.size === 'Compact' ? 0.78 : params.size === 'Sprawling' ? 1.24 : 1.0;
  const halfX = Math.round((isVillage ? 58 : 96) * sizeMul);
  const halfZ = Math.round((isVillage ? 48 : 80) * sizeMul);

  const riverDef: RiverDef = {
    enabled: params.river,
    baseZ: isVillage ? 14 : 24,
    amplitude: isVillage ? 4.5 : 6.0,
    frequency: isVillage ? 0.036 : 0.025,
    phase: rng() * Math.PI * 2,
    halfWidth: isVillage ? 5.5 : 8.5,
    xMin: -halfX - 24,
    xMax: halfX + 24,
  };

  const roads: RoadSegment[] = [];
  const plazas: PlazaDef[] = [];
  const bridges: BridgeDef[] = [];
  const landmarks: LandmarkDef[] = [];
  const parcels: SettlementParcel[] = [];
  const occupiedRects: Rect2[] = [];

  const isNearRiver = (r: Rect2, margin = 3.2): boolean => {
    if (!riverDef.enabled) return false;
    for (const sx of [r.minX, (r.minX + r.maxX) * 0.5, r.maxX]) {
      const rz = sampleRiverCenterZ(riverDef, sx);
      if (r.maxZ > rz - riverDef.halfWidth - margin && r.minZ < rz + riverDef.halfWidth + margin) {
        return true;
      }
    }
    return false;
  };

  const isNearAnyRoad = (r: Rect2, pad = 0.4): boolean => {
    for (const rd of roads) {
      const hw = rd.roadWidth * 0.5 + rd.sidewalkWidth + pad;
      const rdRect: Rect2 = {
        minX: Math.min(rd.x0, rd.x1) - (Math.abs(rd.x1 - rd.x0) < 0.1 ? hw : 0),
        maxX: Math.max(rd.x0, rd.x1) + (Math.abs(rd.x1 - rd.x0) < 0.1 ? hw : 0),
        minZ: Math.min(rd.z0, rd.z1) - (Math.abs(rd.z1 - rd.z0) < 0.1 ? hw : 0),
        maxZ: Math.max(rd.z0, rd.z1) + (Math.abs(rd.z1 - rd.z0) < 0.1 ? hw : 0),
      };
      if (rectsOverlap(r, rdRect, -0.35)) return true;
    }
    return false;
  };

  const isInPlaza = (r: Rect2): boolean => {
    for (const pl of plazas) {
      if (rectsOverlap(r, { minX: pl.x0, maxX: pl.x1, minZ: pl.z0, maxZ: pl.z1 }, 0.4)) return true;
    }
    return false;
  };

  const canPlaceRect = (r: Rect2, minPad = 0.0): boolean => {
    if (isNearRiver(r, 2.8)) return false;
    if (isInPlaza(r)) return false;
    if (isNearAnyRoad(r, -0.15)) return false;
    for (const ex of occupiedRects) {
      if (rectsOverlap(r, ex, minPad)) return false;
    }
    return true;
  };

  // Helper: place a row of parcels along a horizontal frontage (facing +z when rotY=0, facing -z when rotY=PI)
  let parcelCounter = 1;
  const placeHorizontalRow = (
    xStart: number,
    xEnd: number,
    frontZ: number,
    facingDir: 1 | -1, // 1 => building sits at z < frontZ, faces +Z; -1 => sits at z > frontZ, faces -Z
    zone: ParcelZone,
    attached: boolean,
    forceHotelAtMid = false
  ) => {
    const rotY = facingDir === 1 ? 0 : Math.PI;
    const rowSlots: SettlementParcel[] = [];
    let cursor = xStart;
    let prevBiz: BusinessType | undefined;
    const midX = (xStart + xEnd) * 0.5;
    let placedHotel = false;

    while (cursor < xEnd - 5.5) {
      const remaining = xEnd - cursor;
      const baseW = isVillage
        ? 6.5 + rng() * 3.5
        : zone === 'core'
          ? 7.5 + rng() * 4.0
          : 6.5 + rng() * 4.0;
      const w = snapHalf(Math.min(remaining, baseW));
      if (w < 5.0) break;

      const d = snapHalf(isVillage ? 6.5 + rng() * 2.5 : 7.5 + rng() * 3.0);
      const cx = cursor + w * 0.5;
      const cz = facingDir === 1 ? frontZ - d * 0.5 : frontZ + d * 0.5;
      const rect = parcelWorldRect(cx, cz, w, d, rotY);

      const gap = attached ? 0 : snapHalf(isVillage ? 2.2 + rng() * 2.5 : 1.5 + rng() * 1.8);
      if (canPlaceRect(rect, attached ? -0.05 : 0.6)) {
        const isHotel = forceHotelAtMid && !placedHotel && Math.abs(cx - midX) < 10 && w >= 9.5;
        if (isHotel) placedHotel = true;
        const bSeed = Math.floor(rng() * 2147483646) + 1;
        const spec = buildParcelSpec(
          rng,
          bSeed,
          params.scale,
          zone,
          style,
          params.neon,
          weathering,
          w,
          d,
          rowSlots.length === 0,
          isHotel,
          prevBiz
        );
        // Re-check with normalized spec dimensions
        const finalCz = facingDir === 1 ? frontZ - spec.depth * 0.5 : frontZ + spec.depth * 0.5;
        const finalCx = cursor + spec.width * 0.5;
        const finalRect = parcelWorldRect(finalCx, finalCz, spec.width, spec.depth, rotY);
        if (finalCx + spec.width * 0.5 <= xEnd + 0.5 && canPlaceRect(finalRect, attached ? -0.05 : 0.4)) {
          const slot: SettlementParcel = {
            id: `p_${parcelCounter++}`,
            x: Math.round(finalCx * 100) / 100,
            z: Math.round(finalCz * 100) / 100,
            rotY,
            width: spec.width,
            depth: spec.depth,
            zone,
            attachLeft: false,
            attachRight: false,
            spec,
          };
          rowSlots.push(slot);
          occupiedRects.push(finalRect);
          if (spec.business !== 'None') prevBiz = spec.business;
          cursor += spec.width + gap;
          continue;
        }
      }
      cursor += 3.5;
    }

    // Wire party-wall attachment between adjacent attached slots in this row
    if (attached && rowSlots.length > 1) {
      for (let i = 0; i < rowSlots.length; i++) {
        const cur = rowSlots[i];
        const prev = i > 0 ? rowSlots[i - 1] : undefined;
        const next = i < rowSlots.length - 1 ? rowSlots[i + 1] : undefined;
        const touchesPrev = prev && Math.abs((cur.x - cur.width * 0.5) - (prev.x + prev.width * 0.5)) < 0.25;
        const touchesNext = next && Math.abs((next.x - next.width * 0.5) - (cur.x + cur.width * 0.5)) < 0.25;
        const hOf = (s: SettlementParcel) => GROUND_STORY_H + Math.max(0, s.spec.floors - 1) * UPPER_STORY_H;
        if (facingDir === 1) {
          if (touchesPrev && prev) {
            cur.attachLeft = true;
            cur.neighborLeftHeight = hOf(prev);
            cur.neighborLeftDepth = prev.depth;
          }
          if (touchesNext && next) {
            cur.attachRight = true;
            cur.neighborRightHeight = hOf(next);
            cur.neighborRightDepth = next.depth;
          }
        } else {
          // 180° rotated: local left is +X (next), local right is -X (prev)
          if (touchesNext && next) {
            cur.attachLeft = true;
            cur.neighborLeftHeight = hOf(next);
            cur.neighborLeftDepth = next.depth;
          }
          if (touchesPrev && prev) {
            cur.attachRight = true;
            cur.neighborRightHeight = hOf(prev);
            cur.neighborRightDepth = prev.depth;
          }
        }
      }
    }

    parcels.push(...rowSlots);
  };

  // Helper: place a column of parcels along a vertical frontage (facing +x when rotY=PI/2, -x when rotY=-PI/2)
  const placeVerticalCol = (
    zStart: number,
    zEnd: number,
    frontX: number,
    facingDir: 1 | -1, // 1 => sits at x < frontX, faces +X; -1 => sits at x > frontX, faces -X
    zone: ParcelZone,
    attached: boolean
  ) => {
    const rotY = facingDir === 1 ? Math.PI * 0.5 : -Math.PI * 0.5;
    let cursor = zStart;
    let prevBiz: BusinessType | undefined;
    while (cursor < zEnd - 5.5) {
      const remaining = zEnd - cursor;
      const w = snapHalf(Math.min(remaining, isVillage ? 6.5 + rng() * 3.0 : 7.0 + rng() * 3.5));
      if (w < 5.0) break;
      const d = snapHalf(isVillage ? 6.5 + rng() * 2.0 : 7.0 + rng() * 2.5);
      const bSeed = Math.floor(rng() * 2147483646) + 1;
      const spec = buildParcelSpec(
        rng,
        bSeed,
        params.scale,
        zone,
        style,
        params.neon,
        weathering,
        w,
        d,
        false,
        false,
        prevBiz
      );
      const cx = facingDir === 1 ? frontX - spec.depth * 0.5 : frontX + spec.depth * 0.5;
      const cz = cursor + spec.width * 0.5;
      const rect = parcelWorldRect(cx, cz, spec.width, spec.depth, rotY);
      const gap = attached ? 0 : snapHalf(isVillage ? 2.2 + rng() * 2.2 : 1.5 + rng() * 1.5);
      if (cz + spec.width * 0.5 <= zEnd + 0.5 && canPlaceRect(rect, attached ? -0.05 : 0.5)) {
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
        occupiedRects.push(rect);
        if (spec.business !== 'None') prevBiz = spec.business;
        cursor += spec.width + gap;
      } else {
        cursor += 3.5;
      }
    }
  };

  if (isVillage) {
    // === VILLAGE TOPOLOGY: Main High Lane + Bridge Road + Village Green + River + South Hamlet ===
    const highLaneZ = -18;
    const northLaneZ = -42;
    const southLaneZ = 34;
    const laneW = 6.0;
    const swW = 2.6;

    roads.push(
      { id: 'r_high', x0: -halfX, z0: highLaneZ, x1: halfX, z1: highLaneZ, roadWidth: laneW, sidewalkWidth: swW, kind: 'street' },
      { id: 'r_bridge', x0: 0, z0: -halfZ, x1: 0, z1: halfZ, roadWidth: laneW, sidewalkWidth: swW, kind: 'street' },
      { id: 'r_south', x0: -halfX * 0.85, z0: southLaneZ, x1: halfX * 0.85, z1: southLaneZ, roadWidth: 5.2, sidewalkWidth: 2.2, kind: 'lane' }
    );
    if (params.size !== 'Compact') {
      roads.push({ id: 'r_north', x0: -halfX * 0.8, z0: northLaneZ, x1: halfX * 0.8, z1: northLaneZ, roadWidth: 5.0, sidewalkWidth: 2.2, kind: 'lane' });
    }

    // Village Green right beside the bridge road
    plazas.push({
      id: 'plaza_green',
      x0: -22,
      z0: -12,
      x1: -6,
      z1: 2,
      kind: 'green',
      hasFountain: true,
    });

    // Regional Civic Landmark overlooking the Village Green
    const lm = landmarkKindForStyle(style, true);
    const lmRect = parcelWorldRect(-14, -27, 7.5, 7.5, 0);
    landmarks.push({
      id: 'lm_village',
      x: -14,
      z: -27,
      rotY: 0,
      width: 7.5,
      depth: 7.5,
      height: style === 'style-c' ? 11.5 : 15.5,
      kind: lm.kind,
      label: lm.label,
    });
    occupiedRects.push(lmRect);

    // River bridge(s)
    if (riverDef.enabled) {
      const rz0 = sampleRiverCenterZ(riverDef, 0);
      bridges.push({
        id: 'br_main',
        x: 0,
        zStart: rz0 - riverDef.halfWidth - 2.2,
        zEnd: rz0 + riverDef.halfWidth + 2.2,
        width: laneW + 2.4,
      });
      if (params.size === 'Sprawling') {
        const fx = 34;
        const rzf = sampleRiverCenterZ(riverDef, fx);
        bridges.push({
          id: 'br_foot',
          x: fx,
          zStart: rzf - riverDef.halfWidth - 1.8,
          zEnd: rzf + riverDef.halfWidth + 1.8,
          width: 3.4,
          isFootbridge: true,
        });
      }
    }

    // Place Village parcels along lanes
    const off = laneW * 0.5 + swW;
    // North of High Lane (west & east of bridge road)
    placeHorizontalRow(-halfX + 6, -off - 1, highLaneZ - off, 1, 'core', false);
    placeHorizontalRow(off + 1, halfX - 6, highLaneZ - off, 1, 'core', false, true);
    // South of High Lane (east of bridge road, facing north)
    placeHorizontalRow(off + 1, halfX - 8, highLaneZ + off, -1, 'riverside', false);
    // West of Village Green
    placeVerticalCol(-12, 2, -23.5, 1, 'core', false);
    // North outer lane
    if (params.size !== 'Compact') {
      placeHorizontalRow(-halfX * 0.78, -off - 2, northLaneZ - 4.7, 1, 'residential', false);
      placeHorizontalRow(off + 2, halfX * 0.78, northLaneZ - 4.7, 1, 'residential', false);
    }
    // South bank hamlet (across the river!)
    const sOff = 5.2 * 0.5 + 2.2;
    placeHorizontalRow(-halfX * 0.82, -off - 2, southLaneZ + sOff, -1, 'residential', false);
    placeHorizontalRow(off + 2, halfX * 0.82, southLaneZ + sOff, -1, 'residential', false);
  } else {
    // === TOWN TOPOLOGY: Central Town Square + High Street + 2 Bridges + Riverside Park + Multi-Block Grid ===
    const highStZ = -16;
    const northStZ = -48;
    const southStZ = 44;
    const westAveX = -32;
    const eastAveX = 32;
    const mainW = 8.5;
    const mainSw = 3.4;
    const sideW = 6.8;
    const sideSw = 2.8;

    roads.push(
      { id: 'r_high', x0: -halfX, z0: highStZ, x1: halfX, z1: highStZ, roadWidth: mainW, sidewalkWidth: mainSw, kind: 'boulevard' },
      { id: 'r_north', x0: -halfX, z0: northStZ, x1: halfX, z1: northStZ, roadWidth: sideW, sidewalkWidth: sideSw, kind: 'street' },
      { id: 'r_south', x0: -halfX * 0.92, z0: southStZ, x1: halfX * 0.92, z1: southStZ, roadWidth: sideW, sidewalkWidth: sideSw, kind: 'street' },
      { id: 'r_west', x0: westAveX, z0: -halfZ, x1: westAveX, z1: halfZ, roadWidth: mainW, sidewalkWidth: mainSw, kind: 'boulevard' },
      { id: 'r_east', x0: eastAveX, z0: -halfZ, x1: eastAveX, z1: halfZ, roadWidth: mainW, sidewalkWidth: mainSw, kind: 'boulevard' }
    );

    if (params.size === 'Sprawling') {
      roads.push(
        { id: 'r_far_west', x0: -78, z0: -halfZ * 0.9, x1: -78, z1: halfZ * 0.9, roadWidth: sideW, sidewalkWidth: sideSw, kind: 'street' },
        { id: 'r_far_east', x0: 78, z0: -halfZ * 0.9, x1: 78, z1: halfZ * 0.9, roadWidth: sideW, sidewalkWidth: sideSw, kind: 'street' }
      );
    }

    // Central Town Square (between westAve and eastAve, just south of High Street)
    plazas.push({
      id: 'plaza_square',
      x0: -22,
      z0: -8,
      x1: 22,
      z1: 10,
      kind: 'square',
      hasFountain: true,
    });

    // Riverside Park on the west bank
    plazas.push({
      id: 'plaza_park',
      x0: -68,
      z0: -6,
      x1: -42,
      z1: 10,
      kind: 'park',
      hasFountain: false,
    });

    // Town Civic Landmark (Clock Tower / Belfry / Shrine / Pagoda) at the north center of the Square
    const lm = landmarkKindForStyle(style, false);
    const lmRect = parcelWorldRect(0, -28.5, 9.5, 9.5, 0);
    landmarks.push({
      id: 'lm_town',
      x: 0,
      z: -28.5,
      rotY: 0,
      width: 9.5,
      depth: 9.5,
      height: style === 'style-c' ? 15.0 : 21.0,
      kind: lm.kind,
      label: lm.label,
    });
    occupiedRects.push(lmRect);

    // Two arched stone bridges across the river
    if (riverDef.enabled) {
      for (const [idx, bx] of [westAveX, eastAveX].entries()) {
        const rz = sampleRiverCenterZ(riverDef, bx);
        bridges.push({
          id: `br_${idx}`,
          x: bx,
          zStart: rz - riverDef.halfWidth - 2.6,
          zEnd: rz + riverDef.halfWidth + 2.6,
          width: mainW + 3.2,
        });
      }
    }

    const mOff = mainW * 0.5 + mainSw;
    const sOff = sideW * 0.5 + sideSw;

    // 1. High Street North Frontage (attached core retail + hotel)
    placeHorizontalRow(-halfX + 6, westAveX - mOff - 1, highStZ - mOff, 1, 'commercial', true);
    placeHorizontalRow(westAveX + mOff + 1, -6.5, highStZ - mOff, 1, 'core', true);
    placeHorizontalRow(6.5, eastAveX - mOff - 1, highStZ - mOff, 1, 'core', true, true);
    placeHorizontalRow(eastAveX + mOff + 1, halfX - 6, highStZ - mOff, 1, 'commercial', true);

    // 2. High Street South Frontage (East of East Ave — riverside commercial)
    placeHorizontalRow(eastAveX + mOff + 1, halfX - 6, highStZ + mOff, -1, 'riverside', true);

    // 3. North Avenue (both sides — residential & mixed)
    placeHorizontalRow(-halfX + 8, westAveX - mOff - 1, northStZ - sOff, 1, 'residential', false);
    placeHorizontalRow(westAveX + mOff + 1, eastAveX - mOff - 1, northStZ - sOff, 1, 'residential', true);
    placeHorizontalRow(eastAveX + mOff + 1, halfX - 8, northStZ - sOff, 1, 'residential', false);

    placeHorizontalRow(-halfX + 8, westAveX - mOff - 1, northStZ + sOff, -1, 'residential', false);
    placeHorizontalRow(westAveX + mOff + 1, eastAveX - mOff - 1, northStZ + sOff, -1, 'commercial', true);
    placeHorizontalRow(eastAveX + mOff + 1, halfX - 8, northStZ + sOff, -1, 'residential', false);

    // 4. South Bank (across the river! Both sides of South Street)
    placeHorizontalRow(-halfX * 0.88, westAveX - mOff - 1, southStZ - sOff, 1, 'riverside', false);
    placeHorizontalRow(westAveX + mOff + 1, eastAveX - mOff - 1, southStZ - sOff, 1, 'commercial', true);
    placeHorizontalRow(eastAveX + mOff + 1, halfX * 0.88, southStZ - sOff, 1, 'riverside', false);

    placeHorizontalRow(-halfX * 0.88, westAveX - mOff - 1, southStZ + sOff, -1, 'residential', false);
    placeHorizontalRow(westAveX + mOff + 1, eastAveX - mOff - 1, southStZ + sOff, -1, 'residential', false);
    placeHorizontalRow(eastAveX + mOff + 1, halfX * 0.88, southStZ + sOff, -1, 'residential', false);
  }

  return {
    ...params,
    seed,
    weathering,
    bounds: { minX: -halfX, maxX: halfX, minZ: -halfZ, maxZ: halfZ },
    riverDef,
    bridges,
    roads,
    plazas,
    landmarks,
    parcels,
  };
}
