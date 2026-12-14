import * as THREE from 'three/webgpu';
import {
  Fn,
  abs,
  clamp,
  dot,
  float,
  fract,
  length,
  max,
  mix,
  mrt,
  normalView,
  output,
  pass,
  renderOutput,
  screenUV,
  sin,
  smoothstep,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { ao } from 'three/examples/jsm/tsl/display/GTAONode.js';
import { denoise } from 'three/examples/jsm/tsl/display/DenoiseNode.js';
import {
  DEFAULT_STUDIO_OPTIONS,
  GeneratedSceneResult,
  LightingKey,
  MassingState,
  ProjectConfig,
  StudioOptions,
  StyleKey,
  WeatherKey,
} from '../core/types';
import type { BuildingSpec } from '../project/procedural';
import type { StreetSpec } from '../project/street';
import { sampleRiverCenterZ, type SettlementSpec } from '../settlement/types';
import { TextureLoadProgress } from '../building/pbrHelpers';
import { generateWeapon } from '../weapons/generator';
import { WeaponMaterialLibrary } from '../weapons/materials';
import { WeaponFXSystem } from '../weapons/WeaponFXSystem';
import type {
  WeaponBuildResult,
  WeaponCameraPreset,
  WeaponLightingMood,
  WeaponSpec,
} from '../weapons/types';

export type GPUBackendKind = 'WebGPU' | 'WebGL2';
export type StudioWorkspaceMode = 'architecture' | 'weapons';

export interface ProjectedSocketBadge {
  name: string;
  role: string;
  color: string;
  x: number;
  y: number;
  visible: boolean;
}

export interface WeaponStudioCallbacks {
  onBuildUpdated?: (build: WeaponBuildResult) => void;
  onProjectedSockets?: (badges: ProjectedSocketBadge[]) => void;
}

export interface StudioLoadSnapshot {
  gpuReady: boolean;
  gpuBackend: GPUBackendKind | null;
  texturesLoaded: number;
  texturesTotal: number;
  hdrisLoaded: number;
  hdrisTotal: number;
  currentAsset: string;
  warmedUp: boolean;
}

export interface ProjectSceneDriver {
  generate: (
    state: MassingState,
    style: StyleKey,
    lighting: LightingKey,
    toggleA: boolean,
    toggleB: boolean,
    spec?: BuildingSpec,
    street?: StreetSpec,
    studioOptions?: StudioOptions,
    settlement?: SettlementSpec
  ) => GeneratedSceneResult;
  onLightingChange: (style: StyleKey, lighting: LightingKey) => void;
  setEnvironmentMap: (envMap: THREE.Texture | null) => void;
  dispose: () => void;
}

export interface StudioViewportCallbacks {
  onBackendReady?: (backend: GPUBackendKind) => void;
  onInitError?: (error: unknown) => void;
  onLoadSnapshot?: (snapshot: StudioLoadSnapshot) => void;
}

interface SavedCameraState {
  pos: THREE.Vector3;
  target: THREE.Vector3;
  near: number;
  far: number;
  minDistance: number;
  maxDistance: number;
  maxPolarAngle: number;
}

interface WeaponMoodLook {
  bg: string | null;
  hdriUrl: string;
  exposure: number;
  envIntensity: number;
  ambientColor: string;
  ambientIntensity: number;
  keyColor: string;
  keyIntensity: number;
  fillColor: string;
  fillIntensity: number;
  rimColor: string;
  rimIntensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  gridMajor: string;
  gridMinor: string;
  shadowOpacity: number;
}

const WEAPON_MOOD_LOOKS: Record<WeaponLightingMood, WeaponMoodLook> = {
  studio: {
    bg: null, // Uses crisp minimalist #ffffff studio backdrop + WebGPU GTAO
    hdriUrl: '/hdri/daylight.hdr',
    exposure: 1.08,
    envIntensity: 0.95,
    ambientColor: '#ffffff',
    ambientIntensity: 0.65,
    keyColor: '#fffaf2',
    keyIntensity: 3.1,
    fillColor: '#dbe8fa',
    fillIntensity: 1.45,
    rimColor: '#ffffff',
    rimIntensity: 1.85,
    hemiSky: '#f8fafc',
    hemiGround: '#cfd6e0',
    hemiIntensity: 1.15,
    gridMajor: '#bfc8d4',
    gridMinor: '#dfe5ed',
    shadowOpacity: 0.14,
  },
  tactical: {
    bg: '#1a2330',
    hdriUrl: '/hdri/twilight.hdr',
    exposure: 1.18,
    envIntensity: 1.05,
    ambientColor: '#b8d0f0',
    ambientIntensity: 0.6,
    keyColor: '#f2f7ff',
    keyIntensity: 3.4,
    fillColor: '#7aa7eb',
    fillIntensity: 1.65,
    rimColor: '#7dd3fc',
    rimIntensity: 2.7,
    hemiSky: '#8eaad4',
    hemiGround: '#283244',
    hemiIntensity: 1.1,
    gridMajor: '#425674',
    gridMinor: '#28364b',
    shadowOpacity: 0.28,
  },
  forge: {
    bg: '#231b17',
    hdriUrl: '/hdri/golden_hour.hdr',
    exposure: 1.14,
    envIntensity: 1.05,
    ambientColor: '#f2cfa8',
    ambientIntensity: 0.56,
    keyColor: '#ffdfb8',
    keyIntensity: 3.6,
    fillColor: '#8ba4d0',
    fillIntensity: 1.45,
    rimColor: '#ffad70',
    rimIntensity: 2.7,
    hemiSky: '#d4a678',
    hemiGround: '#362820',
    hemiIntensity: 1.05,
    gridMajor: '#5e493a',
    gridMinor: '#362a21',
    shadowOpacity: 0.28,
  },
};

function dirFrom(azDeg: number, elDeg: number, out = new THREE.Vector3()): THREE.Vector3 {
  const a = (azDeg * Math.PI) / 180;
  const e = (elDeg * Math.PI) / 180;
  return out.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
}

export class WebGPUStudioViewport {
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;

  private container: HTMLElement;
  private config: ProjectConfig;
  private driver: ProjectSceneDriver;
  private renderer: THREE.WebGPURenderer;
  private scene: THREE.Scene;
  private callbacks: StudioViewportCallbacks;
  private rgbeLoader = new RGBELoader();
  private hdriCache = new Map<string, THREE.DataTexture>();

  private keyLight: THREE.DirectionalLight;
  private fillLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private weaponAmbientLight: THREE.AmbientLight;
  private uplights: THREE.SpotLight[] = [];

  private postProcessing: THREE.PostProcessing | null = null;
  private aoStrengthUniform = uniform(0.82);
  private gradeTime = uniform(0.0);
  private gradeContrast = uniform(1.07);
  private gradeSaturation = uniform(1.02);
  private gradeVignette = uniform(0.12);
  private gradeGrain = uniform(0.005);
  private gradeTemperature = uniform(0.0);
  private gradeShadowTint = uniform(new THREE.Color('#9aa0a8'));
  private gradeHighlightTint = uniform(new THREE.Color('#ffffff'));
  private gradeSplitTone = uniform(0.03);

  private postFXEnabled = true;
  private postFXFailed = false;

  // Shared mode management (zero reload between Architecture and UE5 Weapons!)
  private studioMode: StudioWorkspaceMode = 'architecture';
  private savedArchCam: SavedCameraState | null = null;
  private savedWeaponCam: SavedCameraState | null = null;

  // Architecture content root
  private contentRoot = new THREE.Group();
  private cityContextRoot = new THREE.Group();
  private cityBlockMat = new THREE.MeshStandardMaterial({
    color: '#e6e8ec',
    roughness: 0.92,
    metalness: 0.0,
  });
  private cityGroundMat = new THREE.MeshStandardMaterial({
    color: '#eef0f3',
    roughness: 0.96,
    metalness: 0.0,
  });
  private currentBounds = new THREE.Box3();
  private currentTick?: (dt: number, elapsed: number) => void;
  private currentStyle: StyleKey = 'style-a';
  private currentLighting: LightingKey;
  private currentWeather: WeatherKey = 'clear';
  private studioOptions: StudioOptions = DEFAULT_STUDIO_OPTIONS;
  private lastState: MassingState | null = null;
  private isSettlementActive = false;
  private isStreetActive = false;
  private settlementFogEnabled = false;
  private skyDomeMesh: THREE.Mesh | null = null;
  private skyDomeTexCache = new Map<string, THREE.CanvasTexture>();
  private rainLines: THREE.LineSegments | null = null;
  private rainDrops: Float32Array | null = null;
  private snowPoints: THREE.Points | null = null;
  private snowFlakes: Float32Array | null = null;
  private snowTex: THREE.CanvasTexture | null = null;
  private flyActive = false;
  private flyProgress = 0;
  private flyDuration = 44;
  private flyPosCurve: THREE.CatmullRomCurve3 | null = null;
  private flyLookCurve: THREE.CatmullRomCurve3 | null = null;
  private flyTmpPos = new THREE.Vector3();
  private flyTmpLook = new THREE.Vector3();
  private onFlyStateChange?: (active: boolean) => void;
  private lastToggleA = true;
  private lastToggleB = true;

  // Weapons content root (shares exact same WebGPU renderer, scene, lights & HDRI cache!)
  private weaponRoot = new THREE.Group();
  private weaponAnchor = new THREE.Group();
  private weaponSocketOverlayGroup = new THREE.Group();
  private weaponCollisionOverlayGroup = new THREE.Group();
  private weaponGridGroup = new THREE.Group();
  private weaponOriginAxes: THREE.AxesHelper;
  private weaponMaterials = new WeaponMaterialLibrary();
  private weaponFX = new WeaponFXSystem();
  private weaponCallbacks: WeaponStudioCallbacks = {};
  private currentWeaponBuild: WeaponBuildResult | null = null;
  private weaponMood: WeaponLightingMood = 'studio';
  private weaponShowSockets = true;
  private weaponShowCollisions = false;
  private weaponShowGrid = true;
  private weaponShowWireframe = false;
  private weaponTurntable = false;
  private weaponExplodeTarget = 0;
  private weaponExplodeAmount = 0;
  private lastSocketProjectionMs = 0;
  private tempProjVec = new THREE.Vector3();
  private pressedKeys = new Set<string>();
  private walkFwd = new THREE.Vector3();
  private walkRight = new THREE.Vector3();
  private walkDelta = new THREE.Vector3();

  private onWalkKeyDown = (e: KeyboardEvent): void => {
    if (!this.isSettlementActive || this.studioMode !== 'architecture') return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
    const k = e.key.toLowerCase();
    if (['w', 'a', 's', 'd', 'q', 'e', 'shift', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
      this.pressedKeys.add(k);
    }
  };

  private onWalkKeyUp = (e: KeyboardEvent): void => {
    this.pressedKeys.delete(e.key.toLowerCase());
  };

  private onWalkBlur = (): void => {
    this.pressedKeys.clear();
  };

  private resizeObserver: ResizeObserver;
  private initialized = false;
  private disposed = false;
  private lastFrameTime = performance.now();
  private elapsed = 0;

  private loadState: StudioLoadSnapshot;
  private warmupFramesRemaining = 3;

  constructor(
    container: HTMLElement,
    config: ProjectConfig,
    createDriver: (onTexProgress: (p: TextureLoadProgress) => void) => ProjectSceneDriver,
    callbacks: StudioViewportCallbacks = {}
  ) {
    this.container = container;
    this.config = config;
    this.callbacks = callbacks;
    this.currentLighting = config.defaultLighting;

    const uniqueHdriUrls = Array.from(
      new Set(Object.values(config.lightingLooks).map((l) => l.hdriUrl))
    );

    this.loadState = {
      gpuReady: false,
      gpuBackend: null,
      texturesLoaded: 0,
      texturesTotal: 1,
      hdrisLoaded: 0,
      hdrisTotal: uniqueHdriUrls.length,
      currentAsset: 'Initializing WebGPU backend…',
      warmedUp: false,
    };

    const startLook = config.lightingLooks[this.currentLighting];
    this.scene = new THREE.Scene();
    this.scene.background = null;
    this.scene.fog = null;

    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(
      config.scale.fov ?? 32,
      w / h,
      Math.max(0.05, config.scale.minCamDist * 0.04),
      Math.max(250, config.scale.maxCamDist * 4)
    );
    this.camera.position.set(...config.scale.defaultCamPos);

    this.renderer = new THREE.WebGPURenderer({ antialias: true, alpha: true });
    this.renderer.setClearColor('#000000', 0);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = startLook.tone;
    this.renderer.toneMappingExposure = startLook.exposure;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minDistance = config.scale.minCamDist;
    this.controls.maxDistance = config.scale.maxCamDist;
    this.controls.target.set(...config.scale.defaultCamTarget);
    this.controls.update();
    this.controls.addEventListener('start', this.onControlsStart);

    this.driver = createDriver((p) => {
      if (this.disposed) return;
      this.loadState.texturesLoaded = p.loaded;
      this.loadState.texturesTotal = Math.max(1, p.total);
      if (p.lastUrl) this.loadState.currentAsset = p.lastUrl;
      this.emitLoadSnapshot();
    });

    this.keyLight = new THREE.DirectionalLight('#fff8f0', 4.0);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.bias = -0.00025;
    this.keyLight.shadow.normalBias = Math.max(0.005, config.scale.gridSize * 0.0003);
    this.keyLight.shadow.radius = 2.2;

    this.fillLight = new THREE.DirectionalLight('#eef1f6', 0.35);
    this.rimLight = new THREE.DirectionalLight('#ffffff', 0.35);
    this.hemiLight = new THREE.HemisphereLight('#eceef0', '#c8c3ba', 0.65);
    this.weaponAmbientLight = new THREE.AmbientLight('#ffffff', 0.65);
    this.weaponAmbientLight.visible = false;

    for (let i = 0; i < 4; i++) {
      const u = new THREE.SpotLight('#ffc884', 0, config.scale.gridSize * 0.6, Math.PI / 3.5, 0.85, 1.4);
      u.visible = false;
      this.uplights.push(u);
      this.scene.add(u, u.target);
    }
    this.scene.add(this.cityContextRoot);

    this.scene.add(
      this.keyLight,
      this.keyLight.target,
      this.fillLight,
      this.rimLight,
      this.hemiLight,
      this.weaponAmbientLight
    );
    this.scene.add(this.contentRoot);

    // Persistent Weapon Forge root (hidden until mode switches to 'weapons')
    this.weaponRoot.visible = false;
    this.weaponOriginAxes = new THREE.AxesHelper(0.12);
    this.weaponAnchor.add(this.weaponSocketOverlayGroup);
    this.weaponAnchor.add(this.weaponCollisionOverlayGroup);
    this.weaponAnchor.add(this.weaponOriginAxes);
    this.weaponRoot.add(this.weaponAnchor);
    this.weaponRoot.add(this.weaponGridGroup);
    this.weaponRoot.add(this.weaponFX.group);
    this.scene.add(this.weaponRoot);
    this.rebuildWeaponGrid();

    this.applyLighting(this.currentLighting);
    this.preloadHdris(uniqueHdriUrls);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);
    window.addEventListener('keydown', this.onWalkKeyDown);
    window.addEventListener('keyup', this.onWalkKeyUp);
    window.addEventListener('blur', this.onWalkBlur);

    void this.renderer.init().then(() => {
      if (this.disposed) {
        this.renderer.dispose();
        return;
      }
      this.initialized = true;
      this.handleResize();
      this.setupPostProcessing();

      const isWebGPU = Boolean(
        (this.renderer.backend as unknown as { isWebGPUBackend?: boolean })?.isWebGPUBackend
      );
      const backend: GPUBackendKind = isWebGPU ? 'WebGPU' : 'WebGL2';
      this.loadState.gpuReady = true;
      this.loadState.gpuBackend = backend;
      this.callbacks.onBackendReady?.(backend);
      this.emitLoadSnapshot();
      this.renderer.setAnimationLoop(this.renderFrame);
    }).catch(error => {
      if (!this.disposed) this.callbacks.onInitError?.(error);
    });
  }

  private setupPostProcessing(): void {
    try {
      const scenePass = pass(this.scene, this.camera);
      scenePass.setMRT(mrt({ output, normal: normalView }));
      const scenePassColor = scenePass.getTextureNode('output');
      const scenePassNormal = scenePass.getTextureNode('normal');
      const scenePassDepth = scenePass.getTextureNode('depth');

      const scaleFactor = Math.max(0.15, Math.min(1.5, this.config.scale.gridSize / 80));
      const aoPass = ao(scenePassDepth, scenePassNormal, this.camera);
      aoPass.resolutionScale = 0.5;
      aoPass.radius.value = 0.55 * scaleFactor;
      aoPass.distanceExponent.value = 1.4;
      aoPass.thickness.value = 1.4 * scaleFactor;
      aoPass.scale.value = 1.0;
      aoPass.samples.value = 8;

      const denoisePass = denoise(aoPass.getTextureNode(), scenePassDepth, scenePassNormal, this.camera);
      denoisePass.radius.value = 6;
      denoisePass.lumaPhi.value = 10;
      denoisePass.depthPhi.value = 2;
      denoisePass.normalPhi.value = 3;

      // Preserve exact MSAA silhouette & glass coverage while keeping the background pure #ffffff
      const alpha = clamp(scenePassColor.a, float(0.0), float(1.0));
      const unpremulRGB = scenePassColor.rgb.div(max(alpha, float(0.0001)));

      const aoFactor = mix(float(1.0), denoisePass.r, this.aoStrengthUniform);
      const litWithAO = vec4(unpremulRGB.mul(aoFactor), float(1.0));
      const displayNode = renderOutput(litWithAO);

      const lumaCoeff = vec3(0.2126, 0.7152, 0.0722);
      const dir = screenUV.sub(vec2(0.5, 0.5));
      const wb = vec3(
        float(1.0).add(this.gradeTemperature.mul(0.35)),
        float(1.0).add(this.gradeTemperature.mul(0.05)),
        float(1.0).sub(this.gradeTemperature.mul(0.4))
      );
      const colWB = displayNode.rgb.mul(wb);
      const luma0 = dot(colWB, lumaCoeff);
      const toned = mix(this.gradeShadowTint, this.gradeHighlightTint, smoothstep(0.05, 0.75, luma0));
      const tonedLuma = max(dot(toned, lumaCoeff), float(0.001));
      const colSplit = mix(colWB, colWB.mul(toned).div(tonedLuma), this.gradeSplitTone);
      const colContrast = colSplit.sub(0.5).mul(this.gradeContrast).add(0.5);
      const luma1 = dot(colContrast, lumaCoeff);
      const colSat = mix(vec3(luma1), colContrast, this.gradeSaturation);
      const vig = smoothstep(0.35, 0.95, length(dir.mul(vec2(1.0, 0.8))).mul(1.25));
      const colVig = colSat.mul(float(1.0).sub(vig.mul(this.gradeVignette)));
      const grainSeed = screenUV.mul(1.7).add(fract(this.gradeTime.mul(7.13)));
      const grainNoise = fract(sin(dot(grainSeed, vec2(12.9898, 78.233))).mul(43758.5453)).sub(0.5);
      const midWeight = float(0.4).add(float(0.6).mul(float(1.0).sub(abs(luma1.sub(0.5)).mul(2.0))));
      const colGraded = clamp(colVig.add(grainNoise.mul(this.gradeGrain).mul(midWeight)), 0.0, 1.0);

      // Composite graded scene cleanly over pure minimalist white backdrop (#ffffff)
      const finalRGB = mix(vec3(1.0, 1.0, 1.0), colGraded, alpha);

      const pp = new THREE.PostProcessing(this.renderer);
      pp.outputColorTransform = false;
      pp.outputNode = vec4(finalRGB, float(1.0));
      this.postProcessing = pp;
    } catch {
      this.postProcessing = null;
      this.postFXFailed = true;
    }
  }

  public setPostFXEnabled(enabled: boolean): void {
    this.postFXEnabled = enabled;
    this.aoStrengthUniform.value = enabled ? 0.82 : 0.0;
  }

  private emitLoadSnapshot(): void {
    this.callbacks.onLoadSnapshot?.({ ...this.loadState });
  }

  private preloadHdris(urls: string[]): void {
    let completed = 0;
    for (const url of urls) {
      this.rgbeLoader.load(
        url,
        (hdrTex) => {
          if (this.disposed) {
            hdrTex.dispose();
            return;
          }
          hdrTex.mapping = THREE.EquirectangularReflectionMapping;
          this.hdriCache.set(url, hdrTex);
          if (this.studioMode === 'architecture') {
            const curLook = this.config.lightingLooks[this.currentLighting];
            if (curLook.hdriUrl === url) {
              this.scene.environment = hdrTex;
              this.scene.background = null;
              this.driver.setEnvironmentMap(hdrTex);
            }
          } else {
            const wLook = WEAPON_MOOD_LOOKS[this.weaponMood];
            if (wLook.hdriUrl === url) {
              this.scene.environment = hdrTex;
              this.weaponMaterials.setEnvironmentMap(hdrTex);
            }
          }
          completed++;
          this.loadState.hdrisLoaded = completed;
          this.loadState.currentAsset = url;
          this.emitLoadSnapshot();
        },
        undefined,
        () => {
          if (this.disposed) return;
          completed++;
          this.loadState.hdrisLoaded = completed;
          this.emitLoadSnapshot();
        }
      );
    }
  }

  // =========================================================================
  // UNIFIED MODE SWITCHING (0ms instant switch — zero reload!)
  // =========================================================================

  private captureCameraState(): SavedCameraState {
    return {
      pos: this.camera.position.clone(),
      target: this.controls.target.clone(),
      near: this.camera.near,
      far: this.camera.far,
      minDistance: this.controls.minDistance,
      maxDistance: this.controls.maxDistance,
      maxPolarAngle: this.controls.maxPolarAngle,
    };
  }

  private restoreCameraState(state: SavedCameraState): void {
    this.camera.near = state.near;
    this.camera.far = state.far;
    this.camera.updateProjectionMatrix();
    this.controls.minDistance = state.minDistance;
    this.controls.maxDistance = state.maxDistance;
    this.controls.maxPolarAngle = state.maxPolarAngle;
    this.camera.position.copy(state.pos);
    this.controls.target.copy(state.target);
    this.controls.update();
  }

  public setStudioMode(nextMode: StudioWorkspaceMode): void {
    if (this.studioMode === nextMode) return;

    // Save outgoing mode's camera state
    if (this.studioMode === 'architecture') {
      this.savedArchCam = this.captureCameraState();
    } else {
      this.savedWeaponCam = this.captureCameraState();
    }

    this.studioMode = nextMode;

    if (nextMode === 'weapons') {
      this.contentRoot.visible = false;
      this.weaponRoot.visible = true;
      this.weaponAmbientLight.visible = true;
      for (const u of this.uplights) u.visible = false;
      this.syncWeatherParticles();

      if (this.savedWeaponCam) {
        this.restoreCameraState(this.savedWeaponCam);
      } else {
        this.camera.near = 0.01;
        this.camera.far = 40;
        this.camera.updateProjectionMatrix();
        this.controls.minDistance = 0.14;
        this.controls.maxDistance = 4.5;
        this.controls.maxPolarAngle = Math.PI * 0.92;
        if (this.currentWeaponBuild) {
          this.setWeaponCameraPreset('hero');
        }
      }

      this.applyWeaponMood(this.weaponMood);
      this.handleResize();
      this.emitProjectedSockets();
    } else {
      this.weaponRoot.visible = false;
      this.contentRoot.visible = true;
      this.weaponAmbientLight.visible = false;
      this.weaponCallbacks.onProjectedSockets?.([]);

      if (this.savedArchCam) {
        this.restoreCameraState(this.savedArchCam);
      } else {
        this.camera.near = Math.max(0.05, this.config.scale.minCamDist * 0.04);
        this.camera.far = Math.max(250, this.config.scale.maxCamDist * 4);
        this.camera.updateProjectionMatrix();
        this.controls.minDistance = this.config.scale.minCamDist;
        this.controls.maxDistance = this.config.scale.maxCamDist;
        this.controls.maxPolarAngle = Math.PI * 0.495;
      }

      this.applyLighting(this.currentLighting);
      this.handleResize();
    }
  }

  public getStudioMode(): StudioWorkspaceMode {
    return this.studioMode;
  }

  // =========================================================================
  // ARCHITECTURE LIGHTING & CONTENT
  // =========================================================================

  public applyWeather(weather: WeatherKey): void {
    this.currentWeather = weather;
    if (this.studioMode === 'architecture') {
      this.applyLighting(this.currentLighting);
    }
    this.syncWeatherParticles();
  }

  public applyLighting(key: LightingKey): void {
    this.currentLighting = key;
    if (this.studioMode !== 'architecture') return;

    const L = this.config.lightingLooks[key];
    const w = this.currentWeather;
    const isNight = key === 'mood-c';
    const isSunset = key === 'mood-b';

    this.renderer.toneMapping = L.tone;
    const expMul = w === 'rain' ? 0.84 : w === 'overcast' ? 0.92 : w === 'fog' ? 0.95 : w === 'snow' ? 0.98 : 1.0;
    this.renderer.toneMappingExposure = (this.studioOptions.exposure ?? L.exposure) * expMul;
    const envMul = w === 'rain' ? 1.15 : w === 'overcast' ? 0.88 : w === 'fog' ? 0.82 : w === 'snow' ? 0.96 : 1.0;
    this.scene.environmentIntensity = L.envIntensity * envMul;

    const weatherSkyHex = (): string => {
      if (w === 'rain') return isNight ? '#0e1522' : isSunset ? '#5e5d64' : '#6f7c8a';
      if (w === 'overcast') return isNight ? '#151d2e' : isSunset ? '#9e9188' : '#a8b3be';
      if (w === 'fog') return isNight ? '#1b2436' : isSunset ? '#cbb8a6' : '#cfd6dc';
      if (w === 'snow') return isNight ? '#172236' : isSunset ? '#b8b2b4' : '#ccd5df';
      return isNight ? '#17223d' : isSunset ? '#d8b496' : '#cfe0f0';
    };
    const skyHex = weatherSkyHex();

    if (this.isSettlementActive || this.isStreetActive) {
      this.scene.background = new THREE.Color(skyHex);
      if (w === 'fog') {
        this.scene.fog = new THREE.FogExp2(skyHex, this.isSettlementActive ? 0.0085 : 0.0155);
      } else if (w === 'rain') {
        this.scene.fog = new THREE.FogExp2(skyHex, this.isSettlementActive ? 0.0042 : 0.0072);
      } else if (w === 'snow') {
        this.scene.fog = new THREE.FogExp2(skyHex, this.isSettlementActive ? 0.0046 : 0.0078);
      } else if (w === 'overcast') {
        this.scene.fog = new THREE.FogExp2(skyHex, this.isSettlementActive ? 0.0022 : 0.0038);
      } else {
        this.scene.fog = this.isSettlementActive && this.settlementFogEnabled ? new THREE.Fog(skyHex, 360, 820) : null;
      }
      this.updateSkyDome(key, true);
    } else {
      this.scene.background = isNight ? new THREE.Color(w === 'rain' ? '#0d1320' : '#131b2e') : w !== 'clear' ? new THREE.Color(skyHex) : null;
      if (w === 'fog') {
        this.scene.fog = new THREE.FogExp2(skyHex, 0.018);
      } else if (w === 'rain') {
        this.scene.fog = new THREE.FogExp2(skyHex, 0.0085);
      } else if (w === 'snow') {
        this.scene.fog = new THREE.FogExp2(skyHex, 0.009);
      } else if (w === 'overcast') {
        this.scene.fog = new THREE.FogExp2(skyHex, 0.0048);
      } else {
        this.scene.fog = this.studioOptions.cityContext
          ? new THREE.FogExp2(isNight ? '#202838' : isSunset ? '#f5efe6' : '#f2f4f7', 0.0042)
          : null;
      }
      this.updateSkyDome(key, false);
    }

    // Adapt matte city context blocks to lighting mood
    if (isNight) {
      this.cityBlockMat.color.set('#384152');
      this.cityGroundMat.color.set('#28303d');
    } else if (isSunset) {
      this.cityBlockMat.color.set('#ece4da');
      this.cityGroundMat.color.set('#f0e9df');
    } else {
      this.cityBlockMat.color.set('#e5e7ec');
      this.cityGroundMat.color.set('#eef0f4');
    }

    const satMul = w === 'rain' ? 0.80 : w === 'overcast' ? 0.84 : w === 'fog' ? 0.78 : w === 'snow' ? 0.88 : 1.0;
    const conAdd = w === 'rain' ? 0.05 : w === 'fog' ? -0.06 : w === 'overcast' ? -0.02 : 0.0;
    const tempAdd = w === 'rain' ? -0.08 : w === 'overcast' ? -0.04 : w === 'snow' ? -0.07 : 0.0;
    this.gradeContrast.value = L.contrast + conAdd;
    this.gradeSaturation.value = L.saturation * satMul;
    this.gradeVignette.value = L.vignette + (w === 'rain' ? 0.05 : 0);
    this.gradeGrain.value = L.grain;
    this.gradeTemperature.value = L.temperature + tempAdd;
    this.gradeShadowTint.value.set(L.shadowTint);
    this.gradeHighlightTint.value.set(L.highlightTint);
    this.gradeSplitTone.value = L.splitTone;

    const cached = this.hdriCache.get(L.hdriUrl);
    if (cached) {
      this.scene.environment = cached;
      this.driver.setEnvironmentMap(cached);
    }

    this.driver.onLightingChange(this.currentStyle, key);
    this.positionStudioLights();
    this.syncWeatherParticles();
  }

  private updateSkyDome(key: LightingKey, visible: boolean): void {
    if (!visible) {
      if (this.skyDomeMesh) this.skyDomeMesh.visible = false;
      return;
    }
    const w = this.currentWeather;
    const cacheKey = `${key}:${w}`;
    let tex = this.skyDomeTexCache.get(cacheKey);
    if (!tex) {
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 256;
      const ctx = c.getContext('2d')!;
      const grad = ctx.createLinearGradient(0, 0, 0, c.height);
      if (w === 'rain') {
        if (key === 'mood-c') {
          grad.addColorStop(0.0, '#070b14'); grad.addColorStop(0.45, '#131b2c'); grad.addColorStop(0.55, '#18202e'); grad.addColorStop(1.0, '#0c1018');
        } else if (key === 'mood-b') {
          grad.addColorStop(0.0, '#2e3440'); grad.addColorStop(0.38, '#525760'); grad.addColorStop(0.50, '#726a68'); grad.addColorStop(1.0, '#3a3c42');
        } else {
          grad.addColorStop(0.0, '#3e4a58'); grad.addColorStop(0.35, '#5e6b78'); grad.addColorStop(0.50, '#7b8794'); grad.addColorStop(1.0, '#46505a');
        }
      } else if (w === 'overcast') {
        if (key === 'mood-c') {
          grad.addColorStop(0.0, '#0e1424'); grad.addColorStop(0.45, '#1d2638'); grad.addColorStop(0.55, '#202938'); grad.addColorStop(1.0, '#121822');
        } else if (key === 'mood-b') {
          grad.addColorStop(0.0, '#5a6270'); grad.addColorStop(0.35, '#8c8888'); grad.addColorStop(0.50, '#b29f92'); grad.addColorStop(1.0, '#625c58');
        } else {
          grad.addColorStop(0.0, '#7c8996'); grad.addColorStop(0.35, '#9eaab6'); grad.addColorStop(0.50, '#bcc5ce'); grad.addColorStop(1.0, '#6e7880');
        }
      } else if (w === 'fog') {
        if (key === 'mood-c') {
          grad.addColorStop(0.0, '#141d2e'); grad.addColorStop(0.48, '#232e42'); grad.addColorStop(1.0, '#161e2b');
        } else if (key === 'mood-b') {
          grad.addColorStop(0.0, '#9e9792'); grad.addColorStop(0.45, '#cbb8a6'); grad.addColorStop(1.0, '#8e857c');
        } else {
          grad.addColorStop(0.0, '#b4bec8'); grad.addColorStop(0.46, '#d2d8de'); grad.addColorStop(1.0, '#9ba3aa');
        }
      } else if (w === 'snow') {
        if (key === 'mood-c') {
          grad.addColorStop(0.0, '#0f182a'); grad.addColorStop(0.45, '#1e2c44'); grad.addColorStop(1.0, '#141e30');
        } else if (key === 'mood-b') {
          grad.addColorStop(0.0, '#787e8e'); grad.addColorStop(0.42, '#b6aeb2'); grad.addColorStop(1.0, '#78757a');
        } else {
          grad.addColorStop(0.0, '#9ca9b8'); grad.addColorStop(0.40, '#c4cfd9'); grad.addColorStop(0.52, '#d6dee6'); grad.addColorStop(1.0, '#8d99a6');
        }
      } else if (key === 'mood-c') {
        grad.addColorStop(0.0, '#0b132b');
        grad.addColorStop(0.38, '#1a2c54');
        grad.addColorStop(0.50, '#2c4270');
        grad.addColorStop(0.55, '#1d2738');
        grad.addColorStop(1.0, '#121824');
      } else if (key === 'mood-b') {
        grad.addColorStop(0.0, '#3a6298');
        grad.addColorStop(0.32, '#8fa6c2');
        grad.addColorStop(0.47, '#ecc39b');
        grad.addColorStop(0.53, '#d9b594');
        grad.addColorStop(1.0, '#786c5a');
      } else {
        grad.addColorStop(0.0, '#4f86c6');
        grad.addColorStop(0.30, '#8fb8e0');
        grad.addColorStop(0.46, '#dbe8f5');
        grad.addColorStop(0.51, '#e8efe9');
        grad.addColorStop(1.0, '#7c8f6e');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, c.width, c.height);

      // Procedural cloud layer tailored to weather
      let s = 4219;
      const rand = () => {
        s = (s * 16807) % 2147483647;
        return (s - 1) / 2147483646;
      };
      if (w === 'rain' || w === 'overcast' || w === 'snow') {
        const count = w === 'rain' ? 110 : 85;
        for (let i = 0; i < count; i++) {
          const cx = rand() * c.width;
          const cy = c.height * (0.04 + rand() * 0.42);
          const rx = 38 + rand() * 84;
          const ry = 10 + rand() * 20;
          const dark = w === 'rain' ? (key === 'mood-c' ? 'rgba(10,14,22,0.38)' : 'rgba(42,50,60,0.34)') : w === 'snow' ? 'rgba(235,242,248,0.28)' : 'rgba(220,226,232,0.26)';
          ctx.fillStyle = dark;
          ctx.beginPath();
          ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (w === 'clear' && key !== 'mood-c') {
        ctx.fillStyle = key === 'mood-b' ? 'rgba(255, 232, 205, 0.24)' : 'rgba(255, 255, 255, 0.30)';
        for (let i = 0; i < 42; i++) {
          const cx = rand() * c.width;
          const cy = c.height * (0.14 + rand() * 0.28);
          const rx = 24 + rand() * 58;
          const ry = 4 + rand() * 11;
          ctx.beginPath();
          ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      this.skyDomeTexCache.set(cacheKey, tex);
    }

    if (!this.skyDomeMesh) {
      const geo = new THREE.SphereGeometry(950, 28, 16);
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      });
      this.skyDomeMesh = new THREE.Mesh(geo, mat);
      this.skyDomeMesh.name = 'settlement_sky_dome';
      this.scene.add(this.skyDomeMesh);
    } else {
      const mat = this.skyDomeMesh.material as THREE.MeshBasicMaterial;
      if (mat.map !== tex) {
        mat.map = tex;
        mat.needsUpdate = true;
      }
      this.skyDomeMesh.visible = true;
    }
  }

  private syncWeatherParticles(): void {
    const showRain = this.studioMode === 'architecture' && this.currentWeather === 'rain';
    const showSnow = this.studioMode === 'architecture' && this.currentWeather === 'snow';

    if (showRain && !this.rainLines) {
      const count = 2200;
      const drops = new Float32Array(count * 4);
      const pos = new Float32Array(count * 6);
      let s = 918273;
      const rand = () => {
        s = (s * 16807) % 2147483647;
        return (s - 1) / 2147483646;
      };
      for (let i = 0; i < count; i++) {
        drops[i * 4 + 0] = (rand() - 0.5) * 90;
        drops[i * 4 + 1] = (rand() - 0.5) * 44;
        drops[i * 4 + 2] = (rand() - 0.5) * 90;
        drops[i * 4 + 3] = 26 + rand() * 14;
      }
      this.rainDrops = drops;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const mat = new THREE.LineBasicMaterial({
        color: '#c8d8e8',
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      });
      this.rainLines = new THREE.LineSegments(geo, mat);
      this.rainLines.frustumCulled = false;
      this.rainLines.renderOrder = 20;
      this.scene.add(this.rainLines);
      this.updateWeatherParticles(0.016);
    }
    if (this.rainLines) {
      this.rainLines.visible = showRain;
      const mat = this.rainLines.material as THREE.LineBasicMaterial;
      mat.color.set(this.currentLighting === 'mood-c' ? '#8eb4d8' : '#d2e0ec');
      mat.opacity = this.currentLighting === 'mood-c' ? 0.48 : 0.38;
    }

    if (showSnow && !this.snowPoints) {
      const count = 1600;
      const flakes = new Float32Array(count * 5);
      const pos = new Float32Array(count * 3);
      let s = 372819;
      const rand = () => {
        s = (s * 16807) % 2147483647;
        return (s - 1) / 2147483646;
      };
      for (let i = 0; i < count; i++) {
        flakes[i * 5 + 0] = (rand() - 0.5) * 84;
        flakes[i * 5 + 1] = (rand() - 0.5) * 40;
        flakes[i * 5 + 2] = (rand() - 0.5) * 84;
        flakes[i * 5 + 3] = 2.0 + rand() * 2.2;
        flakes[i * 5 + 4] = rand() * Math.PI * 2;
      }
      this.snowFlakes = flakes;
      // Soft radial snowflake sprite texture
      const sc = document.createElement('canvas');
      sc.width = 32; sc.height = 32;
      const sctx = sc.getContext('2d')!;
      const sg = sctx.createRadialGradient(16, 16, 1, 16, 16, 15);
      sg.addColorStop(0, 'rgba(255,255,255,1)');
      sg.addColorStop(0.55, 'rgba(240,248,255,0.75)');
      sg.addColorStop(1, 'rgba(240,248,255,0)');
      sctx.fillStyle = sg;
      sctx.fillRect(0, 0, 32, 32);
      this.snowTex = new THREE.CanvasTexture(sc);

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const mat = new THREE.PointsMaterial({
        map: this.snowTex,
        color: '#ffffff',
        size: 0.34,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      });
      this.snowPoints = new THREE.Points(geo, mat);
      this.snowPoints.frustumCulled = false;
      this.snowPoints.renderOrder = 20;
      this.scene.add(this.snowPoints);
      this.updateWeatherParticles(0.016);
    }
    if (this.snowPoints) {
      this.snowPoints.visible = showSnow;
    }
  }

  private updateWeatherParticles(dt: number): void {
    const camX = this.camera.position.x;
    const camY = this.camera.position.y;
    const camZ = this.camera.position.z;

    if (this.rainLines && this.rainLines.visible && this.rainDrops) {
      const drops = this.rainDrops;
      const attr = this.rainLines.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      const count = drops.length / 4;
      const halfXZ = 45;
      const spanXZ = 90;
      const halfY = 22;
      const spanY = 44;
      const windX = 3.2;
      const windZ = 1.4;
      for (let i = 0; i < count; i++) {
        const bi = i * 4;
        const spd = drops[bi + 3];
        let x = drops[bi + 0] + windX * dt;
        let y = drops[bi + 1] - spd * dt;
        let z = drops[bi + 2] + windZ * dt;
        if (y < -halfY) y += spanY;
        if (x > halfXZ) x -= spanXZ;
        else if (x < -halfXZ) x += spanXZ;
        if (z > halfXZ) z -= spanXZ;
        else if (z < -halfXZ) z += spanXZ;
        drops[bi + 0] = x;
        drops[bi + 1] = y;
        drops[bi + 2] = z;

        const wx = camX + x;
        const wy = Math.max(0.05, camY + y);
        const wz = camZ + z;
        const pi = i * 6;
        arr[pi + 0] = wx;
        arr[pi + 1] = wy;
        arr[pi + 2] = wz;
        arr[pi + 3] = wx - windX * 0.035;
        arr[pi + 4] = wy + spd * 0.038;
        arr[pi + 5] = wz - windZ * 0.035;
      }
      attr.needsUpdate = true;
    }

    if (this.snowPoints && this.snowPoints.visible && this.snowFlakes) {
      const flakes = this.snowFlakes;
      const attr = this.snowPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      const count = flakes.length / 5;
      const halfXZ = 42;
      const spanXZ = 84;
      const halfY = 20;
      const spanY = 40;
      const t = this.elapsed;
      for (let i = 0; i < count; i++) {
        const bi = i * 5;
        const spd = flakes[bi + 3];
        const phase = flakes[bi + 4];
        let x = flakes[bi + 0] + Math.sin(t * 1.1 + phase) * 0.85 * dt + 0.45 * dt;
        let y = flakes[bi + 1] - spd * dt;
        let z = flakes[bi + 2] + Math.cos(t * 0.9 + phase * 1.3) * 0.65 * dt;
        if (y < -halfY) y += spanY;
        if (x > halfXZ) x -= spanXZ;
        else if (x < -halfXZ) x += spanXZ;
        if (z > halfXZ) z -= spanXZ;
        else if (z < -halfXZ) z += spanXZ;
        flakes[bi + 0] = x;
        flakes[bi + 1] = y;
        flakes[bi + 2] = z;

        const pi = i * 3;
        arr[pi + 0] = camX + x;
        arr[pi + 1] = Math.max(0.05, camY + y);
        arr[pi + 2] = camZ + z;
      }
      attr.needsUpdate = true;
    }
  }

  private rebuildCityContext(): void {
    while (this.cityContextRoot.children.length > 0) {
      const ch = this.cityContextRoot.children[0];
      this.cityContextRoot.remove(ch);
      ch.traverse((o) => {
        if ((o as THREE.Mesh).geometry) (o as THREE.Mesh).geometry.dispose();
      });
    }
    this.cityContextRoot.visible = this.studioOptions.cityContext;
    if (!this.studioOptions.cityContext || this.currentBounds.isEmpty()) return;

    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    this.currentBounds.getCenter(center);
    this.currentBounds.getSize(size);
    const padX = Math.max(12, size.x * 0.5 + 10);
    const padZ = Math.max(12, size.z * 0.5 + 10);
    const heroH = Math.max(8, size.y);

    // Subtle matte architectural ground plane beneath the city model
    const groundGeo = new THREE.PlaneGeometry(340, 340);
    const groundMesh = new THREE.Mesh(groundGeo, this.cityGroundMat);
    groundMesh.rotation.x = -Math.PI * 0.5;
    groundMesh.position.set(center.x, -0.29, center.z);
    groundMesh.receiveShadow = true;
    this.cityContextRoot.add(groundMesh);

    // Deterministic ring of pale matte architectural context massing blocks (clear front view corridor along +Z!)
    let s = 1337;
    const rand = () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };

    const ringSpecs: [number, number, number, number, number][] = [];
    // Back skyline rows (-Z behind hero building/street)
    for (let row = 0; row < 3; row++) {
      const bz = this.currentBounds.min.z - 14 - row * 24;
      for (let col = -4; col <= 4; col++) {
        const bw = 12 + rand() * 14;
        const bd = 11 + rand() * 11;
        const bx = center.x + col * 22 + (rand() - 0.5) * 6;
        const bh = heroH * (0.75 + rand() * 1.45) + row * 7;
        ringSpecs.push([bx, bz, bw, bd, bh]);
      }
    }
    // Flanking west & east blocks (-X and +X, kept behind the street frontage so they never block the camera)
    for (const side of [-1, 1]) {
      for (let k = -2; k <= 0; k++) {
        const bx = center.x + side * (padX + 18 + rand() * 14);
        const bz = center.z + k * 22 - 8 + (rand() - 0.5) * 5;
        const bw = 11 + rand() * 10;
        const bd = 11 + rand() * 10;
        const bh = heroH * (0.65 + rand() * 0.95);
        ringSpecs.push([bx, bz, bw, bd, bh]);
      }
    }

    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const inst = new THREE.InstancedMesh(boxGeo, this.cityBlockMat, ringSpecs.length);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < ringSpecs.length; i++) {
      const [bx, bz, bw, bd, bh] = ringSpecs[i];
      dummy.position.set(bx, bh * 0.5 - 0.28, bz);
      dummy.scale.set(bw, bh, bd);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.receiveShadow = true;
    this.cityContextRoot.add(inst);
    void padZ;
  }

  private positionStudioLights(): void {
    const L = this.config.lightingLooks[this.currentLighting];
    const center = new THREE.Vector3(...this.config.scale.defaultCamTarget);
    const size = new THREE.Vector3(
      this.config.scale.gridSize * 0.2,
      this.config.scale.gridSize * 0.12,
      this.config.scale.gridSize * 0.2
    );
    if (!this.currentBounds.isEmpty()) {
      this.currentBounds.getCenter(center);
      this.currentBounds.getSize(size);
      center.y = Math.max(size.y * 0.42, 0.2);
    }

    const r = Math.max(1.5, 0.5 * Math.hypot(size.x, size.z, size.y));
    const dist = Math.max(r * 3.0, this.config.scale.gridSize * 0.35);

    const w = this.currentWeather;
    const keyMul = w === 'rain' ? 0.28 : w === 'overcast' ? 0.42 : w === 'fog' ? 0.52 : w === 'snow' ? 0.58 : 1.0;
    const hemiMul = w === 'rain' ? 1.25 : w === 'overcast' ? 1.38 : w === 'fog' ? 1.28 : w === 'snow' ? 1.42 : 1.0;

    this.keyLight.color.set(w === 'rain' || w === 'overcast' ? '#c8d6e6' : w === 'snow' ? '#dce8f6' : L.keyColor);
    this.keyLight.intensity = L.keyIntensity * keyMul;
    this.keyLight.position
      .copy(center)
      .addScaledVector(dirFrom(L.keyAzimuth + this.studioOptions.sunAzimuthOffset, L.keyElevation), dist);
    this.keyLight.target.position.copy(center);
    this.keyLight.target.updateMatrixWorld();
    this.keyLight.shadow.radius = L.keySoftness + (w === 'clear' ? 0 : 2.5);
    this.keyLight.shadow.normalBias = Math.max(0.005, this.config.scale.gridSize * 0.0003);

    const reach = Math.min(135, Math.max(r * 2.2, this.config.scale.gridSize * 0.22));
    const cam = this.keyLight.shadow.camera;
    cam.left = -reach;
    cam.right = reach;
    cam.top = reach;
    cam.bottom = -reach;
    cam.near = Math.max(dist - reach * 2.2, 0.2);
    cam.far = dist + reach * 2.6;
    cam.updateProjectionMatrix();

    this.fillLight.color.set(L.fillColor);
    this.fillLight.intensity = L.fillIntensity * (w === 'clear' ? 1.0 : 0.85);
    this.fillLight.position.copy(center).addScaledVector(dirFrom(L.fillAzimuth, L.fillElevation), dist);

    this.rimLight.color.set(L.rimColor);
    this.rimLight.intensity = L.rimIntensity * (w === 'rain' ? 0.75 : w === 'clear' ? 1.0 : 0.6);
    this.rimLight.position.copy(center).addScaledVector(dirFrom(L.rimAzimuth, L.rimElevation), dist);

    this.hemiLight.color.set(w === 'rain' ? '#8ea0b2' : w === 'overcast' ? '#b8c4d0' : w === 'snow' ? '#d4e2f0' : L.skyColor);
    this.hemiLight.groundColor.set(L.groundColor);
    this.hemiLight.intensity = L.hemiIntensity * hemiMul;

    const hw = Math.max(1.2, size.x * 0.5);
    const hl = Math.max(1.2, size.z * 0.5);
    const pad = Math.max(0.9, r * 0.22);
    const spots: [number, number, number, number][] = [
      [center.x, center.z + hl + pad, center.x, center.z + hl * 0.6],
      [center.x, center.z - hl - pad, center.x, center.z - hl * 0.6],
      [center.x + hw + pad, center.z, center.x + hw * 0.6, center.z],
      [center.x - hw - pad, center.z, center.x - hw * 0.6, center.z],
    ];
    this.uplights.forEach((u, i) => {
      const [px, pz, tx, tz] = spots[i];
      u.position.set(px, Math.max(0.18, size.y * 0.08), pz);
      u.target.position.set(tx, Math.max(0.5, size.y * 0.6), tz);
      u.target.updateMatrixWorld();
      u.color.set(L.uplightColor);
      u.distance = Math.max(6, r * 3.5);
      u.intensity = L.uplights * Math.max(3.5, r * 1.4);
      u.visible = L.uplights > 0.001;
    });
  }

  public updateContent(
    state: MassingState,
    style: StyleKey,
    toggleA: boolean,
    toggleB: boolean,
    spec?: BuildingSpec,
    street?: StreetSpec,
    studioOptions: StudioOptions = DEFAULT_STUDIO_OPTIONS,
    settlement?: SettlementSpec
  ): void {
    this.lastState = state;
    const prevSkyMode = this.isSettlementActive || this.isStreetActive;
    const prevFog = this.settlementFogEnabled;
    this.isSettlementActive = Boolean(settlement);
    this.isStreetActive = Boolean(street);
    this.settlementFogEnabled = Boolean(settlement?.fog);
    const nextSkyMode = this.isSettlementActive || this.isStreetActive;
    if (prevSkyMode !== nextSkyMode || prevFog !== this.settlementFogEnabled) {
      this.applyLighting(this.currentLighting);
    }
    this.currentStyle = style;
    this.lastToggleA = toggleA;
    this.lastToggleB = toggleB;
    this.studioOptions = studioOptions;

    while (this.contentRoot.children.length > 0) {
      const child = this.contentRoot.children[0];
      this.contentRoot.remove(child);
      child.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
      });
    }

    this.driver.onLightingChange(style, this.currentLighting);
    const res = this.driver.generate(state, style, this.currentLighting, toggleA, toggleB, spec, street, studioOptions, settlement);
    this.contentRoot.add(res.group);
    this.currentBounds.copy(res.bounds);
    this.currentTick = res.onTick;

    // Expand orbit limits & far clip plane cleanly for wide multi-building streets (only while in architecture mode)
    if (this.studioMode === 'architecture' && !this.currentBounds.isEmpty()) {
      const sz = new THREE.Vector3();
      this.currentBounds.getSize(sz);
      const radius = Math.max(8, 0.5 * Math.hypot(sz.x, sz.y, sz.z));
      const maxDist = Math.max(this.config.scale.maxCamDist, radius * 5.2);
      this.controls.maxDistance = maxDist;
      const nextFar = Math.max(this.isSettlementActive || this.isStreetActive ? 1450 : 320, maxDist * 4.5);
      if (Math.abs(this.camera.far - nextFar) > 10) {
        this.camera.far = nextFar;
        this.camera.updateProjectionMatrix();
      }
    }

    // Guarantee explicit envMap on cached materials for Three r172 WebGPU
    const cachedHdri = this.hdriCache.get(this.config.lightingLooks[this.currentLighting].hdriUrl);
    if (cachedHdri) this.driver.setEnvironmentMap(cachedHdri);

    if (this.studioMode === 'architecture') {
      this.rebuildCityContext();
      this.applyLighting(this.currentLighting);
    }
  }

  // =========================================================================
  // UE5 WEAPON FORGE ENGINE METHODS (Runs on same WebGPUStudioViewport!)
  // =========================================================================

  public setWeaponCallbacks(callbacks: WeaponStudioCallbacks): void {
    this.weaponCallbacks = callbacks;
  }

  private clearOverlayDisposing(group: THREE.Group): void {
    while (group.children.length > 0) {
      const c = group.children[0];
      group.remove(c);
      c.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        if (m.material) {
          if (Array.isArray(m.material)) m.material.forEach((mm) => mm.dispose());
          else m.material.dispose();
        }
      });
    }
  }

  private rebuildWeaponGrid(): void {
    this.clearOverlayDisposing(this.weaponGridGroup);
    const M = WEAPON_MOOD_LOOKS[this.weaponMood];

    // 2.0m x 2.0m UE5 workbench grid (10 cm squares, 50 cm major lines)
    const grid = new THREE.GridHelper(2.0, 20, M.gridMajor, M.gridMinor);
    grid.position.y = 0;
    this.weaponGridGroup.add(grid);

    // WebGPU-safe TSL transparent shadow catcher plane (matches MassingViewport!)
    const totalShadow = float(1.0).toVar();
    const groundMat = new THREE.MeshStandardNodeMaterial({
      color: new THREE.Color('#000000'),
      transparent: true,
      depthWrite: false,
      fog: false,
    });
    groundMat.receivedShadowNode = Fn(([shadow]: [ReturnType<typeof float>]) => {
      totalShadow.mulAssign(shadow);
      return shadow;
    }) as unknown as THREE.Node;
    groundMat.outputNode = vec4(
      vec3(0.0, 0.0, 0.0),
      float(1.0).sub(totalShadow).mul(M.shadowOpacity)
    );
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(3.5, 3.5), groundMat);
    plane.rotation.x = -Math.PI / 2;
    plane.position.y = -0.002;
    plane.receiveShadow = true;
    this.weaponGridGroup.add(plane);
    this.weaponGridGroup.visible = this.weaponShowGrid;
  }

  private positionWeaponLights(): void {
    const M = WEAPON_MOOD_LOOKS[this.weaponMood];
    const center = new THREE.Vector3(0.15, 0.05, 0);
    if (this.currentWeaponBuild && !this.currentWeaponBuild.bounds.isEmpty()) {
      this.currentWeaponBuild.bounds.getCenter(center);
    }

    this.weaponAmbientLight.color.set(M.ambientColor);
    this.weaponAmbientLight.intensity = M.ambientIntensity;
    this.weaponAmbientLight.visible = true;

    this.keyLight.color.set(M.keyColor);
    this.keyLight.intensity = M.keyIntensity;
    this.keyLight.position.set(center.x + 1.4, center.y + 2.1, center.z + 1.7);
    this.keyLight.target.position.copy(center);
    this.keyLight.target.updateMatrixWorld();
    this.keyLight.shadow.radius = 2.0;
    this.keyLight.shadow.normalBias = 0.0025;

    const cam = this.keyLight.shadow.camera;
    cam.left = -1.2;
    cam.right = 1.2;
    cam.top = 1.2;
    cam.bottom = -1.2;
    cam.near = 0.2;
    cam.far = 8.0;
    cam.updateProjectionMatrix();

    this.fillLight.color.set(M.fillColor);
    this.fillLight.intensity = M.fillIntensity;
    this.fillLight.position.set(center.x - 1.8, center.y + 0.9, center.z - 1.2);

    this.rimLight.color.set(M.rimColor);
    this.rimLight.intensity = M.rimIntensity;
    this.rimLight.position.set(center.x - 0.5, center.y + 1.5, center.z - 2.0);

    this.hemiLight.color.set(M.hemiSky);
    this.hemiLight.groundColor.set(M.hemiGround);
    this.hemiLight.intensity = M.hemiIntensity;
  }

  public applyWeaponMood(mood: WeaponLightingMood): void {
    this.weaponMood = mood;
    this.rebuildWeaponGrid();
    if (this.studioMode !== 'weapons') return;

    const M = WEAPON_MOOD_LOOKS[mood];
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = M.exposure;
    this.scene.environmentIntensity = M.envIntensity;
    this.scene.background = M.bg ? new THREE.Color(M.bg) : null;
    this.scene.fog = null;

    // Neutral clean film grade for white Studio mode
    this.gradeContrast.value = 1.04;
    this.gradeSaturation.value = 1.04;
    this.gradeVignette.value = 0.05;
    this.gradeGrain.value = 0.002;
    this.gradeTemperature.value = 0.0;
    this.gradeSplitTone.value = 0.02;

    const cachedHdri = this.hdriCache.get(M.hdriUrl) ?? this.hdriCache.get('/hdri/daylight.hdr') ?? null;
    if (cachedHdri) {
      this.scene.environment = cachedHdri;
      this.weaponMaterials.setEnvironmentMap(cachedHdri);
    }

    this.positionWeaponLights();
  }

  public updateWeapon(spec: WeaponSpec, resetCamera = false): WeaponBuildResult {
    const oldRoot = this.weaponAnchor.getObjectByName('WeaponRoot');
    if (oldRoot) {
      this.weaponAnchor.remove(oldRoot);
      oldRoot.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
      });
    }

    const M = WEAPON_MOOD_LOOKS[this.weaponMood];
    const cachedHdri = this.hdriCache.get(M.hdriUrl) ?? this.hdriCache.get('/hdri/daylight.hdr') ?? null;
    this.weaponMaterials.setEnvironmentMap(cachedHdri);
    const mats = this.weaponMaterials.applySpec(spec);
    for (const m of Object.values(mats)) {
      m.wireframe = this.weaponShowWireframe;
    }

    const build = generateWeapon(spec, mats);
    this.currentWeaponBuild = build;
    this.weaponAnchor.add(build.root);

    const floorY = build.bounds.isEmpty() ? -0.2 : build.bounds.min.y - 0.045;
    this.weaponGridGroup.position.y = floorY;

    // Rebuild socket gizmos (WebGPU-safe standard depth-tested markers + axes)
    this.clearOverlayDisposing(this.weaponSocketOverlayGroup);
    for (const sock of build.sockets) {
      const gizmo = new THREE.Group();
      gizmo.position.set(...sock.position);
      gizmo.rotation.set(...sock.rotation);

      const dotGeo = new THREE.SphereGeometry(0.008, 10, 8);
      const dotMat = new THREE.MeshBasicMaterial({ color: sock.color });
      const dot = new THREE.Mesh(dotGeo, dotMat);
      gizmo.add(dot);

      const axes = new THREE.AxesHelper(0.045);
      gizmo.add(axes);

      this.weaponSocketOverlayGroup.add(gizmo);
    }
    this.weaponSocketOverlayGroup.visible = this.weaponShowSockets;

    // Rebuild UBX collision wireframes
    this.clearOverlayDisposing(this.weaponCollisionOverlayGroup);
    for (const box of build.collisions) {
      const g = new THREE.BoxGeometry(box.size[0], box.size[1], box.size[2]);
      const fillMat = new THREE.MeshBasicMaterial({
        color: '#22c55e',
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
      });
      const fill = new THREE.Mesh(g, fillMat);
      fill.position.set(...box.center);
      this.weaponCollisionOverlayGroup.add(fill);

      const edgesGeo = new THREE.EdgesGeometry(g);
      const lineMat = new THREE.LineBasicMaterial({ color: '#4ade80' });
      const wire = new THREE.LineSegments(edgesGeo, lineMat);
      wire.position.set(...box.center);
      this.weaponCollisionOverlayGroup.add(wire);
    }
    this.weaponCollisionOverlayGroup.visible = this.weaponShowCollisions;

    this.applyWeaponExplodeOffset(this.weaponExplodeAmount);
    this.weaponFX.bindWeapon(spec, build, this.weaponAnchor);

    if (this.studioMode === 'weapons') {
      this.positionWeaponLights();
      if (resetCamera) {
        this.setWeaponCameraPreset('hero');
      }
      this.emitProjectedSockets();
    }

    this.weaponCallbacks.onBuildUpdated?.(build);
    return build;
  }

  public fireWeapon(): void {
    if (this.studioMode !== 'weapons') return;
    this.weaponFX.fire();
  }

  public setWeaponTargetVisible(visible: boolean): void {
    this.weaponFX.setTargetVisible(visible);
  }

  public getCurrentWeaponBuild(): WeaponBuildResult | null {
    return this.currentWeaponBuild;
  }

  public setWeaponShowSockets(enabled: boolean): void {
    this.weaponShowSockets = enabled;
    this.weaponSocketOverlayGroup.visible = enabled;
    this.weaponOriginAxes.visible = enabled;
    this.emitProjectedSockets();
  }

  public setWeaponShowCollisions(enabled: boolean): void {
    this.weaponShowCollisions = enabled;
    this.weaponCollisionOverlayGroup.visible = enabled;
  }

  public setWeaponShowGrid(enabled: boolean): void {
    this.weaponShowGrid = enabled;
    this.weaponGridGroup.visible = enabled;
  }

  public setWeaponShowWireframe(enabled: boolean): void {
    this.weaponShowWireframe = enabled;
    for (const mat of Object.values(this.weaponMaterials.getMaterials())) {
      mat.wireframe = enabled;
      mat.needsUpdate = true;
    }
  }

  public setWeaponExploded(enabled: boolean): void {
    this.weaponExplodeTarget = enabled ? 1 : 0;
  }

  public setWeaponTurntable(enabled: boolean): void {
    this.weaponTurntable = enabled;
    if (!enabled) {
      this.weaponAnchor.rotation.y = 0;
    }
  }

  public setWeaponCameraPreset(preset: WeaponCameraPreset): void {
    if (!this.currentWeaponBuild || this.currentWeaponBuild.bounds.isEmpty()) return;
    if (this.studioMode !== 'weapons') return;

    this.weaponAnchor.rotation.y = 0;
    const b = this.currentWeaponBuild.bounds;
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    b.getCenter(center);
    b.getSize(size);
    const maxDim = Math.max(0.24, Math.hypot(size.x, size.y, size.z));
    const aspectPad = this.camera.aspect < 1.3 ? 1.15 : 1.0;
    const dist = Math.max(0.54, maxDim * 1.85 * aspectPad);

    if (preset === 'hero') {
      this.controls.target.copy(center);
      this.camera.position.set(center.x + dist * 0.36, center.y + dist * 0.24, center.z + dist * 0.94);
    } else if (preset === 'side') {
      this.controls.target.copy(center);
      this.camera.position.set(center.x, center.y + 0.01, center.z + dist * 1.05);
    } else if (preset === 'top') {
      this.controls.target.copy(center);
      this.camera.position.set(center.x, center.y + dist * 1.12, center.z + 0.02);
    } else if (preset === 'fps') {
      const muzzle = this.currentWeaponBuild.sockets.find((s) => s.role === 'muzzle' || s.role === 'blade-tip');
      const aimX = muzzle ? muzzle.position[0] : b.max.x;
      const aimY = muzzle ? muzzle.position[1] : center.y;
      this.controls.target.set(aimX + 0.35, aimY - 0.01, 0);
      this.camera.position.set(b.min.x - 0.24, aimY + 0.085, -0.11);
    } else if (preset === 'ads') {
      const ads = this.currentWeaponBuild.sockets.find((s) => s.role === 'ads');
      const muzzle = this.currentWeaponBuild.sockets.find((s) => s.role === 'muzzle' || s.role === 'blade-tip');
      const y = ads ? ads.position[1] : (muzzle ? muzzle.position[1] : center.y + 0.05);
      const startX = ads ? ads.position[0] - 0.22 : b.min.x - 0.22;
      this.controls.target.set(b.max.x + 0.5, y, 0);
      this.camera.position.set(startX, y + 0.002, 0);
    } else if (preset === 'closeup') {
      this.controls.target.set(center.x - size.x * 0.08, center.y + size.y * 0.08, 0);
      this.camera.position.set(center.x + dist * 0.12, center.y + dist * 0.16, dist * 0.44);
    }
    this.controls.update();
    this.emitProjectedSockets();
  }

  private applyWeaponExplodeOffset(t: number): void {
    if (!this.currentWeaponBuild) return;
    for (const info of this.currentWeaponBuild.partInfos) {
      const part = this.currentWeaponBuild.parts.get(info.name);
      if (!part) continue;
      part.position.set(
        info.explodeOffset[0] * t,
        info.explodeOffset[1] * t,
        info.explodeOffset[2] * t
      );
    }
  }

  private emitProjectedSockets(): void {
    if (!this.weaponCallbacks.onProjectedSockets) return;
    if (this.studioMode !== 'weapons' || !this.weaponShowSockets || !this.currentWeaponBuild) {
      this.weaponCallbacks.onProjectedSockets([]);
      return;
    }

    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w <= 0 || h <= 0) return;

    this.weaponAnchor.updateMatrixWorld(true);
    const badges: ProjectedSocketBadge[] = this.currentWeaponBuild.sockets.map((sock) => {
      this.tempProjVec.set(sock.position[0], sock.position[1], sock.position[2]);
      this.tempProjVec.applyMatrix4(this.weaponAnchor.matrixWorld);
      this.tempProjVec.project(this.camera);
      const visible = this.tempProjVec.z > -1 && this.tempProjVec.z < 1;
      const rawX = (this.tempProjVec.x * 0.5 + 0.5) * w;
      const rawY = (-this.tempProjVec.y * 0.5 + 0.5) * h;
      return {
        name: sock.name,
        role: sock.role,
        color: sock.color,
        x: Math.max(10, Math.min(w - 138, rawX)),
        y: Math.max(56, Math.min(h - 68, rawY)),
        visible,
      };
    });

    const visibleBadges = badges.filter((b) => b.visible).sort((a, b) => a.y - b.y);
    const minDy = 22;
    const minDx = 112;
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < visibleBadges.length; i++) {
        for (let j = i + 1; j < visibleBadges.length; j++) {
          const a = visibleBadges[i];
          const b = visibleBadges[j];
          if (Math.abs(a.x - b.x) < minDx && Math.abs(a.y - b.y) < minDy) {
            const push = (minDy - Math.abs(a.y - b.y)) * 0.55;
            a.y = Math.max(56, a.y - push);
            b.y = Math.min(h - 68, b.y + push);
          }
        }
      }
    }

    this.weaponCallbacks.onProjectedSockets(badges);
  }

  public isFullyWarmedUp(): boolean {
    return this.loadState.warmedUp;
  }

  private handleResize(): void {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w < 2 || h < 2) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.studioMode === 'weapons') {
      this.emitProjectedSockets();
    }
  }

  private renderFrame = (): void => {
    if (this.disposed || !this.initialized) return;

    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastFrameTime) / 1000);
    this.lastFrameTime = now;
    this.elapsed += dt;
    this.gradeTime.value += dt;

    if (this.studioMode === 'weapons') {
      if (Math.abs(this.weaponExplodeTarget - this.weaponExplodeAmount) > 0.001) {
        this.weaponExplodeAmount += (this.weaponExplodeTarget - this.weaponExplodeAmount) * Math.min(1, dt * 10);
        this.applyWeaponExplodeOffset(this.weaponExplodeAmount);
      }
      if (this.weaponTurntable) {
        this.weaponAnchor.rotation.y += dt * 0.45;
      }
      this.weaponFX.update(dt);
    }

    if (this.studioMode === 'architecture' && this.isSettlementActive && this.pressedKeys.size > 0) {
      if (this.flyActive) this.stopCinematicFlyThrough();
      const speed = (this.pressedKeys.has('shift') ? 48 : 18) * dt;
      this.camera.getWorldDirection(this.walkFwd);
      this.walkFwd.y = 0;
      if (this.walkFwd.lengthSq() > 1e-5) this.walkFwd.normalize();
      this.walkRight.crossVectors(this.walkFwd, this.camera.up).normalize();
      this.walkDelta.set(0, 0, 0);

      if (this.pressedKeys.has('w') || this.pressedKeys.has('arrowup')) this.walkDelta.addScaledVector(this.walkFwd, speed);
      if (this.pressedKeys.has('s') || this.pressedKeys.has('arrowdown')) this.walkDelta.addScaledVector(this.walkFwd, -speed);
      if (this.pressedKeys.has('d') || this.pressedKeys.has('arrowright')) this.walkDelta.addScaledVector(this.walkRight, speed);
      if (this.pressedKeys.has('a') || this.pressedKeys.has('arrowleft')) this.walkDelta.addScaledVector(this.walkRight, -speed);
      if (this.pressedKeys.has('e')) this.walkDelta.y += speed * 0.75;
      if (this.pressedKeys.has('q')) this.walkDelta.y -= speed * 0.75;

      if (this.camera.position.y + this.walkDelta.y < 1.65) {
        this.walkDelta.y = Math.max(0, 1.65 - this.camera.position.y);
      }
      this.camera.position.add(this.walkDelta);
      this.controls.target.add(this.walkDelta);
    }

    if (this.studioMode === 'architecture' && this.flyActive && this.flyPosCurve && this.flyLookCurve) {
      this.flyProgress = (this.flyProgress + dt / Math.max(8, this.flyDuration)) % 1;
      this.flyPosCurve.getPointAt(this.flyProgress, this.flyTmpPos);
      this.flyLookCurve.getPointAt(this.flyProgress, this.flyTmpLook);
      const alpha = 1 - Math.exp(-dt * 3.8);
      this.camera.position.lerp(this.flyTmpPos, alpha);
      this.controls.target.lerp(this.flyTmpLook, alpha);
    }

    this.controls.update();
    if (this.studioMode === 'architecture') {
      this.currentTick?.(dt, this.elapsed);
      if (this.currentWeather === 'rain' || this.currentWeather === 'snow') {
        this.updateWeatherParticles(dt);
      }
    }

    // Use white-composited PostProcessing in Architecture mode (and light Studio weapons mode);
    // render directly in dark Tactical/Forge weapon moods so dark backgrounds stay crisp.
    const usePostFX =
      this.postProcessing &&
      this.postFXEnabled &&
      !this.postFXFailed &&
      (this.studioMode === 'architecture' || this.weaponMood === 'studio');

    if (usePostFX) {
      try {
        this.postProcessing!.render();
      } catch {
        this.postFXFailed = true;
        this.renderer.render(this.scene, this.camera);
      }
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    if (this.studioMode === 'weapons' && this.weaponShowSockets && now - this.lastSocketProjectionMs > 40) {
      this.lastSocketProjectionMs = now;
      this.emitProjectedSockets();
    }

    if (
      !this.loadState.warmedUp &&
      this.loadState.gpuReady &&
      this.loadState.texturesLoaded >= this.loadState.texturesTotal &&
      this.loadState.hdrisLoaded >= this.loadState.hdrisTotal &&
      (this.contentRoot.children.length > 0 || this.currentWeaponBuild !== null)
    ) {
      this.warmupFramesRemaining--;
      if (this.warmupFramesRemaining <= 0) {
        this.loadState.warmedUp = true;
        this.loadState.currentAsset = 'Studio Ready';
        this.emitLoadSnapshot();
      }
    }
    void this.lastState; void this.lastToggleA; void this.lastToggleB;
  };

  private onControlsStart = (): void => {
    if (this.flyActive) {
      this.stopCinematicFlyThrough();
    }
  };

  public isFlyThroughActive(): boolean {
    return this.flyActive;
  }

  public stopCinematicFlyThrough(): void {
    if (!this.flyActive) return;
    this.flyActive = false;
    this.onFlyStateChange?.(false);
  }

  public startCinematicFlyThrough(
    settlement?: SettlementSpec | null,
    street?: StreetSpec | null,
    onStateChange?: (active: boolean) => void
  ): void {
    this.onFlyStateChange = onStateChange;

    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    if (!this.currentBounds.isEmpty()) {
      this.currentBounds.getSize(size);
      this.currentBounds.getCenter(center);
    } else {
      size.set(40, 18, 40);
      center.set(0, 8, 0);
    }

    if (settlement) {
      const { bounds, riverDef, landmarks, bridges } = settlement;
      const cx = (bounds.minX + bounds.maxX) * 0.5;
      const cz = (bounds.minZ + bounds.maxZ) * 0.5;
      const spanX = Math.max(60, bounds.maxX - bounds.minX);
      const spanZ = Math.max(60, bounds.maxZ - bounds.minZ);
      const span = Math.max(spanX, spanZ);
      const topY = Math.max(18, this.currentBounds.max.y);
      const lm = landmarks[0];
      const sqX = lm ? lm.x : cx;
      const sqZ = lm ? lm.z : cz;
      const br = bridges[0];
      const rMidX = br ? (br.x0 + br.x1) * 0.5 : cx;
      const rStartX = cx - spanX * 0.42;
      const rEndX = cx + spanX * 0.42;
      const rZ0 = riverDef.enabled ? sampleRiverCenterZ(riverDef, rStartX) : cz + spanZ * 0.25;
      const rZMid = riverDef.enabled ? sampleRiverCenterZ(riverDef, rMidX) : cz + spanZ * 0.18;
      const rZ1 = riverDef.enabled ? sampleRiverCenterZ(riverDef, rEndX) : cz + spanZ * 0.22;

      // 7-waypoint closed cinema drone reel: establishing hero -> river/bridge skim -> civic square -> skyline climb -> panoramic bank
      const posPts = [
        new THREE.Vector3(cx - span * 0.62, topY + 28, cz + span * 0.58),
        new THREE.Vector3(rStartX, 9.5, rZ0 + 6),
        new THREE.Vector3(rMidX + 4, 7.2, rZMid + 2),
        new THREE.Vector3(rEndX, 11.5, rZ1 - 6),
        new THREE.Vector3(sqX + span * 0.28, topY + 12, sqZ - span * 0.22),
        new THREE.Vector3(cx - span * 0.18, topY + 20, cz - span * 0.54),
        new THREE.Vector3(cx - span * 0.66, topY + 22, cz - span * 0.08),
      ];
      const lookPts = [
        new THREE.Vector3(cx, topY * 0.35, cz),
        new THREE.Vector3(rMidX, 4.5, rZMid),
        new THREE.Vector3(sqX, 8.5, sqZ),
        new THREE.Vector3(cx, topY * 0.42, cz - 8),
        new THREE.Vector3(sqX, topY * 0.38, sqZ),
        new THREE.Vector3(cx, topY * 0.30, cz + 12),
        new THREE.Vector3(cx, topY * 0.35, cz),
      ];
      this.flyPosCurve = new THREE.CatmullRomCurve3(posPts, true, 'centripetal');
      this.flyLookCurve = new THREE.CatmullRomCurve3(lookPts, true, 'centripetal');
      this.flyDuration = settlement.scale === 'City' ? 52 : 42;
    } else if (street) {
      const minX = this.currentBounds.min.x;
      const maxX = this.currentBounds.max.x;
      const roadZ = street.roadWidth * 0.5 + 3.2;
      const topY = Math.max(12, this.currentBounds.max.y);
      const posPts = [
        new THREE.Vector3(minX - 6, 3.4, roadZ),
        new THREE.Vector3((minX + maxX) * 0.5, 3.0, roadZ + 0.8),
        new THREE.Vector3(maxX + 6, 4.2, roadZ - 0.5),
        new THREE.Vector3(maxX + 10, topY + 7, roadZ + 12),
        new THREE.Vector3((minX + maxX) * 0.5, topY + 11, roadZ + 18),
        new THREE.Vector3(minX - 10, topY + 7, roadZ + 12),
      ];
      const lookPts = [
        new THREE.Vector3((minX + maxX) * 0.5 + 8, 5.2, 0),
        new THREE.Vector3(maxX, 5.0, 0),
        new THREE.Vector3((minX + maxX) * 0.5, 6.5, 0),
        new THREE.Vector3((minX + maxX) * 0.5, topY * 0.45, 0),
        new THREE.Vector3((minX + maxX) * 0.5, topY * 0.42, 0),
        new THREE.Vector3((minX + maxX) * 0.5, 5.5, 0),
      ];
      this.flyPosCurve = new THREE.CatmullRomCurve3(posPts, true, 'centripetal');
      this.flyLookCurve = new THREE.CatmullRomCurve3(lookPts, true, 'centripetal');
      this.flyDuration = 34;
    } else {
      const r = Math.max(14, Math.hypot(size.x, size.z) * 1.15);
      const posPts = [
        new THREE.Vector3(center.x + r, center.y * 0.6 + 2, center.z + r),
        new THREE.Vector3(center.x - r, center.y * 1.1 + 4, center.z + r * 0.8),
        new THREE.Vector3(center.x - r, center.y * 1.4 + 6, center.z - r),
        new THREE.Vector3(center.x + r, center.y * 0.9 + 3, center.z - r * 0.8),
      ];
      const lookPts = [
        new THREE.Vector3(center.x, center.y * 0.75, center.z),
        new THREE.Vector3(center.x, center.y * 0.95, center.z),
        new THREE.Vector3(center.x, center.y * 1.05, center.z),
        new THREE.Vector3(center.x, center.y * 0.8, center.z),
      ];
      this.flyPosCurve = new THREE.CatmullRomCurve3(posPts, true, 'centripetal');
      this.flyLookCurve = new THREE.CatmullRomCurve3(lookPts, true, 'centripetal');
      this.flyDuration = 28;
    }

    this.flyProgress = 0;
    this.flyActive = true;
    this.onFlyStateChange?.(true);
  }

  public dispose(): void {
    this.disposed = true;
    this.flyActive = false;
    this.controls.removeEventListener('start', this.onControlsStart);
    window.removeEventListener('keydown', this.onWalkKeyDown);
    window.removeEventListener('keyup', this.onWalkKeyUp);
    window.removeEventListener('blur', this.onWalkBlur);
    this.resizeObserver.disconnect();
    while (this.contentRoot.children.length > 0) {
      const child = this.contentRoot.children[0];
      this.contentRoot.remove(child);
      child.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
      });
    }
    const oldWeapon = this.weaponAnchor.getObjectByName('WeaponRoot');
    if (oldWeapon) {
      this.weaponAnchor.remove(oldWeapon);
      oldWeapon.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
      });
    }
    this.clearOverlayDisposing(this.weaponSocketOverlayGroup);
    this.clearOverlayDisposing(this.weaponCollisionOverlayGroup);
    this.clearOverlayDisposing(this.weaponGridGroup);
    this.weaponOriginAxes.dispose();
    this.weaponMaterials.dispose();
    this.weaponFX.dispose();

    for (const tex of this.hdriCache.values()) tex.dispose();
    this.hdriCache.clear();
    if (this.skyDomeMesh) {
      this.scene.remove(this.skyDomeMesh);
      this.skyDomeMesh.geometry.dispose();
      (this.skyDomeMesh.material as THREE.Material).dispose();
      this.skyDomeMesh = null;
    }
    for (const tex of this.skyDomeTexCache.values()) tex.dispose();
    this.skyDomeTexCache.clear();
    if (this.rainLines) {
      this.scene.remove(this.rainLines);
      this.rainLines.geometry.dispose();
      (this.rainLines.material as THREE.Material).dispose();
      this.rainLines = null;
    }
    if (this.snowPoints) {
      this.scene.remove(this.snowPoints);
      this.snowPoints.geometry.dispose();
      (this.snowPoints.material as THREE.Material).dispose();
      this.snowPoints = null;
    }
    if (this.snowTex) {
      this.snowTex.dispose();
      this.snowTex = null;
    }
    this.driver.dispose();
    this.controls.dispose();
    this.postProcessing = null;
    if (this.initialized) {
      this.renderer.setAnimationLoop(null);
      this.renderer.dispose();
    }
    if (this.renderer.domElement.parentElement) {
      this.renderer.domElement.parentElement.removeChild(this.renderer.domElement);
    }
  }
}
