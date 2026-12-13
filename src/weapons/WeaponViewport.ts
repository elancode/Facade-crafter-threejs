import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { GPUBackendKind } from '../viewports/WebGPUStudioViewport';
import { generateWeapon } from './generator';
import { WeaponMaterialLibrary } from './materials';
import {
  WeaponBuildResult,
  WeaponCameraPreset,
  WeaponLightingMood,
  WeaponSpec,
} from './types';

export interface ProjectedSocketBadge {
  name: string;
  role: string;
  color: string;
  x: number;
  y: number;
  visible: boolean;
}

export interface WeaponViewportCallbacks {
  onBackendReady?: (backend: GPUBackendKind) => void;
  onBuildUpdated?: (build: WeaponBuildResult) => void;
  onProjectedSockets?: (badges: ProjectedSocketBadge[]) => void;
}

interface MoodPreset {
  bg: string;
  hdri: string;
  exposure: number;
  envIntensity: number;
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
}

const MOOD_PRESETS: Record<WeaponLightingMood, MoodPreset> = {
  studio: {
    bg: '#eef1f6',
    hdri: '/hdri/daylight.hdr',
    exposure: 1.08,
    envIntensity: 1.1,
    keyColor: '#fffaf2',
    keyIntensity: 3.4,
    fillColor: '#dce8f8',
    fillIntensity: 1.35,
    rimColor: '#ffffff',
    rimIntensity: 1.8,
    hemiSky: '#f4f7fb',
    hemiGround: '#cfd5de',
    hemiIntensity: 1.05,
    gridMajor: '#bfc7d4',
    gridMinor: '#dde3ec',
  },
  tactical: {
    bg: '#18202c',
    hdri: '/hdri/twilight.hdr',
    exposure: 1.18,
    envIntensity: 1.25,
    keyColor: '#f2f7ff',
    keyIntensity: 3.8,
    fillColor: '#6f9be0',
    fillIntensity: 1.45,
    rimColor: '#7dd3fc',
    rimIntensity: 2.6,
    hemiSky: '#7c96bd',
    hemiGround: '#242d3d',
    hemiIntensity: 1.0,
    gridMajor: '#3b4d68',
    gridMinor: '#243044',
  },
  forge: {
    bg: '#1e1714',
    hdri: '/hdri/golden_hour.hdr',
    exposure: 1.12,
    envIntensity: 1.2,
    keyColor: '#ffdbb0',
    keyIntensity: 4.0,
    fillColor: '#7c95c2',
    fillIntensity: 1.25,
    rimColor: '#ffaa6b',
    rimIntensity: 2.6,
    hemiSky: '#c79b70',
    hemiGround: '#32251d',
    hemiIntensity: 0.9,
    gridMajor: '#544133',
    gridMinor: '#30251e',
  },
};

/**
 * Generates an instant procedural equirectangular studio softbox reflection map
 * so metallic PBR weapon finishes (Damascus, chrome, gunmetal, brass) gleam crisply
 * on frame 1 even without external HDRI files.
 */
function createStudioSoftboxEnv(mood: WeaponLightingMood): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  if (mood === 'studio') {
    grad.addColorStop(0, '#f8fafc');
    grad.addColorStop(0.45, '#e2e8f0');
    grad.addColorStop(0.55, '#cbd5e1');
    grad.addColorStop(1, '#94a3b8');
  } else if (mood === 'forge') {
    grad.addColorStop(0, '#4a3224');
    grad.addColorStop(0.42, '#2d201a');
    grad.addColorStop(0.58, '#1e1613');
    grad.addColorStop(1, '#120d0b');
  } else {
    grad.addColorStop(0, '#3b4e6b');
    grad.addColorStop(0.44, '#243247');
    grad.addColorStop(0.56, '#1a2333');
    grad.addColorStop(1, '#0f1622');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Overhead studio softbox strip (gives sleek lengthwise specular highlight along barrels & blades!)
  const drawSoftbox = (x: number, y: number, bw: number, bh: number, color: string) => {
    const rg = ctx.createRadialGradient(x + bw * 0.5, y + bh * 0.5, 4, x + bw * 0.5, y + bh * 0.5, Math.max(bw, bh) * 0.65);
    rg.addColorStop(0, color);
    rg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(x - bw * 0.2, y - bh * 0.2, bw * 1.4, bh * 1.4);
  };

  if (mood === 'forge') {
    drawSoftbox(40, 18, 220, 44, 'rgba(255, 220, 175, 0.95)');
    drawSoftbox(290, 42, 160, 56, 'rgba(255, 168, 102, 0.85)');
    drawSoftbox(110, 95, 120, 36, 'rgba(175, 205, 255, 0.45)');
  } else if (mood === 'tactical') {
    drawSoftbox(36, 16, 260, 42, 'rgba(240, 248, 255, 0.96)');
    drawSoftbox(310, 36, 150, 58, 'rgba(125, 211, 252, 0.88)');
    drawSoftbox(130, 88, 180, 38, 'rgba(191, 219, 254, 0.52)');
  } else {
    drawSoftbox(30, 14, 280, 48, 'rgba(255, 255, 255, 1.0)');
    drawSoftbox(320, 38, 150, 52, 'rgba(240, 247, 255, 0.9)');
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class WeaponViewport {
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;

  private container: HTMLElement;
  private callbacks: WeaponViewportCallbacks;
  private renderer: THREE.WebGPURenderer;
  private scene: THREE.Scene;
  private materials: WeaponMaterialLibrary;
  private rgbeLoader = new RGBELoader();
  private hdriCache = new Map<string, THREE.DataTexture>();
  private softboxCache = new Map<WeaponLightingMood, THREE.CanvasTexture>();

  private keyLight: THREE.DirectionalLight;
  private fillLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;

  private weaponAnchor = new THREE.Group();
  private socketOverlayGroup = new THREE.Group();
  private collisionOverlayGroup = new THREE.Group();
  private gridGroup = new THREE.Group();
  private originAxes: THREE.AxesHelper;

  private currentBuild: WeaponBuildResult | null = null;
  private currentMood: WeaponLightingMood = 'tactical';
  private showSockets = true;
  private showCollisions = false;
  private showGrid = true;
  private showWireframe = false;
  private turntable = false;
  private explodeTarget = 0;
  private explodeAmount = 0;

  private resizeObserver: ResizeObserver;
  private initialized = false;
  private disposed = false;
  private lastFrameTime = performance.now();
  private lastProjectionEmit = 0;
  private tempVec = new THREE.Vector3();

  constructor(container: HTMLElement, callbacks: WeaponViewportCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;
    this.materials = new WeaponMaterialLibrary();

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(MOOD_PRESETS[this.currentMood].bg);

    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(34, w / h, 0.01, 40);
    this.camera.position.set(0.35, 0.28, 0.95);

    this.renderer = new THREE.WebGPURenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = MOOD_PRESETS[this.currentMood].exposure;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.14;
    this.controls.maxDistance = 4.5;
    this.controls.target.set(0.15, 0.05, 0);
    this.controls.update();

    // 3-Point studio lighting + hemisphere fill
    this.keyLight = new THREE.DirectionalLight('#fff8f0', 3.2);
    this.keyLight.position.set(1.4, 2.2, 1.8);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.bias = -0.0003;
    this.keyLight.shadow.normalBias = 0.003;
    const sc = this.keyLight.shadow.camera;
    sc.left = -1.2;
    sc.right = 1.2;
    sc.top = 1.2;
    sc.bottom = -1.2;
    sc.near = 0.2;
    sc.far = 8;

    this.fillLight = new THREE.DirectionalLight('#6b88c4', 1.0);
    this.fillLight.position.set(-1.8, 0.9, -1.2);

    this.rimLight = new THREE.DirectionalLight('#ffffff', 1.8);
    this.rimLight.position.set(-0.6, 1.6, -2.0);

    this.hemiLight = new THREE.HemisphereLight('#e8eef5', '#1f2633', 0.7);

    this.scene.add(this.keyLight, this.fillLight, this.rimLight, this.hemiLight);
    this.scene.add(this.weaponAnchor);
    this.weaponAnchor.add(this.socketOverlayGroup);
    this.weaponAnchor.add(this.collisionOverlayGroup);

    this.originAxes = new THREE.AxesHelper(0.12);
    this.weaponAnchor.add(this.originAxes);
    this.scene.add(this.gridGroup);

    this.rebuildGrid();
    this.applyMood(this.currentMood);
    this.preloadHdris();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    void this.renderer.init().then(() => {
      if (this.disposed) {
        this.renderer.dispose();
        return;
      }
      this.initialized = true;
      this.handleResize();
      const isWebGPU = Boolean(
        (this.renderer.backend as unknown as { isWebGPUBackend?: boolean })?.isWebGPUBackend
      );
      this.callbacks.onBackendReady?.(isWebGPU ? 'WebGPU' : 'WebGL2');
      this.renderer.setAnimationLoop(this.renderFrame);
    });
  }

  private preloadHdris(): void {
    const urls = Array.from(new Set(Object.values(MOOD_PRESETS).map((m) => m.hdri)));
    for (const url of urls) {
      this.rgbeLoader.load(
        url,
        (tex) => {
          if (this.disposed) {
            tex.dispose();
            return;
          }
          tex.mapping = THREE.EquirectangularReflectionMapping;
          this.hdriCache.set(url, tex);
          if (MOOD_PRESETS[this.currentMood].hdri === url) {
            this.scene.environment = tex;
            this.materials.setEnvironmentMap(tex);
          }
        },
        undefined,
        () => {
          // Graceful fallback without HDRI
        }
      );
    }
  }

  private rebuildGrid(): void {
    while (this.gridGroup.children.length > 0) {
      const child = this.gridGroup.children[0];
      this.gridGroup.remove(child);
      child.traverse((obj) => {
        const m = obj as THREE.LineSegments | THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        if (m.material) {
          if (Array.isArray(m.material)) m.material.forEach((mm) => mm.dispose());
          else m.material.dispose();
        }
      });
    }

    const mood = MOOD_PRESETS[this.currentMood];
    // 2.0m x 2.0m UE5 workbench grid (10 cm squares, 50 cm major lines)
    const grid = new THREE.GridHelper(2.0, 20, mood.gridMajor, mood.gridMinor);
    grid.position.y = 0;
    this.gridGroup.add(grid);

    // Subtle shadow catcher plane
    const shadowMat = new THREE.ShadowMaterial({ opacity: this.currentMood === 'studio' ? 0.16 : 0.34 });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(3.5, 3.5), shadowMat);
    plane.rotation.x = -Math.PI / 2;
    plane.position.y = -0.001;
    plane.receiveShadow = true;
    this.gridGroup.add(plane);
    this.gridGroup.visible = this.showGrid;
  }

  public applyMood(mood: WeaponLightingMood): void {
    this.currentMood = mood;
    const M = MOOD_PRESETS[mood];
    this.scene.background = new THREE.Color(M.bg);
    this.renderer.toneMappingExposure = M.exposure;
    this.scene.environmentIntensity = M.envIntensity;

    this.keyLight.color.set(M.keyColor);
    this.keyLight.intensity = M.keyIntensity;
    this.fillLight.color.set(M.fillColor);
    this.fillLight.intensity = M.fillIntensity;
    this.rimLight.color.set(M.rimColor);
    this.rimLight.intensity = M.rimIntensity;
    this.hemiLight.color.set(M.hemiSky);
    this.hemiLight.groundColor.set(M.hemiGround);
    this.hemiLight.intensity = M.hemiIntensity;

    const cached = this.hdriCache.get(M.hdri);
    if (cached) {
      this.scene.environment = cached;
      this.materials.setEnvironmentMap(cached);
    } else {
      let softbox = this.softboxCache.get(mood);
      if (!softbox) {
        softbox = createStudioSoftboxEnv(mood);
        this.softboxCache.set(mood, softbox);
      }
      this.scene.environment = softbox;
      this.materials.setEnvironmentMap(softbox);
    }
    this.rebuildGrid();
  }

  private clearGroupDisposing(group: THREE.Group): void {
    while (group.children.length > 0) {
      const c = group.children[0];
      group.remove(c);
      c.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        // Don't dispose shared WeaponMaterialLibrary materials when clearing weapon root
      });
    }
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

  public updateWeapon(spec: WeaponSpec, resetCamera = false): WeaponBuildResult {
    // Remove old weapon root
    const oldRoot = this.weaponAnchor.getObjectByName('WeaponRoot');
    if (oldRoot) {
      this.weaponAnchor.remove(oldRoot);
      oldRoot.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
      });
    }

    const mats = this.materials.applySpec(spec);
    for (const m of Object.values(mats)) {
      m.wireframe = this.showWireframe;
    }

    const build = generateWeapon(spec, mats);
    this.currentBuild = build;
    this.weaponAnchor.add(build.root);

    // Position workbench grid cleanly beneath weapon
    const floorY = build.bounds.isEmpty() ? -0.2 : build.bounds.min.y - 0.045;
    this.gridGroup.position.y = floorY;

    // Rebuild socket gizmos
    this.clearOverlayDisposing(this.socketOverlayGroup);
    for (const sock of build.sockets) {
      const gizmo = new THREE.Group();
      gizmo.position.set(...sock.position);
      gizmo.rotation.set(...sock.rotation);

      const dotGeo = new THREE.SphereGeometry(0.0075, 10, 8);
      const dotMat = new THREE.MeshBasicMaterial({ color: sock.color, depthTest: false });
      const dot = new THREE.Mesh(dotGeo, dotMat);
      dot.renderOrder = 20;
      gizmo.add(dot);

      const axes = new THREE.AxesHelper(0.045);
      axes.renderOrder = 19;
      gizmo.add(axes);

      this.socketOverlayGroup.add(gizmo);
    }
    this.socketOverlayGroup.visible = this.showSockets;

    // Rebuild UBX collision wireframes
    this.clearOverlayDisposing(this.collisionOverlayGroup);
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
      this.collisionOverlayGroup.add(fill);

      const edgesGeo = new THREE.EdgesGeometry(g);
      const lineMat = new THREE.LineBasicMaterial({ color: '#4ade80' });
      const wire = new THREE.LineSegments(edgesGeo, lineMat);
      wire.position.set(...box.center);
      this.collisionOverlayGroup.add(wire);
    }
    this.collisionOverlayGroup.visible = this.showCollisions;

    // Re-apply current explode offset immediately so UI stays consistent
    this.applyExplodeOffset(this.explodeAmount);

    if (resetCamera) {
      this.setCameraPreset('hero');
    }

    this.callbacks.onBuildUpdated?.(build);
    this.emitProjectedSockets();
    return build;
  }

  public getCurrentBuild(): WeaponBuildResult | null {
    return this.currentBuild;
  }

  public setShowSockets(enabled: boolean): void {
    this.showSockets = enabled;
    this.socketOverlayGroup.visible = enabled;
    this.originAxes.visible = enabled;
    this.emitProjectedSockets();
  }

  public setShowCollisions(enabled: boolean): void {
    this.showCollisions = enabled;
    this.collisionOverlayGroup.visible = enabled;
  }

  public setShowGrid(enabled: boolean): void {
    this.showGrid = enabled;
    this.gridGroup.visible = enabled;
  }

  public setShowWireframe(enabled: boolean): void {
    this.showWireframe = enabled;
    for (const mat of Object.values(this.materials.getMaterials())) {
      mat.wireframe = enabled;
      mat.needsUpdate = true;
    }
  }

  public setExploded(enabled: boolean): void {
    this.explodeTarget = enabled ? 1 : 0;
  }

  public setTurntable(enabled: boolean): void {
    this.turntable = enabled;
    if (!enabled) {
      this.weaponAnchor.rotation.y = 0;
    }
  }

  public setCameraPreset(preset: WeaponCameraPreset): void {
    if (!this.currentBuild || this.currentBuild.bounds.isEmpty()) return;
    this.weaponAnchor.rotation.y = 0;
    const b = this.currentBuild.bounds;
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    b.getCenter(center);
    b.getSize(size);
    const maxDim = Math.max(0.24, Math.hypot(size.x, size.y, size.z));
    const aspectPad = this.camera.aspect < 1.3 ? 1.15 : 1.0;
    const dist = Math.max(0.54, maxDim * 1.88 * aspectPad);

    if (preset === 'hero') {
      this.controls.target.copy(center);
      this.camera.position.set(center.x + dist * 0.38, center.y + dist * 0.25, center.z + dist * 0.94);
    } else if (preset === 'side') {
      this.controls.target.copy(center);
      this.camera.position.set(center.x, center.y + 0.01, center.z + dist * 1.05);
    } else if (preset === 'top') {
      this.controls.target.copy(center);
      this.camera.position.set(center.x, center.y + dist * 1.12, center.z + 0.02);
    } else if (preset === 'fps') {
      // Realistic Unreal Engine First-Person Viewmodel angle (weapon held slightly right & forward)
      const muzzle = this.currentBuild.sockets.find((s) => s.role === 'muzzle' || s.role === 'blade-tip');
      const aimX = muzzle ? muzzle.position[0] : b.max.x;
      const aimY = muzzle ? muzzle.position[1] : center.y;
      this.controls.target.set(aimX + 0.35, aimY - 0.01, 0);
      this.camera.position.set(b.min.x - 0.24, aimY + 0.085, -0.11);
    } else if (preset === 'ads') {
      const ads = this.currentBuild.sockets.find((s) => s.role === 'ads');
      const muzzle = this.currentBuild.sockets.find((s) => s.role === 'muzzle' || s.role === 'blade-tip');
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

  public setCameraManual(pos: [number, number, number], target: [number, number, number]): void {
    this.camera.position.set(...pos);
    this.controls.target.set(...target);
    this.controls.update();
    this.emitProjectedSockets();
  }

  private applyExplodeOffset(t: number): void {
    if (!this.currentBuild) return;
    for (const info of this.currentBuild.partInfos) {
      const part = this.currentBuild.parts.get(info.name);
      if (!part) continue;
      part.position.set(
        info.explodeOffset[0] * t,
        info.explodeOffset[1] * t,
        info.explodeOffset[2] * t
      );
    }
  }

  private emitProjectedSockets(): void {
    if (!this.callbacks.onProjectedSockets) return;
    if (!this.showSockets || !this.currentBuild) {
      this.callbacks.onProjectedSockets([]);
      return;
    }

    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w <= 0 || h <= 0) return;

    this.weaponAnchor.updateMatrixWorld(true);
    const badges: ProjectedSocketBadge[] = this.currentBuild.sockets.map((sock) => {
      this.tempVec.set(sock.position[0], sock.position[1], sock.position[2]);
      this.tempVec.applyMatrix4(this.weaponAnchor.matrixWorld);
      this.tempVec.project(this.camera);
      const visible = this.tempVec.z > -1 && this.tempVec.z < 1;
      const rawX = (this.tempVec.x * 0.5 + 0.5) * w;
      const rawY = (-this.tempVec.y * 0.5 + 0.5) * h;
      return {
        name: sock.name,
        role: sock.role,
        color: sock.color,
        x: Math.max(10, Math.min(w - 138, rawX)),
        y: Math.max(56, Math.min(h - 68, rawY)),
        visible,
      };
    });

    // De-overlap nearby 2D socket pills cleanly so every socket label stays legible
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

    this.callbacks.onProjectedSockets(badges);
  }

  private handleResize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.emitProjectedSockets();
  }

  private renderFrame = (): void => {
    if (this.disposed || !this.initialized) return;
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastFrameTime) / 1000);
    this.lastFrameTime = now;

    if (Math.abs(this.explodeTarget - this.explodeAmount) > 0.001) {
      this.explodeAmount += (this.explodeTarget - this.explodeAmount) * Math.min(1, dt * 10);
      this.applyExplodeOffset(this.explodeAmount);
    }

    if (this.turntable) {
      this.weaponAnchor.rotation.y += dt * 0.45;
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);

    if (this.showSockets && now - this.lastProjectionEmit > 40) {
      this.lastProjectionEmit = now;
      this.emitProjectedSockets();
    }
  };

  public dispose(): void {
    this.disposed = true;
    this.resizeObserver.disconnect();
    this.clearGroupDisposing(this.weaponAnchor);
    this.clearOverlayDisposing(this.socketOverlayGroup);
    this.clearOverlayDisposing(this.collisionOverlayGroup);
    this.clearOverlayDisposing(this.gridGroup);
    this.originAxes.dispose();
    for (const tex of this.hdriCache.values()) tex.dispose();
    this.hdriCache.clear();
    for (const tex of this.softboxCache.values()) tex.dispose();
    this.softboxCache.clear();
    this.materials.dispose();
    this.controls.dispose();
    if (this.initialized) {
      this.renderer.setAnimationLoop(null);
      this.renderer.dispose();
    }
    if (this.renderer.domElement.parentElement) {
      this.renderer.domElement.parentElement.removeChild(this.renderer.domElement);
    }
  }
}
