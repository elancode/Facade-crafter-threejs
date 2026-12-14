import * as THREE from 'three/webgpu';
import {
  DEFAULT_STUDIO_OPTIONS,
  GeneratedSceneResult,
  LightingKey,
  MassingState,
  ProjectConfig,
  StudioOptions,
  StyleKey,
} from '../core/types';
import { TextureLoadProgress } from '../building/pbrHelpers';
import { ProjectSceneDriver } from '../viewports/WebGPUStudioViewport';
import type { BuildingSpec } from './procedural';
import { generateStreetScene, type StreetSpec } from './street';
import { generateSettlementScene } from '../settlement/sceneBuilder';
import type { SettlementSpec } from '../settlement/types';
import { ShopfrontMaterials } from './materials';
import {
  computeShopfrontMetrics,
  DynamicShopLight,
  generateShopfrontScene,
} from './generator';

export const PROJECT_CONFIG: ProjectConfig = {
  id: '08-facade-craft',
  name: 'City Crafter',
  subtitle: 'Procedural City & Building Studio',
  rightBadgeSub: 'Architecture & Business Grammar',
  repoSlug: 'Facade-crafter-threejs',
  scale: {
    verticalSnap: 3.4,
    horizontalSnap: 1.5,
    fineSnap: 0.5,
    minBoxSize: 1.4,
    groundSnapThreshold: 1.2,
    defaultInset: 1.0,
    sideStepOut: 2.5,
    verticalStepLabel: '+1 Story (3.4m)',
    sideStepLabel: '+2.5m Bay',
    snapLabel: 'Bay Snap',
    gridSize: 44,
    gridMinorDivs: 44,
    gridMajorDivs: 11,
    minCamDist: 6,
    maxCamDist: 64,
    defaultCamPos: [19.5, 11.2, 24.5],
    defaultCamTarget: [0, 3.2, 0.5],
  },
  presets: [
    {
      id: 'paris-cafe',
      label: 'Paris Café',
      defaultStyle: 'style-a',
      boxes: [
        { min: [-5.5, 0, -3.5], max: [5.5, 7.2, 3.5] },
      ],
    },
    {
      id: 'corner-bakery',
      label: 'Corner Bistro',
      defaultStyle: 'style-a',
      boxes: [
        { min: [-5.5, 0, -4.5], max: [2.0, 7.2, 3.5] },
        { min: [2.0, 0, -4.5], max: [5.5, 3.8, 1.0] },
        { min: [2.0, 3.8, -4.5], max: [6.0, 7.2, 2.5] },
      ],
    },
    {
      id: 'tokyo-roastery',
      label: 'Tokyo Kissa',
      defaultStyle: 'style-c',
      boxes: [
        { min: [-3.0, 0, -3.0], max: [3.0, 10.6, 3.0] },
      ],
    },
    {
      id: 'soho-row',
      label: 'SoHo Row',
      defaultStyle: 'style-b',
      boxes: [
        { min: [-7.5, 0, -3.5], max: [-2.5, 10.6, 3.5] },
        { min: [-2.5, 0, -3.5], max: [2.5, 7.2, 2.0] },
        { min: [2.5, 0, -3.5], max: [7.5, 7.2, 3.5] },
        { min: [2.5, 7.2, -3.5], max: [7.0, 10.6, 2.0] },
      ],
    },
    {
      id: 'midtown-tower',
      label: 'Midtown Deco',
      defaultStyle: 'style-d',
      boxes: [
        { min: [-6.0, 0, -5.0], max: [6.0, 14.0, 5.0] },
        { min: [-4.5, 14.0, -4.0], max: [4.5, 20.8, 4.0] },
      ],
    },
    {
      id: 'california-strip',
      label: 'Cali Mission',
      defaultStyle: 'style-e',
      boxes: [
        { min: [-6.5, 0, -4.5], max: [6.5, 7.2, 4.5] },
      ],
    },
    {
      id: 'mumbai-deco',
      label: 'Mumbai Deco',
      defaultStyle: 'style-f',
      boxes: [
        { min: [-5.5, 0, -4.5], max: [5.5, 14.0, 4.5] },
      ],
    },
    {
      id: 'chinese-block',
      label: 'Chinese Block',
      defaultStyle: 'style-g',
      boxes: [
        { min: [-9.0, 0, -6.5], max: [9.0, 20.8, 6.5] },
      ],
    },
    {
      id: 'italy-rome',
      label: 'Rome Trastevere',
      defaultStyle: 'style-h',
      boxes: [
        { min: [-6.0, 0, -4.5], max: [6.0, 14.0, 4.5] },
      ],
    },
    {
      id: 'cyberpunk-hub',
      label: 'Cyberpunk Hub',
      defaultStyle: 'style-i',
      boxes: [
        { min: [-6.5, 0, -5.0], max: [6.5, 14.0, 5.0] },
        { min: [-4.5, 14.0, -4.0], max: [4.5, 24.2, 4.0] },
      ],
    },
  ],
  styles: [
    { id: 'style-a', label: 'Paris', accent: '#2f6e5b' },
    { id: 'style-b', label: 'SoHo', accent: '#c4623d' },
    { id: 'style-c', label: 'Tokyo', accent: '#3d5a80' },
    { id: 'style-d', label: 'Midtown', accent: '#4c6b8a' },
    { id: 'style-e', label: 'California', accent: '#c97843' },
    { id: 'style-f', label: 'Mumbai', accent: '#d4822a' },
    { id: 'style-g', label: 'Chinese', accent: '#c83226' },
    { id: 'style-h', label: 'Italy', accent: '#b84a32' },
    { id: 'style-i', label: 'Cyberpunk', accent: '#00d2ff' },
  ],
  lightingOptions: [
    {
      id: 'mood-a',
      label: 'Morning',
      icon: 'sun',
      activeClass: 'active',
      title: 'Crisp pale Parisian architectural morning daylight',
    },
    {
      id: 'mood-b',
      label: 'Apéro',
      icon: 'sunrise',
      activeClass: 'active-amber',
      title: 'Warm late-afternoon golden sun across awnings & terrace',
    },
    {
      id: 'mood-c',
      label: 'Evening',
      icon: 'moon',
      activeClass: 'active-violet',
      title: 'Blue-hour café street with glowing vitrines, signage & streetlamps',
    },
  ],
  defaultLighting: 'mood-a',
  lightingLooks: {
    'mood-a': {
      hdriUrl: '/hdri/daylight.hdr',
      useFlatBackdrop: false,
      backdropColor: '#d9e5f0',
      exposure: 0.96,
      envIntensity: 0.62,
      bgIntensity: 0.88,
      tone: THREE.NeutralToneMapping,
      keyColor: '#fff6ea',
      keyIntensity: 3.75,
      keyAzimuth: 38,
      keyElevation: 46,
      keySoftness: 2.0,
      fillColor: '#cfe0f5',
      fillIntensity: 0.76,
      fillAzimuth: -125,
      fillElevation: 28,
      rimColor: '#ffffff',
      rimIntensity: 0.42,
      rimAzimuth: -155,
      rimElevation: 36,
      skyColor: '#dce8f6',
      groundColor: '#9c9589',
      hemiIntensity: 0.56,
      fogColor: '#dbe5ef',
      fogDensity: 0.0038,
      uplightColor: '#ffe8cc',
      uplights: 0.0,
      contrast: 1.10,
      saturation: 1.05,
      vignette: 0.11,
      grain: 0.004,
      temperature: 0.01,
      shadowTint: '#7a879a',
      highlightTint: '#fffdf9',
      splitTone: 0.05,
    },
    'mood-b': {
      hdriUrl: '/hdri/golden_hour.hdr',
      useFlatBackdrop: false,
      backdropColor: '#a55a38',
      exposure: 0.94,
      envIntensity: 0.56,
      bgIntensity: 0.78,
      tone: THREE.ACESFilmicToneMapping,
      keyColor: '#ffb36b',
      keyIntensity: 4.4,
      keyAzimuth: 58,
      keyElevation: 19,
      keySoftness: 2.6,
      fillColor: '#6b88c4',
      fillIntensity: 0.52,
      fillAzimuth: -115,
      fillElevation: 24,
      rimColor: '#ffd4a0',
      rimIntensity: 0.85,
      rimAzimuth: -145,
      rimElevation: 20,
      skyColor: '#e8b68c',
      groundColor: '#5c493c',
      hemiIntensity: 0.42,
      fogColor: '#c78c66',
      fogDensity: 0.0052,
      uplightColor: '#ffba6b',
      uplights: 0.16,
      contrast: 1.12,
      saturation: 1.12,
      vignette: 0.16,
      grain: 0.006,
      temperature: 0.07,
      shadowTint: '#42537a',
      highlightTint: '#ffe3bc',
      splitTone: 0.09,
    },
    'mood-c': {
      hdriUrl: '/hdri/twilight.hdr',
      useFlatBackdrop: true,
      backdropColor: '#131f44',
      exposure: 1.06,
      envIntensity: 0.26,
      bgIntensity: 0.6,
      tone: THREE.ACESFilmicToneMapping,
      keyColor: '#88b0f2',
      keyIntensity: 2.15,
      keyAzimuth: -54,
      keyElevation: 34,
      keySoftness: 2.6,
      fillColor: '#415fa0',
      fillIntensity: 0.28,
      fillAzimuth: 120,
      fillElevation: 22,
      rimColor: '#a0c4ff',
      rimIntensity: 0.78,
      rimAzimuth: 148,
      rimElevation: 28,
      skyColor: '#253b70',
      groundColor: '#1b1820',
      hemiIntensity: 0.26,
      fogColor: '#131f44',
      fogDensity: 0.0068,
      uplightColor: '#ffbf69',
      uplights: 0.52,
      contrast: 1.15,
      saturation: 1.14,
      vignette: 0.22,
      grain: 0.008,
      temperature: -0.05,
      shadowTint: '#1c2f63',
      highlightTint: '#ffdfb0',
      splitTone: 0.11,
    },
  },
  toggleA: {
    label: 'Terrace',
    title: 'Toggle sidewalk bistro tables, chalkboard menu, potted bay laurels & streetlamps',
    defaultValue: true,
  },
  toggleB: {
    label: 'Awnings',
    title: 'Toggle striped architectural canvas awnings & projecting backlit blade signs',
    defaultValue: true,
  },
  computeMetrics: (state: MassingState, faceCount: number) => {
    const m = computeShopfrontMetrics(state);
    return [
      { label: 'Stories', value: String(m.stories) },
      { label: 'Vitrines', value: String(m.vitrines) },
      { label: 'Tables', value: String(m.tables) },
      { label: 'Faces', value: String(faceCount) },
    ];
  },
};

export function createProjectDriver(
  onTexProgress: (p: TextureLoadProgress) => void
): ProjectSceneDriver {
  const materials = new ShopfrontMaterials(onTexProgress);
  let activeLights: DynamicShopLight[] = [];
  let currentLighting: LightingKey = PROJECT_CONFIG.defaultLighting;

  const syncLightIntensities = (lighting: LightingKey) => {
    const isEvening = lighting === 'mood-c';
    const isApero = lighting === 'mood-b';
    for (const dl of activeLights) {
      if(dl.kind==='neon'){
        dl.light.intensity=isEvening?16:isApero?5:0;
      }else if (dl.kind === 'interior') {
        dl.light.intensity = isEvening ? 6.4 : isApero ? 1.8 : 0.45;
      } else {
        dl.light.intensity = isEvening ? 5.6 : isApero ? 1.1 : 0.0;
      }
      dl.light.visible = dl.light.intensity > 0.01;
    }
  };

  return {
    generate: (
      state: MassingState,
      style: StyleKey,
      lighting: LightingKey,
      toggleA: boolean,
      toggleB: boolean,
      spec?: BuildingSpec,
      street?: StreetSpec,
      studioOptions: StudioOptions = DEFAULT_STUDIO_OPTIONS,
      settlement?: SettlementSpec
    ): GeneratedSceneResult => {
      currentLighting = lighting;
      materials.applyMood(lighting);
      if (settlement) {
        materials.applyIdentity(style, undefined, studioOptions.imperfection);
        const res = generateSettlementScene(settlement, style, lighting, toggleA, toggleB, materials, studioOptions);
        activeLights = res.dynamicLights;
        syncLightIntensities(lighting);
        return {
          group: res.group,
          bounds: res.bounds,
        };
      }
      if (street) {
        materials.applyIdentity(style, undefined, studioOptions.imperfection);
        const res = generateStreetScene(street, style, lighting, toggleA, toggleB, materials, studioOptions);
        activeLights = res.dynamicLights;
        syncLightIntensities(lighting);
        return {
          group: res.group,
          bounds: res.bounds,
        };
      }
      materials.applyIdentity(style, spec, studioOptions.imperfection);
      const res = generateShopfrontScene(state, style, lighting, toggleA, toggleB, materials, spec, studioOptions);
      activeLights = res.dynamicLights;
      syncLightIntensities(lighting);
      return {
        group: res.group,
        bounds: res.bounds,
      };
    },

    onLightingChange: (_style: StyleKey, lighting: LightingKey) => {
      currentLighting = lighting;
      materials.applyMood(lighting);
      syncLightIntensities(lighting);
    },

    setEnvironmentMap: (envMap: THREE.Texture | null) => {
      materials.setEnvironmentMap(envMap);
      materials.applyMood(currentLighting);
    },

    dispose: () => {
      activeLights = [];
      materials.dispose();
    },
  };
}
