import type { BuildingSpec } from '../project/procedural';
import type { StreetNeonMode } from '../project/street';

export const SETTLEMENT_SCALES = ['Village', 'Town'] as const;
export type SettlementScale = (typeof SETTLEMENT_SCALES)[number];

export const SETTLEMENT_SIZES = ['Compact', 'Standard', 'Sprawling'] as const;
export type SettlementSize = (typeof SETTLEMENT_SIZES)[number];

export type ParcelZone = 'core' | 'commercial' | 'residential' | 'riverside' | 'civic';

export interface SettlementParams {
  seed: number;
  scale: SettlementScale;
  size: SettlementSize;
  river: boolean;
  neon: StreetNeonMode;
  weathering: number;
}

export const DEFAULT_SETTLEMENT_PARAMS: SettlementParams = {
  seed: 20481,
  scale: 'Town',
  size: 'Standard',
  river: true,
  neon: 'Subtle',
  weathering: 25,
};

export type RoadKind = 'boulevard' | 'street' | 'alley' | 'riverside';

export interface RoadPolyline {
  id: string;
  pts: [number, number][];
  roadWidth: number;
  sidewalkWidth: number;
  kind: RoadKind;
  cobblestone?: boolean;
}

export interface RoadJunction {
  id: string;
  x: number;
  z: number;
  radius: number;
  cobblestone?: boolean;
}

export interface PlazaDef {
  id: string;
  cx: number;
  cz: number;
  width: number;
  depth: number;
  rotY: number;
  kind: 'square' | 'green' | 'park';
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
  x: number;
  zStart: number;
  zEnd: number;
  width: number;
  rotY: number;
  isFootbridge?: boolean;
}

export interface LandmarkDef {
  id: string;
  x: number;
  z: number;
  rotY: number;
  width: number;
  depth: number;
  height: number;
  kind: 'bell_tower' | 'clock_tower' | 'shrine' | 'pagoda';
  label: string;
}

export interface SettlementParcel {
  id: string;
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

export interface SettlementSpec extends SettlementParams {
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  riverDef: RiverDef;
  bridges: BridgeDef[];
  roads: RoadPolyline[];
  junctions: RoadJunction[];
  plazas: PlazaDef[];
  landmarks: LandmarkDef[];
  parcels: SettlementParcel[];
}

export function sampleRiverCenterZ(river: RiverDef, x: number): number {
  return (
    river.baseZ +
    river.amplitude * Math.sin(x * river.frequency + river.phase) +
    river.amplitude * 0.28 * Math.cos(x * river.frequency * 2.1 - river.phase * 0.6)
  );
}

export function sampleRiverSlope(river: RiverDef, x: number): number {
  const eps = 0.5;
  return (sampleRiverCenterZ(river, x + eps) - sampleRiverCenterZ(river, x - eps)) / (2 * eps);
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
