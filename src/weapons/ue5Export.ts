import * as THREE from 'three/webgpu';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import { sanitizeAssetName } from './generator';
import {
  UE5ExportOptions,
  WeaponBuildResult,
  WeaponSocket,
  WeaponSpec,
} from './types';

export interface UE5SocketTransform {
  name: string;
  role: WeaponSocket['role'];
  ue5LocationCm: [number, number, number];
  ue5RotationDeg: { pitch: number; yaw: number; roll: number };
}

export interface UE5WeaponManifest {
  generator: string;
  schemaVersion: number;
  unrealTarget: string;
  assetName: string;
  recommendedFileName: string;
  coordinateSystem: string;
  pivotMode: WeaponSpec['pivotMode'];
  lodLevel: number;
  dimensionsCm: {
    length: number;
    width: number;
    height: number;
  };
  metrics: WeaponBuildResult['metrics'];
  materialSlots: string[];
  modularParts: WeaponBuildResult['partInfos'];
  sockets: UE5SocketTransform[];
  collisionsCm: {
    name: string;
    ue5CenterCm: [number, number, number];
    ue5ExtentCm: [number, number, number];
  }[];
  spec: WeaponSpec;
}

/**
 * Converts a Three.js weapon-space point (+X forward, +Y up, +Z right, meters)
 * into Unreal Engine 5 coordinates (+X forward, +Y right, +Z up, centimeters).
 */
export function threeToUE5Cm(pos: [number, number, number]): [number, number, number] {
  const r = (v: number) => Math.round(v * 10000) / 100; // meters -> cm rounded to 0.01 cm
  return [r(pos[0]), r(pos[2]), r(pos[1])];
}

export function threeRotToUE5Deg(rot: [number, number, number]): { pitch: number; yaw: number; roll: number } {
  const radToDeg = 180 / Math.PI;
  const r = (v: number) => Math.round(v * radToDeg * 100) / 100;
  // Three.js Y-up right-handed -> UE5 Z-up left-handed
  return {
    pitch: r(rot[2]),
    yaw: r(-rot[1]),
    roll: r(rot[0]),
  };
}

export function getUE5AssetName(spec: WeaponSpec, options: UE5ExportOptions): string {
  const prefix = sanitizeAssetName(options.assetPrefix || 'SM_WPN');
  const base = sanitizeAssetName(spec.name || spec.archetype);
  const lodSuffix = spec.lod > 0 ? `_LOD${spec.lod}` : '';
  return `${prefix}_${base}${lodSuffix}`;
}

/**
 * Builds a clean, disposable scene hierarchy tailored to the chosen UE5 export options
 * (scale, axis convention, modular vs merged, sockets, and UBX collision hulls).
 */
export function prepareUE5ExportScene(
  build: WeaponBuildResult,
  spec: WeaponSpec,
  options: UE5ExportOptions
): { scene: THREE.Group; dispose: () => void } {
  const assetName = getUE5AssetName(spec, options);
  const exportRoot = new THREE.Group();
  exportRoot.name = assetName;

  const scale = options.scaleMode === 'centimeters-ue5' ? 100 : 1;
  const toZUp = options.axisConvention === 'ue5-native-z-up';
  const tempDisposables: { dispose: () => void }[] = [];

  const transformVec = (v: [number, number, number]): [number, number, number] => {
    if (toZUp) {
      // +X forward, +Y right (from +Z), +Z up (from +Y)
      return [v[0] * scale, v[2] * scale, v[1] * scale];
    }
    return [v[0] * scale, v[1] * scale, v[2] * scale];
  };

  const bakeGeometry = (src: THREE.BufferGeometry): THREE.BufferGeometry => {
    const geo = src.clone();
    if (scale !== 1) {
      geo.scale(scale, scale, scale);
    }
    if (toZUp) {
      // Rotate +90° around X so Three.js +Y Up maps to +Z Up while keeping right-handed winding valid
      geo.rotateX(Math.PI / 2);
    }
    tempDisposables.push(geo);
    return geo;
  };

  if (options.modularHierarchy) {
    for (const [partName, partGroup] of build.parts.entries()) {
      const cloneGroup = new THREE.Group();
      cloneGroup.name = partName;
      partGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const srcMesh = obj as THREE.Mesh;
          const geo = bakeGeometry(srcMesh.geometry);
          const mesh = new THREE.Mesh(geo, srcMesh.material);
          mesh.name = srcMesh.name;
          cloneGroup.add(mesh);
        }
      });
      if (cloneGroup.children.length > 0) {
        exportRoot.add(cloneGroup);
      }
    }
  } else {
    // Flatten meshes directly under asset root (UE5 StaticMesh single-actor import)
    build.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const srcMesh = obj as THREE.Mesh;
        const geo = bakeGeometry(srcMesh.geometry);
        const mesh = new THREE.Mesh(geo, srcMesh.material);
        mesh.name = `${assetName}_${srcMesh.name}`;
        exportRoot.add(mesh);
      }
    });
  }

  // UE5 Socket Empties (SOCKET_Muzzle, SOCKET_Grip, ...)
  if (options.includeSockets) {
    for (const sock of build.sockets) {
      const empty = new THREE.Object3D();
      empty.name = sock.name;
      const [x, y, z] = transformVec(sock.position);
      empty.position.set(x, y, z);
      empty.rotation.set(sock.rotation[0], sock.rotation[1], sock.rotation[2]);
      empty.userData = {
        ue5SocketRole: sock.role,
        ue5LocationCm: threeToUE5Cm(sock.position),
        ue5RotationDeg: threeRotToUE5Deg(sock.rotation),
      };
      exportRoot.add(empty);
    }
  }

  // UE5 Simple Box Collision Hulls (UBX_<AssetName>_01, ...)
  if (options.includeCollisions) {
    const colMat = new THREE.MeshBasicMaterial({
      color: '#22c55e',
      wireframe: true,
    });
    colMat.name = 'M_UE5_CollisionPlaceholder';
    tempDisposables.push(colMat);

    build.collisions.forEach((box, idx) => {
      const idxStr = String(idx + 1).padStart(2, '0');
      const sx = box.size[0] * scale;
      const sy = (toZUp ? box.size[2] : box.size[1]) * scale;
      const sz = (toZUp ? box.size[1] : box.size[2]) * scale;
      const geo = new THREE.BoxGeometry(sx, sy, sz);
      tempDisposables.push(geo);
      const colMesh = new THREE.Mesh(geo, colMat);
      colMesh.name = `UBX_${assetName}_${idxStr}`;
      const [cx, cy, cz] = transformVec(box.center);
      colMesh.position.set(cx, cy, cz);
      exportRoot.add(colMesh);
    });
  }

  exportRoot.updateMatrixWorld(true);

  return {
    scene: exportRoot,
    dispose: () => {
      for (const item of tempDisposables) {
        item.dispose();
      }
    },
  };
}

export async function exportWeaponGLB(
  build: WeaponBuildResult,
  spec: WeaponSpec,
  options: UE5ExportOptions
): Promise<ArrayBuffer> {
  const { scene, dispose } = prepareUE5ExportScene(build, spec, options);
  const exporter = new GLTFExporter();
  try {
    const result = await new Promise<ArrayBuffer>((resolve, reject) => {
      exporter.parse(
        scene as unknown as THREE.Object3D,
        (output) => {
          if (output instanceof ArrayBuffer) {
            resolve(output);
          } else {
            const json = JSON.stringify(output);
            resolve(new TextEncoder().encode(json).buffer);
          }
        },
        (err) => reject(err),
        {
          binary: true,
          onlyVisible: true,
          includeCustomExtensions: false,
        }
      );
    });
    return result;
  } finally {
    dispose();
  }
}

export function exportWeaponOBJ(
  build: WeaponBuildResult,
  spec: WeaponSpec,
  options: UE5ExportOptions
): string {
  const { scene, dispose } = prepareUE5ExportScene(build, spec, options);
  const exporter = new OBJExporter();
  try {
    const assetName = getUE5AssetName(spec, options);
    const header = [
      `# Generated by UE5 Weapon Forge`,
      `# Asset: ${assetName}`,
      `# Scale: ${options.scaleMode === 'centimeters-ue5' ? '1 unit = 1 cm (UE5 Native)' : '1 unit = 1 m (glTF Standard)'}`,
      `# Axis: ${options.axisConvention === 'ue5-native-z-up' ? '+X Forward, +Z Up' : '+X Forward, +Y Up'}`,
      `# Sockets: ${build.sockets.map((s) => s.name).join(', ')}`,
      '',
    ].join('\n');
    return header + exporter.parse(scene as unknown as THREE.Object3D);
  } finally {
    dispose();
  }
}

export function buildUE5Manifest(
  build: WeaponBuildResult,
  spec: WeaponSpec,
  options: UE5ExportOptions
): UE5WeaponManifest {
  const assetName = getUE5AssetName(spec, options);
  return {
    generator: 'Facade Crafter · UE5 Weapon Forge',
    schemaVersion: 1,
    unrealTarget: 'Unreal Engine 5.3+ (Interchange / glTF 2.0)',
    assetName,
    recommendedFileName: `${assetName}.glb`,
    coordinateSystem: '+X Forward, +Y Right, +Z Up (Left-Handed, 1 uu = 1 cm)',
    pivotMode: spec.pivotMode,
    lodLevel: spec.lod,
    dimensionsCm: {
      length: build.metrics.lengthCm,
      width: build.metrics.widthCm,
      height: build.metrics.heightCm,
    },
    metrics: build.metrics,
    materialSlots: build.materialSlots,
    modularParts: build.partInfos,
    sockets: build.sockets.map((s) => ({
      name: s.name,
      role: s.role,
      ue5LocationCm: threeToUE5Cm(s.position),
      ue5RotationDeg: threeRotToUE5Deg(s.rotation),
    })),
    collisionsCm: build.collisions.map((c, idx) => ({
      name: `UBX_${assetName}_${String(idx + 1).padStart(2, '0')}`,
      ue5CenterCm: threeToUE5Cm(c.center),
      ue5ExtentCm: [
        Math.round(c.size[0] * 10000) / 100,
        Math.round(c.size[2] * 10000) / 100,
        Math.round(c.size[1] * 10000) / 100,
      ],
    })),
    spec,
  };
}

/**
 * Generates an Unreal Engine 5 Editor Python script (Editor Scripting Utilities + Python Editor Script Plugin)
 * that imports the exported .glb and automatically registers every SOCKET_* transform on the StaticMesh!
 */
export function buildUE5PythonImportScript(
  build: WeaponBuildResult,
  spec: WeaponSpec,
  options: UE5ExportOptions
): string {
  const assetName = getUE5AssetName(spec, options);
  const sockets = build.sockets.map((s) => ({
    name: s.name,
    loc: threeToUE5Cm(s.position),
    rot: threeRotToUE5Deg(s.rotation),
  }));

  const socketLines = sockets
    .map(
      (s) =>
        `    ("${s.name}", unreal.Vector(${s.loc[0]}, ${s.loc[1]}, ${s.loc[2]}), unreal.Rotator(${s.rot.pitch}, ${s.rot.yaw}, ${s.rot.roll})),`
    )
    .join('\n');

  return `"""
Unreal Engine 5 Automated Weapon Import & Socket Registration Script
Generated by UE5 Weapon Forge
Asset: ${assetName}
Archetype: ${spec.archetype} (Seed: ${spec.seed})

Usage in Unreal Engine 5:
1. Enable the "Python Editor Script Plugin" and "Editor Scripting Utilities".
2. Place "${assetName}.glb" in a local folder and set GLB_SOURCE_PATH below.
3. Run via Tools -> Execute Python Script (or Output Log -> Python).
"""

import os
import unreal

GLB_SOURCE_PATH = r"C:/Exports/${assetName}.glb"
DESTINATION_PATH = "/Game/Weapons/${assetName}"
ASSET_NAME = "${assetName}"

SOCKETS = [
${socketLines}
]


def import_weapon_glb(source_path: str, dest_path: str):
    if not os.path.exists(source_path):
        unreal.log_error(f"[WeaponForge] Source file not found: {source_path}")
        return None

    task = unreal.AssetImportTask()
    task.filename = source_path
    task.destination_path = dest_path
    task.destination_name = ASSET_NAME
    task.automated = True
    task.replace_existing = True
    task.save = True

    unreal.AssetToolsHelpers.get_asset_tools().import_asset_tasks([task])
    imported = [unreal.EditorAssetLibrary.load_asset(p) for p in task.imported_object_paths]
    return imported


def register_static_mesh_sockets(static_mesh: unreal.StaticMesh):
    existing = {str(s.socket_name): s for s in (static_mesh.sockets or [])}
    added = 0
    for name, loc, rot in SOCKETS:
        sock = existing.get(name)
        if sock is None:
            sock = unreal.StaticMeshSocket(outer=static_mesh)
            sock.socket_name = name
            static_mesh.add_socket(sock)
            added += 1
        sock.relative_location = loc
        sock.relative_rotation = rot
        sock.relative_scale = unreal.Vector(1.0, 1.0, 1.0)

    static_mesh.modify()
    unreal.EditorAssetLibrary.save_loaded_asset(static_mesh)
    unreal.log(f"[WeaponForge] Registered {len(SOCKETS)} sockets ({added} new) on {static_mesh.get_name()}")


def run():
    imported = import_weapon_glb(GLB_SOURCE_PATH, DESTINATION_PATH)
    if not imported:
        return

    meshes = [a for a in imported if isinstance(a, unreal.StaticMesh)]
    if not meshes:
        unreal.log_warning("[WeaponForge] No StaticMesh found in imported assets. Check Interchange glTF import settings.")
        return

    # Attach gameplay sockets to the primary imported StaticMesh
    register_static_mesh_sockets(meshes[0])


if __name__ == "__main__":
    run()
`;
}

export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}
