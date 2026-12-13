import * as THREE from 'three/webgpu';
import { WeaponMatKey } from './materials';
import {
  buildModularPartsGroup,
  lodSegs,
  ModularPartSpec,
  seededPrng,
  WeaponPartBatcher,
} from './partBatcher';
import {
  MeleeArchetype,
  WeaponCollisionBox,
  WeaponSocket,
  WeaponSpec,
} from './types';

export interface MeleeRawBuild {
  root: THREE.Group;
  parts: Map<string, THREE.Group>;
  partInfos: { name: string; role: string; animatable: boolean; explodeOffset: [number, number, number]; triangles: number }[];
  sockets: WeaponSocket[];
  collisions: WeaponCollisionBox[];
  usedSlots: Set<string>;
}

/**
 * Adds a lofted sharp-edged blade along +X from x0 to x1 with diamond or single-edge katana cross section.
 */
function addLoftedBlade(
  batcher: WeaponPartBatcher,
  mat: WeaponMatKey,
  x0: number,
  x1: number,
  baseHalfH: number,
  halfThick: number,
  opts: {
    curveUp?: number;
    taper?: number;
    singleEdge?: boolean;
    serrated?: boolean;
    segments?: number;
  } = {}
): { tipX: number; tipY: number } {
  const segs = opts.segments ?? lodSegs(batcher.lod, 18, 10, 6);
  const curveUp = opts.curveUp ?? 0;
  const taper = opts.taper ?? 0.72;
  const singleEdge = opts.singleEdge ?? false;
  const serrated = opts.serrated ?? false;
  const len = Math.max(0.05, x1 - x0);

  interface Ring {
    top: [number, number, number];
    bot: [number, number, number];
    rightRidge: [number, number, number];
    leftRidge: [number, number, number];
  }

  const rings: Ring[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = x0 + t * len;
    const cy = curveUp * t * t;
    // Smooth taper into a keen point in the last 18% of blade length
    let widthScale = 1 - (1 - taper) * t;
    let thickScale = 1 - 0.55 * t;
    if (t > 0.82) {
      const tipF = (t - 0.82) / 0.18;
      widthScale *= Math.max(0.03, 1 - tipF * tipF);
      thickScale *= Math.max(0.05, 1 - tipF * 0.92);
    }

    let hhTop = baseHalfH * widthScale;
    let hhBot = baseHalfH * widthScale;
    if (serrated && t > 0.12 && t < 0.76 && i % 2 === 1) {
      hhTop *= 1.24;
    }

    const hz = Math.max(0.0005, halfThick * thickScale);
    const ridgeY = singleEdge ? cy + hhTop * 0.48 : cy;

    rings.push({
      top: [x, cy + hhTop, 0],
      bot: [x, cy - hhBot, 0],
      rightRidge: [x, ridgeY, hz],
      leftRidge: [x, ridgeY, -hz],
    });
  }

  for (let i = 0; i < segs; i++) {
    const a = rings[i];
    const b = rings[i + 1];
    // Upper-right bevel
    batcher.addQuad(mat, a.rightRidge, b.rightRidge, b.top, a.top, 0.2, 0.2);
    // Lower-right bevel
    batcher.addQuad(mat, a.bot, b.bot, b.rightRidge, a.rightRidge, 0.2, 0.2);
    // Upper-left bevel
    batcher.addQuad(mat, a.top, b.top, b.leftRidge, a.leftRidge, 0.2, 0.2);
    // Lower-left bevel
    batcher.addQuad(mat, a.leftRidge, b.leftRidge, b.bot, a.bot, 0.2, 0.2);
  }

  // Close base tang cap
  const r0 = rings[0];
  batcher.addQuad(mat, r0.top, r0.leftRidge, r0.bot, r0.rightRidge, 0.1, 0.1);
  // Close needle tip
  const tip = rings[segs];
  const tipPoint: [number, number, number] = [x1 + 0.008, curveUp, 0];
  batcher.addTriangleUV(mat, tip.top, tip.rightRidge, tipPoint, [0, 0], [1, 0], [0.5, 1]);
  batcher.addTriangleUV(mat, tip.rightRidge, tip.bot, tipPoint, [0, 0], [1, 0], [0.5, 1]);
  batcher.addTriangleUV(mat, tip.bot, tip.leftRidge, tipPoint, [0, 0], [1, 0], [0.5, 1]);
  batcher.addTriangleUV(mat, tip.leftRidge, tip.top, tipPoint, [0, 0], [1, 0], [0.5, 1]);

  return { tipX: tipPoint[0], tipY: tipPoint[1] };
}

export function buildMelee(
  spec: WeaponSpec,
  materials: Record<WeaponMatKey, THREE.Material>
): MeleeRawBuild {
  const arch = spec.archetype as MeleeArchetype;
  const rand = seededPrng(spec.seed + 4242);
  const lod = spec.lod;

  const bladeB = new WeaponPartBatcher(lod);
  const guardB = new WeaponPartBatcher(lod);
  const gripB = new WeaponPartBatcher(lod);
  const pommelB = new WeaponPartBatcher(lod);
  const energyB = new WeaponPartBatcher(lod);

  const gripLen = Math.max(0.11, Math.min(0.9, spec.gripLengthCm / 100));
  const bladeLen = Math.max(0.12, Math.min(1.25, spec.bladeLengthCm / 100));
  const bladeW = Math.max(0.02, Math.min(0.14, spec.bladeWidthCm / 100));
  const bladeT = Math.max(0.004, Math.min(0.025, spec.bladeThicknessCm / 100));

  const isLongHaft = arch === 'battle-axe' || arch === 'war-hammer';
  // Primary hand grip centered at x = 0!
  // For swords/knives: grip spans [-gripLen*0.58 .. +gripLen*0.42]
  // For axes/hammers: primary hand near back-mid of haft, head mounted further along +X
  const gripStartX = isLongHaft ? -gripLen * 0.35 : -gripLen * 0.56;
  const gripEndX = isLongHaft ? gripLen * 0.65 : gripLen * 0.44;
  const gripR = isLongHaft ? 0.0175 : arch === 'combat-knife' ? 0.0155 : 0.0165;

  const seedAccentBand = rand() > 0.4;

  // =========================================================================
  // 1. GRIP / HAFT (Centered around Origin (0,0,0))
  // =========================================================================
  const gripMat: WeaponMatKey =
    spec.gripStyle === 'wood'
      ? 'wood'
      : spec.gripStyle === 'polymer-ribbed'
        ? 'polymer'
        : spec.gripStyle === 'tech-spine'
          ? 'receiver'
          : 'grip';

  if (isLongHaft) {
    // Sturdy weapon haft / shaft with ergonomic oval grip zone
    gripB.addCylinderX(spec.gripStyle === 'wood' ? 'wood' : 'polymer', gripStartX, gripEndX, 0, 0, gripR, gripR * 1.06);
    // Leather/grip wrap zones for both hands
    const wrap0Start = Math.max(gripStartX + 0.03, -0.09);
    const wrap0End = Math.min(gripEndX - 0.14, 0.09);
    if (wrap0End > wrap0Start) {
      gripB.addCylinderX('grip', wrap0Start, wrap0End, 0, 0, gripR * 1.09, gripR * 1.09);
      if (lod < 2) {
        for (let x = wrap0Start + 0.008; x < wrap0End - 0.006; x += 0.016) {
          gripB.addCylinderX('accent', x, x + 0.0035, 0, 0, gripR * 1.13, gripR * 1.13, 12);
        }
      }
    }
    // Reinforced metal collar under axe/hammer head
    gripB.addCylinderX('barrelSteel', gripEndX - 0.06, gripEndX + 0.02, 0, 0, gripR * 1.24, gripR * 1.28);
    if (seedAccentBand) {
      gripB.addCylinderX('brass', gripEndX - 0.066, gripEndX - 0.054, 0, 0, gripR * 1.32, gripR * 1.32);
    }
  } else {
    // Sword / Knife hilt with oval cross-section & wrap rings
    gripB.addMachinedBox(gripMat, gripStartX, -gripR * 1.05, -gripR * 0.78, gripEndX, gripR * 1.05, gripR * 0.78, 0.006);
    if (spec.gripStyle === 'cord-wrap' || spec.gripStyle === 'leather') {
      const step = lod === 0 ? 0.014 : 0.024;
      for (let x = gripStartX + 0.01; x < gripEndX - 0.008; x += step) {
        gripB.addMachinedBox(
          spec.gripStyle === 'cord-wrap' ? 'accent' : 'grip',
          x,
          -gripR * 1.14,
          -gripR * 0.86,
          x + step * 0.52,
          gripR * 1.14,
          gripR * 0.86,
          0.0025
        );
      }
    } else if (spec.gripStyle === 'tech-spine') {
      gripB.addBox('emissive', gripStartX + 0.015, -0.004, -gripR * 0.84, gripEndX - 0.015, 0.004, gripR * 0.84, 0.1);
    }
  }

  // =========================================================================
  // 2. POMMEL
  // =========================================================================
  const pomX = gripStartX;
  if (spec.pommelStyle === 'wheel') {
    pommelB.addCylinderZ('brass', pomX - 0.022, 0, -0.016, 0.016, 0.028, 0.028, lodSegs(lod, 20, 12, 8));
    pommelB.addCylinderZ('accent', pomX - 0.022, 0, -0.018, 0.018, 0.014, 0.014, 12);
  } else if (spec.pommelStyle === 'spiked') {
    pommelB.addCylinderX('barrelSteel', pomX - 0.024, pomX + 0.004, 0, 0, gripR * 1.35, gripR * 1.15);
    pommelB.addCylinderX('chrome', pomX - 0.072, pomX - 0.024, 0, 0, 0.002, gripR * 1.1, lodSegs(lod, 12, 8, 6));
  } else if (spec.pommelStyle === 'ring') {
    pommelB.addCylinderX('receiver', pomX - 0.018, pomX + 0.004, 0, 0, gripR * 1.2, gripR * 1.1);
    // Tactical karambit / pommel finger ring
    const ringCX = pomX - 0.036;
    const rSegs = lodSegs(lod, 16, 10, 8);
    for (let i = 0; i < rSegs; i++) {
      const a0 = (i / rSegs) * Math.PI * 2;
      const a1 = ((i + 1) / rSegs) * Math.PI * 2;
      pommelB.addOrientedCylinder(
        'barrelSteel',
        [ringCX + Math.cos(a0) * 0.022, Math.sin(a0) * 0.022, 0],
        [ringCX + Math.cos(a1) * 0.022, Math.sin(a1) * 0.022, 0],
        0.0055,
        0.0055,
        8
      );
    }
  } else if (spec.pommelStyle === 'hex-tech') {
    pommelB.addCylinderX('receiver', pomX - 0.038, pomX + 0.004, 0, 0, gripR * 1.32, gripR * 1.2, 6);
    energyB.addCylinderX('emissive', pomX - 0.042, pomX - 0.034, 0, 0, gripR * 0.72, gripR * 0.72, 6);
  } else {
    pommelB.addCylinderX('brass', pomX - 0.042, pomX + 0.004, 0, 0, gripR * 0.9, gripR * 1.32, lodSegs(lod, 16, 10, 8));
  }

  // =========================================================================
  // 3. GUARD / COLLAR & BLADE / HEAD
  // =========================================================================
  let bladeBaseX = gripEndX;
  let bladeTipX = gripEndX + bladeLen;
  let bladeTipY = 0;
  let impactPoint: [number, number, number] = [gripEndX + bladeLen * 0.72, 0, 0];
  let trailStart: [number, number, number] = [gripEndX + 0.05, 0, 0];
  let trailEnd: [number, number, number] = [gripEndX + bladeLen, 0, 0];
  let headHalfH = bladeW;

  if (arch === 'sword' || arch === 'combat-knife') {
    const guardThick = arch === 'combat-knife' ? 0.012 : 0.02;
    const guardHalfH = arch === 'combat-knife' ? 0.038 : 0.095;
    const gX0 = gripEndX;
    const gX1 = gripEndX + guardThick;
    bladeBaseX = gX1;

    if (spec.guardStyle === 'cross') {
      guardB.addMachinedBox('brass', gX0, -guardHalfH, -0.016, gX1, guardHalfH, 0.016, 0.003);
      guardB.addSphere('accent', (gX0 + gX1) * 0.5, guardHalfH + 0.004, 0, 0.013, 12, 10);
      guardB.addSphere('accent', (gX0 + gX1) * 0.5, -guardHalfH - 0.004, 0, 0.013, 12, 10);
    } else if (spec.guardStyle === 'tsuba') {
      const r = arch === 'combat-knife' ? 0.032 : 0.046;
      guardB.addCylinderX('brass', gX0, gX1 * 0.99, 0, 0, r, r, lodSegs(lod, 24, 14, 10));
      guardB.addCylinderX('accent', gX1 - 0.003, gX1 + 0.022, 0, 0, 0.018, 0.016, 12);
    } else if (spec.guardStyle === 'swept') {
      guardB.addExtrudedXY(
        'brass',
        [
          [gX0, -0.022],
          [gX1, -0.022],
          [gX1 + 0.045, -guardHalfH * 1.08],
          [gX0 + 0.025, -guardHalfH * 1.05],
          [gX0 - 0.008, 0],
          [gX0 + 0.025, guardHalfH * 1.05],
          [gX1 + 0.045, guardHalfH * 1.08],
          [gX1, 0.022],
          [gX0, 0.022],
        ],
        0.026,
        0,
        0.0025
      );
    } else if (spec.guardStyle === 'knuckle') {
      guardB.addMachinedBox('receiver', gX0, -guardHalfH * 0.6, -0.015, gX1, guardHalfH * 0.65, 0.015, 0.002);
      // Protective knuckle bow looping back to pommel
      guardB.addTube(
        'receiver',
        [
          [gX0 + 0.005, -guardHalfH * 0.55, 0],
          [gripEndX - 0.02, -0.068, 0],
          [0, -0.072, 0],
          [gripStartX + 0.015, -0.056, 0],
          [gripStartX, -0.016, 0],
        ],
        0.007,
        lodSegs(lod, 18, 10, 6),
        8
      );
    } else {
      // Minimal bolster collar
      guardB.addMachinedBox('receiver', gX0, -bladeW * 0.68, -0.014, gX1, bladeW * 0.68, 0.014, 0.002);
    }

    // Blade Geometry
    const isKatana = spec.bladeProfile === 'katana';
    const isBroad = spec.bladeProfile === 'broadsword';
    const isEnergy = spec.bladeProfile === 'energy-split';
    const isSerrated = spec.bladeProfile === 'serrated';

    const effectiveHalfW = bladeW * (isBroad ? 0.65 : isKatana ? 0.44 : 0.5);
    headHalfH = Math.max(effectiveHalfW, guardHalfH);

    if (isEnergy) {
      // Split twin-prong metallic chassis with glowing plasma blade core!
      const tipInfo = addLoftedBlade(bladeB, 'receiver', bladeBaseX, bladeBaseX + bladeLen * 0.85, effectiveHalfW * 0.72, bladeT * 0.55, {
        taper: 0.55,
      });
      // Outer glowing plasma edge envelope
      addLoftedBlade(energyB, 'emissive', bladeBaseX + 0.02, bladeBaseX + bladeLen, effectiveHalfW * 1.15, bladeT * 0.25, {
        taper: 0.78,
      });
      // Emitter capacitor housing at ricasso
      energyB.addMachinedBox('accent', bladeBaseX, -effectiveHalfW * 1.15, -0.014, bladeBaseX + 0.07, effectiveHalfW * 1.15, 0.014, 0.002);
      bladeTipX = bladeBaseX + bladeLen + 0.008;
      bladeTipY = tipInfo.tipY;
    } else {
      const tipInfo = addLoftedBlade(bladeB, 'bladeSteel', bladeBaseX, bladeBaseX + bladeLen, effectiveHalfW, bladeT * 0.5, {
        curveUp: isKatana ? bladeLen * 0.068 : 0,
        taper: isBroad ? 0.84 : isKatana ? 0.76 : 0.68,
        singleEdge: isKatana,
        serrated: isSerrated,
      });
      bladeTipX = tipInfo.tipX;
      bladeTipY = tipInfo.tipY;

      // Fuller (blood groove) machined recess along blade spine
      if (spec.fuller && lod < 2) {
        const fullerEnd = bladeBaseX + bladeLen * 0.66;
        bladeB.addBox('railDark', bladeBaseX + 0.025, -effectiveHalfW * 0.14, -bladeT * 0.52, fullerEnd, effectiveHalfW * 0.14, bladeT * 0.52, 0.15);
      }
    }

    impactPoint = [bladeBaseX + bladeLen * 0.74, bladeTipY * 0.55, 0];
    trailStart = [bladeBaseX + 0.03, 0, 0];
    trailEnd = [bladeTipX, bladeTipY, 0];
  } else if (arch === 'battle-axe') {
    const headX0 = gripEndX - 0.04;
    const headX1 = gripEndX + Math.min(0.24, Math.max(0.11, bladeLen * 0.35));
    const axeH = Math.max(0.11, Math.min(0.28, bladeW * 2.4));
    const isDouble = spec.bladeProfile === 'double-bit';
    const isEnergy = spec.bladeProfile === 'energy-split';
    headHalfH = axeH;

    // Socketed axe eye wrapping the haft
    guardB.addMachinedBox('receiver', headX0, -0.036, -0.024, headX0 + 0.072, 0.036, 0.024, 0.004);
    guardB.addCylinderZ('brass', headX0 + 0.036, 0, -0.027, 0.027, 0.008, 0.008, 10);

    // Primary downward bearded axe blade (facing -Y)
    const addAxeBit = (signY: number) => {
      const bitPoints: [number, number][] = [
        [headX0 + 0.008, signY * 0.024],
        [headX0 + 0.068, signY * 0.024],
        [headX1 + 0.015, signY * (axeH * 0.78)],
        [headX1 - 0.012, signY * axeH],
        [headX0 - 0.024, signY * (axeH * 0.92)],
        [headX0 - 0.038, signY * (axeH * 0.64)],
      ];
      bladeB.addExtrudedXY('bladeSteel', bitPoints, bladeT * 1.1, 0, 0.0025);
      // Sharpened leading edge bevel strip
      const edgePts: [number, number][] = [
        [headX1 + 0.012, signY * (axeH * 0.75)],
        [headX1 + 0.028, signY * (axeH * 0.86)],
        [headX1 - 0.01, signY * (axeH * 1.07)],
        [headX0 - 0.036, signY * (axeH * 0.96)],
        [headX0 - 0.024, signY * (axeH * 0.88)],
        [headX1 - 0.012, signY * (axeH * 0.96)],
      ];
      bladeB.addExtrudedXY(isEnergy ? 'emissive' : 'chrome', edgePts, bladeT * 0.36, 0, 0.0006);
    };

    addAxeBit(-1);
    if (isDouble) {
      addAxeBit(1);
    } else {
      // Rear armor-piercing war spike on +Y side
      bladeB.addExtrudedXY(
        'barrelSteel',
        [
          [headX0 + 0.014, 0.026],
          [headX0 + 0.056, 0.026],
          [headX0 + 0.024, axeH * 0.72],
        ],
        bladeT * 1.1,
        0,
        0.002
      );
    }

    // Top thrusting finial spear tip at end of haft
    bladeB.addCylinderX('chrome', gripEndX + 0.01, gripEndX + 0.11, 0, 0, 0.014, 0.001, lodSegs(lod, 8, 6, 4));

    bladeBaseX = headX0;
    bladeTipX = gripEndX + 0.11;
    bladeTipY = 0;
    impactPoint = [(headX0 + headX1) * 0.5, -axeH * 0.88, 0];
    trailStart = [headX0 - 0.02, -axeH * 0.9, 0];
    trailEnd = [headX1 + 0.02, -axeH * 0.85, 0];
  } else {
    // WAR HAMMER
    const headX0 = gripEndX - 0.045;
    const headX1 = gripEndX + 0.055;
    const headCX = (headX0 + headX1) * 0.5;
    const hammerReach = Math.max(0.09, Math.min(0.22, bladeW * 2.1));
    const faceR = Math.max(0.036, Math.min(0.072, bladeW * 0.75));
    const isEnergy = spec.bladeProfile === 'energy-split';
    headHalfH = hammerReach;

    // Central heavy collar block
    guardB.addMachinedBox('receiver', headX0, -0.055, -faceR * 0.76, headX1, 0.055, faceR * 0.76, 0.005);
    // Primary striking head (-Y side) with octagonal chamfered impact face
    bladeB.addCylinder('barrelSteel', headCX, -hammerReach * 0.82, -0.045, 0, faceR * 0.92, faceR * 0.74, 8);
    bladeB.addCylinder('chrome', headCX, -hammerReach, -hammerReach * 0.8, 0, faceR, faceR * 0.92, 8);
    // Impact studs on face
    if (lod < 2) {
      for (const sx of [-0.018, 0.018]) {
        for (const sz of [-0.018, 0.018]) {
          bladeB.addCylinder('accent', headCX + sx, -hammerReach - 0.008, -hammerReach, sz, 0.006, 0.008, 6);
        }
      }
    }

    // Opposite side: either twin hammer face, rocket thruster, or armor-piercing spike
    if (isEnergy) {
      // Sci-Fi rocket-boosted thruster housing on +Y!
      bladeB.addCylinder('receiver', headCX, 0.045, hammerReach * 0.85, 0, faceR * 0.8, faceR * 0.95, 8);
      energyB.addCylinder('emissive', headCX, hammerReach * 0.78, hammerReach * 0.92, 0, faceR * 0.62, faceR * 0.62, 12);
      energyB.addBox('emissive', headX0 - 0.003, -0.028, -faceR * 0.78, headX1 + 0.003, 0.028, faceR * 0.78, 0.1);
    } else if (spec.bladeProfile === 'double-bit') {
      bladeB.addCylinder('barrelSteel', headCX, 0.045, hammerReach * 0.82, 0, faceR * 0.74, faceR * 0.92, 8);
      bladeB.addCylinder('chrome', headCX, hammerReach * 0.8, hammerReach, 0, faceR * 0.92, faceR, 8);
    } else {
      // Curved Lucerne armor-piercing beak
      bladeB.addExtrudedXY(
        'barrelSteel',
        [
          [headCX - 0.024, 0.048],
          [headCX + 0.024, 0.048],
          [headCX + 0.005, hammerReach * 0.98],
          [headCX - 0.022, hammerReach * 0.78],
        ],
        0.028,
        0,
        0.0025
      );
    }

    // Top crown spike
    bladeB.addCylinderX('brass', headX1, headX1 + 0.085, 0, 0, 0.018, 0.002, 8);

    bladeBaseX = headX0;
    bladeTipX = headX1 + 0.085;
    bladeTipY = 0;
    impactPoint = [headCX, -hammerReach - 0.008, 0];
    trailStart = [headCX, -hammerReach, 0];
    trailEnd = [headCX, hammerReach, 0];
  }

  // =========================================================================
  // ASSEMBLE MODULAR PARTS
  // =========================================================================
  const partSpecs: ModularPartSpec[] = [
    { name: 'SM_Grip', role: isLongHaft ? 'Haft / Shaft' : 'Hilt Grip', animatable: false, explodeOffset: [0, 0, 0], batcher: gripB },
    { name: 'SM_Guard', role: isLongHaft ? 'Head Collar / Eye' : 'Crossguard / Bolster', animatable: false, explodeOffset: [0.055, 0, 0], batcher: guardB },
    { name: isLongHaft ? 'SM_Head' : 'SM_Blade', role: isLongHaft ? 'Striking Head' : 'Forged Blade', animatable: false, explodeOffset: [0.14, 0, 0], batcher: bladeB },
    { name: 'SM_Pommel', role: 'Counterweight Pommel', animatable: false, explodeOffset: [-0.085, 0, 0], batcher: pommelB },
    { name: 'SM_EnergyCore', role: 'Plasma / VFX Core', animatable: true, explodeOffset: [0.17, 0.04, 0], batcher: energyB },
  ];

  const { root, parts, partInfos, usedSlots } = buildModularPartsGroup(partSpecs, materials);

  // =========================================================================
  // UE5 MELEE COMBAT SOCKETS (For AnimNotifyState_Trail & Capsule Trace!)
  // =========================================================================
  const sockets: WeaponSocket[] = [
    {
      name: 'SOCKET_Grip',
      role: 'grip',
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      color: '#10b981',
    },
    {
      name: 'SOCKET_BladeBase',
      role: 'blade-base',
      position: [bladeBaseX, 0, 0],
      rotation: [0, 0, 0],
      color: '#3b82f6',
    },
    {
      name: 'SOCKET_BladeTip',
      role: 'blade-tip',
      position: [bladeTipX, bladeTipY, 0],
      rotation: [0, 0, 0],
      color: '#ef4444',
    },
    {
      name: 'SOCKET_TrailStart',
      role: 'trail',
      position: trailStart,
      rotation: [0, 0, 0],
      color: '#a855f7',
    },
    {
      name: 'SOCKET_TrailEnd',
      role: 'trail',
      position: trailEnd,
      rotation: [0, 0, 0],
      color: '#ec4899',
    },
    {
      name: 'SOCKET_ImpactPoint',
      role: 'impact',
      position: impactPoint,
      rotation: [0, 0, 0],
      color: '#f59e0b',
    },
  ];

  // Add off-hand socket for two-handed grips (longswords, battle axes, war hammers)
  if (gripLen >= 0.24) {
    sockets.push({
      name: 'SOCKET_LeftHand',
      role: 'offhand',
      position: [isLongHaft ? gripEndX * 0.45 : gripStartX + 0.06, 0, 0],
      rotation: [0, 0, 0],
      color: '#14b8a6',
    });
  }

  // =========================================================================
  // UE5 SIMPLE COLLISION HULLS
  // =========================================================================
  const bladeUbxHeight = isLongHaft
    ? Math.max(0.06, headHalfH * 2.05)
    : Math.max(0.036, bladeW * 1.45 + Math.abs(bladeTipY));

  const collisions: WeaponCollisionBox[] = [
    {
      name: 'UBX_Handle_01',
      center: [(gripStartX - 0.04 + gripEndX) * 0.5, 0, 0],
      size: [Math.max(0.08, gripEndX - (gripStartX - 0.04)), gripR * 2.8, gripR * 2.6],
    },
    {
      name: isLongHaft ? 'UBX_WeaponHead_02' : 'UBX_Blade_02',
      center: [(bladeBaseX + bladeTipX) * 0.5, bladeTipY * 0.5, 0],
      size: [
        Math.max(0.08, bladeTipX - bladeBaseX),
        bladeUbxHeight,
        Math.max(0.022, isLongHaft ? 0.085 : bladeT * 3.0),
      ],
    },
  ];

  return { root, parts, partInfos, sockets, collisions, usedSlots };
}
