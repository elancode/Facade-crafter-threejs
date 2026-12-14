import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DEFAULT_STUDIO_OPTIONS, LightingKey, MassingBox, StudioOptions, StyleKey, Vec3 } from '../core/types';
import { createMassingFromBoxes } from '../core/massingEngine';
import {
  BotanicalFoliageBatcher,
  FoliagePaletteKind,
  MaterialGeometryBatcher,
} from '../building/geometryBatcher';
import { ShopfrontMaterials, ShopMatKey } from './materials';
import {
  BuildingSpec,
  BuildingType,
  BusinessType,
  GroundFloor,
  RoofType,
  defaultTenant,
  isSingleStory,
  massingForSpec,
  minFrontage,
  normalizeSpec,
  seeded,
  usesTenant,
} from './procedural';
import {
  DynamicShopLight,
  GROUND_STORY_H,
  ShopfrontBuildResult,
  UPPER_STORY_H,
  addBistroTableSet,
  addChalkboardEasel,
  addFireHydrant,
  addPalmTree,
  addParkedBicycle,
  addParkedScooter,
  addPottedLaurel,
  addSidewalkBollard,
  addTrashBin,
  addTreePitGrate,
  addUtilityCabinet,
  addVintageStreetlamp,
  buildBuildingArchitecture,
  pointNearAnyGroundBox,
} from './generator';

export const STREET_LAYOUTS = ['Row', 'Both sides'] as const;
export type StreetLayout = (typeof STREET_LAYOUTS)[number];

export const STREET_DENSITIES = ['Attached', 'Alleys', 'Spaced'] as const;
export type StreetDensity = (typeof STREET_DENSITIES)[number];

export const STREET_DISTRICTS = [
  'Mixed retail',
  'Dining & nightlife',
  'Boulevard & hotels',
  'Residential',
] as const;
export type StreetDistrict = (typeof STREET_DISTRICTS)[number];

export const STREET_NEON_MODES = ['Off', 'Subtle', 'Vibrant'] as const;
export type StreetNeonMode = (typeof STREET_NEON_MODES)[number];

export interface StreetParams {
  seed: number;
  count: number;
  layout: StreetLayout;
  density: StreetDensity;
  district: StreetDistrict;
  roadWidth: number;
  neon: StreetNeonMode;
  weathering: number;
}

export interface StreetBuildingSlot {
  id: string;
  side: 'north' | 'south';
  index: number;
  x: number;
  frontZ: number;
  rotY: number;
  gapLeft: number;
  gapRight: number;
  spec: BuildingSpec;
}

export interface StreetSpec extends StreetParams {
  buildings: StreetBuildingSlot[];
}

export const DEFAULT_STREET_PARAMS: StreetParams = {
  seed: 10472,
  count: 5,
  layout: 'Row',
  density: 'Attached',
  district: 'Mixed retail',
  roadWidth: 9,
  neon: 'Subtle',
  weathering: 25,
};

export const STREET_SIDEWALK_DEPTH = 4.2;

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

function pickBusiness(
  rng: () => number,
  district: StreetDistrict,
  style: StyleKey,
  avoid?: BusinessType
): BusinessType {
  const isTokyo = style === 'style-c';
  const isParis = style === 'style-a';

  let pool: [BusinessType, number][];
  if (district === 'Dining & nightlife') {
    pool = isTokyo
      ? [
          ['Ramen shop', 3.2],
          ['Izakaya', 3.0],
          ['Sushi bar', 2.4],
          ['Coffee shop', 1.6],
          ['Convenience store', 1.2],
          ['Pub', 1.1],
          ['Restaurant', 1.2],
          ['Bakery', 0.8],
        ]
      : [
          ['Coffee shop', 2.6],
          ['Restaurant', 2.6],
          ['Pub', 2.2],
          ['Patisserie', isParis ? 2.2 : 1.0],
          ['Bakery', 1.6],
          ['Deli', 1.4],
          ['Izakaya', 0.8],
          ['Ramen shop', 0.9],
          ['Sushi bar', 0.9],
        ];
  } else if (district === 'Boulevard & hotels') {
    pool = isTokyo
      ? [
          ['Coffee shop', 2.4],
          ['Sushi bar', 2.2],
          ['Clothing store', 2.2],
          ['Bookstore', 1.8],
          ['Patisserie', 1.6],
          ['Restaurant', 1.8],
          ['Pharmacy', 1.3],
          ['Bakery', 1.4],
        ]
      : [
          ['Coffee shop', 2.8],
          ['Patisserie', isParis ? 2.6 : 1.4],
          ['Clothing store', 2.5],
          ['Bookstore', 2.0],
          ['Restaurant', 2.2],
          ['Pharmacy', 1.4],
          ['Bakery', 1.8],
          ['Deli', 1.2],
        ];
  } else if (district === 'Residential') {
    pool = [
      ['Bakery', 2.2],
      ['Coffee shop', 2.2],
      ['Pharmacy', 1.6],
      ['Bookstore', 1.6],
      ['Deli', 1.4],
      ['Convenience store', isTokyo ? 2.2 : 1.0],
      ['Patisserie', isParis ? 1.6 : 0.8],
    ];
  } else {
    // Mixed retail
    pool = isTokyo
      ? [
          ['Coffee shop', 2.0],
          ['Ramen shop', 2.2],
          ['Sushi bar', 1.7],
          ['Izakaya', 1.7],
          ['Bookstore', 1.6],
          ['Convenience store', 1.8],
          ['Bakery', 1.5],
          ['Clothing store', 1.6],
          ['Pharmacy', 1.4],
          ['Patisserie', 1.2],
          ['Market', 0.9],
          ['Deli', 1.1],
        ]
      : [
          ['Coffee shop', 2.4],
          ['Bakery', 2.1],
          ['Patisserie', isParis ? 2.1 : 1.2],
          ['Bookstore', 2.0],
          ['Clothing store', 2.0],
          ['Pharmacy', 1.6],
          ['Restaurant', 1.7],
          ['Deli', 1.6],
          ['Pub', 1.3],
          ['Market', 1.0],
          ['Convenience store', 1.0],
        ];
  }

  for (let attempt = 0; attempt < 6; attempt++) {
    const picked = pickWeighted(rng, pool);
    if (picked !== avoid) return picked;
  }
  return pickWeighted(rng, pool);
}

function generateSlotSpec(
  rng: () => number,
  seed: number,
  index: number,
  rowCount: number,
  isCornerEnd: boolean,
  district: StreetDistrict,
  density: StreetDensity,
  style: StyleKey,
  neonMode: StreetNeonMode,
  baseWeathering: number,
  prevBusiness?: BusinessType,
  prevFloors?: number,
  forceHotel = false
): BuildingSpec {
  let type: BuildingType;
  if (forceHotel) {
    type = 'Hotel';
  } else if (district === 'Boulevard & hotels') {
    const entries: [BuildingType, number][] = [
      ['Mixed-use', 3.4],
      ['Hotel', 0.55],
      ['Apartment', 2.4],
      ['Office', 1.7],
      ...(isCornerEnd ? ([['Corner building', 2.6]] as [BuildingType, number][]) : []),
    ];
    type = pickWeighted(rng, entries);
  } else if (district === 'Dining & nightlife') {
    const entries: [BuildingType, number][] = [
      ['Mixed-use', 4.2],
      ['Single-story shop', 1.8],
      ['Townhouse', 1.2],
      ['Hotel', 0.7],
      ...(isCornerEnd ? ([['Corner building', 2.2]] as [BuildingType, number][]) : []),
    ];
    type = pickWeighted(rng, entries);
  } else if (district === 'Residential') {
    const entries: [BuildingType, number][] = [
      ['Townhouse', 3.2],
      ['Apartment', 3.0],
      ['Mixed-use', 1.5],
      ...(density === 'Spaced' ? ([['Detached house', 2.2]] as [BuildingType, number][]) : []),
      ...(isCornerEnd ? ([['Corner building', 1.4]] as [BuildingType, number][]) : []),
    ];
    type = pickWeighted(rng, entries);
  } else {
    // Mixed retail
    const entries: [BuildingType, number][] = [
      ['Mixed-use', 3.8],
      ['Townhouse', 1.6],
      ['Apartment', 1.8],
      ['Single-story shop', 1.2],
      ['Office', 0.8],
      ['Hotel', rowCount >= 4 && index > 0 && index < rowCount - 1 ? 0.65 : 0.2],
      ...(isCornerEnd ? ([['Corner building', 2.2]] as [BuildingType, number][]) : []),
    ];
    type = pickWeighted(rng, entries);
  }

  // Ground floor mode tailored to building type & district
  let groundFloor: GroundFloor = 'Default';
  if (type === 'Hotel') {
    groundFloor = pickWeighted(rng, [
      ['Default', 2.4],
      ['Lobby and storefront', 2.6],
      ['Multiple storefronts', 1.1],
    ]);
  } else if (district === 'Residential') {
    groundFloor =
      type === 'Mixed-use' || type === 'Corner building'
        ? pickWeighted(rng, [
            ['Commercial storefront', 2.6],
            ['Default', 1.4],
          ])
        : pickWeighted(rng, [
            ['Default', 4.2],
            ['Commercial storefront', 1.2],
            ['Parking', 0.6],
          ]);
  } else if (type === 'Apartment' || type === 'Townhouse' || type === 'Office') {
    groundFloor = pickWeighted(rng, [
      ['Commercial storefront', 2.8],
      ['Default', 1.4],
      ['Lobby and storefront', 1.3],
      ['Multiple storefronts', 0.8],
      ['Vacant', 0.25],
    ]);
  } else if (type === 'Mixed-use') {
    groundFloor = pickWeighted(rng, [
      ['Commercial storefront', 3.8],
      ['Multiple storefronts', 1.3],
      ['Lobby and storefront', 0.9],
    ]);
  }

  const needsTenant = usesTenant(type, groundFloor);
  const business: BusinessType = needsTenant
    ? pickBusiness(rng, district, style, prevBusiness)
    : defaultTenant(type) !== 'None' && groundFloor === 'Default'
      ? pickBusiness(rng, district, style, prevBusiness)
      : 'None';
  const secondBusiness: BusinessType | undefined =
    groundFloor === 'Multiple storefronts'
      ? pickBusiness(rng, district, style, business)
      : undefined;

  // Floors: organic skyline rhythm tailored to each city's real scale
  let minF = 2;
  let maxF = 4;
  if (style === 'style-d') {
    // New York Midtown: taller Art Deco & commercial tower avenue scale
    minF = district === 'Boulevard & hotels' ? 5 : 4;
    maxF = district === 'Boulevard & hotels' ? 9 : 7;
  } else if (style === 'style-e') {
    // California Suburb: low-rise sunlit bungalows & village storefronts
    minF = 1;
    maxF = district === 'Boulevard & hotels' ? 3 : 2;
  } else if (style === 'style-f') {
    // Mumbai Colaba / Kala Ghoda: 3-5 story heritage Art Deco rhythm
    minF = district === 'Residential' ? 3 : 2;
    maxF = district === 'Boulevard & hotels' ? 6 : 5;
  } else if (style === 'style-g') {
    // Chinese Urban Block: 4-7 story walk-up residential/commercial apartment blocks
    minF = 4;
    maxF = district === 'Boulevard & hotels' ? 7 : 6;
  } else if (style === 'style-h') {
    // Italian / Rome Trastevere: 3-5 story warm ochre terracotta palazzi
    minF = 3;
    maxF = district === 'Boulevard & hotels' ? 5 : 4;
  } else if (style === 'style-i') {
    // Cyberpunk / Neo-Metro: dense 4-8 story neo-brutalist commercial & residential canyon
    minF = 4;
    maxF = district === 'Boulevard & hotels' ? 8 : 7;
  } else if (district === 'Boulevard & hotels') {
    minF = type === 'Hotel' ? 4 : 3;
    maxF = style === 'style-a' ? 6 : 7;
  } else if (district === 'Dining & nightlife') {
    minF = 2;
    maxF = 4;
  } else if (district === 'Residential') {
    minF = 2;
    maxF = type === 'Apartment' ? 5 : 3;
  } else {
    minF = type === 'Hotel' ? 4 : 2;
    maxF = type === 'Hotel' ? 6 : 5;
  }
  const singleStory = style === 'style-i' ? false : isSingleStory(type);
  let floors = singleStory ? 1 : minF + Math.floor(rng() * (maxF - minF + 1));
  if (!singleStory && prevFloors !== undefined && floors === prevFloors && maxF > minF) {
    floors = floors < maxF ? floors + 1 : floors - 1;
  }

  // Width & depth respecting minFrontage
  const minW = minFrontage(type, groundFloor);
  let targetW: number;
  if (type === 'Hotel') {
    targetW = 12 + rng() * 4;
  } else if (groundFloor === 'Multiple storefronts') {
    targetW = Math.max(minW, 9.5 + rng() * 4.5);
  } else if (type === 'Corner building') {
    targetW = Math.max(minW, 8.5 + rng() * 3.5);
  } else if (type === 'Single-story shop') {
    targetW = Math.max(minW, 5.5 + rng() * 3.5);
  } else if (style === 'style-c' && ['Ramen shop', 'Sushi bar', 'Izakaya'].includes(business)) {
    targetW = Math.max(minW, 5.5 + rng() * 2.5);
  } else if (style === 'style-e') {
    targetW = Math.max(minW, 7.5 + rng() * 4.5);
  } else {
    targetW = Math.max(minW, 6.0 + rng() * 4.5);
  }
  const width = snapHalf(clamp(targetW, minW, 18));
  const depth = snapHalf(clamp(type === 'Hotel' ? 10 + rng() * 3.5 : 7.5 + rng() * 3.5, 6, 15));

  // Roof style: Regional preserves Mansard (Paris), Terracotta hip (California), Deco crowns (Midtown/Mumbai)
  let roof: RoofType = 'Regional';
  if (district === 'Residential' && type === 'Detached house' && style !== 'style-e' && rng() < 0.65) {
    roof = 'Gabled';
  } else if ((style === 'style-b' || style === 'style-c') && rng() < 0.16) {
    roof = 'Flat';
  }

  // Neon sign presence
  let neon: BuildingSpec['neon'] = 'Off';
  let randomNeon = false;
  let neonRoll = 0;
  let neonHeight = 5.5;
  const neonChance =
    neonMode === 'Off'
      ? 0
      : neonMode === 'Subtle'
        ? district === 'Dining & nightlife'
          ? 0.55
          : district === 'Residential'
            ? 0.12
            : 0.35
        : district === 'Residential'
          ? 0.4
          : 0.8;
  if (neonChance > 0 && (business !== 'None' || type === 'Hotel') && rng() < neonChance) {
    neon = 'Regional';
    randomNeon = neonMode === 'Vibrant' ? rng() < 0.72 : rng() < 0.35;
    neonRoll = Math.floor(rng() * 8);
    neonHeight = snapHalf(clamp(3.5 + rng() * 4.5, 3, Math.max(3.5, floors * 1.6)));
  }

  const weathering = Math.round(clamp(baseWeathering + (rng() - 0.5) * 26, 0, 100));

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

export function relayoutStreet(street: StreetSpec): StreetSpec {
  const roadWidth = clamp(street.roadWidth, 6, 16);
  const northFrontZ = street.layout === 'Both sides' ? -(roadWidth * 0.5 + STREET_SIDEWALK_DEPTH) : 0;
  const southFrontZ = roadWidth * 0.5 + STREET_SIDEWALK_DEPTH;

  const layoutRow = (side: 'north' | 'south'): StreetBuildingSlot[] => {
    const row = street.buildings
      .filter((b) => b.side === side)
      .sort((a, b) => a.index - b.index)
      .map((b, idx) => ({
        ...b,
        index: idx,
        spec: normalizeSpec(b.spec),
      }));

    if (row.length === 0) return [];

    let cursor = 0;
    for (let i = 0; i < row.length; i++) {
      const slot = row[i];
      const w = slot.spec.width;
      slot.x = cursor + w * 0.5;
      slot.frontZ = side === 'north' ? northFrontZ : southFrontZ;
      slot.rotY = side === 'north' ? 0 : Math.PI;
      slot.gapLeft = i === 0 ? 0 : row[i - 1].gapRight;
      if (i === row.length - 1) slot.gapRight = 0;
      cursor += w + slot.gapRight;
    }

    const halfTotal = cursor * 0.5;
    for (const slot of row) {
      slot.x = Math.round((slot.x - halfTotal) * 1000) / 1000;
    }
    return row;
  };

  return {
    ...street,
    roadWidth,
    buildings: [...layoutRow('north'), ...layoutRow('south')],
  };
}

export function createStreetSpec(params: StreetParams, style: StyleKey): StreetSpec {
  const count = Math.round(clamp(params.count, 2, 10));
  const roadWidth = snapHalf(clamp(params.roadWidth, 6, 16));
  const seed = Math.floor(clamp(params.seed, 0, 2147483647));
  const weathering = Math.round(clamp(params.weathering, 0, 100));
  const rng = seeded(seed ^ 0x3f2b19);

  const sides: ('north' | 'south')[] = params.layout === 'Both sides' ? ['north', 'south'] : ['north'];
  const buildings: StreetBuildingSlot[] = [];

  for (const side of sides) {
    // Choose alley gap indices if density === 'Alleys'
    const gaps: number[] = new Array(count).fill(0);
    if (params.density === 'Spaced') {
      for (let i = 0; i < count - 1; i++) {
        gaps[i] = snapHalf(1.5 + rng() * 1.5);
      }
    } else if (params.density === 'Alleys' && count >= 3) {
      // Insert 1-2 pedestrian alleys cleanly breaking clusters of 2-3 buildings
      let nextAlley = 1 + Math.floor(rng() * 2);
      while (nextAlley < count - 1) {
        gaps[nextAlley] = snapHalf(2.0 + rng() * 1.0);
        nextAlley += 2 + Math.floor(rng() * 2);
      }
    }

    // Guarantee at least one anchor hotel on Boulevard & hotels (north side)
    const hotelIndex =
      params.district === 'Boulevard & hotels' && side === 'north'
        ? Math.min(count - 1, Math.max(1, Math.floor(count / 2)))
        : -1;

    let prevBusiness: BusinessType | undefined;
    let prevFloors: number | undefined;

    for (let i = 0; i < count; i++) {
      const gapLeft = i === 0 ? 0 : gaps[i - 1];
      const gapRight = i === count - 1 ? 0 : gaps[i];
      const isCornerEnd = i === 0 || i === count - 1 || gapLeft > 0 || gapRight > 0;
      const bSeed = Math.floor(rng() * 2147483646) + 1;
      const spec = generateSlotSpec(
        rng,
        bSeed,
        i,
        count,
        isCornerEnd,
        params.district,
        params.density,
        style,
        params.neon,
        weathering,
        prevBusiness,
        prevFloors,
        i === hotelIndex
      );
      if (spec.business !== 'None') prevBusiness = spec.business;
      prevFloors = spec.floors;

      buildings.push({
        id: `${side}-${i}`,
        side,
        index: i,
        x: 0,
        frontZ: 0,
        rotY: side === 'north' ? 0 : Math.PI,
        gapLeft,
        gapRight,
        spec,
      });
    }
  }

  return relayoutStreet({
    ...params,
    seed,
    count,
    roadWidth,
    weathering,
    buildings,
  });
}

export function updateStreetBuilding(
  street: StreetSpec,
  buildingId: string,
  updater: (spec: BuildingSpec) => BuildingSpec
): StreetSpec {
  const next: StreetSpec = {
    ...street,
    buildings: street.buildings.map((slot) =>
      slot.id === buildingId ? { ...slot, spec: normalizeSpec(updater(slot.spec)) } : slot
    ),
  };
  return relayoutStreet(next);
}

export function rerollStreetBuilding(
  street: StreetSpec,
  buildingId: string,
  style: StyleKey,
  newSeed: number
): StreetSpec {
  const target = street.buildings.find((b) => b.id === buildingId);
  if (!target) return street;
  const row = street.buildings.filter((b) => b.side === target.side);
  const prev = row.find((b) => b.index === target.index - 1);
  const isCornerEnd =
    target.index === 0 ||
    target.index === row.length - 1 ||
    target.gapLeft > 0 ||
    target.gapRight > 0;
  const rng = seeded(newSeed ^ 0x61b293);
  const nextSpec = generateSlotSpec(
    rng,
    newSeed,
    target.index,
    row.length,
    isCornerEnd,
    street.district,
    street.density,
    style,
    street.neon,
    street.weathering,
    prev?.spec.business !== 'None' ? prev?.spec.business : undefined,
    prev?.spec.floors,
    false
  );
  return updateStreetBuilding(street, buildingId, () => nextSpec);
}

function slotWorldOriginZ(slot: StreetBuildingSlot): number {
  return slot.side === 'north'
    ? slot.frontZ - slot.spec.depth * 0.5
    : slot.frontZ + slot.spec.depth * 0.5;
}

function localPtToWorld(slot: StreetBuildingSlot, lx: number, lz: number): [number, number] {
  const oz = slotWorldOriginZ(slot);
  if (slot.side === 'north') {
    return [slot.x + lx, oz + lz];
  }
  return [slot.x - lx, oz - lz];
}

function localDirToWorld(slot: StreetBuildingSlot, dx: number, dz: number): [number, number] {
  return slot.side === 'north' ? [dx, dz] : [-dx, -dz];
}

export function massingForStreet(street: StreetSpec): { min: Vec3; max: Vec3 }[] {
  const result: { min: Vec3; max: Vec3 }[] = [];
  for (const slot of street.buildings) {
    const localBoxes = massingForSpec(slot.spec);
    const oz = slotWorldOriginZ(slot);
    for (const b of localBoxes) {
      if (slot.side === 'north') {
        result.push({
          min: [slot.x + b.min[0], b.min[1], oz + b.min[2]],
          max: [slot.x + b.max[0], b.max[1], oz + b.max[2]],
        });
      } else {
        result.push({
          min: [slot.x - b.max[0], b.min[1], oz - b.max[2]],
          max: [slot.x - b.min[0], b.max[1], oz - b.min[2]],
        });
      }
    }
  }
  return result;
}

export function getStreetBuildingWorldBounds(slot: StreetBuildingSlot): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
} {
  const hw = slot.spec.width * 0.5;
  const h = GROUND_STORY_H + Math.max(0, slot.spec.floors - 1) * UPPER_STORY_H;
  const minZ = slot.side === 'north' ? slot.frontZ - slot.spec.depth : slot.frontZ;
  const maxZ = slot.side === 'north' ? slot.frontZ : slot.frontZ + slot.spec.depth;
  return {
    minX: slot.x - hw,
    maxX: slot.x + hw,
    minY: 0,
    maxY: h,
    minZ,
    maxZ,
  };
}

export function computeStreetSummaryMetrics(street: StreetSpec): {
  buildings: number;
  lengthMeters: number;
  maxFloors: number;
  businesses: number;
} {
  let minX = Infinity;
  let maxX = -Infinity;
  let maxFloors = 1;
  let businesses = 0;
  for (const slot of street.buildings) {
    const b = getStreetBuildingWorldBounds(slot);
    minX = Math.min(minX, b.minX);
    maxX = Math.max(maxX, b.maxX);
    maxFloors = Math.max(maxFloors, slot.spec.floors);
    if (slot.spec.business !== 'None') businesses++;
    if (slot.spec.secondBusiness && slot.spec.secondBusiness !== 'None') businesses++;
  }
  return {
    buildings: street.buildings.length,
    lengthMeters: Number.isFinite(minX) ? Math.round(maxX - minX) : 0,
    maxFloors,
    businesses,
  };
}

interface PlacedCircle {
  x: number;
  z: number;
  r: number;
}

export function generateStreetScene(
  street: StreetSpec,
  style: StyleKey,
  lighting: LightingKey,
  showTerrace: boolean,
  showAwnings: boolean,
  materials: ShopfrontMaterials,
  studioOptions: StudioOptions = DEFAULT_STUDIO_OPTIONS
): ShopfrontBuildResult {
  const root = new THREE.Group();
  root.name = 'street_root';

  const streetBatcher = new MaterialGeometryBatcher<ShopMatKey>();
  const streetFoliage = new BotanicalFoliageBatcher();
  const dynamicLights: DynamicShopLight[] = [];

  const allWorldBoxes: MassingBox[] = [];
  const allWorldEntrances: {
    x: number;
    z: number;
    ox: number;
    oz: number;
    rx: number;
    rz: number;
    allowTerrace: boolean;
  }[] = [];
  const allWorldArcadeCols: [number, number][] = [];
  const terraceStrips: {
    x0: number;
    x1: number;
    frontZ: number;
    oz: number;
    side: 'north' | 'south';
  }[] = [];

  let minX = Infinity;
  let maxX = -Infinity;
  let minNorthZ = Infinity;
  let maxSouthZ = -Infinity;
  let maxY = GROUND_STORY_H;
  let totalVitrines = 0;
  let totalTables = 0;
  let maxStories = 1;

  // Budget dynamic PointLights so large streets remain fast & within GPU uniform limits
  let neonLightsRemaining = 5;
  let interiorLightsRemaining = 4;

  const bySide = {
    north: street.buildings.filter((b) => b.side === 'north').sort((a, b) => a.index - b.index),
    south: street.buildings.filter((b) => b.side === 'south').sort((a, b) => a.index - b.index),
  };

  for (let slotIdx = 0; slotIdx < street.buildings.length; slotIdx++) {
    const slot = street.buildings[slotIdx];
    const row = bySide[slot.side];
    const worldLeftNeighbor = slot.index > 0 ? row[slot.index - 1] : undefined;
    const worldRightNeighbor = slot.index < row.length - 1 ? row[slot.index + 1] : undefined;

    // Account for 180° Y rotation on the south side when mapping world left/right -> local -x/+x!
    const localLeftNeighbor = slot.side === 'north' ? worldLeftNeighbor : worldRightNeighbor;
    const localRightNeighbor = slot.side === 'north' ? worldRightNeighbor : worldLeftNeighbor;
    const localLeftGap = slot.side === 'north' ? slot.gapLeft : slot.gapRight;
    const localRightGap = slot.side === 'north' ? slot.gapRight : slot.gapLeft;

    const attachLeft = Boolean(localLeftNeighbor && localLeftGap < 0.05);
    const attachRight = Boolean(localRightNeighbor && localRightGap < 0.05);

    const localState = createMassingFromBoxes(massingForSpec(slot.spec));
    const slotKey = `street_${slotIdx}`;
    const styleMats = materials.getBuildingSet(style, slot.spec, slotKey);
    const secondSpec = slot.spec.secondBusiness
      ? { ...slot.spec, business: slot.spec.secondBusiness }
      : undefined;
    const secondMats = secondSpec
      ? materials.getBuildingTenantSet(style, secondSpec, slotKey)
      : undefined;

    const wantsNeonLight = Boolean(slot.spec.neon && slot.spec.neon !== 'Off' && neonLightsRemaining > 0);
    const wantsInteriorLight = interiorLightsRemaining > 0 && slotIdx % 2 === 0;

    const built = buildBuildingArchitecture(
      localState,
      style,
      showAwnings,
      materials,
      slot.spec,
      {
        attachLeft,
        attachRight,
        neighborLeftHeight: localLeftNeighbor
          ? GROUND_STORY_H + Math.max(0, localLeftNeighbor.spec.floors - 1) * UPPER_STORY_H
          : undefined,
        neighborRightHeight: localRightNeighbor
          ? GROUND_STORY_H + Math.max(0, localRightNeighbor.spec.floors - 1) * UPPER_STORY_H
          : undefined,
        neighborLeftDepth: localLeftNeighbor?.spec.depth,
        neighborRightDepth: localRightNeighbor?.spec.depth,
        styleMats,
        secondMats,
        allowNeonLight: wantsNeonLight,
        allowInteriorLights: wantsInteriorLight,
        studioOptions,
      }
    );

    if (wantsNeonLight && built.dynamicLights.some((l) => l.kind === 'neon')) {
      neonLightsRemaining--;
    }
    if (wantsInteriorLight && built.dynamicLights.some((l) => l.kind === 'interior')) {
      interiorLightsRemaining--;
    }

    const oz = slotWorldOriginZ(slot);
    built.group.name = `street_building_${slot.id}`;
    built.group.position.set(slot.x, 0, oz);
    built.group.rotation.y = slot.rotY;
    root.add(built.group);

    for (const dl of built.dynamicLights) {
      built.group.add(dl.light);
      dynamicLights.push(dl);
    }

    // Track world bounds and boxes for street furniture collision avoidance
    const wb = getStreetBuildingWorldBounds(slot);
    minX = Math.min(minX, wb.minX);
    maxX = Math.max(maxX, wb.maxX);
    maxY = Math.max(maxY, built.bounds.maxY);
    if (slot.side === 'north') minNorthZ = Math.min(minNorthZ, wb.minZ);
    else maxSouthZ = Math.max(maxSouthZ, wb.maxZ);

    for (const lb of localState.boxes) {
      const [wx0, wz0] = localPtToWorld(slot, lb.min[0], lb.min[2]);
      const [wx1, wz1] = localPtToWorld(slot, lb.max[0], lb.max[2]);
      allWorldBoxes.push({
        id: `${slot.id}_${lb.id}`,
        min: [Math.min(wx0, wx1), lb.min[1], Math.min(wz0, wz1)],
        max: [Math.max(wx0, wx1), lb.max[1], Math.max(wz0, wz1)],
        createdStep: 0,
      });
    }

    const qualifiesForTerrace =
      !built.planned &&
      !built.tokyoRestaurant &&
      ['Coffee shop', 'Restaurant', 'Pub', 'Izakaya'].includes(slot.spec.business);

    for (const ent of built.entrances) {
      const [wx, wz] = localPtToWorld(slot, ent.x, ent.z);
      const [wox, woz] = localDirToWorld(slot, ent.ox, ent.oz);
      const [wrx, wrz] = localDirToWorld(slot, ent.rx, ent.rz);
      allWorldEntrances.push({
        x: wx,
        z: wz,
        ox: wox,
        oz: woz,
        rx: wrx,
        rz: wrz,
        allowTerrace: qualifiesForTerrace,
      });
    }

    for (const [acx, acz] of built.arcadeColumns) {
      allWorldArcadeCols.push(localPtToWorld(slot, acx, acz));
    }

    if (qualifiesForTerrace) {
      const frontPatch = built.groundPatches
        .filter((gp) => gp.dir === '+z')
        .sort((a, b) => b.u1 - b.u0 - (a.u1 - a.u0))[0];
      if (frontPatch) {
        const [p0x] = localPtToWorld(slot, frontPatch.u0, frontPatch.plane);
        const [p1x, pz] = localPtToWorld(slot, frontPatch.u1, frontPatch.plane);
        terraceStrips.push({
          x0: Math.min(p0x, p1x),
          x1: Math.max(p0x, p1x),
          frontZ: pz,
          oz: slot.side === 'north' ? 1 : -1,
          side: slot.side,
        });
      }
    }

    totalVitrines += built.stats.vitrines;
    totalTables += built.stats.tables;
    maxStories = Math.max(maxStories, built.stats.stories);
  }

  // Fallback bounds if empty
  if (!Number.isFinite(minX)) {
    minX = -6;
    maxX = 6;
    minNorthZ = -8;
  }

  // === CONTINUOUS URBAN STREETSCAPE: SIDEWALKS, CURBS, ROADWAY, CROSSWALKS & LANE MARKINGS ===
  const bothSides = street.layout === 'Both sides';
  const roadWidth = street.roadWidth;
  const roadMinZ = bothSides ? -roadWidth * 0.5 : STREET_SIDEWALK_DEPTH;
  const roadMaxZ = bothSides ? roadWidth * 0.5 : STREET_SIDEWALK_DEPTH + roadWidth;
  const northFrontZ = bothSides ? roadMinZ - STREET_SIDEWALK_DEPTH : 0;
  const northBackZ = (Number.isFinite(minNorthZ) ? minNorthZ : northFrontZ - 8) - 2.0;
  const southBackZ = bothSides
    ? (Number.isFinite(maxSouthZ) ? maxSouthZ : roadMaxZ + STREET_SIDEWALK_DEPTH + 8) + 2.0
    : roadMaxZ + 2.4;

  const endPad = 3.6;
  const swMinX = minX - endPad;
  const swMaxX = maxX + endPad;
  const curbW = 0.22;

  // North sidewalk platform (also fills alleyways cleanly between buildings!)
  streetBatcher.addBox('sidewalk', swMinX, -0.14, northBackZ, swMaxX, -0.004, roadMinZ, 1.15);
  // North sidewalk curbs
  streetBatcher.addBeveledBox('curb', swMinX - curbW, -0.15, roadMinZ, swMaxX + curbW, 0.012, roadMinZ + curbW, 0.018, 1.2);
  streetBatcher.addBeveledBox('curb', swMinX - curbW, -0.15, northBackZ - curbW, swMaxX + curbW, 0.012, northBackZ, 0.018, 1.2);
  streetBatcher.addBeveledBox('curb', swMinX - curbW, -0.15, northBackZ, swMinX, 0.012, roadMinZ, 0.018, 1.2);
  streetBatcher.addBeveledBox('curb', swMaxX, -0.15, northBackZ, swMaxX + curbW, 0.012, roadMinZ, 0.018, 1.2);

  // South sidewalk (full building block in Both-sides mode, or crisp opposite boulevard curb strip in Row mode)
  streetBatcher.addBox('sidewalk', swMinX, -0.14, roadMaxZ, swMaxX, -0.004, southBackZ, 1.15);
  streetBatcher.addBeveledBox('curb', swMinX - curbW, -0.15, roadMaxZ - curbW, swMaxX + curbW, 0.012, roadMaxZ, 0.018, 1.2);
  streetBatcher.addBeveledBox('curb', swMinX - curbW, -0.15, southBackZ, swMaxX + curbW, 0.012, southBackZ + curbW, 0.018, 1.2);
  streetBatcher.addBeveledBox('curb', swMinX - curbW, -0.15, roadMaxZ, swMinX, 0.012, southBackZ, 0.018, 1.2);
  streetBatcher.addBeveledBox('curb', swMaxX, -0.15, roadMaxZ, swMaxX + curbW, 0.012, southBackZ, 0.018, 1.2);

  // Yellow tactile paving strips along both sidewalks for Chinese urban blocks!
  if (style === 'style-g') {
    streetBatcher.addBox('pastryGold', swMinX + 0.5, -0.003, roadMinZ - 0.62, swMaxX - 0.5, 0.008, roadMinZ - 0.34, 0.8);
    streetBatcher.addBox('pastryGold', swMinX + 0.5, -0.003, roadMaxZ + 0.34, swMaxX - 0.5, 0.008, roadMaxZ + 0.62, 0.8);
  }

  // Continuous asphalt roadway plinth extending cleanly past both ends of the block
  const stMinX = swMinX - 4.4;
  const stMaxX = swMaxX + 4.4;
  const stMinZ = northBackZ - 1.4;
  const stMaxZ = southBackZ + 1.4;
  streetBatcher.addBeveledBox('street', stMinX, -0.28, stMinZ, stMaxX, -0.145, stMaxZ, 0.025, 5.0);

  // Crisp pedestrian crosswalks at BOTH ends of the street block
  const cwY0 = -0.144;
  const cwY1 = -0.135;
  const cwZSpan = roadMaxZ - roadMinZ - 1.2;
  const stripeCount = Math.max(4, Math.floor(cwZSpan / 0.72));
  const stripePitch = cwZSpan / stripeCount;
  const stripeZStart = roadMinZ + 0.6 + (stripePitch - 0.38) * 0.5;
  for (const cwX of [swMinX - 3.0, swMaxX + 0.6]) {
    for (let i = 0; i < stripeCount; i++) {
      const sz = stripeZStart + i * stripePitch;
      streetBatcher.addBox('crosswalk', cwX, cwY0, sz, cwX + 2.4, cwY1, sz + 0.38, 1.0);
    }
  }

  // Stop bars before each crosswalk + regional dashed roadway centerline
  const roadMidZ = (roadMinZ + roadMaxZ) * 0.5;
  const dashStart = swMinX + 0.8;
  const dashEnd = swMaxX - 0.8;
  const centerLineMat: ShopMatKey =
    style === 'style-b' || style === 'style-d' || style === 'style-e' || style === 'style-g' ? 'pastryGold' : 'crosswalk';
  for (let x = dashStart; x + 2.2 <= dashEnd; x += 4.4) {
    streetBatcher.addBox(centerLineMat, x, cwY0, roadMidZ - 0.075, x + 2.2, cwY1, roadMidZ + 0.075, 1.0);
  }
  // White stop bars on right-hand approach lanes before each crosswalk
  streetBatcher.addBox('crosswalk', swMinX - 0.25, cwY0, roadMidZ + 0.25, swMinX + 0.15, cwY1, roadMaxZ - 0.35, 1.0);
  streetBatcher.addBox('crosswalk', swMaxX - 0.15, cwY0, roadMinZ + 0.35, swMaxX + 0.25, cwY1, roadMidZ - 0.25, 1.0);
  // Crisp Tokyo curb-side pedestrian-zone lane stripes (路側帯) along both edges of the roadway
  if (style === 'style-c') {
    streetBatcher.addBox('crosswalk', swMinX + 0.2, cwY0, roadMinZ + 0.62, swMaxX - 0.2, cwY1, roadMinZ + 0.74, 1.0);
    streetBatcher.addBox('crosswalk', swMinX + 0.2, cwY0, roadMaxZ - 0.74, swMaxX - 0.2, cwY1, roadMaxZ - 0.62, 1.0);
  }

  // Cast-iron roadway manhole covers & slotted gutter storm drain grates along both curbs
  for (let mx = swMinX + 5.5; mx <= swMaxX - 5.5; mx += 13.5) {
    const mz = roadMidZ + (Math.round(mx) % 2 === 0 ? -1.45 : 1.45);
    streetBatcher.addCylinder('iron', mx, cwY0, cwY1 + 0.004, mz, 0.36, 0.36, 14);
    streetBatcher.addCylinder('steel', mx, cwY1, cwY1 + 0.006, mz, 0.31, 0.31, 14);
  }
  for (let gx = swMinX + 3.2; gx <= swMaxX - 3.2; gx += 12.0) {
    for (const gz of [roadMinZ + 0.28, roadMaxZ - 0.28]) {
      streetBatcher.addBox('iron', gx - 0.34, cwY0, gz - 0.18, gx + 0.34, cwY1 + 0.004, gz + 0.18, 0.5);
      for (let sl = -2; sl <= 2; sl++) {
        streetBatcher.addBox('steel', gx + sl * 0.12 - 0.02, cwY1 + 0.002, gz - 0.14, gx + sl * 0.12 + 0.02, cwY1 + 0.007, gz + 0.14, 0.3);
      }
    }
  }

  // === CYBERPUNK NEO-METRO: TUBULAR RIBBED MONORAIL, VIVARIUM SKYBRIDGE, STACKED BILLBOARDS, INFINITY SCULPTURE & MEGATOWER SKYLINE ===
  if (style === 'style-i') {
    const spanX = swMaxX - swMinX;
    // Poster billboard from the shared cyberBoard atlas (4×2 portrait cells). (nx,nz) = facing direction.
    // rot=true maps the quad's horizontal axis onto the cell's vertical axis (for 90°-rotated lettering); crop = [u0,u1] within the cell.
    const poster = (
      cellIdx: number,
      cx: number, cy: number, cz: number,
      nx: number, nz: number,
      pw: number, ph: number,
      rot = false,
      crop: [number, number] = [0, 1]
    ) => {
      const col = cellIdx % 4;
      const row = Math.floor(cellIdx / 4);
      const u0 = (col + crop[0]) / 4;
      const u1 = (col + crop[1]) / 4;
      const vTop = 1 - row * 0.5;
      const vBot = vTop - 0.5;
      const rx = nz, rz = -nx;
      const hw = pw * 0.5, hh = ph * 0.5;
      const ox = cx + nx * 0.02, oz = cz + nz * 0.02;
      const p0: [number, number, number] = [ox - rx * hw, cy - hh, oz - rz * hw];
      const p1: [number, number, number] = [ox + rx * hw, cy - hh, oz + rz * hw];
      const p2: [number, number, number] = [ox + rx * hw, cy + hh, oz + rz * hw];
      const p3: [number, number, number] = [ox - rx * hw, cy + hh, oz - rz * hw];
      if (rot) streetBatcher.addQuadUV('cyberBoard', p0, p1, p2, p3, [u0, vTop], [u0, vBot], [u1, vBot], [u1, vTop]);
      else streetBatcher.addQuadUV('cyberBoard', p0, p1, p2, p3, [u0, vBot], [u1, vBot], [u1, vTop], [u0, vTop]);
    };
    // 0. Yellow tactile braille paving strips along both sunlit terracotta sidewalks (matches reference #1)
    streetBatcher.addBox('pastryGold', swMinX + 0.5, 0.002, roadMinZ - 0.52, swMaxX - 0.5, 0.014, roadMinZ - 0.24, 1.0);
    if (bothSides) {
      streetBatcher.addBox('pastryGold', swMinX + 0.5, 0.002, roadMaxZ + 0.24, swMaxX - 0.5, 0.014, roadMaxZ + 0.52, 1.0);
    }

    // 1. Sweeping Curved Tubular Ribbed Monorail / Skyway Tube overhead (matches references #1, #2, #3)
    const monoY = 12.2;
    const monoSegs = Math.max(16, Math.round(spanX / 2.8));
    const monoZAt = (x: number): number => {
      const t = (x - swMinX) / Math.max(1, spanX);
      return roadMidZ + Math.sin(t * Math.PI * 1.25 - 0.45) * (roadWidth * 0.42);
    };
    for (let i = 0; i < monoSegs; i++) {
      const x0 = swMinX - 8 + (i / monoSegs) * (spanX + 16);
      const x1 = swMinX - 8 + ((i + 1) / monoSegs) * (spanX + 16);
      const z0 = monoZAt(x0);
      const z1 = monoZAt(x1);
      const mx = (x0 + x1) * 0.5;
      const mz = (z0 + z1) * 0.5;
      const segLen = Math.hypot(x1 - x0, z1 - z0) + 0.16;
      const rotY = -Math.atan2(z1 - z0, x1 - x0);

      // Segmented cylindrical dark-steel monorail tube + external structural hoop ribs + warm LED belly
      streetBatcher.addOrientedCylinder('iron', [x0, monoY, z0], [x1, monoY, z1], 1.38, 1.38, 10);
      streetBatcher.addRotatedBox('accentWood', mx, monoY - 1.18, mz, segLen, 0.34, 2.2, 0, rotY, 0, 1.8);
      // Protruding metallic hoop rib ring at each joint
      streetBatcher.addOrientedCylinder('trim', [x0, monoY, z0], [x0 + (x1 - x0) * 0.16, monoY, z0 + (z1 - z0) * 0.16], 1.56, 1.56, 10);
      if (i % 2 === 0) {
        streetBatcher.addRotatedBox('warmGlow', mx, monoY - 1.36, mz, segLen * 0.58, 0.08, 0.42, 0, rotY, 0, 1.0);
      }
      // Massive Y-shaped concrete & steel viaduct support pylons
      if (i > 1 && i < monoSegs - 1 && i % 6 === 0) {
        const pyZ = mz > roadMidZ ? roadMaxZ + 0.55 : roadMinZ - 0.55;
        streetBatcher.addCylinder('cornice', mx, -0.14, monoY - 3.2, pyZ, 0.62, 0.48, 10);
        streetBatcher.addOrientedCylinder('iron', [mx, monoY - 3.3, pyZ], [mx, monoY - 1.0, mz], 0.44, 0.36, 8);
        streetBatcher.addOrientedCylinder('steel', [mx - 1.5, monoY - 2.6, pyZ], [mx, monoY - 1.0, mz], 0.22, 0.22, 6);
        streetBatcher.addOrientedCylinder('steel', [mx + 1.5, monoY - 2.6, pyZ], [mx, monoY - 1.0, mz], 0.22, 0.22, 6);
      }
    }

    // 2. Arch-Ribbed Enclosed Glass Skybridges ("VIVARIUM" style with internal greenery & glowing amber trim)
    if (bothSides) {
      const bridgeXs = spanX > 26 ? [swMinX + spanX * 0.32, swMinX + spanX * 0.72] : [swMinX + spanX * 0.5];
      for (let bi = 0; bi < bridgeXs.length; bi++) {
        const bx = bridgeXs[bi];
        const by = bi % 2 === 0 ? 7.6 : 15.2;
        const zSpan = roadMaxZ - roadMinZ + 4.4;
        // Dark steel floor deck + thin glowing amber-gold outer edge trim rails (no solid orange ceiling slab)
        streetBatcher.addBox('iron', bx - 1.55, by - 0.45, roadMidZ - zSpan * 0.5, bx + 1.55, by + 0.14, roadMidZ + zSpan * 0.5, 2.0);
        for (const sgn of [-1, 1]) {
          streetBatcher.addBox('pastryGold', bx + sgn * 1.54 - 0.08, by - 0.14, roadMidZ - zSpan * 0.48, bx + sgn * 1.54 + 0.08, by - 0.02, roadMidZ + zSpan * 0.48, 1.0);
          streetBatcher.addBox('warmGlow', bx + sgn * 1.54 - 0.06, by + 2.74, roadMidZ - zSpan * 0.48, bx + sgn * 1.54 + 0.06, by + 2.84, roadMidZ + zSpan * 0.48, 1.0);
        }
        // Glass tunnel walls + lush green interior planter strip + dark steel arch ribs every 1.9m
        streetBatcher.addBox('upperGlass', bx - 1.38, by + 0.14, roadMidZ - zSpan * 0.48, bx + 1.38, by + 2.74, roadMidZ + zSpan * 0.48, 2.0);
        streetBatcher.addBox('bottleGreen', bx - 1.24, by + 0.16, roadMidZ - zSpan * 0.44, bx + 1.24, by + 0.78, roadMidZ + zSpan * 0.44, 1.4);
        streetBatcher.addBox('iron', bx - 1.52, by + 2.76, roadMidZ - zSpan * 0.5, bx + 1.52, by + 3.04, roadMidZ + zSpan * 0.5, 2.0);
        for (let rz = roadMidZ - zSpan * 0.46; rz <= roadMidZ + zSpan * 0.46; rz += 1.9) {
          streetBatcher.addBox('iron', bx - 1.60, by - 0.1, rz - 0.09, bx - 1.38, by + 3.02, rz + 0.09, 1.0);
          streetBatcher.addBox('iron', bx + 1.38, by - 0.1, rz - 0.09, bx + 1.60, by + 3.02, rz + 0.09, 1.0);
          streetBatcher.addBox('iron', bx - 1.60, by + 2.94, rz - 0.09, bx + 1.60, by + 3.16, rz + 0.09, 1.0);
        }
        // Glowing "VIVARIUM" fascia label on both faces of the skybridge deck (matches reference skybridge)
        for (const sgn of [-1, 1]) {
          streetBatcher.addBox('iron', bx + sgn * 1.56 - 0.08, by - 1.25, roadMidZ - 3.0, bx + sgn * 1.56 + 0.08, by - 0.4, roadMidZ + 3.0, 1.0);
          poster(7, bx + sgn * 1.66, by - 0.82, roadMidZ, sgn, 0, 5.8, 0.78, true, [0.27, 0.73]);
        }
      }
    }

    // 3. Towering Stacked "ZAZ! YUZU · SOUR SUN" billboard monolith in the open block-end plaza, facing down the street (reference #3)
    {
      const tx = swMinX + 1.7;
      const tz = roadMinZ - 2.75;
      // Plinth + lower 5.4m portrait poster frame (spans Z, faces ±X)
      streetBatcher.addBox('iron', tx - 0.32, 0.0, tz - 1.55, tx + 0.32, 0.6, tz + 1.55, 1.0);
      streetBatcher.addBox('iron', tx - 0.18, 0.6, tz - 1.48, tx + 0.18, 6.25, tz + 1.48, 1.4);
      streetBatcher.addBox('warmGlow', tx - 0.2, 6.18, tz - 1.44, tx + 0.2, 6.25, tz + 1.44, 0.5);
      poster(0, tx - 0.19, 3.42, tz, -1, 0, 2.78, 5.56);
      poster(0, tx + 0.19, 3.42, tz, 1, 0, 2.78, 5.56);
      // Upper stacked "ZAZ ZAZ!" teaser, yawed toward the roadway and rising to ~11m
      streetBatcher.addCylinder('steel', tx, 6.25, 6.9, tz, 0.18, 0.18, 8);
      const yaw = 0.42;
      const ux = -Math.cos(yaw), uz = Math.sin(yaw);
      streetBatcher.addRotatedBox('iron', tx, 8.95, tz, 0.3, 4.2, 2.3, 0, yaw, 0, 1.2);
      poster(1, tx + ux * 0.16, 8.95, tz + uz * 0.16, ux, uz, 2.1, 4.0);
      poster(1, tx - ux * 0.16, 8.95, tz - uz * 0.16, -ux, -uz, 2.1, 4.0);
    }

    // 3b. Vertical neon blade totems ("ECHO", "TIDE 酒店 HOTEL", "09", "NISHI") on slim pylons at block-end corners
    {
      const totems: { x: number; z: number; cell: number }[] = [
        { x: swMaxX - 1.4, z: roadMinZ - 1.1, cell: 4 },
        { x: swMinX + 1.2, z: bothSides ? roadMaxZ + 1.1 : roadMinZ - 4.8, cell: 5 },
        { x: swMaxX - 1.2, z: bothSides ? roadMaxZ + 2.6 : roadMinZ - 4.8, cell: 6 },
      ];
      for (const t of totems) {
        streetBatcher.addCylinder('iron', t.x, -0.004, 2.6, t.z, 0.12, 0.12, 8);
        streetBatcher.addBox('iron', t.x - 0.12, 2.5, t.z - 0.78, t.x + 0.12, 5.9, t.z + 0.78, 1.0);
        poster(t.cell, t.x - 0.13, 4.2, t.z, -1, 0, 1.5, 3.3);
        poster(t.cell, t.x + 0.13, 4.2, t.z, 1, 0, 1.5, 3.3);
      }
    }

    // 4. Iconic Interlocking Metallic Infinity-Ring Street Sculpture on opposite corner (matches reference #1!)
    {
      const sx = swMaxX - 5.2;
      const sz = bothSides ? roadMaxZ + 1.35 : roadMinZ - 1.35;
      streetBatcher.addCylinder('iron', sx, 0.0, 0.42, sz, 0.85, 0.78, 12);
      const ringSegs = 20;
      for (const tilt of [-0.42, 0.42]) {
        const pts: [number, number, number][] = [];
        for (let k = 0; k <= ringSegs; k++) {
          const a = (k / ringSegs) * Math.PI * 2;
          const rx = Math.cos(a) * 1.45;
          const ry = Math.sin(a) * 1.15;
          pts.push([sx + rx, 1.95 + ry * Math.cos(tilt), sz + ry * Math.sin(tilt)]);
        }
        streetBatcher.addTube('trim', pts, 0.12, 24, 6);
        const goldPts = pts.map(([px, py, pz]): [number, number, number] => [px, py + 0.06, pz + 0.04]);
        streetBatcher.addTube('pastryGold', goldPts, 0.035, 24, 5);
      }
    }

    // 5. Towering Brutalist Megatower Skyline (40–95m) framing the sky behind the street (references #1, #2, #3)
    const bgRng = seeded(street.seed ^ 0x2077c9);
    const towerCount = 10;
    const posterCells = [2, 3, 6, 0, 4, 5];
    const addMegatower = (tx: number, tz: number, tw: number, td: number, th: number, faceZ: number, ti: number, detailed: boolean) => {
      // Main dark window-grid shaft
      streetBatcher.addBox('cyberFacade', tx - tw * 0.5, 0.0, tz - td * 0.5, tx + tw * 0.5, th, tz + td * 0.5, 14);
      if (!detailed) {
        streetBatcher.addBox('iron', tx - tw * 0.4, th, tz - td * 0.4, tx + tw * 0.4, th + 2.4, tz + td * 0.4, 2.0);
        return;
      }
      // Stepped setback upper section
      const setH = th * (0.25 + bgRng() * 0.2);
      streetBatcher.addBox('cyberFacade', tx - tw * 0.36, th, tz - td * 0.36, tx + tw * 0.36, th + setH, tz + td * 0.36, 14);
      const topY = th + setH;
      // Heavy exoskeleton corner columns on the base shaft
      for (const cx of [-tw * 0.5, tw * 0.5]) {
        for (const cz of [-td * 0.5, td * 0.5]) {
          streetBatcher.addBox('iron', tx + cx - 0.55, 0.0, tz + cz - 0.55, tx + cx + 0.55, th + 0.8, tz + cz + 0.55, 2.0);
        }
      }
      // Dark mechanical floor notches (proud slabs) every ~14m
      for (let fy = 14; fy < th - 3; fy += 14) {
        streetBatcher.addBox('iron', tx - tw * 0.53, fy - 0.6, tz - td * 0.53, tx + tw * 0.53, fy + 0.6, tz + td * 0.53, 2.0);
        streetBatcher.addBox('warmGlow', tx - tw * 0.5, fy - 0.72, tz - td * 0.5, tx + tw * 0.5, fy - 0.62, tz + td * 0.5, 1.0);
      }
      // Cantilevered crown pod (the "box on a needle" silhouette) on every third tower
      if (ti % 3 === 1) {
        const pw = tw * 1.35, pd = td * 1.3;
        streetBatcher.addBox('cyberFacade', tx - pw * 0.5, topY, tz - pd * 0.5, tx + pw * 0.5, topY + 9, tz + pd * 0.5, 14);
        streetBatcher.addBox('iron', tx - pw * 0.52, topY - 0.8, tz - pd * 0.52, tx + pw * 0.52, topY, tz + pd * 0.52, 2.0);
        streetBatcher.addBox('iron', tx - pw * 0.52, topY + 9, tz - pd * 0.52, tx + pw * 0.52, topY + 9.8, tz + pd * 0.52, 2.0);
        for (const sgn of [-1, 1]) {
          streetBatcher.addOrientedCylinder('iron', [tx + sgn * tw * 0.36, topY - 7, tz], [tx + sgn * pw * 0.48, topY - 0.8, tz], 0.35, 0.35, 6);
        }
      }
      // Glowing portrait mega-billboard on the street-facing flank
      const by = th * (0.42 + bgRng() * 0.3);
      const bw = Math.min(tw * 0.55, 7.5);
      const fz = tz + faceZ * (td * 0.5 + 0.35);
      streetBatcher.addBox('iron', tx - bw * 0.55, by - bw * 1.08, fz - 0.2, tx + bw * 0.55, by + bw * 1.08, fz + 0.2, 1.4);
      poster(posterCells[ti % posterCells.length], tx, by, fz + faceZ * 0.21, 0, faceZ, bw, bw * 2);
      // Industrial rooftop exhaust stacks + comms spire with warning beacon
      streetBatcher.addCylinder('iron', tx - 1.8, topY, topY + 6, tz, 0.6, 0.45, 8);
      streetBatcher.addCylinder('iron', tx + 1.4, topY, topY + 4.6, tz + 0.6, 0.48, 0.38, 8);
      streetBatcher.addCylinder('steel', tx, topY, topY + 14, tz - 1.2, 0.16, 0.03, 6);
      streetBatcher.addBox('warmGlow', tx - 0.2, topY + 13.6, tz - 1.4, tx + 0.2, topY + 14.1, tz - 1.0, 0.5);
    };
    const towerXs: number[] = [];
    for (let ti = 0; ti < towerCount; ti++) {
      const side = ti % 2 === 0 ? -1 : 1;
      const tx = swMinX - 14 + (ti / (towerCount - 1)) * (spanX + 28) + (bgRng() - 0.5) * 4;
      const tz = side < 0 ? northBackZ - 14 - bgRng() * 12 : (bothSides ? southBackZ + 28 + bgRng() * 14 : northBackZ - 30 - bgRng() * 12);
      const tw = 11 + bgRng() * 8;
      const td = 10 + bgRng() * 7;
      const th = 40 + bgRng() * 40;
      const faceZ = tz < roadMidZ ? 1 : -1;
      addMegatower(tx, tz, tw, td, th, faceZ, ti, true);
      towerXs.push(tx);

      // High-altitude skybridge connecting same-side towers
      if (ti >= 2 && ti % 2 === 0) {
        const prevTx = towerXs[ti - 2];
        const skyY = 22 + bgRng() * 12;
        const midX = (tx + prevTx) * 0.5;
        const span = Math.abs(tx - prevTx);
        streetBatcher.addBox('iron', midX - span * 0.5, skyY, tz - 1.6, midX + span * 0.5, skyY + 3.0, tz + 1.6, 2.2);
        streetBatcher.addBox('upperGlass', midX - span * 0.46, skyY + 0.5, tz - 1.65, midX + span * 0.46, skyY + 2.5, tz + 1.65, 2.0);
        streetBatcher.addBox('warmGlow', midX - span * 0.46, skyY + 0.25, tz - 1.7, midX + span * 0.46, skyY + 0.4, tz + 1.7, 1.0);
      }
    }
    // Far skyline layer + end-of-street vista towers (simple massing, 60–120m) for the dense megacity horizon
    for (let fi = 0; fi < 14; fi++) {
      const a = (fi / 14) * Math.PI * 2 + bgRng() * 0.2;
      const r = 95 + bgRng() * 45;
      const fx = (swMinX + swMaxX) * 0.5 + Math.cos(a) * (r + spanX * 0.5);
      const fz2 = roadMidZ + Math.sin(a) * r;
      addMegatower(fx, fz2, 14 + bgRng() * 10, 14 + bgRng() * 10, 60 + bgRng() * 60, 1, fi, false);
    }

    // 6. Sweeping curved elevated highway ramp arcing over the far end of the street (reference: overhead curved viaduct)
    {
      const cx = swMaxX + 30;
      const cz = roadMidZ;
      const R = 23;
      const deckY = 10.5;
      const deckW = 8.5;
      const a0 = Math.PI * 0.42;
      const a1 = Math.PI * 1.58;
      const segs = 36;
      const halfRoad = roadWidth * 0.5 + 0.8;
      for (let i = 0; i < segs; i++) {
        const t0 = a0 + ((a1 - a0) * i) / segs;
        const t1 = a0 + ((a1 - a0) * (i + 1)) / segs;
        const tm = (t0 + t1) * 0.5;
        const mx = cx + Math.cos(tm) * R;
        const mz = cz + Math.sin(tm) * R;
        const segLen = R * (t1 - t0) + 0.12;
        // Gentle banking descent towards both ends
        const y = deckY - Math.pow(Math.abs(tm - Math.PI) / (a1 - Math.PI), 2) * 2.5;
        // Tangent direction (−sin, cos) → yaw so local X aligns with tangent
        const yaw = Math.atan2(-Math.cos(tm), -Math.sin(tm));
        streetBatcher.addRotatedBox('trim', mx, y, mz, segLen, 1.1, deckW, 0, yaw, 0, 3.0);
        streetBatcher.addRotatedBox('street', mx, y + 0.58, mz, segLen, 0.06, deckW - 0.6, 0, yaw, 0, 5.0);
        // Parapet walls + underside strip lighting
        for (const off of [-1, 1]) {
          const px = mx + Math.cos(tm) * off * (deckW * 0.5 - 0.15);
          const pz = mz + Math.sin(tm) * off * (deckW * 0.5 - 0.15);
          streetBatcher.addRotatedBox('cornice', px, y + 1.05, pz, segLen, 0.95, 0.3, 0, yaw, 0, 2.0);
        }
        if (i % 2 === 0) {
          streetBatcher.addRotatedBox('warmGlow', mx, y - 0.58, mz, segLen * 0.6, 0.05, 0.5, 0, yaw, 0, 1.0);
        }
        // Massive round piers (kept off the roadway)
        if (i % 4 === 2 && Math.abs(mz - roadMidZ) > halfRoad + 1.5) {
          streetBatcher.addCylinder('cornice', mx, -0.14, y - 0.5, mz, 1.15, 1.0, 14);
          streetBatcher.addRotatedBox('iron', mx, y - 0.95, mz, 2.6, 0.5, deckW * 0.8, 0, yaw, 0, 1.5);
        }
      }
      // Hanging billboards under the ramp fascia facing back down the street
      for (const [cell, dz] of [[3, -3.2], [2, 3.2]] as const) {
        const hx = cx - R - deckW * 0.5 + 0.4;
        streetBatcher.addBox('iron', hx - 0.12, deckY - 4.75, cz + dz - 1.12, hx + 0.12, deckY - 0.5, cz + dz + 1.12, 1.0);
        poster(cell, hx - 0.13, deckY - 2.65, cz + dz, -1, 0, 2.0, 4.0);
      }
    }
  }

  // === UNIFIED STREET FURNITURE: LAMPS, TREES, BISTRO TERRACES & PLANTERS ===
  const placed: PlacedCircle[] = [];
  const foliagePalette: FoliagePaletteKind =
    style === 'style-a' || style === 'style-e' || style === 'style-h'
      ? 'olive'
      : style === 'style-b' || style === 'style-d' || style === 'style-f'
        ? 'emerald'
        : 'fern';

  const reserve = (x: number, z: number, r: number) => placed.push({ x, z, r });
  for (const [acx, acz] of allWorldArcadeCols) reserve(acx, acz, 0.52);

  const onSidewalk = (x: number, z: number, r: number): boolean => {
    if (x < swMinX + r + 0.25 || x > swMaxX - r - 0.25) return false;
    const onNorth = z >= northBackZ + r + 0.2 && z <= roadMinZ - r - 0.2;
    const onSouth = z >= roadMaxZ + r + 0.2 && z <= southBackZ - r - 0.2;
    return onNorth || onSouth;
  };

  const canPlace = (x: number, z: number, r: number, wallClear = 0.72): boolean => {
    if (!onSidewalk(x, z, r)) return false;
    if (pointNearAnyGroundBox(allWorldBoxes, x, z, wallClear)) return false;
    for (const p of placed) {
      if (Math.hypot(x - p.x, z - p.z) < r + p.r) return false;
    }
    return true;
  };

  // Always reserve doorway walk corridors
  for (const ent of allWorldEntrances) {
    reserve(ent.x + ent.ox * 1.15, ent.z + ent.oz * 1.15, 0.92);
  }

  // Boulevard streetlamps along the curb(s) (always visible when Terrace/Street Life is enabled)
  if (showTerrace) {
    let lampLightsRemaining = 6;
    const streetLen = swMaxX - swMinX;
    const lampCount = Math.max(2, Math.min(8, Math.round(streetLen / 13) + 1));
    const lampSpacing = (streetLen - 2.4) / Math.max(1, lampCount - 1);

    const northLampZ = roadMinZ - 0.62;
    const southLampZ = roadMaxZ + 0.62;
    const northLampXs: number[] = [];

    for (let i = 0; i < lampCount; i++) {
      const lx = swMinX + 1.2 + i * lampSpacing;
      if (canPlace(lx, northLampZ, 0.34, 0.85)) {
        const addLight = lampLightsRemaining > 0 && (lampCount <= 4 || i % 2 === 0 || i === lampCount - 1);
        addVintageStreetlamp(streetBatcher, lx, -0.004, northLampZ, style, dynamicLights, addLight);
        northLampXs.push(lx);
        if (addLight) lampLightsRemaining--;
        reserve(lx, northLampZ, 0.56);
      }
      // Staggered opposite curb lamps
      const sx = Math.min(swMaxX - 1.2, lx + lampSpacing * 0.5);
      if (i < lampCount - 1 || !bothSides) {
        if (canPlace(sx, southLampZ, 0.34, 0.85)) {
          const addLight = bothSides && lampLightsRemaining > 0 && i % 2 === 1;
          addVintageStreetlamp(streetBatcher, sx, -0.004, southLampZ, style, dynamicLights, addLight);
          if (addLight) lampLightsRemaining--;
          reserve(sx, southLampZ, 0.56);
        }
      }
    }

    // Subtle catenary overhead utility/street wires between north curb poles (Tokyo, China, Mumbai, Italy)
    if (
      (style === 'style-c' || style === 'style-f' || style === 'style-g' || style === 'style-h') &&
      northLampXs.length >= 2
    ) {
      const wireY = style === 'style-g' ? 4.25 : 3.25;
      for (let i = 0; i < northLampXs.length - 1; i++) {
        const xA = northLampXs[i];
        const xB = northLampXs[i + 1];
        const span = xB - xA;
        const sag = Math.min(0.45, span * 0.032);
        const pts: [number, number, number][] = [];
        for (let s = 0; s <= 5; s++) {
          const t = s / 5;
          pts.push([xA + span * t, wireY - 4 * t * (1 - t) * sag, northLampZ]);
        }
        streetBatcher.addTube('iron', pts, 0.008, 8, 4);
      }
    }

    // Boulevard trees (tropical palm trees in dark-steel octagonal planters for Cyberpunk, deciduous trees for other regions)
    const treeStep = style === 'style-i' ? 11.5 : 14.5;
    const northTreeZ = roadMinZ - 0.92;
    const southTreeZ = roadMaxZ + 0.92;
    let treeSeed = 709 + (street.seed % 997);
    let treeIdx = 0;
    for (let tx = swMinX + 4.2; tx <= swMaxX - 4.2; tx += treeStep) {
      const tScale = 0.94 + (treeIdx % 3) * 0.09;
      treeIdx++;
      if (canPlace(tx, northTreeZ, 0.68, 1.65)) {
        if (style === 'style-i') {
          addPalmTree(streetBatcher, streetFoliage, tx, -0.004, northTreeZ, tScale * 1.05, treeSeed++, true);
        } else {
          addTreePitGrate(streetBatcher, tx, -0.004, northTreeZ);
          streetFoliage.addArchitecturalTree(tx, 0.04, northTreeZ, tScale, treeSeed++, foliagePalette);
        }
        reserve(tx, northTreeZ, 1.05);
      }
      if (bothSides) {
        const stx = tx + treeStep * 0.5;
        if (stx <= swMaxX - 3.5 && canPlace(stx, southTreeZ, 0.68, 1.65)) {
          if (style === 'style-i') {
            addPalmTree(streetBatcher, streetFoliage, stx, -0.004, southTreeZ, tScale, treeSeed++, true);
          } else {
            addTreePitGrate(streetBatcher, stx, -0.004, southTreeZ);
            streetFoliage.addArchitecturalTree(stx, 0.04, southTreeZ, tScale * 0.96, treeSeed++, foliagePalette);
          }
          reserve(stx, southTreeZ, 1.05);
        }
      }
    }

    // Lived-in urban street props across all regions: bollards, trash bins, hydrants, cabinets, bicycles & scooters
    if (studioOptions.residentsDensity > 0.15) {
      // Corner pedestrian bollards flanking crosswalk ends
      for (const bx of [swMinX + 0.55, swMaxX - 0.55]) {
        if (canPlace(bx, roadMinZ - 0.36, 0.18, 0.65)) {
          addSidewalkBollard(streetBatcher, bx, -0.004, roadMinZ - 0.36);
          reserve(bx, roadMinZ - 0.36, 0.28);
        }
        if (canPlace(bx, roadMaxZ + 0.36, 0.18, 0.65)) {
          addSidewalkBollard(streetBatcher, bx, -0.004, roadMaxZ + 0.36);
          reserve(bx, roadMaxZ + 0.36, 0.28);
        }
      }

      // Regional municipal trash / recycling bins spaced along the sidewalk
      for (let tbx = swMinX + 2.4; tbx <= swMaxX - 2.4; tbx += 15.0) {
        if (canPlace(tbx, northLampZ - 0.10, 0.36, 0.85)) {
          addTrashBin(streetBatcher, tbx, -0.004, northLampZ - 0.10, style);
          reserve(tbx, northLampZ - 0.10, 0.48);
        }
      }

      if (canPlace(swMaxX - 2.2, northLampZ, 0.30, 0.85)) {
        addFireHydrant(streetBatcher, swMaxX - 2.2, -0.004, northLampZ);
        reserve(swMaxX - 2.2, northLampZ, 0.45);
      }
      if ((style === 'style-g' || style === 'style-b' || style === 'style-c' || style === 'style-d') && canPlace(swMinX + 3.2, northLampZ - 0.15, 0.5, 0.9)) {
        addUtilityCabinet(streetBatcher, swMinX + 3.2, -0.004, northLampZ - 0.15, 0);
        reserve(swMinX + 3.2, northLampZ - 0.15, 0.65);
      }

      // Parked bicycles & regional scooters along curbs
      for (let sx = swMinX + 6.5; sx <= swMaxX - 5.5; sx += 11.5) {
        if (canPlace(sx, northLampZ - 0.18, 0.52, 0.85)) {
          if (style === 'style-g' || style === 'style-f' || (style === 'style-h' && Math.round(sx) % 2 === 0)) {
            addParkedScooter(streetBatcher, sx, -0.004, northLampZ - 0.18, 0.38, sx % 2 > 1 ? 'flowerRed' : 'mint');
          } else {
            addParkedBicycle(streetBatcher, sx, -0.004, northLampZ - 0.18, 1.48, sx % 2 > 1 ? 'flowerRed' : 'denim');
          }
          reserve(sx, northLampZ - 0.18, 0.72);
        }
      }

      // Cast-iron road manhole covers & curb storm drain grates
      const roadMidZ = (roadMinZ + roadMaxZ) * 0.5;
      for (let mx = swMinX + 5.5; mx <= swMaxX - 5.5; mx += 14.0) {
        const mz = roadMidZ + ((Math.round(mx) % 2 === 0 ? 1 : -1) * Math.min(1.6, (roadMaxZ - roadMinZ) * 0.22));
        streetBatcher.addCylinder('iron', mx, -0.140, -0.131, mz, 0.44, 0.44, 14);
        streetBatcher.addCylinder('steel', mx, -0.132, -0.129, mz, 0.38, 0.38, 14);
      }
      for (let gx = swMinX + 4.0; gx <= swMaxX - 4.0; gx += 12.5) {
        streetBatcher.addBox('iron', gx - 0.34, -0.139, roadMinZ + 0.04, gx + 0.34, -0.130, roadMinZ + 0.42, 0.8);
        if (bothSides) {
          streetBatcher.addBox('iron', gx - 0.34, -0.139, roadMaxZ - 0.42, gx + 0.34, -0.130, roadMaxZ - 0.04, 0.8);
        }
      }

      // Glowing Japanese sidewalk vending machines (iconic in Tokyo Yokocho!)
      if (style === 'style-c') {
        const vmZ = roadMinZ - 2.65;
        let vmIdx = 0;
        for (let vx = swMinX + 4.8; vx <= swMaxX - 4.8; vx += 14.5) {
          if (canPlace(vx, vmZ, 0.65, 1.1)) {
            const bodyMat: ShopMatKey = vmIdx % 2 === 0 ? 'trim' : 'flowerRed';
            vmIdx++;
            // Main cabinet + glowing drink display window + colorful drink rows + dark pickup chute
            streetBatcher.addBeveledBox(bodyMat, vx - 0.52, 0.0, vmZ - 0.34, vx + 0.52, 1.84, vmZ + 0.34, 0.02, 1.0);
            streetBatcher.addBox('lampGlobe', vx - 0.44, 0.88, vmZ + 0.32, vx + 0.44, 1.68, vmZ + 0.36, 1.0);
            streetBatcher.addBox('flowerRed', vx - 0.38, 1.44, vmZ + 0.365, vx + 0.38, 1.54, vmZ + 0.38, 0.8);
            streetBatcher.addBox('mint', vx - 0.38, 1.22, vmZ + 0.365, vx + 0.38, 1.32, vmZ + 0.38, 0.8);
            streetBatcher.addBox('denim', vx - 0.38, 1.00, vmZ + 0.365, vx + 0.38, 1.10, vmZ + 0.38, 0.8);
            streetBatcher.addBox('iron', vx - 0.38, 0.24, vmZ + 0.32, vx + 0.38, 0.62, vmZ + 0.36, 0.8);
            reserve(vx, vmZ, 0.78);
          }
        }
      }

      // Overhead urban utility poles + sagging catenary power cables (Tokyo, Mumbai, Chinese streets)
      if (style === 'style-c' || style === 'style-f' || style === 'style-g') {
        const poleZ = roadMinZ - 0.48;
        const poleXs: number[] = [];
        for (let px = swMinX + 3.2; px <= swMaxX - 3.2; px += 17.5) {
          if (canPlace(px, poleZ, 0.30, 0.65)) {
            poleXs.push(px);
            // Tapered concrete utility pole + transformer drum + 2 crossarms + ceramic insulators
            streetBatcher.addCylinder('curb', px, -0.01, 8.2, poleZ, 0.16, 0.11, 10);
            streetBatcher.addCylinder('iron', px, 6.2, 6.95, poleZ + 0.24, 0.18, 0.18, 10);
            for (const armY of [7.15, 7.85]) {
              streetBatcher.addBox('iron', px - 0.05, armY - 0.04, poleZ - 0.78, px + 0.05, armY + 0.04, poleZ + 0.78, 0.6);
              for (const oz of [-0.62, 0.62]) {
                streetBatcher.addCylinder('trim', px, armY + 0.04, armY + 0.16, poleZ + oz, 0.045, 0.035, 6);
              }
            }
            reserve(px, poleZ, 0.42);
          }
        }
        // Sagging catenary power cables connecting consecutive utility poles
        for (let pi = 0; pi < poleXs.length - 1; pi++) {
          const x0 = poleXs[pi];
          const x1 = poleXs[pi + 1];
          const segs = 6;
          for (const [armY, oz, sag] of [
            [7.98, -0.62, 0.55],
            [7.98, 0.62, 0.52],
            [7.28, -0.62, 0.68],
            [7.28, 0.62, 0.64],
          ] as [number, number, number][]) {
            for (let si = 0; si < segs; si++) {
              const t0 = si / segs;
              const t1 = (si + 1) / segs;
              const ax = x0 + (x1 - x0) * t0;
              const bx = x0 + (x1 - x0) * t1;
              const ay = armY - Math.sin(t0 * Math.PI) * sag;
              const by = armY - Math.sin(t1 * Math.PI) * sag;
              streetBatcher.addOrientedCylinder('iron', [ax, ay, poleZ + oz], [bx, by, poleZ + oz], 0.015, 0.015, 4);
            }
          }
        }
      }
    }

    // Potted bay laurels & chalkboard easels outside qualifying terrace entrances
    let chalkCount = 0;
    for (let eIdx = 0; eIdx < allWorldEntrances.length; eIdx++) {
      const ent = allWorldEntrances[eIdx];
      if (!ent.allowTerrace) continue;
      for (const side of [-1, 1]) {
        const px = ent.x + ent.ox * 0.42 + ent.rx * side * 1.08;
        const pz = ent.z + ent.oz * 0.42 + ent.rz * side * 1.08;
        if (canPlace(px, pz, 0.34, 0.28)) {
          addPottedLaurel(streetBatcher, streetFoliage, px, -0.004, pz, 301 + eIdx * 53 + side * 19, foliagePalette);
          reserve(px, pz, 0.44);
        }
      }
      if (chalkCount < 4) {
        const cx = ent.x + ent.ox * 1.55 + ent.rx * 1.25;
        const cz = ent.z + ent.oz * 1.55 + ent.rz * 1.25;
        if (canPlace(cx, cz, 0.45, 0.55)) {
          const yaw = Math.atan2(ent.ox, ent.oz) - 0.35;
          addChalkboardEasel(streetBatcher, cx, -0.004, cz, yaw);
          reserve(cx, cz, 0.58);
          chalkCount++;
        }
      }
    }

    // Sidewalk bistro tables along qualifying café/restaurant/pub storefronts
    for (const strip of terraceStrips) {
      const w = strip.x1 - strip.x0;
      if (w < 2.2) continue;
      const count = Math.max(1, Math.floor(w / 2.55));
      for (let i = 0; i < count; i++) {
        const tx = strip.x0 + 0.85 + ((w - 1.7) * (i + 0.5)) / count;
        const tz = strip.frontZ + strip.oz * 1.62;
        if (canPlace(tx, tz, 0.92, 1.05)) {
          const facing = (strip.side === 'north' ? 0 : Math.PI) + 0.08 * (i % 2 === 0 ? 1 : -1);
          addBistroTableSet(streetBatcher, tx, -0.004, tz, facing, style, true);
          reserve(tx, tz, 1.02);
          totalTables++;
        }
      }
    }
  }

  // Build streetscape & street furniture meshes using the base style set
  const baseMats = materials.getStyleSet(style);
  const streetMeshGroup = streetBatcher.buildMeshes(baseMats, {
    transparentKeys: ['vitrineGlass', 'upperGlass'],
    nonShadowKeys: ['street', 'crosswalk', 'warmGlow', 'lampGlobe'],
  });
  streetMeshGroup.name = 'street_ground_and_furniture';
  root.add(streetMeshGroup);

  const foliageGroup = streetFoliage.buildGroup(materials.barkMat, materials.foliageMat);
  foliageGroup.name = 'street_foliage';
  root.add(foliageGroup);

  // Merge all meshes sharing identical materials across the entire street into single draw calls!
  root.updateMatrixWorld(true);
  const mergedRoot = new THREE.Group();
  mergedRoot.name = 'street_root';

  interface MergeBucket {
    mat: THREE.Material;
    castShadow: boolean;
    receiveShadow: boolean;
    renderOrder: number;
    name: string;
    geos: THREE.BufferGeometry[];
  }
  const buckets = new Map<string, MergeBucket>();
  const toDispose: THREE.BufferGeometry[] = [];

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    const mat = mesh.material;
    const g = mesh.geometry;
    const attrKeys = Object.keys(g.attributes).sort().join(',');
    const indexed = g.index ? '1' : '0';
    const key = `${mat.uuid}|${mesh.castShadow ? 1 : 0}|${mesh.receiveShadow ? 1 : 0}|${mesh.renderOrder}|${indexed}|${attrKeys}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        mat,
        castShadow: mesh.castShadow,
        receiveShadow: mesh.receiveShadow,
        renderOrder: mesh.renderOrder,
        name: mesh.name || 'street_batch',
        geos: [],
      };
      buckets.set(key, bucket);
    }
    const cloned = g.clone();
    cloned.applyMatrix4(mesh.matrixWorld);
    bucket.geos.push(cloned);
    toDispose.push(g);
  });

  for (const bucket of buckets.values()) {
    const mergedGeo = bucket.geos.length === 1 ? bucket.geos[0] : mergeGeometries(bucket.geos, false);
    if (bucket.geos.length > 1) {
      for (const cg of bucket.geos) cg.dispose();
    }
    if (!mergedGeo) continue;
    const mesh = new THREE.Mesh(mergedGeo, bucket.mat);
    mesh.name = bucket.name;
    mesh.castShadow = bucket.castShadow;
    mesh.receiveShadow = bucket.receiveShadow;
    mesh.renderOrder = bucket.renderOrder;
    mergedRoot.add(mesh);
  }
  for (const g of toDispose) g.dispose();

  // Move all dynamic lights into world space under mergedRoot
  const worldPos = new THREE.Vector3();
  for (const dl of dynamicLights) {
    if (dl.light.parent) {
      dl.light.getWorldPosition(worldPos);
      dl.light.parent.remove(dl.light);
      dl.light.position.copy(worldPos);
    }
    mergedRoot.add(dl.light);
  }

  const sceneBounds = new THREE.Box3(
    new THREE.Vector3(swMinX, -0.28, northBackZ),
    new THREE.Vector3(swMaxX, maxY + 1.8, southBackZ)
  );

  void lighting;
  return {
    group: mergedRoot,
    bounds: sceneBounds,
    dynamicLights,
    stats: {
      stories: maxStories,
      vitrines: totalVitrines,
      tables: totalTables,
    },
  };
}
