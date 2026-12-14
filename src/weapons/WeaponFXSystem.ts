import * as THREE from 'three/webgpu';
import { categoryForArchetype } from './generator';
import type { WeaponBuildResult, WeaponSpec } from './types';

interface ActiveProjectile {
  kind: 'bullet' | 'plasma' | 'railbeam' | 'rocket';
  mesh: THREE.Object3D;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  targetX: number;
  smokeTimer: number;
  color: string;
}

interface ActiveParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  age: number;
  maxAge: number;
  gravity: number;
  startScale: number;
  endScale: number;
  startOpacity: number;
  floorY: number;
  bounce: number;
}

interface ActiveFlash {
  mesh: THREE.Object3D;
  age: number;
  maxAge: number;
  startScale: number;
  endScale: number;
}

export class WeaponFXSystem {
  public readonly group = new THREE.Group();

  private fxRoot = new THREE.Group();
  private targetGroup = new THREE.Group();
  private targetPlatePivot = new THREE.Group();
  private muzzleLight: THREE.PointLight;
  private impactLight: THREE.PointLight;

  private projectiles: ActiveProjectile[] = [];
  private particles: ActiveParticle[] = [];
  private flashes: ActiveFlash[] = [];

  private currentSpec: WeaponSpec | null = null;
  private currentBuild: WeaponBuildResult | null = null;
  private weaponAnchor: THREE.Group | null = null;

  // Recoil & animation spring state
  private recoilKickX = 0;
  private recoilPitchZ = 0;
  private boltCycle = 0;
  private triggerPull = 0;
  private meleeSwingT = 0;
  private meleeSwinging = false;
  private rpgReloadTimer = 0;
  private muzzleLightTimer = 0;
  private impactLightTimer = 0;
  private targetWobble = 0;
  private targetWobbleVel = 0;

  private targetX = 1.65;
  private floorY = -0.2;
  private targetVisible = true;

  // Shared reusable geometries (disposed on dispose())
  private sphereGeo = new THREE.SphereGeometry(1, 10, 8);
  private boxGeo = new THREE.BoxGeometry(1, 1, 1);
  private ringGeo = new THREE.RingGeometry(0.62, 1.0, 20);
  private shellGeo = new THREE.CylinderGeometry(0.0045, 0.0045, 0.022, 8);
  private coneGeo = new THREE.ConeGeometry(0.5, 1.0, 10);

  constructor() {
    this.group.name = 'WeaponFXSystem';
    this.group.add(this.fxRoot);
    this.group.add(this.targetGroup);

    this.muzzleLight = new THREE.PointLight('#ffaa44', 0, 3.2, 1.8);
    this.muzzleLight.visible = false;
    this.group.add(this.muzzleLight);

    this.impactLight = new THREE.PointLight('#ff7722', 0, 4.5, 1.5);
    this.impactLight.visible = false;
    this.group.add(this.impactLight);

    this.buildRangeTarget();
  }

  private buildRangeTarget(): void {
    this.targetGroup.name = 'RangeTarget';
    const steelMat = new THREE.MeshStandardMaterial({
      color: '#4b5563',
      metalness: 0.7,
      roughness: 0.42,
    });
    const darkMat = new THREE.MeshStandardMaterial({
      color: '#1f2937',
      metalness: 0.5,
      roughness: 0.6,
    });
    const bullOuterMat = new THREE.MeshStandardMaterial({
      color: '#e2e8f0',
      metalness: 0.15,
      roughness: 0.55,
    });
    const bullRedMat = new THREE.MeshStandardMaterial({
      color: '#dc2626',
      metalness: 0.1,
      roughness: 0.5,
    });

    // Base stand + upright post
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.02, 0.34), darkMat);
    base.position.set(0, 0.01, 0);
    base.castShadow = true;
    base.receiveShadow = true;
    this.targetGroup.add(base);

    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.02, 0.36, 10), darkMat);
    post.position.set(0, 0.19, 0);
    post.castShadow = true;
    this.targetGroup.add(post);

    // Pivoting armored target plate (wobbles on impact!)
    this.targetPlatePivot.position.set(0, 0.36, 0);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.36, 0.28), steelMat);
    plate.position.set(0, 0.08, 0);
    plate.castShadow = true;
    plate.receiveShadow = true;
    this.targetPlatePivot.add(plate);

    // Concentric bullseye rings on the -X face (facing the weapon!)
    const ring1 = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.105, 0.004, 24), bullOuterMat);
    ring1.rotation.z = Math.PI / 2;
    ring1.position.set(-0.014, 0.08, 0);
    this.targetPlatePivot.add(ring1);

    const ring2 = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.005, 24), bullRedMat);
    ring2.rotation.z = Math.PI / 2;
    ring2.position.set(-0.015, 0.08, 0);
    this.targetPlatePivot.add(ring2);

    const ring3 = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.006, 20), bullOuterMat);
    ring3.rotation.z = Math.PI / 2;
    ring3.position.set(-0.016, 0.08, 0);
    this.targetPlatePivot.add(ring3);

    this.targetGroup.add(this.targetPlatePivot);
    this.targetGroup.visible = this.targetVisible;
  }

  public bindWeapon(spec: WeaponSpec, build: WeaponBuildResult, weaponAnchor: THREE.Group): void {
    this.currentSpec = spec;
    this.currentBuild = build;
    this.weaponAnchor = weaponAnchor;
    this.clearTransientFX();

    // Reset animation state
    this.recoilKickX = 0;
    this.recoilPitchZ = 0;
    this.boltCycle = 0;
    this.triggerPull = 0;
    this.meleeSwinging = false;
    this.meleeSwingT = 0;
    this.rpgReloadTimer = 0;
    weaponAnchor.position.set(0, 0, 0);
    weaponAnchor.rotation.z = 0;

    // Position Range Target cleanly downrange along +X aligned with weapon bore
    const muzzle = build.sockets.find((s) => s.role === 'muzzle' || s.role === 'blade-tip');
    const muzzleX = muzzle ? muzzle.position[0] : (build.bounds.isEmpty() ? 0.5 : build.bounds.max.x);
    const muzzleY = muzzle ? muzzle.position[1] : 0.09;
    this.floorY = build.bounds.isEmpty() ? -0.2 : build.bounds.min.y - 0.045;

    const rangeDist = spec.archetype === 'rpg' ? 1.85 : categoryForArchetype(spec.archetype) === 'melee' ? 0.55 : 1.45;
    this.targetX = muzzleX + rangeDist;
    this.targetGroup.position.set(this.targetX, this.floorY, 0);

    // Adjust target plate height so bullseye aligns with the weapon's line of fire
    const desiredPlateWorldY = Math.max(this.floorY + 0.28, muzzleY);
    this.targetPlatePivot.position.y = desiredPlateWorldY - this.floorY - 0.08;
    this.targetGroup.visible = this.targetVisible;
  }

  public setTargetVisible(visible: boolean): void {
    this.targetVisible = visible;
    this.targetGroup.visible = visible;
  }

  public isTargetVisible(): boolean {
    return this.targetVisible;
  }

  public fire(): void {
    if (!this.currentSpec || !this.currentBuild || !this.weaponAnchor) return;
    const spec = this.currentSpec;
    const build = this.currentBuild;

    if (categoryForArchetype(spec.archetype) === 'melee') {
      this.triggerMeleeSwing(spec, build);
      return;
    }

    const muzzleSock = build.sockets.find((s) => s.role === 'muzzle');
    const ejectSock = build.sockets.find((s) => s.role === 'ejection');
    const muzzlePos = muzzleSock
      ? new THREE.Vector3(...muzzleSock.position)
      : new THREE.Vector3(build.bounds.max.x, 0.09, 0);

    const isRPG = spec.archetype === 'rpg';
    const isSciFi = spec.archetype === 'scifi-blaster' || spec.archetype === 'scifi-railgun';
    const isShotgun = spec.archetype === 'shotgun';
    const isSniper = spec.archetype === 'sniper-rifle';
    const flashColor = isSciFi ? spec.emissiveColor : isRPG ? '#ff7b1c' : '#ffb84d';

    // 1. Weapon recoil impulse + bolt/trigger animation
    this.recoilKickX = isRPG ? 0.075 : isShotgun || isSniper ? 0.055 : 0.028;
    this.recoilPitchZ = isRPG ? 0.09 : isShotgun || isSniper ? 0.14 : 0.075;
    this.boltCycle = 1.0;
    this.triggerPull = 1.0;

    // 2. Muzzle Flash & Dynamic PointLight
    this.spawnMuzzleFlash(muzzlePos, flashColor, isRPG ? 0.14 : isShotgun ? 0.11 : 0.075);
    this.muzzleLight.position.copy(muzzlePos).add(new THREE.Vector3(0.06, 0.02, 0));
    this.muzzleLight.color.set(flashColor);
    this.muzzleLight.intensity = isRPG ? 8.0 : isSciFi ? 6.5 : 5.5;
    this.muzzleLight.visible = true;
    this.muzzleLightTimer = isRPG ? 0.14 : 0.075;

    // 3. Spawn Projectile(s) & Special Effects
    if (isRPG) {
      // Hide loaded warhead inside tube while rocket is in flight, then reload
      const warheadPart = build.parts.get('SM_Magazine');
      if (warheadPart) warheadPart.visible = false;
      this.rpgReloadTimer = 1.25;

      // Rear backblast exhaust plume at Venturi cone!
      if (ejectSock) {
        const backPos = new THREE.Vector3(...ejectSock.position);
        this.spawnMuzzleFlash(backPos, '#ff9233', 0.16, true);
        for (let i = 0; i < 14; i++) {
          this.spawnSmokePuff(
            backPos.clone().add(new THREE.Vector3(-Math.random() * 0.06, (Math.random() - 0.5) * 0.04, (Math.random() - 0.5) * 0.04)),
            new THREE.Vector3(-1.4 - Math.random() * 1.8, (Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.5),
            i < 5 ? '#ffaa44' : '#94a3b8',
            0.035,
            0.16,
            0.45 + Math.random() * 0.3
          );
        }
      }

      // Launch 3D flying PG-7V Rocket Projectile!
      this.spawnRocketProjectile(muzzlePos, spec.emissiveColor);
    } else if (spec.archetype === 'scifi-railgun') {
      // Hyper-velocity glowing railgun beam + ring shockwaves
      this.spawnRailgunBeam(muzzlePos, spec.emissiveColor);
      this.spawnImpact(new THREE.Vector3(this.targetX - 0.02, muzzlePos.y, 0), spec.emissiveColor, false);
    } else if (spec.archetype === 'scifi-blaster') {
      this.spawnPlasmaBolt(muzzlePos, spec.emissiveColor);
    } else if (isShotgun) {
      // 6-pellet spread
      for (let p = 0; p < 6; p++) {
        const spreadY = (Math.random() - 0.5) * 0.12;
        const spreadZ = (Math.random() - 0.5) * 0.12;
        this.spawnBulletTracer(muzzlePos, spreadY, spreadZ, '#ffd166');
      }
      if (ejectSock) this.spawnShellCasing(new THREE.Vector3(...ejectSock.position), '#dc2626');
    } else {
      // Standard ballistic rifle/SMG/pistol/sniper tracer
      const spreadY = (Math.random() - 0.5) * 0.025;
      const spreadZ = (Math.random() - 0.5) * 0.025;
      this.spawnBulletTracer(muzzlePos, spreadY, spreadZ, '#ffd166');
      if (ejectSock && spec.archetype !== 'revolver') {
        this.spawnShellCasing(new THREE.Vector3(...ejectSock.position), '#d4af37');
      }
    }
  }

  private triggerMeleeSwing(spec: WeaponSpec, build: WeaponBuildResult): void {
    this.meleeSwinging = true;
    this.meleeSwingT = 0;
    const impactSock = build.sockets.find((s) => s.role === 'impact' || s.role === 'blade-tip');
    const hitPos = impactSock
      ? new THREE.Vector3(this.targetX - 0.02, impactSock.position[1], 0)
      : new THREE.Vector3(this.targetX - 0.02, 0.05, 0);
    this.spawnImpact(hitPos, spec.emissiveColor, false);
  }

  private spawnMuzzleFlash(pos: THREE.Vector3, colorHex: string, scale: number, reversed = false): void {
    const group = new THREE.Group();
    group.position.copy(pos);

    const coreMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const outerMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const core = new THREE.Mesh(this.sphereGeo, coreMat);
    core.scale.set(scale * 1.1, scale * 0.55, scale * 0.55);
    group.add(core);

    const cone = new THREE.Mesh(this.coneGeo, outerMat);
    cone.rotation.z = reversed ? Math.PI / 2 : -Math.PI / 2;
    cone.position.x = reversed ? -scale * 0.9 : scale * 0.9;
    cone.scale.set(scale * 0.9, scale * 2.1, scale * 0.9);
    group.add(cone);

    // Crossed star spikes
    for (let i = 0; i < 2; i++) {
      const spike = new THREE.Mesh(this.boxGeo, outerMat);
      spike.scale.set(scale * 0.22, scale * 1.9, scale * 0.22);
      spike.rotation.x = (i * Math.PI) / 2 + Math.random() * 0.6;
      group.add(spike);
    }

    this.fxRoot.add(group);
    this.flashes.push({
      mesh: group,
      age: 0,
      maxAge: reversed ? 0.14 : 0.07,
      startScale: 1.0,
      endScale: 0.15,
    });
  }

  private spawnBulletTracer(start: THREE.Vector3, spreadY: number, spreadZ: number, color: string): void {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.boxGeo, mat);
    mesh.scale.set(0.18, 0.007, 0.007);
    mesh.position.copy(start);
    this.fxRoot.add(mesh);

    const speed = 15.0;
    this.projectiles.push({
      kind: 'bullet',
      mesh,
      vel: new THREE.Vector3(speed, spreadY * speed, spreadZ * speed),
      age: 0,
      maxAge: 0.35,
      targetX: this.targetX - 0.02,
      smokeTimer: 0,
      color,
    });
  }

  private spawnPlasmaBolt(start: THREE.Vector3, color: string): void {
    const group = new THREE.Group();
    group.position.copy(start);

    const outerMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coreMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 1.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const outer = new THREE.Mesh(this.sphereGeo, outerMat);
    outer.scale.set(0.11, 0.022, 0.022);
    group.add(outer);

    const core = new THREE.Mesh(this.sphereGeo, coreMat);
    core.scale.set(0.08, 0.011, 0.011);
    group.add(core);

    this.fxRoot.add(group);
    this.projectiles.push({
      kind: 'plasma',
      mesh: group,
      vel: new THREE.Vector3(9.5, (Math.random() - 0.5) * 0.12, (Math.random() - 0.5) * 0.12),
      age: 0,
      maxAge: 0.5,
      targetX: this.targetX - 0.02,
      smokeTimer: 0,
      color,
    });
  }

  private spawnRailgunBeam(start: THREE.Vector3, color: string): void {
    const len = Math.max(0.4, this.targetX - 0.02 - start.x);
    const group = new THREE.Group();
    group.position.set(start.x + len * 0.5, start.y, start.z);

    const beamMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coreMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 1.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const outer = new THREE.Mesh(this.boxGeo, beamMat);
    outer.scale.set(len, 0.024, 0.024);
    group.add(outer);

    const core = new THREE.Mesh(this.boxGeo, coreMat);
    core.scale.set(len, 0.009, 0.009);
    group.add(core);

    // Ion rings along the railgun beam
    for (let i = 0; i < 4; i++) {
      const ring = new THREE.Mesh(this.ringGeo, beamMat);
      ring.rotation.y = Math.PI / 2;
      ring.position.x = -len * 0.4 + (i / 3) * (len * 0.8);
      ring.scale.setScalar(0.045);
      group.add(ring);
    }

    this.fxRoot.add(group);
    this.flashes.push({
      mesh: group,
      age: 0,
      maxAge: 0.22,
      startScale: 1.0,
      endScale: 0.2,
    });
  }

  private spawnRocketProjectile(start: THREE.Vector3, emissiveColor: string): void {
    const rocket = new THREE.Group();
    rocket.position.copy(start);

    const bodyMat = new THREE.MeshStandardMaterial({ color: '#4c5944', metalness: 0.5, roughness: 0.4 });
    const noseMat = new THREE.MeshStandardMaterial({ color: '#d97706', metalness: 0.6, roughness: 0.35 });
    const flameMat = new THREE.MeshBasicMaterial({
      color: '#ff922b',
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    // Rocket warhead body
    const body = new THREE.Mesh(this.sphereGeo, bodyMat);
    body.scale.set(0.085, 0.032, 0.032);
    rocket.add(body);

    // Nose cone
    const nose = new THREE.Mesh(this.coneGeo, noseMat);
    nose.rotation.z = -Math.PI / 2;
    nose.position.x = 0.095;
    nose.scale.set(0.032, 0.065, 0.032);
    rocket.add(nose);

    // Tail stem
    const tail = new THREE.Mesh(this.boxGeo, bodyMat);
    tail.position.x = -0.095;
    tail.scale.set(0.11, 0.016, 0.016);
    rocket.add(tail);

    // Glowing rocket motor exhaust flame cone
    const flame = new THREE.Mesh(this.coneGeo, flameMat);
    flame.rotation.z = Math.PI / 2;
    flame.position.x = -0.19;
    flame.scale.set(0.036, 0.14, 0.036);
    rocket.add(flame);

    this.fxRoot.add(rocket);
    this.projectiles.push({
      kind: 'rocket',
      mesh: rocket,
      vel: new THREE.Vector3(3.4, 0.04, 0),
      age: 0,
      maxAge: 1.6,
      targetX: this.targetX - 0.04,
      smokeTimer: 0,
      color: emissiveColor,
    });
  }

  private spawnShellCasing(pos: THREE.Vector3, colorHex: string): void {
    const mat = new THREE.MeshStandardMaterial({
      color: colorHex,
      metalness: 0.85,
      roughness: 0.25,
    });
    const mesh = new THREE.Mesh(this.shellGeo, mat);
    mesh.position.copy(pos);
    this.fxRoot.add(mesh);

    this.particles.push({
      mesh,
      vel: new THREE.Vector3(
        -0.35 + (Math.random() - 0.5) * 0.25,
        0.95 + Math.random() * 0.45,
        0.9 + Math.random() * 0.45
      ),
      rotVel: new THREE.Vector3(14, 18, 12),
      age: 0,
      maxAge: 1.15,
      gravity: 5.5,
      startScale: 1.0,
      endScale: 1.0,
      startOpacity: 1.0,
      floorY: this.floorY + 0.008,
      bounce: 0.45,
    });
  }

  private spawnSmokePuff(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    colorHex: string,
    startScale: number,
    endScale: number,
    maxAge: number
  ): void {
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.sphereGeo, mat);
    mesh.position.copy(pos);
    mesh.scale.setScalar(startScale);
    this.fxRoot.add(mesh);

    this.particles.push({
      mesh,
      vel,
      rotVel: new THREE.Vector3(0.5, 0.8, 0.4),
      age: 0,
      maxAge,
      gravity: -0.22, // gentle upward thermal drift
      startScale,
      endScale,
      startOpacity: 0.62,
      floorY: this.floorY,
      bounce: 0,
    });
  }

  private spawnImpact(pos: THREE.Vector3, colorHex: string, isExplosion: boolean): void {
    // Wobble the target plate!
    this.targetWobbleVel += isExplosion ? 16.0 : 5.5;

    // Impact point light flash
    this.impactLight.position.copy(pos).add(new THREE.Vector3(-0.08, 0.04, 0));
    this.impactLight.color.set(isExplosion ? '#ff6a00' : colorHex);
    this.impactLight.intensity = isExplosion ? 18.0 : 4.5;
    this.impactLight.visible = true;
    this.impactLightTimer = isExplosion ? 0.35 : 0.09;

    // Expanding shockwave ring
    const ringMat = new THREE.MeshBasicMaterial({
      color: isExplosion ? '#ffaa33' : colorHex,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.ringGeo, ringMat);
    ring.position.copy(pos);
    ring.rotation.y = Math.PI / 2;
    this.fxRoot.add(ring);
    this.flashes.push({
      mesh: ring,
      age: 0,
      maxAge: isExplosion ? 0.36 : 0.16,
      startScale: isExplosion ? 0.06 : 0.02,
      endScale: isExplosion ? 0.58 : 0.14,
    });

    if (isExplosion) {
      // Multi-stage RPG explosion fireball!
      const fireMat = new THREE.MeshBasicMaterial({
        color: '#ff7b1c',
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const fireball = new THREE.Mesh(this.sphereGeo, fireMat);
      fireball.position.copy(pos);
      this.fxRoot.add(fireball);
      this.flashes.push({
        mesh: fireball,
        age: 0,
        maxAge: 0.34,
        startScale: 0.06,
        endScale: 0.36,
      });

      const coreMat = new THREE.MeshBasicMaterial({
        color: '#fff3bf',
        transparent: true,
        opacity: 1.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const core = new THREE.Mesh(this.sphereGeo, coreMat);
      core.position.copy(pos);
      this.fxRoot.add(core);
      this.flashes.push({
        mesh: core,
        age: 0,
        maxAge: 0.2,
        startScale: 0.04,
        endScale: 0.22,
      });

      // Billowing explosion smoke cloud
      for (let i = 0; i < 18; i++) {
        const dir = new THREE.Vector3(
          -0.4 - Math.random() * 1.1,
          (Math.random() - 0.25) * 1.3,
          (Math.random() - 0.5) * 1.3
        );
        this.spawnSmokePuff(
          pos.clone().addScaledVector(dir, 0.06),
          dir.multiplyScalar(0.85),
          i < 6 ? '#f97316' : '#475569',
          0.05,
          0.26,
          0.65 + Math.random() * 0.45
        );
      }

      // High-velocity fiery sparks & shrapnel
      for (let i = 0; i < 24; i++) {
        const sparkMat = new THREE.MeshBasicMaterial({
          color: i % 2 === 0 ? '#ffd43b' : '#ff6b00',
          transparent: true,
          opacity: 1.0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const spark = new THREE.Mesh(this.boxGeo, sparkMat);
        spark.position.copy(pos);
        this.fxRoot.add(spark);
        this.particles.push({
          mesh: spark,
          vel: new THREE.Vector3(
            -0.8 - Math.random() * 2.6,
            0.3 + Math.random() * 2.2,
            (Math.random() - 0.5) * 3.0
          ),
          rotVel: new THREE.Vector3(10, 12, 8),
          age: 0,
          maxAge: 0.35 + Math.random() * 0.3,
          gravity: 5.2,
          startScale: 0.018,
          endScale: 0.003,
          startOpacity: 1.0,
          floorY: this.floorY + 0.005,
          bounce: 0.35,
        });
      }
    } else {
      // Crisp metallic spark burst for bullets & plasma bolts
      for (let i = 0; i < 10; i++) {
        const sparkMat = new THREE.MeshBasicMaterial({
          color: i % 3 === 0 ? '#ffffff' : colorHex,
          transparent: true,
          opacity: 1.0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const spark = new THREE.Mesh(this.boxGeo, sparkMat);
        spark.position.copy(pos);
        this.fxRoot.add(spark);
        this.particles.push({
          mesh: spark,
          vel: new THREE.Vector3(
            -0.6 - Math.random() * 1.6,
            (Math.random() - 0.2) * 1.5,
            (Math.random() - 0.5) * 1.6
          ),
          rotVel: new THREE.Vector3(8, 12, 10),
          age: 0,
          maxAge: 0.22 + Math.random() * 0.16,
          gravity: 4.5,
          startScale: 0.012,
          endScale: 0.002,
          startOpacity: 1.0,
          floorY: this.floorY + 0.005,
          bounce: 0.3,
        });
      }
    }
  }

  public update(dt: number): void {
    // 1. Update weapon recoil & melee swing animation
    if (this.weaponAnchor) {
      if (this.meleeSwinging) {
        this.meleeSwingT += dt * 4.8;
        if (this.meleeSwingT >= 1.0) {
          this.meleeSwinging = false;
          this.meleeSwingT = 0;
          this.weaponAnchor.rotation.z = 0;
          this.weaponAnchor.position.x = 0;
        } else {
          // Windup -> snappy forward slash -> smooth recovery
          const swingAngle = Math.sin(this.meleeSwingT * Math.PI * 2) * -0.52;
          this.weaponAnchor.rotation.z = swingAngle;
          this.weaponAnchor.position.x = Math.sin(this.meleeSwingT * Math.PI) * 0.08;
        }
      } else {
        const decay = Math.exp(-16 * dt);
        this.recoilKickX *= decay;
        this.recoilPitchZ *= decay;
        this.weaponAnchor.position.x = -this.recoilKickX;
        this.weaponAnchor.rotation.z = this.recoilPitchZ;
      }
    }

    // 2. Animate bolt/slide blowback, trigger pull & RPG warhead reload
    if (this.currentBuild) {
      if (this.boltCycle > 0.001) {
        this.boltCycle = Math.max(0, this.boltCycle - dt * 11.0);
        const bolt = this.currentBuild.parts.get('SM_BoltOrSlide');
        if (bolt) {
          bolt.position.x = -Math.sin(this.boltCycle * Math.PI) * 0.048;
        }
      }
      if (this.triggerPull > 0.001) {
        this.triggerPull = Math.max(0, this.triggerPull - dt * 12.0);
        const trig = this.currentBuild.parts.get('SM_Trigger');
        if (trig) {
          trig.position.x = -Math.sin(this.triggerPull * Math.PI) * 0.008;
        }
      }
      if (this.rpgReloadTimer > 0) {
        this.rpgReloadTimer -= dt;
        if (this.rpgReloadTimer <= 0) {
          const warhead = this.currentBuild.parts.get('SM_Magazine');
          if (warhead) warhead.visible = true;
        }
      }
    }

    // 3. Dynamic muzzle & impact lights decay
    if (this.muzzleLightTimer > 0) {
      this.muzzleLightTimer -= dt;
      if (this.muzzleLightTimer <= 0) {
        this.muzzleLight.visible = false;
        this.muzzleLight.intensity = 0;
      } else {
        this.muzzleLight.intensity *= Math.exp(-20 * dt);
      }
    }
    if (this.impactLightTimer > 0) {
      this.impactLightTimer -= dt;
      if (this.impactLightTimer <= 0) {
        this.impactLight.visible = false;
        this.impactLight.intensity = 0;
      } else {
        this.impactLight.intensity *= Math.exp(-10 * dt);
      }
    }

    // 4. Target plate spring wobble on hit
    if (Math.abs(this.targetWobble) > 0.0005 || Math.abs(this.targetWobbleVel) > 0.001) {
      const springK = 140;
      const damp = 9.5;
      const acc = -springK * this.targetWobble - damp * this.targetWobbleVel;
      this.targetWobbleVel += acc * dt;
      this.targetWobble += this.targetWobbleVel * dt;
      this.targetPlatePivot.rotation.z = -this.targetWobble * 0.14;
    }

    // 5. Update active projectiles + RPG contrail smoke!
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.age += dt;

      if (p.kind === 'rocket') {
        // Rocket accelerates under motor thrust!
        p.vel.x += 9.5 * dt;
        p.smokeTimer += dt;
        while (p.smokeTimer >= 0.014) {
          p.smokeTimer -= 0.014;
          const tailPos = p.mesh.position.clone().add(new THREE.Vector3(-0.16, (Math.random() - 0.5) * 0.015, (Math.random() - 0.5) * 0.015));
          this.spawnSmokePuff(
            tailPos,
            new THREE.Vector3(-0.4 - Math.random() * 0.4, 0.06 + (Math.random() - 0.5) * 0.14, (Math.random() - 0.5) * 0.14),
            '#cbd5e1',
            0.022,
            0.135,
            0.75 + Math.random() * 0.35
          );
        }
      } else if (p.kind === 'plasma') {
        p.smokeTimer += dt;
        if (p.smokeTimer >= 0.018) {
          p.smokeTimer = 0;
          this.spawnSmokePuff(
            p.mesh.position.clone(),
            new THREE.Vector3(-0.2, 0, 0),
            p.color,
            0.014,
            0.002,
            0.14
          );
        }
      }

      p.mesh.position.addScaledVector(p.vel, dt);

      const hitTarget = this.targetVisible && p.mesh.position.x >= p.targetX;
      if (hitTarget || p.age >= p.maxAge) {
        if (hitTarget) {
          const hitPos = p.mesh.position.clone();
          hitPos.x = p.targetX;
          this.spawnImpact(hitPos, p.color, p.kind === 'rocket');
        }
        this.disposeObject(p.mesh);
        this.fxRoot.remove(p.mesh);
        this.projectiles.splice(i, 1);
      }
    }

    // 6. Update particles (smoke contrails, sparks, shell casings)
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.age += dt;
      if (pt.age >= pt.maxAge) {
        this.disposeObject(pt.mesh);
        this.fxRoot.remove(pt.mesh);
        this.particles.splice(i, 1);
        continue;
      }

      pt.vel.y -= pt.gravity * dt;
      pt.mesh.position.addScaledVector(pt.vel, dt);
      pt.mesh.rotation.x += pt.rotVel.x * dt;
      pt.mesh.rotation.y += pt.rotVel.y * dt;
      pt.mesh.rotation.z += pt.rotVel.z * dt;

      if (pt.bounce > 0 && pt.mesh.position.y < pt.floorY) {
        pt.mesh.position.y = pt.floorY;
        pt.vel.y = Math.abs(pt.vel.y) * pt.bounce;
        pt.vel.x *= 0.72;
        pt.vel.z *= 0.72;
      }

      const t = pt.age / pt.maxAge;
      const sc = pt.startScale + (pt.endScale - pt.startScale) * t;
      pt.mesh.scale.setScalar(Math.max(0.001, sc));
      const mat = pt.mesh.material as THREE.MeshBasicMaterial;
      if (mat.transparent) {
        mat.opacity = pt.startOpacity * (1 - t);
      }
    }

    // 7. Update flashes & shockwaves
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      f.age += dt;
      if (f.age >= f.maxAge) {
        this.disposeObject(f.mesh);
        this.fxRoot.remove(f.mesh);
        this.flashes.splice(i, 1);
        continue;
      }
      const t = f.age / f.maxAge;
      const sc = f.startScale + (f.endScale - f.startScale) * t;
      f.mesh.scale.setScalar(Math.max(0.001, sc));
      f.mesh.traverse((obj) => {
        const m = (obj as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
        if (m && m.transparent) {
          m.opacity = Math.max(0, 1 - t);
        }
      });
    }
  }

  private disposeObject(obj: THREE.Object3D): void {
    obj.traverse((child) => {
      const m = child as THREE.Mesh;
      if (m.material) {
        if (Array.isArray(m.material)) m.material.forEach((mm) => mm.dispose());
        else m.material.dispose();
      }
    });
  }

  public clearTransientFX(): void {
    for (const p of this.projectiles) {
      this.disposeObject(p.mesh);
      this.fxRoot.remove(p.mesh);
    }
    this.projectiles = [];
    for (const pt of this.particles) {
      this.disposeObject(pt.mesh);
      this.fxRoot.remove(pt.mesh);
    }
    this.particles = [];
    for (const f of this.flashes) {
      this.disposeObject(f.mesh);
      this.fxRoot.remove(f.mesh);
    }
    this.flashes = [];
    this.muzzleLight.visible = false;
    this.impactLight.visible = false;
  }

  public dispose(): void {
    this.clearTransientFX();
    this.targetGroup.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      if (m.material) {
        if (Array.isArray(m.material)) m.material.forEach((mm) => mm.dispose());
        else m.material.dispose();
      }
    });
    this.sphereGeo.dispose();
    this.boxGeo.dispose();
    this.ringGeo.dispose();
    this.shellGeo.dispose();
    this.coneGeo.dispose();
  }
}
