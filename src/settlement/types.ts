import type { BuildingSpec } from '../project/procedural';
import type { StreetNeonMode } from '../project/street';

export const SETTLEMENT_SCALES = ['Village', 'Town', 'City'] as const;
export type SettlementScale = (typeof SETTLEMENT_SCALES)[number];

export const SETTLEMENT_SIZES = ['Compact', 'Standard', 'Sprawling'] as const;
export type SettlementSize = (typeof SETTLEMENT_SIZES)[number];

export const ROAD_PATTERNS = ['Auto', 'Radial', 'Organic', 'Grid'] as const;
export type RoadPattern = (typeof ROAD_PATTERNS)[number];

export type ParcelZone = 'core' | 'commercial' | 'residential' | 'riverside' | 'civic';

export interface SettlementParams {
  seed: number;
  scale: SettlementScale;
  size: SettlementSize;
  pattern: RoadPattern;
  density: number;      // 20..100 (%)
  blockSize: number;    // 24..46 (m)
  heightScale: number;  // 60..160 (%)
  river: boolean;
  fog: boolean;
  neon: StreetNeonMode;
  weathering: number;
}

export const DEFAULT_SETTLEMENT_PARAMS: SettlementParams = {
  seed: 20481,
  scale: 'Town',
  size: 'Standard',
  pattern: 'Auto',
  density: 80,
  blockSize: 34,
  heightScale: 100,
  river: true,
  fog: false,
  neon: 'Subtle',
  weathering: 25,
};

export interface RoadNode {
  id: number;
  x: number;
  z: number;
  isHighway: boolean;
}

export interface RoadEdge {
  id: number;
  a: number;
  b: number;
  tier: 'highway' | 'street';
  width: number;
  isBridge: boolean;
}

export type BlockKind = 'urban' | 'square' | 'park' | 'island' | 'stadium' | 'tennis';

export interface UrbanBlock {
  id: string;
  /** Inset & corner-chamfered raised sidewalk/block polygon in CCW order (world X, Z) */
  poly: [number, number][];
  /** Un-chamfered inset polygon (used to compute exact street-corner vertices for corner buildings) */
  rawInsetPoly?: [number, number][];
  /** Raw road-centerline cycle polygon */
  outerPoly: [number, number][];
  cx: number;
  cz: number;
  area: number;
  kind: BlockKind;
  zone: ParcelZone;
  hasFountain?: boolean;
}

export interface RiverDef {
  enabled: boolean;
  baseZ: number;
  amplitude: number;
  frequency: number;
  phase: number;
  halfWidth: number;
  xMin: number;
  xMax: number;
}

export interface BridgeDef {
  id: string;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  width: number;
}

export interface LandmarkDef {
  id: string;
  x: number;
  z: number;
  rotY: number;
  width: number;
  depth: number;
  height: number;
  kind: 'bell_tower' | 'clock_tower' | 'pagoda' | 'shrine' | 'cathedral' | 'church' | 'hindu_temple';
  label: string;
}

export interface SettlementParcel {
  id: string;
  blockId: string;
  x: number;
  z: number;
  rotY: number;
  width: number;
  depth: number;
  zone: ParcelZone;
  attachLeft: boolean;
  attachRight: boolean;
  neighborLeftHeight?: number;
  neighborRightHeight?: number;
  neighborLeftDepth?: number;
  neighborRightDepth?: number;
  spec: BuildingSpec;
}

export interface SuperStadiumDef {
  x: number;
  z: number;
  rotY: number;
  rx: number;
  rz: number;
}

export interface SettlementSpec extends SettlementParams {
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  nodes: RoadNode[];
  edges: RoadEdge[];
  blocks: UrbanBlock[];
  riverDef: RiverDef;
  bridges: BridgeDef[];
  landmarks: LandmarkDef[];
  superStadium?: SuperStadiumDef;
  parcels: SettlementParcel[];
}

export function sampleRiverCenterZ(river: RiverDef, x: number): number {
  return (
    river.baseZ +
    river.amplitude * Math.sin(x * river.frequency + river.phase) +
    river.amplitude * 0.24 * Math.cos(x * river.frequency * 2.1 - river.phase * 0.5)
  );
}

export function computeSettlementMetrics(settlement: SettlementSpec): {
  buildings: number;
  spanMeters: number;
  bridges: number;
  shops: number;
} {
  let shops = 0;
  for (const p of settlement.parcels) {
    if (p.spec.business !== 'None') shops++;
    if (p.spec.secondBusiness && p.spec.secondBusiness !== 'None') shops++;
  }
  const spanX = Math.round(settlement.bounds.maxX - settlement.bounds.minX);
  const spanZ = Math.round(settlement.bounds.maxZ - settlement.bounds.minZ);
  return {
    buildings: settlement.parcels.length + settlement.landmarks.length,
    spanMeters: Math.max(spanX, spanZ),
    bridges: settlement.bridges.length,
    shops,
  };
}
