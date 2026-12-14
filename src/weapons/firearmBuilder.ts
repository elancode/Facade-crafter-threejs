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
  FirearmArchetype,
  WeaponCollisionBox,
  WeaponSocket,
  WeaponSpec,
} from './types';

export interface FirearmRawBuild {
  root: THREE.Group;
  parts: Map<string, THREE.Group>;
  partInfos: { name: string; role: string; animatable: boolean; explodeOffset: [number, number, number]; triangles: number }[];
  sockets: WeaponSocket[];
  collisions: WeaponCollisionBox[];
  usedSlots: Set<string>;
}

interface ArchetypeLayout {
  isHandgun: boolean;
  isRevolver: boolean;
  isShotgun: boolean;
  isRailgun: boolean;
  isLMG: boolean;
  isSniper: boolean;
  recMinX: number;
  recMaxX: number;
  recBotY: number;
  recTopY: number;
  recHalfW: number;
  barrelY: number;
  barrelRadius: number;
  magX: number;
  gripX: number;
  gripY: number;
  handguardLenFrac: number;
}

function getArchetypeLayout(arch: FirearmArchetype, spec: WeaponSpec): ArchetypeLayout {
  const isBullpup = spec.receiverStyle === 'bullpup' && !['pistol', 'revolver', 'shotgun'].includes(arch);
  switch (arch) {
    case 'pistol':
      return {
        isHandgun: true,
        isRevolver: false,
        isShotgun: false,
        isRailgun: false,
        isLMG: false,
        isSniper: false,
        recMinX: -0.045,
        recMaxX: 0.145,
        recBotY: 0.042,
        recTopY: 0.088,
        recHalfW: 0.0155,
        barrelY: 0.072,
        barrelRadius: 0.0082,
        magX: -0.006,
        gripX: 0,
        gripY: 0,
        handguardLenFrac: 0,
      };
    case 'revolver':
      return {
        isHandgun: true,
        isRevolver: true,
        isShotgun: false,
        isRailgun: false,
        isLMG: false,
        isSniper: false,
        recMinX: -0.032,
        recMaxX: 0.105,
        recBotY: 0.036,
        recTopY: 0.095,
        recHalfW: 0.014,
        barrelY: 0.078,
        barrelRadius: 0.0095,
        magX: 0.052,
        gripX: 0,
        gripY: 0,
        handguardLenFrac: 0,
      };
    case 'smg':
      return {
        isHandgun: false,
        isRevolver: false,
        isShotgun: false,
        isRailgun: false,
        isLMG: false,
        isSniper: false,
        recMinX: -0.065,
        recMaxX: 0.165,
        recBotY: 0.046,
        recTopY: 0.114,
        recHalfW: 0.0195,
        barrelY: 0.084,
        barrelRadius: 0.009,
        magX: isBullpup ? -0.035 : 0.092,
        gripX: 0,
        gripY: 0,
        handguardLenFrac: 0.72,
      };
    case 'shotgun':
      return {
        isHandgun: false,
        isRevolver: false,
        isShotgun: true,
        isRailgun: false,
        isLMG: false,
        isSniper: false,
        recMinX: -0.06,
        recMaxX: 0.195,
        recBotY: 0.048,
        recTopY: 0.118,
        recHalfW: 0.021,
        barrelY: 0.098,
        barrelRadius: 0.0125,
        magX: 0.11,
        gripX: 0,
        gripY: 0,
        handguardLenFrac: 0.62,
      };
    case 'sniper-rifle':
      return {
        isHandgun: false,
        isRevolver: false,
        isShotgun: false,
        isRailgun: false,
        isLMG: false,
        isSniper: true,
        recMinX: -0.085,
        recMaxX: 0.225,
        recBotY: 0.048,
        recTopY: 0.122,
        recHalfW: 0.0215,
        barrelY: 0.092,
        barrelRadius: 0.012,
        magX: isBullpup ? -0.048 : 0.125,
        gripX: 0,
        gripY: 0,
        handguardLenFrac: 0.54,
      };
    case 'scifi-railgun':
      return {
        isHandgun: false,
        isRevolver: false,
        isShotgun: false,
        isRailgun: true,
        isLMG: false,
        isSniper: false,
        recMinX: -0.09,
        recMaxX: 0.23,
        recBotY: 0.044,
        recTopY: 0.132,
        recHalfW: 0.025,
        barrelY: 0.094,
        barrelRadius: 0.011,
        magX: isBullpup ? -0.05 : 0.125,
        gripX: 0,
        gripY: 0,
        handguardLenFrac: 0.78,
      };
    case 'lmg':
      return {
        isHandgun: false,
        isRevolver: false,
        isShotgun: false,
        isRailgun: false,
        isLMG: true,
        isSniper: false,
        recMinX: -0.085,
        recMaxX: 0.255,
        recBotY: 0.046,
        recTopY: 0.138,
        recHalfW: 0.028,
        barrelY: 0.096,
        barrelRadius: 0.0125,
        magX: 0.14,
        gripX: 0,
        gripY: 0,
        handguardLenFrac: 0.65,
      };
    case 'assault-rifle':
    default:
      return {
        isHandgun: false,
        isRevolver: false,
        isShotgun: false,
        isRailgun: false,
        isLMG: false,
        isSniper: false,
        recMinX: -0.075,
        recMaxX: 0.205,
        recBotY: 0.048,
        recTopY: 0.12,
        recHalfW: 0.0205,
        barrelY: 0.091,
        barrelRadius: 0.0098,
        magX: isBullpup ? -0.042 : 0.118,
        gripX: 0,
        gripY: 0,
        handguardLenFrac: 0.68,
      };
  }
}

function buildRPGLauncher(
  spec: WeaponSpec,
  materials: Record<WeaponMatKey, THREE.Material>
): FirearmRawBuild {
  const lod = spec.lod;
  const rand = seededPrng(spec.seed + 7007);
  const segs = lodSegs(lod, 24, 14, 8);

  const tubeB = new WeaponPartBatcher(lod);
  const venturiB = new WeaponPartBatcher(lod);
  const heatshieldB = new WeaponPartBatcher(lod);
  const warheadB = new WeaponPartBatcher(lod);
  const gripB = new WeaponPartBatcher(lod);
  const triggerB = new WeaponPartBatcher(lod);
  const opticB = new WeaponPartBatcher(lod);

  const tubeY = 0.088;
  const tubeR = 0.0235;
  const tubeFrontLen = Math.max(0.28, Math.min(0.68, (spec.barrelLengthCm / 100) * 0.72));
  const tubeBackX = -0.46;
  const tubeFrontX = 0.06 + tubeFrontLen;
  const venturiBackX = tubeBackX - 0.14;
  const isWoodShield = spec.handguard === 'wood' || spec.finish === 'chrome-walnut' || spec.finish === 'battle-worn';
  const shieldMat: WeaponMatKey = isWoodShield ? 'wood' : 'polymer';
  const isEnergyWarhead = spec.magazine === 'energy-cell' || spec.finish === 'cyber-neon';
  const isTandem = spec.magazine === 'extended' || rand() > 0.65;

  // 1. MAIN LAUNCH TUBE & COMBUSTION CHAMBER (SM_Barrel)
  tubeB.addHollowTubeX('barrelSteel', tubeBackX, tubeFrontX, tubeY, 0, tubeR, tubeR * 0.78, segs);
  // Central widened combustion chamber swell
  tubeB.addCylinderX('receiver', -0.22, 0.06, tubeY, 0, tubeR * 1.24, tubeR * 1.24, segs);
  // Front & rear tapered transitions into combustion chamber
  tubeB.addCylinderX('receiver', -0.26, -0.22, tubeY, 0, tubeR * 1.02, tubeR * 1.24, segs);
  tubeB.addCylinderX('receiver', 0.06, 0.10, tubeY, 0, tubeR * 1.24, tubeR * 1.02, segs);
  // Reinforced muzzle collar & locking notch at front of launch tube
  tubeB.addHollowTubeX('railDark', tubeFrontX - 0.028, tubeFrontX + 0.008, tubeY, 0, tubeR * 1.22, tubeR * 0.8, segs);
  // Firing mechanism housing block directly under tube above pistol grip
  tubeB.addMachinedBox('receiver', -0.045, 0.036, -0.017, 0.068, tubeY - tubeR * 0.65, 0.017, 0.0025);
  // Sling swivel loops
  tubeB.addCylinderZ('railDark', -0.36, tubeY - tubeR - 0.012, -0.01, 0.01, 0.005, 0.005, 8);
  tubeB.addCylinderZ('railDark', tubeFrontX - 0.08, tubeY - tubeR - 0.012, -0.01, 0.01, 0.005, 0.005, 8);

  // 2. FLARED REAR VENTURI EXHAUST NOZZLE (SM_Muzzle - explodes backward!)
  venturiB.addCylinderX('railDark', venturiBackX + 0.025, tubeBackX + 0.01, tubeY, 0, tubeR * 1.78, tubeR * 1.06, segs);
  venturiB.addHollowTubeX('barrelSteel', venturiBackX, venturiBackX + 0.032, tubeY, 0, tubeR * 1.88, tubeR * 1.52, segs);
  venturiB.addCylinderX('accent', tubeBackX - 0.018, tubeBackX + 0.006, tubeY, 0, tubeR * 1.18, tubeR * 1.18, segs);

  // 3. HEAT SHIELD SLEEVE (SM_Handguard)
  const hsX0 = -0.255;
  const hsX1 = 0.055;
  heatshieldB.addCylinderX(shieldMat, hsX0, hsX1, tubeY, 0, tubeR * 1.38, tubeR * 1.38, segs);
  // Steel clamping bands around heat shield
  for (const bx of [hsX0 + 0.014, (hsX0 + hsX1) * 0.5, hsX1 - 0.014]) {
    heatshieldB.addCylinderX('railDark', bx - 0.007, bx + 0.007, tubeY, 0, tubeR * 1.44, tubeR * 1.44, segs);
  }
  if (spec.handguard === 'quad-rail' || spec.handguard === 'mlok') {
    heatshieldB.addPicatinnyRail('railDark', 0.11, tubeFrontX - 0.05, tubeY + tubeR + 0.002, 'top');
  }

  // 4. PG-7V / TANDEM ROCKET WARHEAD (SM_Magazine - animatable/reloadable, explodes forward!)
  const wStart = tubeFrontX - 0.05;
  const wBodyStart = tubeFrontX + 0.055;
  const wMaxR = 0.044;
  const wBodyLen = isTandem ? 0.24 : 0.19;
  const wConeEnd = wBodyStart + wBodyLen;
  const warheadTipX = wConeEnd + 0.075;

  // Booster motor tail shaft seated in launch tube
  warheadB.addCylinderX('barrelSteel', wStart, wBodyStart + 0.01, tubeY, 0, 0.0175, 0.0185, segs);
  // Stabilizing collar & 4 folded/angled fins just ahead of muzzle
  warheadB.addCylinderX('railDark', tubeFrontX + 0.01, tubeFrontX + 0.042, tubeY, 0, 0.022, 0.022, segs);
  for (let f = 0; f < 4; f++) {
    const ang = (f / 4) * Math.PI * 2 + Math.PI / 4;
    const fy = tubeY + Math.sin(ang) * 0.026;
    const fz = Math.cos(ang) * 0.026;
    warheadB.addMachinedBox('railDark', tubeFrontX + 0.012, fy - 0.003, fz - 0.003, tubeFrontX + 0.048, fy + 0.003, fz + 0.003, 0.0008);
  }

  // Bulbous shaped-charge PG-7V warhead body
  const warheadMat: WeaponMatKey = isEnergyWarhead ? 'receiver' : 'receiver';
  warheadB.addCylinderX(warheadMat, wBodyStart, wBodyStart + 0.065, tubeY, 0, 0.021, wMaxR, segs);
  warheadB.addCylinderX(warheadMat, wBodyStart + 0.065, wBodyStart + wBodyLen * 0.62, tubeY, 0, wMaxR, wMaxR * 0.96, segs);
  warheadB.addCylinderX(warheadMat, wBodyStart + wBodyLen * 0.62, wConeEnd, tubeY, 0, wMaxR * 0.96, 0.014, segs);
  // Stenciled explosive identification band (brass/accent or glowing plasma core)
  warheadB.addCylinderX(
    isEnergyWarhead ? 'emissive' : 'brass',
    wBodyStart + 0.072,
    wBodyStart + 0.092,
    tubeY,
    0,
    wMaxR + 0.0012,
    wMaxR + 0.0012,
    segs
  );
  // Piezoelectric nose probe & impact fuse cap
  warheadB.addCylinderX('chrome', wConeEnd, warheadTipX - 0.012, tubeY, 0, 0.012, 0.007, segs);
  warheadB.addCylinderX(isEnergyWarhead ? 'emissive' : 'accent', warheadTipX - 0.014, warheadTipX, tubeY, 0, 0.0085, 0.004, segs);

  // 5. PRIMARY PISTOL GRIP, REAR SUPPORT GRIP & TRIGGER (Origin (0,0,0) = primary palm!)
  gripB.addExtrudedXY(
    isWoodShield ? 'wood' : 'grip',
    [
      [-0.016, 0.044],
      [0.02, 0.044],
      [0.01, -0.056],
      [-0.026, -0.06],
      [-0.024, 0.005],
    ],
    0.03,
    0,
    0.0035
  );
  // Rear stabilizing left-hand grip at x = -0.20
  const rearGripX = -0.20;
  gripB.addMachinedBox('railDark', rearGripX - 0.022, 0.036, -0.015, rearGripX + 0.022, tubeY - tubeR * 0.7, 0.015, 0.002);
  gripB.addExtrudedXY(
    isWoodShield ? 'wood' : 'grip',
    [
      [rearGripX - 0.016, 0.042],
      [rearGripX + 0.016, 0.042],
      [rearGripX + 0.012, -0.048],
      [rearGripX - 0.018, -0.052],
    ],
    0.028,
    0,
    0.003
  );

  // Trigger guard + curved trigger blade
  tubeB.addBox('receiver', 0.01, 0.004, -0.006, 0.058, 0.01, 0.006, 0.15);
  tubeB.addOrientedCylinder('receiver', [0.056, 0.007, 0], [0.064, 0.04, 0], 0.0035, 0.0035, 8);
  triggerB.addExtrudedXY(
    'accent',
    [
      [0.032, 0.04],
      [0.04, 0.04],
      [0.034, 0.016],
      [0.038, 0.01],
      [0.03, 0.01],
      [0.026, 0.024],
    ],
    0.007,
    0,
    0.001
  );

  // 6. SIGHTS / SIDE-MOUNTED PGO-7 ROCKET OPTIC (SM_Optic)
  const opticX = 0.015;
  const frontSightX = tubeFrontX - 0.045;
  let adsPos: [number, number, number] = [opticX - 0.08, tubeY + tubeR + 0.052, 0];

  // Folding ladder iron sights (always mounted on top of tube)
  opticB.addMachinedBox('railDark', opticX - 0.014, tubeY + tubeR - 0.002, -0.012, opticX + 0.014, tubeY + tubeR + 0.058, -0.006, 0.001);
  opticB.addMachinedBox('railDark', opticX - 0.014, tubeY + tubeR - 0.002, 0.006, opticX + 0.014, tubeY + tubeR + 0.058, 0.012, 0.001);
  opticB.addBox('railDark', opticX - 0.008, tubeY + tubeR + 0.052, -0.011, opticX + 0.008, tubeY + tubeR + 0.058, 0.011, 0.1);
  opticB.addMachinedBox('railDark', frontSightX - 0.01, tubeY + tubeR - 0.002, -0.008, frontSightX + 0.01, tubeY + tubeR + 0.052, 0.008, 0.001);
  opticB.addBox('emissive', frontSightX - 0.002, tubeY + tubeR + 0.04, -0.002, frontSightX + 0.002, tubeY + tubeR + 0.05, 0.002, 0.1);

  if (spec.optic !== 'iron') {
    // Iconic side-mounted PGO-7 optical rocket sight on -Z (left) side
    const scopeZ = -0.052;
    const scopeY = tubeY + 0.048;
    opticB.addMachinedBox('railDark', opticX - 0.025, tubeY - 0.004, scopeZ + 0.004, opticX + 0.025, scopeY, -tubeR + 0.004, 0.002);
    opticB.addCylinderX('receiver', opticX - 0.075, opticX + 0.085, scopeY, scopeZ, 0.017, 0.021, segs);
    opticB.addHollowTubeX('grip', opticX - 0.115, opticX - 0.072, scopeY, scopeZ, 0.022, 0.016, segs);
    opticB.addCylinderX('opticLens', opticX + 0.078, opticX + 0.086, scopeY, scopeZ, 0.019, 0.019, segs);
    opticB.addCylinder('accent', opticX + 0.01, scopeY + 0.017, scopeY + 0.03, scopeZ, 0.007, 0.007, 10);
    adsPos = [opticX - 0.13, scopeY, scopeZ];
  }

  const partSpecs: ModularPartSpec[] = [
    { name: 'SM_Barrel', role: 'Launch Tube & Firing Housing', animatable: false, explodeOffset: [0, 0, 0], batcher: tubeB },
    { name: 'SM_Muzzle', role: 'Rear Venturi Exhaust Cone', animatable: false, explodeOffset: [-0.14, 0, 0], batcher: venturiB },
    { name: 'SM_Handguard', role: 'Thermal Heat Shield', animatable: false, explodeOffset: [0, 0.06, 0], batcher: heatshieldB },
    { name: 'SM_Magazine', role: 'PG-7V Rocket Warhead', animatable: true, explodeOffset: [0.22, 0, 0], batcher: warheadB },
    { name: 'SM_Grip', role: 'Primary & Support Grips', animatable: false, explodeOffset: [0, -0.08, 0], batcher: gripB },
    { name: 'SM_Trigger', role: 'Trigger Assembly', animatable: true, explodeOffset: [0.01, -0.05, 0], batcher: triggerB },
    { name: 'SM_Optic', role: 'PGO-7 Sight & Iron Ladder', animatable: false, explodeOffset: [0, 0.09, -0.04], batcher: opticB },
  ];

  const { root, parts, partInfos, usedSlots } = buildModularPartsGroup(partSpecs, materials);

  const sockets: WeaponSocket[] = [
    { name: 'SOCKET_Grip', role: 'grip', position: [0, 0, 0], rotation: [0, 0, 0], color: '#10b981' },
    { name: 'SOCKET_LeftHand', role: 'offhand', position: [rearGripX, -0.01, 0], rotation: [0, 0, 0], color: '#14b8a6' },
    { name: 'SOCKET_Muzzle', role: 'muzzle', position: [warheadTipX, tubeY, 0], rotation: [0, 0, 0], color: '#ef4444' },
    { name: 'SOCKET_EjectionPort', role: 'ejection', position: [venturiBackX, tubeY, 0], rotation: [0, Math.PI, 0], color: '#f59e0b' },
    { name: 'SOCKET_Magazine', role: 'magazine', position: [tubeFrontX, tubeY, 0], rotation: [0, 0, 0], color: '#06b6d4' },
    { name: 'SOCKET_Optic', role: 'optic', position: [opticX, tubeY + tubeR, 0], rotation: [0, 0, 0], color: '#3b82f6' },
    { name: 'SOCKET_ADS', role: 'ads', position: adsPos, rotation: [0, 0, 0], color: '#8b5cf6' },
  ];

  const collisions: WeaponCollisionBox[] = [
    {
      name: 'UBX_LaunchTube_01',
      center: [(venturiBackX + tubeFrontX) * 0.5, tubeY, 0],
      size: [tubeFrontX - venturiBackX, tubeR * 3.2, tubeR * 3.2],
    },
    {
      name: 'UBX_Warhead_02',
      center: [(tubeFrontX + warheadTipX) * 0.5, tubeY, 0],
      size: [warheadTipX - tubeFrontX, wMaxR * 2.1, wMaxR * 2.1],
    },
    {
      name: 'UBX_Grips_03',
      center: [rearGripX * 0.5, -0.005, 0],
      size: [Math.abs(rearGripX) + 0.09, 0.11, 0.055],
    },
  ];

  return { root, parts, partInfos, sockets, collisions, usedSlots };
}

function buildSciFiBlaster(
  spec: WeaponSpec,
  materials: Record<WeaponMatKey, THREE.Material>
): FirearmRawBuild {
  const lod = spec.lod;
  const rand = seededPrng(spec.seed + 9091);
  const segs = lodSegs(lod, 20, 12, 8);

  const recB = new WeaponPartBatcher(lod);
  const barrelB = new WeaponPartBatcher(lod);
  const muzzleB = new WeaponPartBatcher(lod);
  const magB = new WeaponPartBatcher(lod);
  const gripB = new WeaponPartBatcher(lod);
  const triggerB = new WeaponPartBatcher(lod);
  const boltB = new WeaponPartBatcher(lod);
  const opticB = new WeaponPartBatcher(lod);
  const underB = new WeaponPartBatcher(lod);

  const barrelLen = Math.max(0.14, Math.min(0.42, spec.barrelLengthCm / 100));
  const recMinX = -0.072;
  const recMaxX = 0.145;
  const recBotY = 0.04;
  const recTopY = 0.118;
  const recHalfW = 0.022;
  const bY = 0.088;
  const barrelEndX = recMaxX + barrelLen;
  const finCount = Math.max(4, Math.min(9, Math.floor(barrelLen / 0.026)));
  const accentVariant = rand() > 0.5;

  // 1. SCULPTED ANGULAR SCI-FI CHASSIS (SM_Receiver)
  recB.addExtrudedXY(
    'receiver',
    [
      [recMinX - 0.014, recBotY + 0.012],
      [recMaxX + 0.012, recBotY + 0.004],
      [recMaxX + 0.024, recTopY - 0.024],
      [recMaxX + 0.004, recTopY],
      [recMinX + 0.012, recTopY],
      [recMinX - 0.018, recTopY - 0.024],
    ],
    recHalfW * 2.0,
    0,
    0.0035
  );
  // Lower sculpted cyber-frame & angular dustcover chin
  recB.addExtrudedXY(
    'polymer',
    [
      [recMinX + 0.008, recBotY - 0.002],
      [recMaxX + 0.042, recBotY - 0.002],
      [recMaxX + 0.056, recBotY + 0.02],
      [recMinX + 0.002, recBotY + 0.024],
    ],
    recHalfW * 1.72,
    0,
    0.0025
  );
  // Glowing side charge-meter bars on both flanks
  for (let i = 0; i < 4; i++) {
    const cx = -0.025 + i * 0.022;
    recB.addBox('emissive', cx, bY - 0.006, -recHalfW - 0.0014, cx + 0.013, bY + 0.004, recHalfW + 0.0014, 0.1);
  }
  // Accent metallic shoulder armor cheek plates
  recB.addMachinedBox('accent', recMinX + 0.01, recTopY - 0.018, -recHalfW * 1.08, recMaxX - 0.015, recTopY - 0.006, recHalfW * 1.08, 0.0015);
  // Top sleek rib rail
  recB.addPicatinnyRail('railDark', recMinX + 0.018, recMaxX - 0.004, recTopY, 'top');

  // 2. FLOATING ACCELERATOR BARREL, HEAT-SINK COOLING FINS & TWIN PRONGS (SM_Barrel)
  // Glowing central plasma conduit core
  barrelB.addCylinderX('emissive', recMaxX - 0.01, barrelEndX - 0.008, bY, 0, 0.0072, 0.0072, segs);
  // Inner slotted containment sleeve
  barrelB.addHollowTubeX('barrelSteel', recMaxX - 0.005, barrelEndX - 0.035, bY, 0, 0.0125, 0.0085, segs);
  // Stacked radial cooling fins along the barrel
  if (lod < 2) {
    for (let i = 0; i < finCount; i++) {
      const fx = recMaxX + 0.018 + (i / finCount) * (barrelLen - 0.055);
      const finR = 0.021 - (i / finCount) * 0.003;
      barrelB.addCylinderX(
        i % 2 === 0 ? 'railDark' : 'receiver',
        fx,
        fx + 0.007,
        bY,
        0,
        finR,
        finR,
        lodSegs(lod, 8, 6, 6)
      );
    }
  }
  // Upper & lower floating magnetic rail prongs flanking the plasma core
  const prongEndX = barrelEndX + 0.028;
  barrelB.addMachinedBox('receiver', recMaxX, bY + 0.016, -0.012, prongEndX, bY + 0.026, 0.012, 0.002);
  barrelB.addMachinedBox('polymer', recMaxX + 0.01, bY - 0.028, -0.013, prongEndX - 0.012, bY - 0.016, 0.013, 0.002);
  // Glowing plasma energy strips along inner prong faces
  barrelB.addBox('emissive', recMaxX + 0.02, bY + 0.014, -0.005, prongEndX - 0.006, bY + 0.017, 0.005, 0.1);
  barrelB.addBox('emissive', recMaxX + 0.02, bY - 0.017, -0.005, prongEndX - 0.018, bY - 0.014, 0.005, 0.1);

  // 3. ION FOCUS EMITTER NOZZLE (SM_Muzzle - explodes forward!)
  const muzzleLen = spec.muzzle === 'suppressor' ? 0.11 : 0.044;
  const muzzleTipX = barrelEndX + muzzleLen;
  muzzleB.addHollowTubeX('chrome', barrelEndX - 0.008, barrelEndX + 0.016, bY, 0, 0.017, 0.01, segs);
  muzzleB.addHollowTubeX('railDark', barrelEndX + 0.014, muzzleTipX, bY, 0, 0.021, 0.0125, segs);
  muzzleB.addCylinderX('emissive', muzzleTipX - 0.012, muzzleTipX - 0.002, bY, 0, 0.0135, 0.0135, segs);
  if (accentVariant) {
    muzzleB.addCylinderX('brass', barrelEndX + 0.008, barrelEndX + 0.018, bY, 0, 0.0195, 0.0195, segs);
  }

  // 4. TOP-REAR ANIMATED HEAT-VENT SLIDE (SM_BoltOrSlide)
  boltB.addMachinedBox('chrome', recMinX + 0.008, recTopY - 0.01, -0.014, 0.045, recTopY + 0.006, 0.014, 0.0015);
  boltB.addBox('emissive', recMinX + 0.016, recTopY + 0.003, -0.008, 0.036, recTopY + 0.007, 0.008, 0.1);

  // 5. SIDE-MOUNTED / BOTTOM PLASMA POWER CELL (SM_Magazine - animatable!)
  const magX = 0.088;
  const magTopY = recBotY + 0.002;
  const magBotY = magTopY - (spec.magazine === 'extended' ? 0.11 : 0.078);
  magB.addMachinedBox('polymer', magX - 0.024, magBotY, -0.017, magX + 0.024, magTopY, 0.017, 0.0025);
  magB.addCylinderX('emissive', magX - 0.018, magX + 0.018, (magTopY + magBotY) * 0.5, 0, 0.0185, 0.0185, segs);
  magB.addMachinedBox('brass', magX - 0.026, magBotY - 0.008, -0.018, magX + 0.026, magBotY + 0.006, 0.018, 0.0015);

  // 6. ERGONOMIC CYBER GRIP & TRIGGER (Origin (0,0,0) = palm center!)
  gripB.addExtrudedXY(
    'grip',
    [
      [-0.016, recBotY + 0.008],
      [0.022, recBotY + 0.008],
      [0.01, 0.002],
      [-0.006, -0.058],
      [-0.042, -0.064],
      [-0.032, 0.006],
    ],
    0.032,
    0,
    0.004
  );
  // Glowing grip spine strip + metallic baseplate
  gripB.addBox('emissive', -0.036, -0.048, -0.004, -0.024, 0.008, 0.004, 0.1);
  gripB.addMachinedBox('accent', -0.044, -0.072, -0.017, -0.004, -0.058, 0.017, 0.002);

  // Futuristic angular trigger guard + glowing trigger
  recB.addBox('receiver', 0.006, recBotY - 0.034, -0.007, 0.064, recBotY - 0.027, 0.007, 0.15);
  recB.addOrientedCylinder('receiver', [0.062, recBotY - 0.03, 0], [0.074, recBotY + 0.002, 0], 0.004, 0.004, 8);
  triggerB.addExtrudedXY(
    'emissive',
    [
      [0.036, recBotY + 0.002],
      [0.043, recBotY + 0.002],
      [0.038, recBotY - 0.022],
      [0.031, recBotY - 0.022],
    ],
    0.006,
    0,
    0.0008
  );

  // 7. HOLOGRAPHIC TARGETING VISOR (SM_Optic)
  const railTopY = recTopY + 0.007;
  const opticX = 0.03;
  const adsY = railTopY + 0.028;
  opticB.addMachinedBox('railDark', opticX - 0.036, railTopY, -0.016, opticX + 0.038, railTopY + 0.011, 0.016, 0.0015);
  if (spec.optic === 'iron') {
    opticB.addMachinedBox('receiver', recMinX + 0.02, railTopY, -0.012, recMinX + 0.036, railTopY + 0.022, 0.012, 0.001);
    opticB.addBox('emissive', barrelEndX - 0.02, bY + 0.026, -0.003, barrelEndX - 0.012, bY + 0.036, 0.003, 0.1);
  } else {
    // Sleek open-arch holographic sci-fi visor
    opticB.addMachinedBox('receiver', opticX - 0.028, railTopY + 0.01, -0.02, opticX + 0.028, railTopY + 0.044, -0.015, 0.0015);
    opticB.addMachinedBox('receiver', opticX - 0.028, railTopY + 0.01, 0.015, opticX + 0.028, railTopY + 0.044, 0.02, 0.0015);
    opticB.addMachinedBox('accent', opticX - 0.028, railTopY + 0.041, -0.02, opticX + 0.028, railTopY + 0.046, 0.02, 0.0015);
    opticB.addBox('opticLens', opticX - 0.002, railTopY + 0.014, -0.014, opticX + 0.002, railTopY + 0.04, 0.014, 0.1);
    opticB.addBox('emissive', opticX - 0.003, railTopY + 0.026, -0.002, opticX + 0.003, railTopY + 0.029, 0.002, 0.1);
  }

  // 8. UNDERBARREL STABILIZER / LASER MODULE (SM_Underbarrel)
  const underX = recMaxX + Math.min(0.06, barrelLen * 0.35);
  const underY = bY - 0.028;
  if (spec.underbarrel !== 'none') {
    underB.addMachinedBox('railDark', underX - 0.04, underY - 0.024, -0.013, underX + 0.04, underY + 0.002, 0.013, 0.002);
    underB.addCylinderX('emissive', underX + 0.036, underX + 0.046, underY - 0.012, 0, 0.006, 0.006, 10);
  }

  const partSpecs: ModularPartSpec[] = [
    { name: 'SM_Receiver', role: 'Sculpted Blaster Chassis', animatable: false, explodeOffset: [0, 0, 0], batcher: recB },
    { name: 'SM_Barrel', role: 'Plasma Conduit & Cooling Fins', animatable: false, explodeOffset: [0.08, 0.01, 0], batcher: barrelB },
    { name: 'SM_Muzzle', role: 'Ion Focus Emitter Nozzle', animatable: false, explodeOffset: [0.17, 0.01, 0], batcher: muzzleB },
    { name: 'SM_BoltOrSlide', role: 'Animated Thermal Vent Slide', animatable: true, explodeOffset: [-0.04, 0.055, 0], batcher: boltB },
    { name: 'SM_Magazine', role: 'Plasma Power Cell', animatable: true, explodeOffset: [0.02, -0.11, 0], batcher: magB },
    { name: 'SM_Grip', role: 'Cyber Grip & Spine', animatable: false, explodeOffset: [-0.02, -0.075, 0], batcher: gripB },
    { name: 'SM_Trigger', role: 'Energy Trigger', animatable: true, explodeOffset: [0.01, -0.05, 0], batcher: triggerB },
    { name: 'SM_Optic', role: 'Holo Targeting Visor', animatable: false, explodeOffset: [0, 0.085, 0], batcher: opticB },
    { name: 'SM_Underbarrel', role: 'Underbarrel Laser Module', animatable: false, explodeOffset: [0.05, -0.09, 0], batcher: underB },
  ];

  const { root, parts, partInfos, usedSlots } = buildModularPartsGroup(partSpecs, materials);

  const sockets: WeaponSocket[] = [
    { name: 'SOCKET_Grip', role: 'grip', position: [0, 0, 0], rotation: [0, 0, 0], color: '#10b981' },
    { name: 'SOCKET_Muzzle', role: 'muzzle', position: [muzzleTipX, bY, 0], rotation: [0, 0, 0], color: '#ef4444' },
    { name: 'SOCKET_Optic', role: 'optic', position: [opticX, railTopY, 0], rotation: [0, 0, 0], color: '#3b82f6' },
    { name: 'SOCKET_ADS', role: 'ads', position: [opticX - 0.075, adsY, 0], rotation: [0, 0, 0], color: '#8b5cf6' },
    { name: 'SOCKET_EjectionPort', role: 'ejection', position: [0.01, recTopY + 0.008, 0], rotation: [0, 0, Math.PI * 0.5], color: '#f59e0b' },
    { name: 'SOCKET_Magazine', role: 'magazine', position: [magX, magTopY - 0.02, 0], rotation: [0, 0, 0], color: '#06b6d4' },
    { name: 'SOCKET_Underbarrel', role: 'underbarrel', position: [underX, underY, 0], rotation: [0, 0, 0], color: '#ec4899' },
  ];

  const collisions: WeaponCollisionBox[] = [
    {
      name: 'UBX_BlasterBody_01',
      center: [(recMinX + muzzleTipX) * 0.5, (recBotY + recTopY) * 0.5, 0],
      size: [Math.max(0.12, muzzleTipX - recMinX), Math.max(0.06, recTopY - recBotY + 0.015), recHalfW * 2.3],
    },
    {
      name: 'UBX_GripAndCell_02',
      center: [0.025, (recBotY + Math.min(-0.068, magBotY)) * 0.5, 0],
      size: [0.15, recBotY - Math.min(-0.068, magBotY), 0.048],
    },
  ];

  return { root, parts, partInfos, sockets, collisions, usedSlots };
}

export function buildFirearm(
  spec: WeaponSpec,
  materials: Record<WeaponMatKey, THREE.Material>
): FirearmRawBuild {
  const arch = spec.archetype as FirearmArchetype;
  if (arch === 'rpg') {
    return buildRPGLauncher(spec, materials);
  }
  if (arch === 'scifi-blaster') {
    return buildSciFiBlaster(spec, materials);
  }
  const rand = seededPrng(spec.seed + 1337);
  const L = getArchetypeLayout(arch, spec);
  const lod = spec.lod;

  // Slight deterministic seed variation so different seeds visibly refine silhouette details
  const recJitter = (rand() - 0.5) * 0.008;
  const railDetailVariant = rand() > 0.5 ? 1 : 0;
  const barrelLen = Math.max(0.08, Math.min(0.85, spec.barrelLengthCm / 100));

  const recB = new WeaponPartBatcher(lod);
  const barrelB = new WeaponPartBatcher(lod);
  const muzzleB = new WeaponPartBatcher(lod);
  const handguardB = new WeaponPartBatcher(lod);
  const stockB = new WeaponPartBatcher(lod);
  const gripB = new WeaponPartBatcher(lod);
  const triggerB = new WeaponPartBatcher(lod);
  const boltB = new WeaponPartBatcher(lod);
  const magB = new WeaponPartBatcher(lod);
  const opticB = new WeaponPartBatcher(lod);
  const underB = new WeaponPartBatcher(lod);

  const recMinX = L.recMinX;
  const recMaxX = L.recMaxX + recJitter;
  const recBotY = L.recBotY;
  const recTopY = L.recTopY;
  const recHalfW = L.recHalfW;
  const barrelStartX = L.isHandgun ? (L.isRevolver ? 0.092 : 0.01) : recMaxX - 0.01;
  const barrelEndX = L.isHandgun ? Math.max(recMaxX + 0.01, barrelStartX + barrelLen) : recMaxX + barrelLen;
  const hgEndX = L.isHandgun
    ? recMaxX
    : Math.min(barrelEndX - 0.035, recMaxX + barrelLen * L.handguardLenFrac);

  const isWoodFurniture = spec.handguard === 'wood' || spec.finish === 'chrome-walnut';
  const furnitureMat: WeaponMatKey = isWoodFurniture ? 'wood' : 'polymer';

  // =========================================================================
  // 1. RECEIVER / FRAME
  // =========================================================================
  if (L.isRevolver) {
    // Revolver main frame + top strap + cylinder window
    recB.addExtrudedXY(
      'receiver',
      [
        [-0.025, 0.035],
        [0.022, 0.035],
        [0.026, 0.05],
        [0.088, 0.05],
        [0.094, 0.062],
        [0.094, 0.094],
        [-0.018, 0.094],
        [-0.03, 0.072],
      ],
      recHalfW * 1.9,
      0,
      0.002
    );
    // Top strap bridging cylinder
    recB.addMachinedBox('receiver', 0.015, 0.089, -0.01, 0.095, 0.097, 0.01, 0.0015);
    // Lower frame bridge under cylinder
    recB.addMachinedBox('receiver', 0.015, 0.043, -0.011, 0.095, 0.053, 0.011, 0.0015);
    // Recoil shield disk behind cylinder
    recB.addCylinderX('receiver', 0.012, 0.024, 0.071, 0, 0.022, 0.022);
    // Exposed hammer spur (animatable in boltB)
    boltB.addExtrudedXY(
      'chrome',
      [
        [-0.024, 0.076],
        [-0.006, 0.076],
        [-0.004, 0.096],
        [-0.022, 0.106],
        [-0.032, 0.101],
        [-0.022, 0.09],
      ],
      0.008,
      0,
      0.001
    );
    // Fluted 6-chamber revolving cylinder (placed in magB so it can animate/swing out!)
    const cylX0 = 0.026;
    const cylX1 = 0.084;
    const cylY = 0.071;
    const cylR = 0.0215;
    magB.addCylinderX('barrelSteel', cylX0, cylX1, cylY, 0, cylR, cylR, lodSegs(lod, 24, 14, 10));
    magB.addCylinderX('chrome', cylX0 - 0.003, cylX1 + 0.004, cylY, 0, 0.0045, 0.0045, 10);
    // Flutes & chamber faces
    for (let c = 0; c < 6; c++) {
      const ang = (c / 6) * Math.PI * 2 + Math.PI / 6;
      const fy = cylY + Math.sin(ang) * (cylR * 0.62);
      const fz = Math.cos(ang) * (cylR * 0.62);
      magB.addCylinderX('brass', cylX0 - 0.001, cylX0 + 0.004, fy, fz, 0.0046, 0.0046, 8);
      if (lod < 2) {
        const fluteY = cylY + Math.sin(ang + Math.PI / 6) * (cylR * 0.98);
        const fluteZ = Math.cos(ang + Math.PI / 6) * (cylR * 0.98);
        magB.addCylinderX('railDark', cylX0 + 0.012, cylX1 - 0.008, fluteY, fluteZ, 0.0032, 0.0032, 6);
      }
    }
  } else if (L.isHandgun) {
    // Pistol polymer/metal lower frame with beaver-tail & dustcover accessory rail
    recB.addExtrudedXY(
      'polymer',
      [
        [recMinX - 0.008, recBotY + 0.008],
        [recMaxX, recBotY + 0.008],
        [recMaxX, recBotY + 0.024],
        [recMinX, recBotY + 0.024],
        [recMinX - 0.016, recBotY + 0.018],
      ],
      recHalfW * 1.92,
      0,
      0.002
    );
    // Front under-rail on pistol dustcover
    recB.addPicatinnyRail('railDark', 0.068, recMaxX - 0.006, recBotY + 0.008, 'bottom');

    // Reciprocating pistol slide (in boltB so UE5 can animate blowback!)
    const slideBot = recBotY + 0.022;
    const slideTop = recTopY;
    boltB.addMachinedBox('receiver', recMinX, slideBot, -recHalfW, recMaxX + 0.004, slideTop, recHalfW, 0.003);
    // Slide top bevel ridge
    boltB.addMachinedBox('receiver', recMinX + 0.004, slideTop - 0.003, -recHalfW * 0.72, recMaxX, slideTop + 0.003, recHalfW * 0.72, 0.0015);
    // Ejection port recess (dark steel hood on +Z / top-right)
    boltB.addBox('chrome', 0.028, slideTop - 0.012, -0.002, 0.072, slideTop + 0.0032, recHalfW + 0.0008, 0.15);
    // Rear & front slide serrations
    if (lod < 2) {
      for (let i = 0; i < 6; i++) {
        const sx = recMinX + 0.01 + i * 0.0055;
        boltB.addBox('railDark', sx, slideBot + 0.004, -recHalfW - 0.0007, sx + 0.0022, slideTop - 0.005, recHalfW + 0.0007, 0.1);
      }
      for (let i = 0; i < 4; i++) {
        const sx = recMaxX - 0.032 + i * 0.0055;
        boltB.addBox('railDark', sx, slideBot + 0.004, -recHalfW - 0.0007, sx + 0.0022, slideTop - 0.005, recHalfW + 0.0007, 0.1);
      }
    }
    // Slide catch & takedown lever
    recB.addMachinedBox('accent', 0.018, slideBot - 0.006, -recHalfW - 0.003, 0.048, slideBot + 0.001, -recHalfW + 0.001, 0.001);
  } else {
    // Long-gun upper + lower receiver
    const splitY = recBotY + (recTopY - recBotY) * 0.44;
    // Lower receiver
    recB.addMachinedBox('receiver', recMinX, recBotY, -recHalfW * 0.94, recMaxX, splitY + 0.004, recHalfW * 0.94, 0.0025);
    // Upper receiver (slightly chamfered / wider shoulders)
    recB.addMachinedBox('receiver', recMinX - 0.004, splitY, -recHalfW, recMaxX + 0.004, recTopY, recHalfW, 0.003);

    if (spec.receiverStyle === 'futuristic' || L.isRailgun) {
      // Angular sci-fi shroud plates & glowing side status strips
      recB.addExtrudedXY(
        'polymer',
        [
          [recMinX - 0.015, recBotY + 0.005],
          [recMaxX + 0.02, recBotY + 0.005],
          [recMaxX + 0.035, recTopY - 0.012],
          [recMaxX - 0.01, recTopY + 0.006],
          [recMinX + 0.01, recTopY + 0.006],
          [recMinX - 0.02, splitY],
        ],
        recHalfW * 2.18,
        0,
        0.003
      );
      recB.addBox('emissive', recMinX + 0.04, splitY + 0.012, -recHalfW * 1.12, recMaxX - 0.03, splitY + 0.019, recHalfW * 1.12, 0.1);
    } else if (spec.receiverStyle === 'stamped') {
      // AK-style angled dust cover & stamped rivets
      recB.addExtrudedXY(
        'receiver',
        [
          [recMinX, splitY],
          [recMaxX, splitY],
          [recMaxX, recTopY + 0.005],
          [recMinX + 0.025, recTopY + 0.004],
          [recMinX, recTopY - 0.014],
        ],
        recHalfW * 1.95,
        0,
        0.002
      );
      if (lod < 2) {
        for (const rx of [recMinX + 0.015, recMinX + 0.06, recMaxX - 0.025]) {
          recB.addCylinderZ('chrome', rx, recBotY + 0.012, -recHalfW - 0.002, recHalfW + 0.002, 0.0028, 0.0028, 8);
        }
      }
    }

    // Flared magwell collar
    if (!L.isShotgun) {
      recB.addMachinedBox('receiver', L.magX - 0.034, recBotY - 0.02, -recHalfW * 1.05, L.magX + 0.034, recBotY + 0.006, recHalfW * 1.05, 0.0025);
    }

    // LMG top feed tray cover & carrying handle
    if (L.isLMG) {
      recB.addMachinedBox('receiver', recMinX + 0.02, recTopY, -recHalfW * 0.92, recMaxX - 0.01, recTopY + 0.016, recHalfW * 0.92, 0.0025);
      // Side carry handle arm
      recB.addOrientedCylinder('barrelSteel', [recMaxX - 0.03, recTopY + 0.005, recHalfW * 0.6], [recMaxX + 0.04, recTopY + 0.045, recHalfW * 0.85], 0.0045, 0.0045, 8);
      recB.addCylinderX('grip', recMaxX + 0.035, recMaxX + 0.125, recTopY + 0.045, recHalfW * 0.85, 0.011, 0.011, 12);
    }

    // Top Picatinny rail across receiver
    recB.addPicatinnyRail('railDark', recMinX + 0.012, recMaxX - 0.004, L.isLMG ? recTopY + 0.016 : recTopY, 'top');

    // Ejection port, brass deflector & forward assist on +Z side
    const ejectX = L.isSniper ? 0.065 : 0.075;
    recB.addBox('railDark', ejectX - 0.032, splitY + 0.01, recHalfW - 0.003, ejectX + 0.032, recTopY - 0.012, recHalfW + 0.0012, 0.1);
    // Brass deflector bump behind ejection port
    recB.addMachinedBox('receiver', ejectX - 0.048, splitY + 0.012, recHalfW - 0.002, ejectX - 0.032, recTopY - 0.014, recHalfW + 0.009, 0.002);
    // Takedown pins & fire selector
    recB.addCylinderZ('accent', 0.01, recBotY + 0.015, -recHalfW - 0.003, recHalfW + 0.003, 0.0045, 0.0045, 10);
    recB.addCylinderZ('accent', recMaxX - 0.018, recBotY + 0.012, -recHalfW - 0.0025, recHalfW + 0.0025, 0.004, 0.004, 10);

    // Bolt Carrier + Charging Handle (in boltB for UE5 blowback/bolt-cycle animation!)
    boltB.addMachinedBox('chrome', ejectX - 0.03, splitY + 0.012, -0.004, ejectX + 0.03, recTopY - 0.014, recHalfW + 0.0005, 0.001);
    if (L.isSniper) {
      // Oversized bolt-action handle knob on +Z side
      boltB.addOrientedCylinder('chrome', [ejectX - 0.022, splitY + 0.02, recHalfW], [ejectX - 0.035, splitY + 0.006, recHalfW + 0.038], 0.0045, 0.0045, 10);
      boltB.addSphere('accent', ejectX - 0.038, splitY + 0.003, recHalfW + 0.042, 0.011, 12, 10);
    } else if (spec.receiverStyle === 'stamped' || L.isShotgun) {
      // Side charging handle
      boltB.addMachinedBox('chrome', ejectX + 0.018, splitY + 0.018, recHalfW, ejectX + 0.034, splitY + 0.028, recHalfW + 0.028, 0.002);
    } else {
      // Rear T-handle charging latch
      boltB.addMachinedBox('accent', recMinX - 0.016, recTopY - 0.012, -0.028, recMinX + 0.002, recTopY - 0.002, 0.028, 0.002);
    }
  }

  // =========================================================================
  // 2. PISTOL GRIP & TRIGGER GROUP (Origin (0,0,0) = palm center of grip!)
  // =========================================================================
  if (L.isRevolver) {
    // Classic curved revolver grip
    gripB.addExtrudedXY(
      furnitureMat === 'wood' ? 'wood' : 'grip',
      [
        [-0.018, 0.045],
        [0.014, 0.045],
        [0.012, 0.012],
        [0.004, -0.038],
        [-0.034, -0.052],
        [-0.038, -0.022],
        [-0.022, 0.022],
      ],
      0.028,
      0,
      0.004
    );
  } else {
    // Ergonomic angled tactical pistol grip centered cleanly around (0, 0, 0)
    const gripTopY = recBotY + 0.008;
    const gripBotY = L.isHandgun ? -0.056 : -0.058;
    const gripTilt = L.isHandgun ? -0.02 : -0.024;
    gripB.addExtrudedXY(
      'grip',
      [
        [-0.016, gripTopY],
        [0.022, gripTopY],
        [0.016 + gripTilt * 0.3, 0.005],
        [0.016 + gripTilt, gripBotY],
        [-0.02 + gripTilt, gripBotY - 0.006],
        [-0.024 + gripTilt * 0.4, 0.008],
      ],
      L.isHandgun ? recHalfW * 1.82 : 0.031,
      0,
      0.0035
    );
    // Finger grooves & palm swell ribbing
    if (lod < 2) {
      for (let g = 0; g < 3; g++) {
        const gy = 0.018 - g * 0.021;
        gripB.addCylinderZ('polymer', 0.014 - g * 0.003, gy, -0.013, 0.013, 0.0035, 0.0035, 8);
      }
    }
    // Grip baseplate cap
    gripB.addMachinedBox('accent', -0.021 + gripTilt, gripBotY - 0.01, -0.015, 0.017 + gripTilt, gripBotY - 0.003, 0.015, 0.0015);
  }

  // Trigger Guard (part of receiver/frame) + Trigger Blade (animatable in triggerB!)
  const trigX = 0.038;
  const trigY = recBotY - 0.016;
  recB.addBox('receiver', 0.012, trigY - 0.018, -0.0065, trigX + 0.028, trigY - 0.012, 0.0065, 0.15);
  recB.addOrientedCylinder('receiver', [trigX + 0.026, trigY - 0.015, 0], [trigX + 0.035, recBotY + 0.002, 0], 0.0038, 0.0038, 8);
  // Curved trigger shoe in triggerB
  triggerB.addExtrudedXY(
    'accent',
    [
      [trigX - 0.002, recBotY + 0.004],
      [trigX + 0.006, recBotY + 0.004],
      [trigX + 0.001, trigY - 0.008],
      [trigX + 0.006, trigY - 0.014],
      [trigX - 0.003, trigY - 0.014],
      [trigX - 0.008, trigY - 0.004],
    ],
    0.007,
    0,
    0.001
  );

  // =========================================================================
  // 3. BARREL ASSEMBLY
  // =========================================================================
  const bRad = L.barrelRadius;
  const bY = L.barrelY;

  if (L.isRailgun || spec.barrelProfile === 'rail') {
    // Split twin electromagnetic accelerator rails with glowing plasma core!
    const railGap = 0.013;
    const railH = 0.016;
    const railW = 0.016;
    barrelB.addMachinedBox('barrelSteel', barrelStartX, bY + railGap * 0.5, -railW, barrelEndX, bY + railGap * 0.5 + railH, railW, 0.002);
    barrelB.addMachinedBox('barrelSteel', barrelStartX, bY - railGap * 0.5 - railH, -railW, barrelEndX, bY - railGap * 0.5, railW, 0.002);
    // Glowing magnetic accelerator coils running along the center channel
    barrelB.addBox('emissive', barrelStartX + 0.015, bY - 0.0045, -0.007, barrelEndX - 0.01, bY + 0.0045, 0.007, 0.1);
    const coilCount = Math.max(3, Math.floor((barrelEndX - barrelStartX) / 0.055));
    for (let i = 0; i < coilCount; i++) {
      const cx = barrelStartX + 0.03 + (i / coilCount) * (barrelEndX - barrelStartX - 0.05);
      barrelB.addMachinedBox('accent', cx, bY - railGap * 0.5 - railH - 0.003, -railW * 1.18, cx + 0.014, bY + railGap * 0.5 + railH + 0.003, railW * 1.18, 0.0015);
      barrelB.addBox('emissive', cx + 0.003, bY - railGap * 0.5 - railH - 0.004, -railW * 1.22, cx + 0.011, bY + railGap * 0.5 + railH + 0.004, railW * 1.22, 0.1);
    }
  } else {
    const outerR = spec.barrelProfile === 'heavy' ? bRad * 1.38 : bRad;
    // Main hollow barrel bore
    barrelB.addHollowTubeX('barrelSteel', barrelStartX, barrelEndX, bY, 0, outerR, outerR * 0.55);

    if (L.isRevolver) {
      // Revolver heavy underlug & ventilated top rib
      barrelB.addMachinedBox('receiver', barrelStartX, bY - outerR * 1.75, -0.0095, barrelEndX - 0.004, bY + outerR * 0.55, 0.0095, 0.002);
      barrelB.addMachinedBox('receiver', barrelStartX, bY + outerR * 0.7, -0.0075, barrelEndX - 0.004, bY + outerR * 1.45, 0.0075, 0.0015);
      // Ejector rod tucked in underlug
      barrelB.addCylinderX('chrome', barrelStartX + 0.006, barrelEndX - 0.025, bY - outerR * 1.45, 0, 0.0038, 0.0038, 10);
      // Front ramp sight
      barrelB.addExtrudedXY(
        'accent',
        [
          [barrelEndX - 0.026, bY + outerR * 1.4],
          [barrelEndX - 0.006, bY + outerR * 1.4],
          [barrelEndX - 0.006, bY + outerR * 2.5],
          [barrelEndX - 0.013, bY + outerR * 2.5],
        ],
        0.005,
        0,
        0.0005
      );
    }

    if (spec.barrelProfile === 'fluted' && lod < 2) {
      // Longitudinal fluting ridges around exposed barrel
      const fStart = Math.max(barrelStartX + 0.02, hgEndX);
      if (barrelEndX - fStart > 0.04) {
        for (let k = 0; k < 6; k++) {
          const ang = (k / 6) * Math.PI * 2;
          const fy = bY + Math.sin(ang) * outerR * 0.94;
          const fz = Math.cos(ang) * outerR * 0.94;
          barrelB.addCylinderX('railDark', fStart + 0.01, barrelEndX - 0.015, fy, fz, outerR * 0.18, outerR * 0.18, 6);
        }
      }
    } else if (spec.barrelProfile === 'shrouded' && !L.isHandgun) {
      // Perforated cooling barrel jacket
      barrelB.addHollowTubeX('railDark', barrelStartX + 0.01, barrelEndX - 0.015, bY, 0, outerR * 1.75, outerR * 1.42, lodSegs(lod, 16, 12, 8));
    }

    // Shotgun under-barrel tubular magazine + barrel clamp
    if (L.isShotgun) {
      const tubeY = bY - outerR * 2.15;
      barrelB.addCylinderX('barrelSteel', recMaxX - 0.005, barrelEndX - 0.02, tubeY, 0, outerR * 0.92, outerR * 0.92);
      barrelB.addCylinderX('accent', barrelEndX - 0.02, barrelEndX - 0.005, tubeY, 0, outerR * 1.04, outerR * 0.98);
      // Figure-8 barrel clamp
      barrelB.addMachinedBox('railDark', barrelEndX - 0.06, tubeY - 0.012, -0.014, barrelEndX - 0.042, bY + 0.012, 0.014, 0.0015);
    } else if (!L.isHandgun) {
      // Gas block & gas tube above barrel
      const gasX = Math.min(barrelEndX - 0.04, hgEndX + 0.015);
      if (gasX > recMaxX + 0.04) {
        barrelB.addMachinedBox('railDark', gasX - 0.012, bY - outerR * 1.2, -0.011, gasX + 0.012, bY + outerR * 2.1, 0.011, 0.0015);
        barrelB.addCylinderX('chrome', recMaxX, gasX, bY + outerR * 1.65, 0, 0.0032, 0.0032, 8);
      }
    }
  }

  // =========================================================================
  // 4. MUZZLE DEVICE
  // =========================================================================
  let muzzleTipX = barrelEndX;
  const mRad = L.isRailgun ? 0.022 : bRad * 1.42;

  if (spec.muzzle === 'flash-hider') {
    const mLen = 0.056;
    muzzleB.addHollowTubeX('railDark', barrelEndX - 0.005, barrelEndX + 0.016, bY, 0, mRad, bRad * 0.6);
    for (let p = 0; p < 4; p++) {
      const ang = (p / 4) * Math.PI * 2 + Math.PI / 4;
      const py = bY + Math.sin(ang) * (mRad * 0.78);
      const pz = Math.cos(ang) * (mRad * 0.78);
      muzzleB.addMachinedBox('railDark', barrelEndX + 0.014, py - 0.0032, pz - 0.0032, barrelEndX + mLen, py + 0.0032, pz + 0.0032, 0.0008);
    }
    muzzleTipX = barrelEndX + mLen;
  } else if (spec.muzzle === 'compensator') {
    const mLen = 0.052;
    muzzleB.addMachinedBox('railDark', barrelEndX - 0.004, bY - mRad * 0.92, -mRad * 0.95, barrelEndX + mLen, bY + mRad * 0.92, mRad * 0.95, 0.002);
    // Side & top porting baffles
    for (let s = 0; s < 3; s++) {
      const sx = barrelEndX + 0.009 + s * 0.013;
      muzzleB.addBox('barrelSteel', sx, bY - mRad * 0.52, -mRad * 1.01, sx + 0.006, bY + mRad * 0.52, mRad * 1.01, 0.1);
    }
    muzzleTipX = barrelEndX + mLen;
  } else if (spec.muzzle === 'brake') {
    // Heavy Barrett/tactical dual-chamber arrowhead muzzle brake
    const mLen = 0.072;
    muzzleB.addMachinedBox('railDark', barrelEndX - 0.004, bY - mRad * 0.85, -mRad * 1.65, barrelEndX + mLen, bY + mRad * 0.85, mRad * 1.65, 0.0025);
    for (let s = 0; s < 2; s++) {
      const sx = barrelEndX + 0.012 + s * 0.024;
      muzzleB.addBox('accent', sx, bY - mRad * 0.9, -mRad * 1.7, sx + 0.011, bY + mRad * 0.9, mRad * 1.7, 0.1);
    }
    muzzleTipX = barrelEndX + mLen;
  } else if (spec.muzzle === 'suppressor') {
    const supLen = L.isHandgun ? 0.145 : 0.185;
    const supR = L.isHandgun ? 0.0165 : 0.021;
    muzzleB.addHollowTubeX('railDark', barrelEndX - 0.01, barrelEndX + supLen, bY, 0, supR, bRad * 0.65);
    // Tactile suppressor knurling bands
    if (lod < 2) {
      for (let r = 0; r < 4; r++) {
        const rx = barrelEndX + 0.02 + r * (supLen * 0.22);
        muzzleB.addCylinderX('accent', rx, rx + 0.005, bY, 0, supR + 0.001, supR + 0.001);
      }
    }
    muzzleTipX = barrelEndX + supLen;
  }

  // =========================================================================
  // 5. HANDGUARD / FOREND
  // =========================================================================
  const hgMinY = bY - 0.032;
  const hgMaxY = recTopY;
  const hgHalfW = recHalfW * 1.04;

  if (!L.isHandgun && hgEndX > recMaxX + 0.02) {
    if (L.isShotgun) {
      // Ribbed shotgun pump forend sliding around tubular magazine
      const pumpX0 = recMaxX + 0.06;
      const pumpX1 = Math.min(barrelEndX - 0.08, pumpX0 + 0.19);
      const pumpY = bY - bRad * 2.15;
      handguardB.addCylinderX(furnitureMat, pumpX0, pumpX1, pumpY, 0, 0.021, 0.021);
      if (lod < 2) {
        for (let x = pumpX0 + 0.012; x < pumpX1 - 0.012; x += 0.014) {
          handguardB.addCylinderX('grip', x, x + 0.006, pumpY, 0, 0.0225, 0.0225, lodSegs(lod, 16, 10, 8));
        }
      }
      // Perforated top barrel heat shield
      handguardB.addMachinedBox('railDark', recMaxX + 0.01, bY + 0.002, -0.016, hgEndX, bY + 0.017, 0.016, 0.002);
    } else {
      const hgMat: WeaponMatKey =
        spec.handguard === 'wood' ? 'wood' : spec.handguard === 'polymer' ? 'polymer' : 'receiver';
      handguardB.addMachinedBox(hgMat, recMaxX - 0.004, hgMinY, -hgHalfW, hgEndX, hgMaxY - 0.003, hgHalfW, 0.004);
      // Continuous top Picatinny rail matching receiver
      handguardB.addPicatinnyRail('railDark', recMaxX, hgEndX - 0.005, hgMaxY - 0.003, 'top');

      if (spec.handguard === 'quad-rail') {
        handguardB.addPicatinnyRail('railDark', recMaxX + 0.015, hgEndX - 0.008, hgMinY, 'bottom');
        handguardB.addPicatinnyRail('railDark', recMaxX + 0.015, hgEndX - 0.008, bY, 'left', -hgHalfW);
        handguardB.addPicatinnyRail('railDark', recMaxX + 0.015, hgEndX - 0.008, bY, 'right', hgHalfW);
      } else if (spec.handguard === 'mlok' || spec.handguard === 'ventilated') {
        // Side M-LOK cooling slots
        if (lod < 2) {
          const slotStep = 0.036;
          for (let x = recMaxX + 0.024; x + 0.022 < hgEndX - 0.01; x += slotStep) {
            handguardB.addBox('railDark', x, bY - 0.007, -hgHalfW - 0.0012, x + 0.022, bY + 0.007, hgHalfW + 0.0012, 0.1);
            if (railDetailVariant === 1) {
              handguardB.addBox('accent', x + 0.004, bY - 0.018, -hgHalfW - 0.0008, x + 0.018, bY - 0.013, hgHalfW + 0.0008, 0.1);
            }
          }
        }
        // Short lower accessory rail segment
        handguardB.addPicatinnyRail('railDark', recMaxX + 0.03, hgEndX - 0.01, hgMinY, 'bottom');
      } else {
        // Polymer / Wood handguard retainer cap & ventilation ribs
        handguardB.addMachinedBox('railDark', hgEndX - 0.012, hgMinY - 0.002, -hgHalfW * 1.06, hgEndX + 0.002, hgMaxY, hgHalfW * 1.06, 0.0015);
        handguardB.addPicatinnyRail('railDark', recMaxX + 0.04, hgEndX - 0.015, hgMinY, 'bottom');
      }
    }
  }

  // =========================================================================
  // 6. STOCK / BUTTSTOCK
  // =========================================================================
  let stockBackX = recMinX;
  if (!L.isHandgun && spec.stock !== 'none') {
    const stockLen = L.isSniper ? 0.255 : arch === 'smg' ? 0.185 : 0.225;
    stockBackX = recMinX - stockLen;
    const stockTopY = recTopY - 0.008;
    const stockBotY = recBotY - 0.048;

    if (spec.stock === 'fixed') {
      stockB.addExtrudedXY(
        furnitureMat,
        [
          [recMinX + 0.005, recBotY + 0.004],
          [recMinX + 0.005, stockTopY],
          [stockBackX + 0.012, stockTopY - 0.008],
          [stockBackX, stockTopY - 0.016],
          [stockBackX, stockBotY],
          [stockBackX + 0.025, stockBotY - 0.006],
        ],
        0.036,
        0,
        0.004
      );
      // Rubber buttpad
      stockB.addMachinedBox('grip', stockBackX - 0.014, stockBotY - 0.004, -0.019, stockBackX + 0.003, stockTopY - 0.012, 0.019, 0.003);
      if (L.isSniper) {
        // Adjustable cheek riser
        stockB.addMachinedBox('polymer', stockBackX + 0.04, stockTopY - 0.004, -0.02, recMinX - 0.055, stockTopY + 0.022, 0.02, 0.004);
      }
    } else if (spec.stock === 'collapsible') {
      // Buffer tube + sliding tactical crane stock
      stockB.addCylinderX('barrelSteel', stockBackX + 0.02, recMinX + 0.01, stockTopY - 0.018, 0, 0.0155, 0.0155);
      stockB.addExtrudedXY(
        'polymer',
        [
          [stockBackX + 0.125, stockTopY - 0.034],
          [stockBackX + 0.135, stockTopY],
          [stockBackX + 0.005, stockTopY],
          [stockBackX, stockBotY + 0.005],
          [stockBackX + 0.032, stockBotY],
        ],
        0.038,
        0,
        0.0035
      );
      stockB.addMachinedBox('grip', stockBackX - 0.012, stockBotY + 0.002, -0.02, stockBackX + 0.005, stockTopY + 0.002, 0.02, 0.003);
      // Adjustment lever
      stockB.addMachinedBox('accent', stockBackX + 0.055, stockBotY + 0.026, -0.01, stockBackX + 0.105, stockBotY + 0.042, 0.01, 0.0015);
    } else if (spec.stock === 'skeleton') {
      // Lightweight machined twin-strut skeleton stock
      stockB.addMachinedBox('receiver', recMinX - 0.015, recBotY + 0.004, -0.018, recMinX + 0.006, stockTopY, 0.018, 0.002);
      stockB.addOrientedCylinder('receiver', [recMinX - 0.01, stockTopY - 0.01, 0], [stockBackX + 0.008, stockTopY - 0.01, 0], 0.0075, 0.0075, 10);
      stockB.addOrientedCylinder('receiver', [recMinX - 0.01, recBotY + 0.015, 0], [stockBackX + 0.008, stockBotY + 0.012, 0], 0.0065, 0.0065, 10);
      stockB.addMachinedBox('grip', stockBackX - 0.01, stockBotY, -0.017, stockBackX + 0.014, stockTopY, 0.017, 0.0025);
    } else if (spec.stock === 'folding') {
      // Side-hinge folding wire/bar stock
      stockB.addCylinder('accent', recMinX - 0.006, recBotY + 0.004, stockTopY, recHalfW * 0.9, 0.0065, 0.0065, 10);
      stockB.addBox('barrelSteel', stockBackX + 0.01, stockTopY - 0.015, -0.016, recMinX - 0.004, stockTopY - 0.006, -0.009, 0.15);
      stockB.addBox('barrelSteel', stockBackX + 0.01, stockTopY - 0.015, 0.009, recMinX - 0.004, stockTopY - 0.006, 0.016, 0.15);
      stockB.addMachinedBox('grip', stockBackX - 0.008, stockBotY + 0.018, -0.018, stockBackX + 0.014, stockTopY - 0.002, 0.018, 0.0025);
    }
  }

  // =========================================================================
  // 7. MAGAZINE (Separate animatable sub-mesh `SM_Magazine`)
  // =========================================================================
  const magTopY = recBotY - 0.004;
  let magBottomY = magTopY - 0.14;
  if (!L.isRevolver && !L.isShotgun) {
    if (L.isHandgun) {
      // Pistol floorplate magazine protruding slightly beneath grip
      magB.addExtrudedXY(
        'barrelSteel',
        [
          [-0.034, -0.056],
          [-0.002, -0.056],
          [0.012, 0.032],
          [-0.012, 0.032],
        ],
        0.022,
        0,
        0.0015
      );
      const ext = spec.magazine === 'extended' ? 0.048 : 0.012;
      magB.addMachinedBox('polymer', -0.038, -0.062 - ext, -0.014, -0.002, -0.054, 0.014, 0.002);
      magBottomY = -0.062 - ext;
    } else if (L.isLMG && spec.magazine !== 'standard') {
      // Box ammo belt-drum under receiver
      magB.addMachinedBox('polymer', L.magX - 0.055, magTopY - 0.135, -0.056, L.magX + 0.055, magTopY - 0.008, 0.056, 0.004);
      // Exposed brass cartridge belt feeding into receiver
      for (let b = 0; b < 5; b++) {
        const by = magTopY - 0.01 + b * 0.011;
        magB.addCylinderX('brass', L.magX - 0.022, L.magX + 0.018, by, -recHalfW - 0.014, 0.0042, 0.0032, 8);
      }
      magBottomY = magTopY - 0.135;
    } else if (spec.magazine === 'drum') {
      // Twin-drum or single high-cap cylindrical drum magazine
      const drumR = 0.062;
      const drumY = magTopY - 0.088;
      magB.addMachinedBox('polymer', L.magX - 0.024, drumY, -0.014, L.magX + 0.024, magTopY + 0.005, 0.014, 0.002);
      magB.addCylinderX('polymer', L.magX - 0.034, L.magX + 0.034, drumY, 0, drumR, drumR);
      magB.addCylinderX('accent', L.magX - 0.037, L.magX + 0.037, drumY, 0, drumR * 0.45, drumR * 0.45);
      magBottomY = drumY - drumR;
    } else if (spec.magazine === 'curved') {
      // Curved banana magazine (AK / MP5 / STANAG curve)
      const magW = arch === 'smg' ? 0.034 : 0.056;
      const magH = arch === 'smg' ? 0.155 : 0.17;
      magB.addExtrudedXY(
        'polymer',
        [
          [L.magX - magW * 0.48, magTopY],
          [L.magX + magW * 0.48, magTopY],
          [L.magX + magW * 0.58, magTopY - magH * 0.52],
          [L.magX + magW * 0.88, magTopY - magH],
          [L.magX - magW * 0.1, magTopY - magH - 0.012],
          [L.magX - magW * 0.35, magTopY - magH * 0.54],
        ],
        arch === 'smg' ? 0.022 : 0.026,
        0,
        0.002
      );
      magBottomY = magTopY - magH - 0.012;
    } else if (spec.magazine === 'energy-cell') {
      // Sci-Fi glowing plasma battery magazine
      magB.addMachinedBox('polymer', L.magX - 0.032, magTopY - 0.125, -0.018, L.magX + 0.032, magTopY, 0.018, 0.0025);
      magB.addBox('emissive', L.magX - 0.014, magTopY - 0.105, -0.0195, L.magX + 0.014, magTopY - 0.025, 0.0195, 0.1);
      magB.addMachinedBox('accent', L.magX - 0.035, magTopY - 0.132, -0.02, L.magX + 0.035, magTopY - 0.118, 0.02, 0.002);
      magBottomY = magTopY - 0.132;
    } else {
      // Standard or Extended box magazine
      const magLen = spec.magazine === 'extended' ? 0.21 : L.isSniper ? 0.105 : 0.155;
      const magW = arch === 'smg' ? 0.032 : L.isSniper ? 0.072 : 0.056;
      const slant = 0.018;
      magB.addExtrudedXY(
        'barrelSteel',
        [
          [L.magX - magW * 0.5, magTopY],
          [L.magX + magW * 0.5, magTopY],
          [L.magX + magW * 0.5 + slant, magTopY - magLen],
          [L.magX - magW * 0.5 + slant, magTopY - magLen - 0.006],
        ],
        arch === 'smg' ? 0.021 : 0.025,
        0,
        0.002
      );
      magB.addMachinedBox('accent', L.magX - magW * 0.52 + slant, magTopY - magLen - 0.012, -0.014, L.magX + magW * 0.52 + slant, magTopY - magLen, 0.014, 0.0015);
      magBottomY = magTopY - magLen - 0.012;
    }
  }

  // =========================================================================
  // 8. OPTIC / SIGHTS (Separate modular sub-mesh `SM_Optic`)
  // =========================================================================
  const railTopY = L.isHandgun ? recTopY + 0.003 : (L.isLMG ? recTopY + 0.023 : recTopY + 0.007);
  const opticX = L.isHandgun ? 0.015 : (recMinX + recMaxX) * 0.45 + 0.02;
  let adsHeightY = railTopY + 0.026;

  if (spec.optic === 'iron') {
    // Flip-up rear aperture & front sight post
    const rearX = recMinX + 0.024;
    const frontX = L.isHandgun ? recMaxX - 0.01 : Math.max(hgEndX - 0.016, recMaxX + 0.04);
    opticB.addMachinedBox('railDark', rearX - 0.01, railTopY, -0.012, rearX + 0.01, railTopY + 0.022, -0.004, 0.001);
    opticB.addMachinedBox('railDark', rearX - 0.01, railTopY, 0.004, rearX + 0.01, railTopY + 0.022, 0.012, 0.001);
    opticB.addMachinedBox('railDark', frontX - 0.008, railTopY, -0.01, frontX + 0.008, railTopY + 0.024, 0.01, 0.001);
    opticB.addBox('emissive', frontX - 0.002, railTopY + 0.015, -0.002, frontX + 0.002, railTopY + 0.023, 0.002, 0.1);
    adsHeightY = railTopY + 0.018;
  } else if (spec.optic === 'red-dot') {
    const cy = railTopY + 0.028;
    opticB.addMachinedBox('railDark', opticX - 0.024, railTopY, -0.014, opticX + 0.024, railTopY + 0.014, 0.014, 0.0015);
    opticB.addHollowTubeX('railDark', opticX - 0.034, opticX + 0.036, cy, 0, 0.0175, 0.0135);
    opticB.addCylinderX('opticLens', opticX - 0.004, opticX + 0.004, cy, 0, 0.013, 0.013);
    // Brightness turret on side
    opticB.addCylinderZ('accent', opticX, cy + 0.005, 0.015, 0.023, 0.006, 0.006, 10);
    adsHeightY = cy;
  } else if (spec.optic === 'holo') {
    const cy = railTopY + 0.03;
    opticB.addMachinedBox('railDark', opticX - 0.042, railTopY, -0.018, opticX + 0.044, railTopY + 0.015, 0.018, 0.002);
    // Protective EOTech-style hood
    opticB.addMachinedBox('receiver', opticX - 0.036, railTopY + 0.014, -0.021, opticX + 0.034, railTopY + 0.048, -0.016, 0.0015);
    opticB.addMachinedBox('receiver', opticX - 0.036, railTopY + 0.014, 0.016, opticX + 0.034, railTopY + 0.048, 0.021, 0.0015);
    opticB.addMachinedBox('receiver', opticX - 0.036, railTopY + 0.044, -0.021, opticX + 0.034, railTopY + 0.05, 0.021, 0.0015);
    opticB.addBox('opticLens', opticX - 0.003, railTopY + 0.017, -0.015, opticX + 0.003, railTopY + 0.043, 0.015, 0.1);
    adsHeightY = cy;
  } else if (spec.optic === 'acog') {
    const cy = railTopY + 0.034;
    opticB.addMachinedBox('railDark', opticX - 0.04, railTopY, -0.013, opticX + 0.04, railTopY + 0.016, 0.013, 0.002);
    opticB.addCylinderX('receiver', opticX - 0.068, opticX + 0.022, cy, 0, 0.016, 0.018);
    opticB.addHollowTubeX('receiver', opticX + 0.02, opticX + 0.075, cy, 0, 0.023, 0.019);
    opticB.addCylinderX('opticLens', opticX + 0.062, opticX + 0.068, cy, 0, 0.0185, 0.0185);
    // Glowing fiber-optic collector tube on top
    opticB.addCylinderX('emissive', opticX - 0.02, opticX + 0.04, cy + 0.021, 0, 0.0032, 0.0032, 8);
    adsHeightY = cy;
  } else if (spec.optic === 'sniper-scope') {
    const cy = railTopY + 0.038;
    // Dual scope mount rings
    opticB.addMachinedBox('railDark', opticX - 0.068, railTopY, -0.014, opticX - 0.046, cy, 0.014, 0.0015);
    opticB.addMachinedBox('railDark', opticX + 0.034, railTopY, -0.014, opticX + 0.056, cy, 0.014, 0.0015);
    // Scope main tube + ocular bell + long objective sunshade
    opticB.addCylinderX('receiver', opticX - 0.135, opticX - 0.078, cy, 0, 0.021, 0.015);
    opticB.addCylinderX('receiver', opticX - 0.078, opticX + 0.065, cy, 0, 0.015, 0.015);
    opticB.addCylinderX('receiver', opticX + 0.065, opticX + 0.115, cy, 0, 0.015, 0.027);
    opticB.addHollowTubeX('receiver', opticX + 0.115, opticX + 0.175, cy, 0, 0.027, 0.0235);
    opticB.addCylinderX('opticLens', opticX + 0.132, opticX + 0.138, cy, 0, 0.023, 0.023);
    opticB.addCylinderX('opticLens', opticX - 0.132, opticX - 0.126, cy, 0, 0.017, 0.017);
    // Elevation & windage tactical turrets
    opticB.addCylinder('accent', opticX - 0.005, cy + 0.014, cy + 0.028, 0, 0.008, 0.008, 12);
    opticB.addCylinderZ('accent', opticX - 0.005, cy, 0.014, 0.028, 0.008, 0.008, 12);
    adsHeightY = cy;
  }

  // =========================================================================
  // 9. UNDERBARREL ATTACHMENT (Separate modular sub-mesh `SM_Underbarrel`)
  // =========================================================================
  const underX = L.isHandgun ? 0.098 : Math.min(hgEndX - 0.045, recMaxX + Math.max(0.08, (hgEndX - recMaxX) * 0.55));
  const underY = L.isHandgun ? recBotY + 0.001 : hgMinY - 0.007;

  if (spec.underbarrel !== 'none' && (!L.isRevolver)) {
    if (spec.underbarrel === 'vertical-grip' && !L.isHandgun) {
      underB.addMachinedBox('railDark', underX - 0.02, underY - 0.014, -0.014, underX + 0.02, underY + 0.003, 0.014, 0.0015);
      underB.addCylinder('grip', underX, underY - 0.108, underY - 0.012, 0, 0.0145, 0.0155, lodSegs(lod, 16, 10, 8));
      underB.addCylinder('accent', underX, underY - 0.114, underY - 0.105, 0, 0.015, 0.014, 12);
    } else if (spec.underbarrel === 'angled-grip' && !L.isHandgun) {
      underB.addExtrudedXY(
        'grip',
        [
          [underX - 0.052, underY + 0.002],
          [underX + 0.056, underY + 0.002],
          [underX + 0.048, underY - 0.026],
          [underX - 0.018, underY - 0.046],
          [underX - 0.052, underY - 0.022],
        ],
        0.028,
        0,
        0.0025
      );
    } else if (spec.underbarrel === 'laser') {
      // Tactical under-rail laser/flashlight module (works on pistols & rifles!)
      const lLen = L.isHandgun ? 0.052 : 0.088;
      underB.addMachinedBox('railDark', underX - lLen * 0.5, underY - 0.024, -0.014, underX + lLen * 0.5, underY + 0.002, 0.014, 0.002);
      underB.addCylinderX('chrome', underX + lLen * 0.45, underX + lLen * 0.56, underY - 0.012, 0, 0.008, 0.009, 12);
      underB.addCylinderX('emissive', underX + lLen * 0.54, underX + lLen * 0.58, underY - 0.012, 0, 0.0055, 0.0055, 10);
    } else if (spec.underbarrel === 'grenade-launcher' && !L.isHandgun) {
      // 40mm Underbarrel Grenade Launcher (M203 / M320 style)
      const glStart = Math.max(recMaxX + 0.01, underX - 0.08);
      const glEnd = glStart + 0.22;
      const glY = underY - 0.028;
      underB.addMachinedBox('railDark', glStart, underY - 0.012, -0.016, glEnd - 0.04, underY + 0.004, 0.016, 0.002);
      underB.addHollowTubeX('barrelSteel', glStart + 0.01, glEnd, glY, 0, 0.023, 0.018);
      underB.addMachinedBox('grip', glStart + 0.045, glY - 0.026, -0.024, glEnd - 0.03, glY + 0.004, 0.024, 0.003);
      underB.addMachinedBox('accent', glStart - 0.01, glY - 0.04, -0.008, glStart + 0.018, glY, 0.008, 0.0015);
    } else if (spec.underbarrel === 'bipod' && !L.isHandgun) {
      // Tactical deployed bipod at front of handguard
      const bpX = Math.max(underX + 0.04, hgEndX - 0.025);
      underB.addMachinedBox('railDark', bpX - 0.02, underY - 0.02, -0.016, bpX + 0.02, underY + 0.004, 0.016, 0.002);
      for (const side of [-1, 1]) {
        underB.addOrientedCylinder('barrelSteel', [bpX, underY - 0.018, side * 0.014], [bpX + 0.03, underY - 0.19, side * 0.11], 0.0065, 0.0055, 10);
        underB.addSphere('grip', bpX + 0.03, underY - 0.194, side * 0.112, 0.01, 10, 8);
      }
    }
  }

  // =========================================================================
  // ASSEMBLE MODULAR PARTS
  // =========================================================================
  const partSpecs: ModularPartSpec[] = [
    { name: 'SM_Receiver', role: 'Core Receiver / Frame', animatable: false, explodeOffset: [0, 0, 0], batcher: recB },
    { name: 'SM_Barrel', role: 'Barrel & Gas System', animatable: false, explodeOffset: [0.09, 0.01, 0], batcher: barrelB },
    { name: 'SM_Muzzle', role: 'Muzzle Attachment', animatable: false, explodeOffset: [0.19, 0.01, 0], batcher: muzzleB },
    { name: 'SM_Handguard', role: 'Handguard / Forend', animatable: L.isShotgun, explodeOffset: [0.06, -0.04, 0], batcher: handguardB },
    { name: 'SM_Stock', role: 'Buttstock', animatable: spec.stock === 'collapsible' || spec.stock === 'folding', explodeOffset: [-0.14, 0, 0], batcher: stockB },
    { name: 'SM_Grip', role: 'Pistol Grip', animatable: false, explodeOffset: [-0.02, -0.08, 0], batcher: gripB },
    { name: 'SM_Trigger', role: 'Trigger Assembly', animatable: true, explodeOffset: [0.01, -0.05, 0], batcher: triggerB },
    { name: 'SM_BoltOrSlide', role: L.isHandgun ? 'Slide / Hammer' : 'Bolt Carrier & Charging Handle', animatable: true, explodeOffset: [-0.05, 0.055, 0.035], batcher: boltB },
    { name: 'SM_Magazine', role: L.isRevolver ? 'Revolving Cylinder' : 'Detachable Magazine', animatable: true, explodeOffset: [0.01, -0.14, L.isRevolver ? 0.07 : 0], batcher: magB },
    { name: 'SM_Optic', role: 'Optic / Sight', animatable: false, explodeOffset: [0, 0.095, 0], batcher: opticB },
    { name: 'SM_Underbarrel', role: 'Underbarrel Module', animatable: false, explodeOffset: [0.05, -0.11, 0], batcher: underB },
  ];

  const { root, parts, partInfos, usedSlots } = buildModularPartsGroup(partSpecs, materials);

  // =========================================================================
  // UE5 GAMEPLAY & ATTACHMENT SOCKETS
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
      name: 'SOCKET_Muzzle',
      role: 'muzzle',
      position: [muzzleTipX, bY, 0],
      rotation: [0, 0, 0],
      color: '#ef4444',
    },
    {
      name: 'SOCKET_Optic',
      role: 'optic',
      position: [opticX, railTopY, 0],
      rotation: [0, 0, 0],
      color: '#3b82f6',
    },
    {
      name: 'SOCKET_ADS',
      role: 'ads',
      position: [opticX - 0.08, adsHeightY, 0],
      rotation: [0, 0, 0],
      color: '#8b5cf6',
    },
  ];

  if (!L.isRevolver) {
    sockets.push({
      name: 'SOCKET_EjectionPort',
      role: 'ejection',
      position: [L.isHandgun ? 0.05 : 0.075, bY + 0.008, recHalfW + 0.008],
      rotation: [0, -Math.PI * 0.5, 0],
      color: '#f59e0b',
    });
  }

  if (!L.isRevolver && !L.isShotgun) {
    sockets.push({
      name: 'SOCKET_Magazine',
      role: 'magazine',
      position: [L.magX, magTopY - 0.02, 0],
      rotation: [0, 0, 0],
      color: '#06b6d4',
    });
  }

  if (!L.isHandgun) {
    sockets.push(
      {
        name: 'SOCKET_Underbarrel',
        role: 'underbarrel',
        position: [underX, underY, 0],
        rotation: [0, 0, 0],
        color: '#ec4899',
      },
      {
        name: 'SOCKET_LeftHand',
        role: 'offhand',
        position: [
          underX,
          spec.underbarrel === 'vertical-grip' ? underY - 0.055 : underY - 0.012,
          0,
        ],
        rotation: [0, 0, 0],
        color: '#14b8a6',
      }
    );
  }

  // =========================================================================
  // UE5 SIMPLE COLLISION BOXES (UBX_<AssetName>_01, ...)
  // =========================================================================
  const collisions: WeaponCollisionBox[] = [
    {
      name: 'UBX_ReceiverBody_01',
      center: [(stockBackX + muzzleTipX) * 0.5, (recBotY + recTopY) * 0.5, 0],
      size: [Math.max(0.08, muzzleTipX - stockBackX), Math.max(0.05, recTopY - recBotY + 0.02), Math.max(0.04, recHalfW * 2.4)],
    },
    {
      name: 'UBX_GripAndMag_02',
      center: [(0 + L.magX) * 0.5, (recBotY + Math.min(-0.06, magBottomY)) * 0.5, 0],
      size: [Math.max(0.07, Math.abs(L.magX) + 0.08), Math.max(0.08, recBotY - Math.min(-0.06, magBottomY)), 0.055],
    },
  ];
  if (spec.optic !== 'iron') {
    collisions.push({
      name: 'UBX_OpticHood_03',
      center: [opticX, railTopY + 0.032, 0],
      size: [spec.optic === 'sniper-scope' ? 0.28 : 0.1, 0.06, 0.05],
    });
  }

  return { root, parts, partInfos, sockets, collisions, usedSlots };
}
