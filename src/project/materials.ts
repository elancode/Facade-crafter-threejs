import * as THREE from 'three/webgpu';
import { LightingKey, StyleKey } from '../core/types';
import { neonPair, neonText, resolveNeon, signIdentity, seeded, type BuildingSpec } from './procedural';
import {
  ACGTextureManager,
  createCanvasTexture,
  createFresnelGlass,
  TextureLoadProgress,
} from '../building/pbrHelpers';
import { createBotanicalLeafSprigTextures, FoliageTextureMaps } from '../building/geometryBatcher';

export type ShopMatKey =
  | 'upperWall'
  | 'shopfront'
  | 'trim'
  | 'cornice'
  | 'accentWood'
  | 'brass'
  | 'iron'
  | 'steel'
  | 'roof'
  | 'sidewalk'
  | 'curb'
  | 'street'
  | 'crosswalk'
  | 'vitrineGlass'
  | 'upperGlass'
  | 'awning'
  | 'fasciaSign'
  | 'bladeSign'
  | 'chalkboard'
  | 'interiorFloor'
  | 'interiorWall'
  | 'interiorCeiling'
  | 'counterTop'
  | 'counterWood'
  | 'chairAccent'
  | 'rattan'
  | 'planterPot'
  | 'soil'
  | 'pastryGold'
  | 'porcelain'
  | 'bottleAmber'
  | 'bottleGreen'
  | 'warmGlow'
  | 'lampGlobe'
  | 'upperRoomWarm'
  | 'upperRoomDim'
  | 'mansardZinc'
  | 'curtain'
  | 'noren'
  | 'flowerRed'
  | 'neonPanel'
  | 'hotelSign'
  | 'mint' | 'denim' | 'rose' | 'coolLight'
  | 'rooftopSign'
  | 'projSignA'
  | 'projSignB'
  | 'streetSign'
  | 'cyberBoard'
  | 'cyberFacade'
  | 'jpMenu';

function createParisianLimestoneTextures(): {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const rows = 8; // 8 ashlar courses per tile (~0.36m tall dressed Lutetian stone courses)
  const cols = 4; // staggered running bond blocks
  const rowH = size / rows;
  const colW = size / cols;

  let seed = 314159;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const colCanvas = document.createElement('canvas');
  colCanvas.width = size; colCanvas.height = size;
  const cCtx = colCanvas.getContext('2d')!;

  const normCanvas = document.createElement('canvas');
  normCanvas.width = size; normCanvas.height = size;
  const nCtx = normCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size; roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  const cImg = cCtx.createImageData(size, size);
  const nImg = nCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  const blockTone: number[][] = [];
  for (let r = 0; r < rows; r++) {
    blockTone[r] = [];
    for (let c = 0; c < cols; c++) {
      blockTone[r][c] = 0.94 + rand() * 0.11;
    }
  }

  for (let y = 0; y < size; y++) {
    const r = Math.floor(y / rowH) % rows;
    const fy = (y - r * rowH) / rowH;
    const xShift = (r % 2) * (colW * 0.5);

    for (let x = 0; x < size; x++) {
      const sx = (x + xShift) % size;
      const c = Math.floor(sx / colW) % cols;
      const fx = (sx - c * colW) / colW;

      // Subtle architectural dressed-stone bevel & thin lime-mortar joints (refends)
      const hJoint = fy < 0.045 || fy > 0.955;
      const vJoint = fx < 0.018 || fx > 0.982;
      let nx = 0;
      let ny = 0;
      let shade = blockTone[r][c];
      let rough = 0.78;

      if (hJoint) {
        ny = fy < 0.5 ? -0.45 : 0.45;
        shade *= 0.84;
        rough = 0.92;
      } else if (vJoint) {
        nx = fx < 0.5 ? -0.35 : 0.35;
        shade *= 0.89;
        rough = 0.90;
      } else {
        // Gentle soft stone dressing bevel near horizontal rustication
        if (fy < 0.08) ny = -0.18;
        else if (fy > 0.92) ny = 0.18;
      }

      // Fine warm Lutetian limestone mineral grain & subtle rainwater weathering
      const n1 = Math.sin(x * 0.17 + y * 0.11) * Math.cos(x * 0.07 - y * 0.23) * 0.018;
      const grain = (rand() - 0.5) * 0.042 + n1;
      const v = Math.max(0.55, Math.min(1.0, shade + grain));

      // Creamy warm Parisian limestone (#ebe3d4 base)
      const idx = (y * size + x) * 4;
      cImg.data[idx] = Math.round(v * 238);
      cImg.data[idx + 1] = Math.round(v * 228);
      cImg.data[idx + 2] = Math.round(v * 210);
      cImg.data[idx + 3] = 255;

      const gx = nx + (rand() - 0.5) * 0.08;
      const gy = ny + (rand() - 0.5) * 0.08;
      const gz = Math.sqrt(Math.max(0.1, 1 - gx * gx - gy * gy));
      nImg.data[idx] = Math.round((gx * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round((gy * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round((gz * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;

      const rv = Math.round(Math.max(120, Math.min(250, (rough + grain * 0.8) * 255)));
      rImg.data[idx] = rv; rImg.data[idx + 1] = rv; rImg.data[idx + 2] = rv; rImg.data[idx + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const mk = (canvas: HTMLCanvasElement, srgb: boolean) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 8;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  };
  return { map: mk(colCanvas, true), normalMap: mk(normCanvas, false), roughnessMap: mk(roughCanvas, false) };
}

function createStandingSeamZincTextures(): {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const seams = 8;
  const seamW = size / seams;
  let seed = 88217;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const colCanvas = document.createElement('canvas');
  colCanvas.width = size; colCanvas.height = size;
  const cCtx = colCanvas.getContext('2d')!;
  const normCanvas = document.createElement('canvas');
  normCanvas.width = size; normCanvas.height = size;
  const nCtx = normCanvas.getContext('2d')!;
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size; roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  const cImg = cCtx.createImageData(size, size);
  const nImg = nCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  const panelTone: number[] = [];
  for (let i = 0; i < seams; i++) panelTone.push(0.90 + rand() * 0.18);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const s = Math.floor(x / seamW) % seams;
      const fx = (x - s * seamW) / seamW;

      let nx = 0;
      let shade = panelTone[s];
      let rough = 0.46;

      if (fx < 0.08) {
        // Raised standing seam ridge
        const t = (fx / 0.08) * 2 - 1;
        nx = t * 0.78;
        shade *= 0.82 + (1 - Math.abs(t)) * 0.34;
        rough = 0.36;
      } else if (fx < 0.13 || fx > 0.96) {
        // Crisp standing-seam shadow recess
        shade *= 0.76;
        rough = 0.62;
      }

      const patina = Math.sin(x * 0.09 + y * 0.04) * 0.03 + (rand() - 0.5) * 0.035;
      const lum = Math.max(0.25, Math.min(0.95, shade + patina));
      const idx = (y * size + x) * 4;
      // Classic Parisian weathered blue-grey zinc (zinc prépatiné)
      cImg.data[idx] = Math.round(lum * 106);
      cImg.data[idx + 1] = Math.round(lum * 116);
      cImg.data[idx + 2] = Math.round(lum * 128);
      cImg.data[idx + 3] = 255;

      const nz = Math.sqrt(Math.max(0.08, 1 - nx * nx));
      nImg.data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = 128;
      nImg.data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;

      const rv = Math.round(Math.max(60, Math.min(220, (rough + patina) * 255)));
      rImg.data[idx] = rv; rImg.data[idx + 1] = rv; rImg.data[idx + 2] = rv; rImg.data[idx + 3] = 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const mk = (canvas: HTMLCanvasElement, srgb: boolean) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 8;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  };
  return { map: mk(colCanvas, true), normalMap: mk(normCanvas, false), roughnessMap: mk(roughCanvas, false) };
}

function drawNorenCanvas(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  // Deep Kyoto/Tokyo indigo-dyed aizome linen noren curtain
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#1e3250');
  g.addColorStop(1, '#16263f');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // Woven linen thread micro-texture
  ctx.fillStyle = 'rgba(255,255,255,0.035)';
  for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 1);
  for (let x = 0; x < w; x += 6) ctx.fillRect(x, 0, 1, h);

  // Traditional white circular kamon crest & kanji
  const cx = w * 0.5;
  const cy = h * 0.52;
  ctx.strokeStyle = '#f2ecdc';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(cx, cy, Math.min(w, h) * 0.27, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#f2ecdc';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 58px Georgia, "Yu Mincho", serif';
  ctx.fillText('珈琲', cx, cy + 2);
}

function drawStripedAwningCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  primaryHex: string,
  creamHex: string,
  pinHex: string
): void {
  ctx.fillStyle = creamHex;
  ctx.fillRect(0, 0, w, h);

  const stripes = 8;
  const sw = w / stripes;
  for (let i = 0; i < stripes; i++) {
    const x = i * sw;
    if (i % 2 === 0) {
      ctx.fillStyle = primaryHex;
      ctx.fillRect(x, 0, sw, h);
      // Subtle stitched seam pinstripes flanking the colored band
      ctx.fillStyle = pinHex;
      ctx.fillRect(x + 3, 0, 2, h);
      ctx.fillRect(x + sw - 5, 0, 2, h);
    } else {
      ctx.fillStyle = creamHex;
      ctx.fillRect(x, 0, sw, h);
      ctx.fillStyle = 'rgba(0,0,0,0.045)';
      ctx.fillRect(x + sw * 0.48, 0, 2, h);
    }
  }

  // Subtle woven canvas cross-grain threads
  ctx.fillStyle = 'rgba(255,255,255,0.035)';
  for (let y = 0; y < h; y += 6) {
    ctx.fillRect(0, y, w, 1);
  }
  ctx.fillStyle = 'rgba(0,0,0,0.04)';
  for (let y = 3; y < h; y += 6) {
    ctx.fillRect(0, y, w, 1);
  }
}

function drawFasciaSignCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  style: StyleKey
): void {
  const palette =
    style === 'style-a'
      ? {
          bg: '#1c382f',
          border: '#dfc185',
          title: '#f7efd8',
          sub: '#d7be88',
          mainText: 'CAFÉ  ·  BOULANGERIE',
          subText: 'PATISSERIE ARTISANALE   ·   MAISON FONDÉE 1924',
          font: 'Georgia, "Times New Roman", serif',
        }
      : style === 'style-b'
        ? {
            bg: '#23262d',
            border: '#df9d66',
            title: '#f6efe4',
            sub: '#d49a6a',
            mainText: 'MERCER  ·  ESPRESSO',
            subText: 'BAKERY  &  ROASTERY   ·   SOHO NEW YORK',
            font: '"Trebuchet MS", "Segoe UI", sans-serif',
          }
        : style === 'style-c'
          ? {
              bg: '#223047',
              border: '#e4cf9c',
              title: '#f8f2e4',
              sub: '#d9c492',
              mainText: 'KISSA  ·  ROASTERY',
              subText: '喫茶  ·  珈琲焙煎所   ·   TOKYO SPECIALTY COFFEE',
              font: 'Georgia, "Yu Mincho", serif',
            }
          : style === 'style-d'
            ? {
                bg: '#1b2029',
                border: '#d6b474',
                title: '#f7f1e3',
                sub: '#cfb07a',
                mainText: 'LEXINGTON  ·  ROASTERS',
                subText: 'MIDTOWN MANHATTAN   ·   ESPRESSO & DELI',
                font: '"Trebuchet MS", "Segoe UI", sans-serif',
              }
            : style === 'style-e'
              ? {
                  bg: '#8a442b',
                  border: '#f2d9ab',
                  title: '#fff6e8',
                  sub: '#f2d7ad',
                  mainText: 'LAUREL  ·  SUNSET CAFÉ',
                  subText: 'ARTISAN COFFEE  &  BAKERY   ·   CALIFORNIA',
                  font: 'Georgia, "Times New Roman", serif',
                }
              : style === 'style-f'
                ? {
                    bg: '#1a4f52',
                    border: '#f0c45e',
                    title: '#fff5dd',
                    sub: '#f0cb75',
                    mainText: 'काला घोडा  ·  इराणी कॅफे',
                    subText: 'चहा  ·  बन मस्का  ·  बेकरी   ·   दक्षिण मुंबई',
                    font: '"Noto Sans Devanagari", "Kohinoor Devanagari", "Devanagari Sangam MN", sans-serif',
                  }
                : style === 'style-g'
                  ? {
                      bg: '#214068',
                      border: '#d6dce6',
                      title: '#ffffff',
                      sub: '#d7e2f2',
                      mainText: '茶叶 · 快餐 · 便民',
                      subText: 'TEA HOUSE  ·  NEIGHBORHOOD SHOPS   ·   幸福里',
                      font: '"Noto Sans SC", "Microsoft YaHei", sans-serif',
                    }
                  : {
                      bg: '#5f1e1c',
                      border: '#e8cb8e',
                      title: '#fff6e4',
                      sub: '#e9cfa0',
                      mainText: 'TRATTORIA  ·  DA MARCO',
                      subText: 'CAFFÈ  ·  FORNO  ·  VINI   ·   ROMA TRASTEVERE',
                      font: 'Georgia, "Times New Roman", serif',
                    };

  // Subtle gradient lacquered signboard
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, palette.bg);
  g.addColorStop(1, '#141c1a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // Double gold architectural frame border
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 6;
  ctx.strokeRect(16, 14, w - 32, h - 28);
  ctx.lineWidth = 2;
  ctx.strokeRect(26, 24, w - 52, h - 48);

  // Corner brass rosettes
  const corners = [
    [36, 34],
    [w - 36, 34],
    [36, h - 34],
    [w - 36, h - 34],
  ];
  ctx.fillStyle = palette.border;
  for (const [cx, cy] of corners) {
    ctx.beginPath();
    ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Main gilded signage lettering
  ctx.fillStyle = palette.title;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 66px ${palette.font}`;
  ctx.fillText(palette.mainText, w * 0.5, h * 0.44, w * 0.88);

  // Subtitle
  ctx.fillStyle = palette.sub;
  ctx.font = `600 22px "Segoe UI", sans-serif`;
  ctx.fillText(palette.subText, w * 0.5, h * 0.74, w * 0.88);
}

function drawBladeSignCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  style: StyleKey
): void {
  const cfg =
    style === 'style-a'
      ? {
          bg: '#f4e0b8',
          ring: '#16382b',
          accent: '#a47e3c',
          text: '#112e23',
          topLabel: 'CAFÉ',
          botLabel: 'BISTRO',
        }
      : style === 'style-b'
        ? {
            bg: '#f5d9b2',
            ring: '#91351c',
            accent: '#20242c',
            text: '#1a1d24',
            topLabel: 'ESPRESSO',
            botLabel: 'SOHO',
          }
        : style === 'style-c'
          ? {
              bg: '#f4dcb0',
              ring: '#192b47',
              accent: '#a33822',
              text: '#15233b',
              topLabel: '珈琲',
              botLabel: 'ROASTERY',
            }
          : style === 'style-d'
            ? {
                bg: '#f0e2c4',
                ring: '#1d2633',
                accent: '#b58d46',
                text: '#161e29',
                topLabel: 'COFFEE',
                botLabel: 'MIDTOWN',
              }
            : style === 'style-e'
              ? {
                  bg: '#f8e6c8',
                  ring: '#9a472b',
                  accent: '#2c686e',
                  text: '#4e2718',
                  topLabel: 'CAFÉ',
                  botLabel: 'SOLANA',
                }
              : style === 'style-f'
                ? {
                    bg: '#f7e0ad',
                    ring: '#1a5658',
                    accent: '#b83c2a',
                    text: '#143f42',
                    topLabel: 'इराणी',
                    botLabel: 'चहा',
                  }
                : style === 'style-g'
                  ? {
                      bg: '#f6ead8',
                      ring: '#b82a20',
                      accent: '#214068',
                      text: '#8f1f18',
                      topLabel: '茶馆',
                      botLabel: 'TEA',
                    }
                  : {
                      bg: '#f7e7c8',
                      ring: '#6d231f',
                      accent: '#284a36',
                      text: '#521a17',
                      topLabel: 'CAFFÈ',
                      botLabel: 'ROMA',
                    };

  ctx.fillStyle = cfg.bg;
  ctx.fillRect(0, 0, w, h);

  const cx = w * 0.5;
  const cy = h * 0.5;
  const r = Math.min(w, h) * 0.44;

  // Outer painted bezel ring
  ctx.strokeStyle = cfg.ring;
  ctx.lineWidth = 18;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = cfg.accent;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, r - 18, 0, Math.PI * 2);
  ctx.stroke();

  // Minimalist steaming coffee cup icon in center
  ctx.fillStyle = cfg.ring;
  ctx.beginPath();
  ctx.roundRect(cx - 42, cy - 18, 72, 54, [4, 4, 24, 24]);
  ctx.fill();
  ctx.strokeStyle = cfg.ring;
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.arc(cx + 32, cy + 6, 16, -Math.PI * 0.45, Math.PI * 0.45);
  ctx.stroke();
  // Saucer
  ctx.fillRect(cx - 56, cy + 40, 102, 9);

  // Steam curls
  ctx.strokeStyle = cfg.accent;
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  for (const dx of [-18, 0, 18]) {
    ctx.beginPath();
    ctx.moveTo(cx + dx - 6, cy - 30);
    ctx.quadraticCurveTo(cx + dx + 6, cy - 46, cx + dx - 4, cy - 60);
    ctx.stroke();
  }

  // Labels above & below
  ctx.fillStyle = cfg.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = style === 'style-c' || style === 'style-g' ? '700 44px sans-serif' : '700 38px Georgia, serif';
  ctx.fillText(cfg.topLabel, cx, cy - 102);
  ctx.font = '700 32px "Segoe UI", sans-serif';
  ctx.fillText(cfg.botLabel, cx, cy + 98);
}

function drawChalkboardCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  style: StyleKey
): void {
  // Slate chalkboard background with subtle chalk dust
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#262b2c');
  g.addColorStop(0.5, '#2d3335');
  g.addColorStop(1, '#222628');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // Double chalk border
  ctx.strokeStyle = 'rgba(244, 238, 224, 0.72)';
  ctx.lineWidth = 4;
  ctx.strokeRect(18, 18, w - 36, h - 36);
  ctx.strokeStyle = 'rgba(232, 198, 130, 0.55)';
  ctx.lineWidth = 2;
  ctx.strokeRect(28, 28, w - 56, h - 56);

  const header =
    style === 'style-a'
      ? 'MENU DU JOUR'
      : style === 'style-b'
        ? 'DAILY ROAST'
        : style === 'style-c'
          ? 'TODAY · 珈琲'
          : style === 'style-d'
            ? 'MIDTOWN BAR'
            : style === 'style-e'
              ? 'SUNSET SPECIALS'
              : style === 'style-f'
                ? 'IRANI SPECIALS'
                : style === 'style-g'
                  ? '今日特价 · MENU'
                  : 'MENU DEL GIORNO';
  const items =
    style === 'style-a'
      ? [
          ['Café Crème', '4.5€'],
          ['Espresso', '3.0€'],
          ['Croissant Beurre', '2.8€'],
          ['Pain au Chocolat', '3.2€'],
          ['Tarte Citron', '5.8€'],
        ]
      : style === 'style-b'
        ? [
            ['Flat White', '$5.0'],
            ['Cortado', '$4.5'],
            ['Cold Brew', '$5.5'],
            ['Brioche Bun', '$4.8'],
            ['Almond Tart', '$6.2'],
          ]
        : style === 'style-c'
          ? [
              ['Hand Drip', '¥650'],
              ['Matcha Latte', '¥700'],
              ['Espresso', '¥550'],
              ['Shokupan Toast', '¥680'],
              ['Custard Flan', '¥620'],
            ]
          : style === 'style-d'
            ? [
                ['Drip Coffee', '$4.0'],
                ['Oat Latte', '$6.2'],
                ['Everything Bagel', '$5.5'],
                ['Lox & Cream', '$11.5'],
                ['Black & White', '$4.5'],
              ]
            : style === 'style-e'
              ? [
                  ['Iced Matcha', '$6.0'],
                  ['Honey Latte', '$5.8'],
                  ['Cold Brew', '$5.0'],
                  ['Avocado Toast', '$11.0'],
                  ['Berry Scone', '$4.8'],
                ]
              : style === 'style-f'
                ? [
                    ['Irani Chai', '₹60'],
                    ['Bun Maska', '₹80'],
                    ['Mawa Cake', '₹95'],
                    ['Keema Pav', '₹180'],
                    ['Filter Coffee', '₹90'],
                  ]
                : style === 'style-g'
                  ? [
                      ['铁观音 Oolong', '¥28'],
                      ['牛肉面 Noodles', '¥22'],
                      ['小笼包 Dumplings', '¥18'],
                      ['奶茶 Milk Tea', '¥16'],
                      ['葱油饼 Scallion', '¥10'],
                    ]
                  : [
                      ['Espresso', '1.5€'],
                      ['Cappuccino', '2.2€'],
                      ['Cornetto', '1.8€'],
                      ['Cacio e Pepe', '12€'],
                      ['Tiramisù', '6.5€'],
                    ];

  ctx.textAlign = 'center';
  ctx.fillStyle = '#f2d38c';
  ctx.font = '700 40px Georgia, serif';
  ctx.fillText(header, w * 0.5, 92);

  // Chalk divider flourish
  ctx.strokeStyle = '#e4c27a';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(64, 118);
  ctx.lineTo(w - 64, 118);
  ctx.stroke();

  let y = 176;
  for (const [name, price] of items) {
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f4efe2';
    ctx.font = '600 28px Georgia, serif';
    ctx.fillText(name, 52, y);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#eccb82';
    ctx.font = '700 26px "Segoe UI", sans-serif';
    ctx.fillText(price, w - 52, y);
    y += 58;
  }

  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(244, 238, 224, 0.78)';
  ctx.font = 'italic 24px Georgia, serif';
  ctx.fillText('Freshly Baked Every Morning', w * 0.5, h - 56);
}

/** Framed dark-cabinet glowing Chinese rooftop lightbox sign (solid background + crisp neon border & bold characters). */
function drawRooftopChineseSignCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  text = '幸福公寓'
): void {
  ctx.save();
  // Solid dark charcoal enamel cabinet backing with subtle top-to-bottom sheen
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#1f232b');
  bg.addColorStop(1, '#12151a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Outer silver-steel bezel + glowing crimson/amber neon border
  ctx.strokeStyle = '#d7dce3';
  ctx.lineWidth = 10;
  ctx.strokeRect(8, 8, w - 16, h - 16);
  ctx.strokeStyle = '#ff4834';
  ctx.lineWidth = 5;
  ctx.strokeRect(22, 22, w - 44, h - 44);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const chars = Array.from(text);
  const step = (w - 110) / Math.max(1, chars.length);
  ctx.font = `900 ${Math.min(168, Math.round(step * 0.78))}px "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif`;
  chars.forEach((ch, i) => {
    const cx = 55 + (i + 0.5) * step;
    const cy = h * 0.52;
    ctx.shadowBlur = 18;
    ctx.shadowColor = '#ff2a1f';
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#ff9d8a';
    ctx.strokeText(ch, cx, cy);
    ctx.fillStyle = '#ff3b2c';
    ctx.fillText(ch, cx, cy);
  });
  ctx.restore();
}

/** 2x2 atlas of 4 distinct mid-facade projecting lightboxes / enamel signboards per material (8 unique signs per region!). */
function drawProjectingSignCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  style: StyleKey,
  variant: 'A' | 'B'
): void {
  type SignSpec = {
    bg: string;
    border: string;
    innerBorder?: string;
    fg: string;
    subFg: string;
    title: string;
    sub: string;
    glow?: string;
    font: string;
  };

  const F_CN = '"Noto Sans SC", "Microsoft YaHei", sans-serif';
  const F_JP = '"Noto Sans JP", sans-serif';
  const F_SERIF = 'Georgia, serif';
  const F_SANS = '"Trebuchet MS", "Arial Black", sans-serif';

  const specsByStyle: Record<StyleKey, { A: SignSpec[]; B: SignSpec[] }> = {
    'style-g': {
      A: [
        { bg: '#181a20', border: '#f0e9dc', innerBorder: '#ff4230', fg: '#ff4636', subFg: '#ffcf86', title: '雅翠火鍋小廚', sub: 'HOT POT · SEAFOOD · 2/F', glow: '#ff2b1c', font: F_CN },
        { bg: '#14385c', border: '#f6d57a', innerBorder: '#4cc9ff', fg: '#fff6dc', subFg: '#7ce2ff', title: '永和豆漿大王', sub: 'SOY MILK · DIM SUM · 24H', glow: '#3cc4ff', font: F_CN },
        { bg: '#8c1d18', border: '#f7d87c', fg: '#ffe79e', subFg: '#ffffff', title: '金龍燒臘茶室', sub: 'ROAST DUCK · CANTONESE', glow: '#ffb840', font: F_CN },
        { bg: '#123e36', border: '#e9d38e', innerBorder: '#4ef0b2', fg: '#fff8e2', subFg: '#7effcc', title: '同仁堂大藥房', sub: 'HERBAL MEDICINE · PHARMACY', glow: '#38e8a8', font: F_CN },
      ],
      B: [
        { bg: '#f7f1e3', border: '#b82a20', innerBorder: '#1f5a52', fg: '#15544b', subFg: '#a8261d', title: '筷子記 · 麵檔', sub: 'NOODLES · WONTON · 2/F', font: F_CN },
        { bg: '#f5efe2', border: '#183f6e', innerBorder: '#c43428', fg: '#153864', subFg: '#b82a20', title: '老街理髮廳', sub: 'BARBER · SALON · 3/F', font: F_CN },
        { bg: '#22262e', border: '#ffbe38', fg: '#ffd05c', subFg: '#ff7a6b', title: '香港茶餐廳', sub: 'MILK TEA · BAKERY · CAFÉ', glow: '#ffb020', font: F_CN },
        { bg: '#f4e6c4', border: '#8a231c', fg: '#7c1a15', subFg: '#2a4a3e', title: '福臨門酒樓', sub: 'BANQUET · TEA HOUSE', font: F_CN },
      ],
    },
    'style-a': {
      A: [
        { bg: '#123a2c', border: '#e5c785', fg: '#fff7e4', subFg: '#e2c27c', title: 'PHARMACIE', sub: 'HERBORISTERIE · PARIS', font: F_SERIF },
        { bg: '#1b2c4a', border: '#ebd296', fg: '#ffffff', subFg: '#e5c982', title: 'LIBRAIRIE', sub: 'LIVRES ANCIENS · MARAIS', font: F_SERIF },
        { bg: '#5a1e24', border: '#f0d494', fg: '#fff6e0', subFg: '#eccb82', title: 'BOULANGERIE', sub: 'PAIN AU LEVAIN · ARTISAN', font: F_SERIF },
        { bg: '#233c32', border: '#d8bc78', fg: '#f8f1df', subFg: '#d6b974', title: 'OPTICIEN', sub: 'LUNETTERIE DE PARIS', font: F_SERIF },
      ],
      B: [
        { bg: '#7d1e22', border: '#f4d998', fg: '#fff5dc', subFg: '#f2d38a', title: 'TABAC · PRESSE', sub: 'CAFÉ · BRASSERIE', font: F_SERIF },
        { bg: '#f5efe2', border: '#1d3a2f', innerBorder: '#c4a462', fg: '#17352a', subFg: '#7c2824', title: 'PÂTISSERIE', sub: 'SALON DE THÉ · CAFÉ', font: F_SERIF },
        { bg: '#262b34', border: '#e4c37a', fg: '#fff4d8', subFg: '#d8b468', title: 'BISTROT · VINS', sub: 'CUISINE FRANÇAISE', font: F_SERIF },
        { bg: '#f4ede0', border: '#6e2328', fg: '#5a191f', subFg: '#264438', title: 'FLEURISTE', sub: 'BOUQUETS · JARDIN', font: F_SERIF },
      ],
    },
    'style-h': {
      A: [
        { bg: '#f4ebda', border: '#6c211d', innerBorder: '#b68942', fg: '#5e1a17', subFg: '#284a36', title: 'TRATTORIA', sub: 'CUCINA ROMANA · VINI', font: F_SERIF },
        { bg: '#224532', border: '#ebd192', fg: '#fff8e8', subFg: '#e5c680', title: 'FARMACIA', sub: 'ERBORISTERIA · ROMA', font: F_SERIF },
        { bg: '#70221c', border: '#f2d796', fg: '#fff5df', subFg: '#eccb80', title: 'ENOTECA', sub: 'VINI PREGIATI · BAR', font: F_SERIF },
        { bg: '#f6efe0', border: '#264937', innerBorder: '#9e5332', fg: '#234232', subFg: '#8c3b22', title: 'GELATERIA', sub: 'ARTIGIANALE · CAFFÈ', font: F_SERIF },
      ],
      B: [
        { bg: '#1c2b3c', border: '#e8d7b2', fg: '#ffffff', subFg: '#e5c680', title: 'T · TABACCHI', sub: 'CAFFÈ · LOTTO', font: F_SERIF },
        { bg: '#f3e9d6', border: '#8c3824', fg: '#782b1a', subFg: '#2d4b3a', title: 'FORNO · PANE', sub: 'PIZZA AL TAGLIO · 1928', font: F_SERIF },
        { bg: '#3c291e', border: '#e6c57a', fg: '#fff3d6', subFg: '#dfb868', title: 'OSTERIA', sub: 'PASTA FRESCA · APERITIVO', font: F_SERIF },
        { bg: '#f7f0e2', border: '#22364d', fg: '#1c2e42', subFg: '#8c2a22', title: 'LIBRERIA', sub: 'ARTE · STAMPE ANTICHE', font: F_SERIF },
      ],
    },
    'style-i': {
      A: [
        { bg: '#ff6a18', border: '#ffe866', innerBorder: '#ffffff', fg: '#fffef2', subFg: '#fff3a8', title: 'ZAZ! YUZU', sub: 'SOUR SUN · SPARKLING', glow: '#ff9224', font: F_SANS },
        { bg: '#0c2a36', border: '#22e6ff', innerBorder: '#00a8cc', fg: '#e4fcff', subFg: '#4ef0ff', title: 'V U L P', sub: 'SYNTH · BIO-TECH 09', glow: '#00d8ff', font: F_SANS },
        { bg: '#101824', border: '#00d2ff', innerBorder: '#ff4858', fg: '#ffffff', subFg: '#4ce8ff', title: 'ECHO HI-FI', sub: '回聲音樂 · SUBLANE', glow: '#00ccff', font: F_SANS },
        { bg: '#8c1922', border: '#ffb84d', fg: '#fff6e8', subFg: '#ffd27a', title: 'N I S H I', sub: '半月茶室 · TEA & BAR', glow: '#ff4b3a', font: F_SANS },
      ],
      B: [
        { bg: '#0f1b28', border: '#38e8ff', fg: '#e8fbff', subFg: '#ffb347', title: 'SUBLANE', sub: 'XCHANGI QUAY · 08', glow: '#00d2ff', font: F_SANS },
        { bg: '#181e28', border: '#ff5244', innerBorder: '#38e8ff', fg: '#fff4f0', subFg: '#ff8a7a', title: 'TIDE HOTEL', sub: '大酒店 · CAPSULE SUITES', glow: '#ff4838', font: F_SANS },
        { bg: '#12262c', border: '#4ef2c8', fg: '#ecfff9', subFg: '#7cf5d6', title: 'VIVARIUM', sub: 'SKYBRIDGE · LEVEL 07', glow: '#2ae8b8', font: F_SANS },
        { bg: '#1a1e26', border: '#f5b841', fg: '#fff8e6', subFg: '#ffd068', title: 'DRIP // 07', sub: 'CYBER COFFEE · 24H', glow: '#ffaa22', font: F_SANS },
      ],
    },
    'style-b': {
      A: [
        { bg: '#162921', border: '#e5b85c', innerBorder: '#e24c38', fg: '#fff2d2', subFg: '#ff8a5c', title: 'PIZZA · ESPRESSO', sub: 'OPEN LATE · SOHO NYC', glow: '#ff9638', font: F_SANS },
        { bg: '#1d2738', border: '#f0e4cc', fg: '#ffffff', subFg: '#e5c278', title: 'BOOKSHOP', sub: 'RARE EDITIONS · ART', font: F_SERIF },
        { bg: '#5a1e1e', border: '#f2d28a', fg: '#fff4dc', subFg: '#f0c878', title: 'JAZZ · LOUNGE', sub: 'LIVE NIGHTLY · COCKTAILS', glow: '#ff7a3c', font: F_SANS },
        { bg: '#24292e', border: '#d8b468', fg: '#f8f0dc', subFg: '#c9a65e', title: 'TAILOR · STUDIO', sub: 'BESPOKE · EST. 1974', font: F_SERIF },
      ],
      B: [
        { bg: '#8a1e20', border: '#f5e8cc', fg: '#ffffff', subFg: '#f2cf84', title: 'GALLERY · BAR', sub: 'SOHO · EST. 1978', font: F_SANS },
        { bg: '#f4ede0', border: '#242b34', fg: '#1e242c', subFg: '#8c2822', title: 'ROASTERY', sub: 'SMALL BATCH · COFFEE', font: F_SANS },
        { bg: '#1f3b32', border: '#ebd296', fg: '#fff6e2', subFg: '#e2c27a', title: 'BODEGA · DELI', sub: 'SANDWICHES · 24 HRS', font: F_SANS },
        { bg: '#26232a', border: '#f0c86e', fg: '#fff3d2', subFg: '#ff9058', title: 'VINYL · RECORDS', sub: 'BUY · SELL · TRADE', glow: '#ff9a42', font: F_SANS },
      ],
    },
    'style-d': {
      A: [
        { bg: '#162921', border: '#e5b85c', innerBorder: '#e24c38', fg: '#fff2d2', subFg: '#ff8a5c', title: 'DELI · BAGELS', sub: 'OPEN 24 HOURS · MIDTOWN', glow: '#ff9638', font: F_SANS },
        { bg: '#182436', border: '#d8b66c', fg: '#fff7e4', subFg: '#d8b66c', title: 'STEAKHOUSE', sub: 'PRIME CUTS · BAR', font: F_SERIF },
        { bg: '#781d22', border: '#f4d996', fg: '#ffffff', subFg: '#f4d080', title: 'THEATER · PUB', sub: 'DRAFT BEER · GRILL', glow: '#ff8a48', font: F_SANS },
        { bg: '#232830', border: '#e2c278', fg: '#fff6e0', subFg: '#c9a860', title: 'WATCHMAKER', sub: 'JEWELRY · 2ND FLOOR', font: F_SERIF },
      ],
      B: [
        { bg: '#8a1e20', border: '#f5e8cc', fg: '#ffffff', subFg: '#f2cf84', title: 'BOOKS · RECORDS', sub: 'MIDTOWN · 2ND FLOOR', font: F_SANS },
        { bg: '#f3ece0', border: '#1c2a3a', fg: '#182434', subFg: '#8c2420', title: 'COFFEE · BAKERY', sub: 'ESPRESSO · PASTRIES', font: F_SANS },
        { bg: '#1c3b2e', border: '#f0d28c', fg: '#fff7e6', subFg: '#e6c57a', title: 'PHARMACY', sub: 'PRESCRIPTIONS · 24H', font: F_SANS },
        { bg: '#242a34', border: '#e8c474', fg: '#fff2d4', subFg: '#ff9852', title: 'DINER · GRILL', sub: 'BREAKFAST ALL DAY', glow: '#ff9848', font: F_SANS },
      ],
    },
    'style-c': {
      A: [
        { bg: '#f6f2e8', border: '#1c2f4a', innerBorder: '#b82a24', fg: '#182942', subFg: '#b82a24', title: '居酒屋 · 焼鳥', sub: 'IZAKAYA · 2F', font: F_JP },
        { bg: '#1a2d4c', border: '#f2ead8', fg: '#ffffff', subFg: '#f0cf82', title: '中華そば · 麺', sub: 'RAMEN · GYOZA · 1F', font: F_JP },
        { bg: '#8a221d', border: '#f6e4bc', fg: '#fff5dc', subFg: '#f6d282', title: '江戸前 · 寿司', sub: 'SUSHI · SAKE BAR', font: F_JP },
        { bg: '#f4efe2', border: '#244a3c', fg: '#1c3e32', subFg: '#7c3422', title: '古書店 · 書籍', sub: 'BOOKS · GALLERY · 3F', font: F_JP },
      ],
      B: [
        { bg: '#141d30', border: '#19e6ff', fg: '#fff4d8', subFg: '#26ecff', title: '純喫茶 · 珈琲', sub: 'COFFEE · ROASTERY', glow: '#19e6ff', font: F_JP },
        { bg: '#28162e', border: '#ff42a8', fg: '#fff0f8', subFg: '#ff6ec2', title: 'レコード · BAR', sub: 'JAZZ · VINYL · 2F', glow: '#ff3ca0', font: F_JP },
        { bg: '#f5f0e6', border: '#2a2a2e', fg: '#202024', subFg: '#9e2e24', title: '和菓子 · 甘味', sub: 'MATCHA · SWEETS', font: F_JP },
        { bg: '#1d3632', border: '#e8cc86', fg: '#fff7e4', subFg: '#e6c87e', title: '美容室 · SALON', sub: 'HAIR STUDIO · AOYAMA', font: F_JP },
      ],
    },
    'style-e': {
      A: [
        { bg: '#f6ecd8', border: '#9e472b', fg: '#7a311a', subFg: '#2b676e', title: 'SUNSET CAFÉ', sub: 'BAKERY · PATIO', font: F_SERIF },
        { bg: '#235a62', border: '#f3d89c', fg: '#fff8ea', subFg: '#f0cf88', title: 'SURF & CO.', sub: 'BOARDS · APPAREL', font: F_SANS },
        { bg: '#9e4428', border: '#f8ebd0', fg: '#fff6e4', subFg: '#f4d48c', title: 'TAQUERIA', sub: 'FRESH · AGUA FRESCA', font: F_SANS },
        { bg: '#f5ede0', border: '#386246', fg: '#2b5038', subFg: '#9e472b', title: 'BOTANICA', sub: 'PLANTS · CERAMICS', font: F_SERIF },
      ],
      B: [
        { bg: '#235c63', border: '#f3d79e', fg: '#fff6e4', subFg: '#f0cf8c', title: 'PALM MARKET', sub: 'FRESH · ORGANIC', font: F_SANS },
        { bg: '#f7efe0', border: '#245862', fg: '#1e4a52', subFg: '#a84e2c', title: 'COASTAL BOOKS', sub: 'COFFEE · RECORDS', font: F_SERIF },
        { bg: '#4e6b48', border: '#f5e6c8', fg: '#fff8ec', subFg: '#f0d28c', title: 'WINE · BISTRO', sub: 'LOCAL · SEASONAL', font: F_SERIF },
        { bg: '#c47a2c', border: '#fff2d8', fg: '#fff9ec', subFg: '#244e54', title: 'GELATO · BAR', sub: 'SUNSET BLVD', font: F_SANS },
      ],
    },
    'style-f': {
      A: [
        { bg: '#164d52', border: '#f4c052', fg: '#fff4d6', subFg: '#f5c458', title: 'इराणी चहा · बेकरी', sub: 'IRANI CHAI · COLABA', font: '"Noto Sans Devanagari", "Kohinoor Devanagari", sans-serif' },
        { bg: '#7c2220', border: '#f5cf72', fg: '#fff6df', subFg: '#f5cc6e', title: 'मुंबई मसाले', sub: 'चहा · मसाला · SPICES', font: '"Noto Sans Devanagari", "Kohinoor Devanagari", sans-serif' },
        { bg: '#1d3c68', border: '#f2c866', fg: '#fff7e4', subFg: '#f0c45e', title: 'कला दालन', sub: 'काला घोडा · ART GALLERY', font: '"Noto Sans Devanagari", "Kohinoor Devanagari", sans-serif' },
        { bg: '#24523a', border: '#f4cc74', fg: '#fff6e0', subFg: '#f0c66c', title: 'आयुर्वेद औषधालय', sub: 'CHEMIST · PHARMACY', font: '"Noto Sans Devanagari", "Kohinoor Devanagari", sans-serif' },
      ],
      B: [
        { bg: '#8c2620', border: '#f6d178', fg: '#fff6df', subFg: '#f6ce72', title: 'वस्त्र व साडी भांडार', sub: 'SILKS · दक्षिण मुंबई', font: '"Noto Sans Devanagari", "Kohinoor Devanagari", sans-serif' },
        { bg: '#f6ecd4', border: '#184e52', innerBorder: '#c97b24', fg: '#144448', subFg: '#962c22', title: 'पुस्तक भांडार', sub: 'BOOKS · EST. 1945', font: '"Noto Sans Devanagari", "Kohinoor Devanagari", sans-serif' },
        { bg: '#263f66', border: '#f4c65c', fg: '#fff5dd', subFg: '#f4c458', title: 'शिंपी · टेलर्स', sub: 'BESPOKE SUITING', font: '"Noto Sans Devanagari", "Kohinoor Devanagari", sans-serif' },
        { bg: '#9e541c', border: '#fae2a6', fg: '#fff7e4', subFg: '#fae09e', title: 'रॉयल मिठाई घर', sub: 'SWEETS · MITHAI', font: '"Noto Sans Devanagari", "Kohinoor Devanagari", sans-serif' },
      ],
    },
  };

  const list = specsByStyle[style][variant];
  const cw = w * 0.5;
  const ch = h * 0.5;

  for (let i = 0; i < 4; i++) {
    const cfg = list[i % list.length];
    const ox = (i % 2) * cw;
    const oy = Math.floor(i / 2) * ch;
    ctx.save();
    ctx.translate(ox, oy);
    ctx.beginPath();
    ctx.rect(0, 0, cw, ch);
    ctx.clip();

    ctx.fillStyle = cfg.bg;
    ctx.fillRect(0, 0, cw, ch);
    ctx.strokeStyle = cfg.border;
    ctx.lineWidth = 10;
    ctx.strokeRect(10, 10, cw - 20, ch - 20);
    if (cfg.innerBorder) {
      ctx.strokeStyle = cfg.innerBorder;
      ctx.lineWidth = 4;
      ctx.strokeRect(24, 24, cw - 48, ch - 48);
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (cfg.glow) {
      ctx.shadowBlur = 14;
      ctx.shadowColor = cfg.glow;
    }
    ctx.fillStyle = cfg.fg;
    ctx.font = `900 ${Math.round(ch * 0.34)}px ${cfg.font}`;
    ctx.fillText(cfg.title, cw * 0.5, ch * 0.43, cw * 0.86);
    ctx.shadowBlur = 0;
    ctx.fillStyle = cfg.subFg;
    ctx.font = `700 ${Math.round(ch * 0.145)}px "Segoe UI", sans-serif`;
    ctx.fillText(cfg.sub, cw * 0.5, ch * 0.74, cw * 0.86);
    ctx.restore();
  }
}

/** Cyberpunk billboard poster atlas: 4 columns × 2 rows of 1:2 portrait posters (cell index = row * 4 + col). */
function drawCyberBillboardAtlas(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cw = w / 4;
  const ch = h / 2;
  const F = '"Arial Black", "Trebuchet MS", "Segoe UI", sans-serif';
  const CN = '"Noto Sans SC", "Microsoft YaHei", sans-serif';
  const cell = (i: number, draw: () => void) => {
    ctx.save();
    ctx.translate((i % 4) * cw, Math.floor(i / 4) * ch);
    ctx.beginPath();
    ctx.rect(0, 0, cw, ch);
    ctx.clip();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    draw();
    ctx.restore();
  };
  const yuzu = (x: number, y: number, r: number) => {
    ctx.fillStyle = '#ffd23a';
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff4b0';
    ctx.beginPath(); ctx.arc(x, y, r * 0.84, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#ffc21a';
    ctx.lineWidth = r * 0.07;
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * r * 0.82, y + Math.sin(a) * r * 0.82); ctx.stroke();
    }
  };

  // 0 — "ZAZ! YUZU · SOUR SUN" orange soda poster (reference: big sidewalk billboard)
  cell(0, () => {
    const g = ctx.createLinearGradient(0, 0, 0, ch);
    g.addColorStop(0, '#ffb21e'); g.addColorStop(0.55, '#ff7a12'); g.addColorStop(1, '#f2560c');
    ctx.fillStyle = g; ctx.fillRect(0, 0, cw, ch);
    ctx.fillStyle = 'rgba(255,240,170,0.35)';
    ctx.beginPath(); ctx.arc(cw * 0.5, ch * 0.4, cw * 0.46, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${cw * 0.42}px ${F}`;
    ctx.save(); ctx.translate(cw * 0.62, ch * 0.1); ctx.rotate(-0.12); ctx.fillText('Z!', 0, 0); ctx.restore();
    // Tilted can
    ctx.save(); ctx.translate(cw * 0.48, ch * 0.42); ctx.rotate(-0.32);
    ctx.fillStyle = '#e8eef4'; ctx.fillRect(-cw * 0.15, -ch * 0.17, cw * 0.3, ch * 0.34);
    ctx.fillStyle = '#ff4a1a'; ctx.fillRect(-cw * 0.15, -ch * 0.12, cw * 0.3, ch * 0.24);
    ctx.fillStyle = '#ffe14a'; ctx.font = `900 ${cw * 0.13}px ${F}`; ctx.fillText('ZAZ', 0, -ch * 0.03);
    ctx.fillStyle = '#ffffff'; ctx.font = `800 ${cw * 0.06}px ${F}`; ctx.fillText('YUZU', 0, ch * 0.05);
    ctx.restore();
    yuzu(cw * 0.18, ch * 0.58, cw * 0.14);
    yuzu(cw * 0.82, ch * 0.56, cw * 0.12);
    yuzu(cw * 0.7, ch * 0.66, cw * 0.08);
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${cw * 0.17}px ${F}`;
    ctx.fillText('SOUR SUN', cw * 0.5, ch * 0.79, cw * 0.92);
    ctx.fillStyle = '#fff3c8'; ctx.fillRect(0, ch * 0.88, cw, ch * 0.12);
    ctx.fillStyle = '#e14a0a'; ctx.font = `800 ${cw * 0.055}px ${F}`;
    ctx.fillText('YUZU  ·  SPARKLING  ·  ZERO', cw * 0.5, ch * 0.94, cw * 0.9);
  });

  // 1 — Upper angled "ZAZ ZAZ!" teaser
  cell(1, () => {
    const g = ctx.createLinearGradient(0, 0, cw, ch);
    g.addColorStop(0, '#ff9a1a'); g.addColorStop(1, '#ff5a10');
    ctx.fillStyle = g; ctx.fillRect(0, 0, cw, ch);
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    for (let s = -4; s < 10; s++) {
      ctx.save(); ctx.translate(s * cw * 0.25, 0); ctx.rotate(0.35); ctx.fillRect(0, -ch, cw * 0.06, ch * 3); ctx.restore();
    }
    ctx.save(); ctx.translate(cw * 0.5, ch * 0.5); ctx.rotate(-Math.PI / 2 + 0.08);
    ctx.fillStyle = '#ffffff'; ctx.font = `900 ${cw * 0.42}px ${F}`;
    ctx.fillText('ZAZ', -ch * 0.2, -cw * 0.18);
    ctx.fillStyle = '#fff2a0'; ctx.fillText('ZAZ!', ch * 0.12, cw * 0.2);
    ctx.restore();
    yuzu(cw * 0.78, ch * 0.86, cw * 0.14);
  });

  // 2 — "VULP" cyan fox
  cell(2, () => {
    ctx.fillStyle = '#071c26'; ctx.fillRect(0, 0, cw, ch);
    ctx.strokeStyle = '#1ee4ff'; ctx.lineWidth = 14; ctx.strokeRect(16, 16, cw - 32, ch - 32);
    const g = ctx.createRadialGradient(cw * 0.5, ch * 0.4, 10, cw * 0.5, ch * 0.4, cw * 0.5);
    g.addColorStop(0, '#2ad8ff'); g.addColorStop(1, '#0a5d7a');
    ctx.fillStyle = g;
    // Geometric fox head
    ctx.beginPath();
    ctx.moveTo(cw * 0.18, ch * 0.22); ctx.lineTo(cw * 0.38, ch * 0.34); ctx.lineTo(cw * 0.62, ch * 0.34);
    ctx.lineTo(cw * 0.82, ch * 0.22); ctx.lineTo(cw * 0.76, ch * 0.46); ctx.lineTo(cw * 0.5, ch * 0.62);
    ctx.lineTo(cw * 0.24, ch * 0.46); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#e8fdff';
    ctx.beginPath(); ctx.moveTo(cw * 0.32, ch * 0.44); ctx.lineTo(cw * 0.5, ch * 0.6); ctx.lineTo(cw * 0.68, ch * 0.44); ctx.lineTo(cw * 0.5, ch * 0.5); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#071c26';
    ctx.fillRect(cw * 0.36, ch * 0.4, cw * 0.08, ch * 0.02); ctx.fillRect(cw * 0.56, ch * 0.4, cw * 0.08, ch * 0.02);
    ctx.shadowColor = '#00e1ff'; ctx.shadowBlur = 24;
    ctx.fillStyle = '#e4fcff'; ctx.font = `900 ${cw * 0.26}px ${F}`;
    ctx.fillText('VULP', cw * 0.5, ch * 0.76, cw * 0.84);
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#4ef0ff'; ctx.font = `700 ${cw * 0.06}px ${F}`;
    ctx.fillText('SYNTH · BIO-TECH · 09', cw * 0.5, ch * 0.87, cw * 0.84);
  });

  // 3 — "NISHI" red
  cell(3, () => {
    ctx.fillStyle = '#c4161f'; ctx.fillRect(0, 0, cw, ch);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(cw * 0.5, ch * 0.3, cw * 0.28, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#c4161f'; ctx.font = `900 ${cw * 0.3}px ${CN}`;
    ctx.fillText('西', cw * 0.5, ch * 0.305);
    ctx.fillStyle = '#ffffff'; ctx.font = `900 ${cw * 0.22}px ${F}`;
    ctx.fillText('NISHI', cw * 0.5, ch * 0.62, cw * 0.86);
    ctx.fillStyle = '#ffd27a'; ctx.font = `700 ${cw * 0.07}px ${CN}`;
    ctx.fillText('半月茶室 · TEA & BAR', cw * 0.5, ch * 0.74, cw * 0.86);
    ctx.fillStyle = '#ffffff'; ctx.fillRect(cw * 0.12, ch * 0.84, cw * 0.76, 6);
  });

  // 4 — Vertical "ECHO" neon blade
  cell(4, () => {
    ctx.fillStyle = '#0b1219'; ctx.fillRect(0, 0, cw, ch);
    ctx.strokeStyle = '#ff3a6a'; ctx.lineWidth = 12; ctx.strokeRect(22, 22, cw - 44, ch - 44);
    ctx.shadowColor = '#22e6ff'; ctx.shadowBlur = 30;
    ctx.fillStyle = '#9ff6ff'; ctx.font = `900 ${cw * 0.5}px ${F}`;
    'ECHO'.split('').forEach((c, k) => ctx.fillText(c, cw * 0.5, ch * (0.15 + k * 0.215)));
    ctx.shadowBlur = 0;
  });

  // 5 — Vertical "TIDE · 酒店 HOTEL"
  cell(5, () => {
    ctx.fillStyle = '#1a2026'; ctx.fillRect(0, 0, cw, ch);
    ctx.fillStyle = '#e9e2cf'; ctx.fillRect(28, 28, cw - 56, ch - 56);
    ctx.fillStyle = '#1a2026'; ctx.font = `900 ${cw * 0.5}px ${CN}`;
    ctx.fillText('酒', cw * 0.5, ch * 0.24); ctx.fillText('店', cw * 0.5, ch * 0.52);
    ctx.font = `900 ${cw * 0.17}px ${F}`;
    ctx.fillText('HOTEL', cw * 0.5, ch * 0.74, cw * 0.8);
    ctx.fillStyle = '#ff4838'; ctx.font = `800 ${cw * 0.1}px ${F}`;
    ctx.fillText('TIDE', cw * 0.5, ch * 0.86);
  });

  // 6 — Digital "09" sector board
  cell(6, () => {
    ctx.fillStyle = '#05080c'; ctx.fillRect(0, 0, cw, ch);
    ctx.shadowColor = '#ffffff'; ctx.shadowBlur = 18;
    ctx.fillStyle = '#f4f8ff'; ctx.font = `900 ${cw * 0.62}px "Courier New", monospace`;
    ctx.fillText('09', cw * 0.5, ch * 0.34);
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#38e2ff'; ctx.font = `800 ${cw * 0.09}px ${F}`;
    ctx.fillText('XCHANGI', cw * 0.5, ch * 0.62); ctx.fillText('QUAY', cw * 0.5, ch * 0.72);
    ctx.fillStyle = '#f5b841'; ctx.font = `700 ${cw * 0.06}px ${F}`;
    ctx.fillText('DRIP // 07', cw * 0.5, ch * 0.86);
  });

  // 7 — "VIVARIUM" fascia label, drawn rotated 90° so a horizontally-mapped quad reads left→right
  cell(7, () => {
    ctx.fillStyle = '#0d1e22'; ctx.fillRect(0, 0, cw, ch);
    ctx.fillStyle = '#2ae8b8'; ctx.fillRect(cw * 0.27, 0, 8, ch); ctx.fillRect(cw * 0.73 - 8, 0, 8, ch);
    ctx.save(); ctx.translate(cw * 0.5, ch * 0.5); ctx.rotate(Math.PI / 2);
    ctx.shadowColor = '#2ae8b8'; ctx.shadowBlur = 22;
    ctx.fillStyle = '#e6fff8'; ctx.font = `800 ${cw * 0.3}px ${F}`;
    ctx.fillText('V I V A R I U M', 0, 0, ch * 0.9);
    ctx.restore();
  });
}

/** Dense brutalist megatower window grid (tiles 1:1; 4 floors × 8 bays, use uvScale≈14m). emissive=true draws the lit-room mask only. */
function drawCyberFacadeCanvas(ctx: CanvasRenderingContext2D, w: number, h: number, emissive = false): void {
  let seed = emissive ? 90210 : 90210;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  ctx.fillStyle = emissive ? '#000000' : '#3c434c';
  ctx.fillRect(0, 0, w, h);
  const floors = 4;
  const bays = 8;
  const fh = h / floors;
  const bw = w / bays;
  for (let f = 0; f < floors; f++) {
    // Spandrel band
    if (!emissive) {
      ctx.fillStyle = '#4a525c';
      ctx.fillRect(0, f * fh, w, fh * 0.26);
      ctx.fillStyle = '#2a3038';
      ctx.fillRect(0, f * fh + fh * 0.24, w, fh * 0.03);
    }
    for (let b = 0; b < bays; b++) {
      const x = b * bw + bw * 0.1;
      const y = f * fh + fh * 0.3;
      const ww = bw * 0.8;
      const wh = fh * 0.62;
      const r = rand();
      const lit = r < 0.22;
      if (emissive) {
        if (lit) {
          ctx.fillStyle = r < 0.08 ? '#bfe8ff' : '#ffd9a0';
          ctx.fillRect(x + 2, y + 2, ww - 4, wh - 4);
        }
        continue;
      }
      const tone = 22 + Math.floor(rand() * 22);
      ctx.fillStyle = lit ? '#d8b98a' : `rgb(${tone},${tone + 6},${tone + 14})`;
      ctx.fillRect(x, y, ww, wh);
      // Sky reflection gradient
      const g = ctx.createLinearGradient(x, y, x, y + wh);
      g.addColorStop(0, 'rgba(160,190,215,0.28)');
      g.addColorStop(1, 'rgba(160,190,215,0.0)');
      ctx.fillStyle = g;
      ctx.fillRect(x, y, ww, wh);
      // Mullion
      ctx.fillStyle = '#20252c';
      ctx.fillRect(x + ww * 0.5 - 1.5, y, 3, wh);
    }
  }
  if (!emissive) {
    // Vertical concrete ribs every 2 bays
    for (let b = 0; b <= bays; b += 2) {
      ctx.fillStyle = '#525a64';
      ctx.fillRect(b * bw - 4, 0, 8, h);
      ctx.fillStyle = '#2c323a';
      ctx.fillRect(b * bw + 4, 0, 3, h);
    }
  }
}

/** Authentic municipal street-name plaque / pole blade tailored to each country! */
function drawStreetNameSignCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  style: StyleKey
): void {
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (style === 'style-a') {
    // Iconic Paris cobalt-blue enameled street plaque with green outer trim & white inner border!
    ctx.fillStyle = '#184b2c';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#16377a';
    ctx.fillRect(10, 10, w - 20, h - 20);
    ctx.strokeStyle = '#f2f5fa';
    ctx.lineWidth = 7;
    ctx.strokeRect(20, 20, w - 40, h - 40);
    ctx.fillStyle = '#f5f8ff';
    ctx.font = '700 28px Georgia, serif';
    ctx.fillText('4e ARR.', w * 0.5, h * 0.27);
    ctx.font = '800 54px "Trebuchet MS", sans-serif';
    ctx.fillText('RUE DE RIVOLI', w * 0.5, h * 0.62, w * 0.82);
  } else if (style === 'style-b') {
    // Historic NYC SoHo brown DOT street-name blade!
    ctx.fillStyle = '#5a3a22';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#f5f5f5';
    ctx.lineWidth = 8;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 72px "Arial Narrow", "Trebuchet MS", sans-serif';
    ctx.fillText('MERCER ST', w * 0.5, h * 0.53, w * 0.86);
  } else if (style === 'style-d') {
    // Iconic NYC Midtown green DOT street-name blade!
    ctx.fillStyle = '#0d6b41';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#f5f5f5';
    ctx.lineWidth = 8;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 70px "Arial Narrow", "Trebuchet MS", sans-serif';
    ctx.fillText('W 42 ST · 5 AVE', w * 0.5, h * 0.53, w * 0.86);
  } else if (style === 'style-i') {
    // Cyberpunk dark gunmetal transit street blade with electric cyan border
    ctx.fillStyle = '#121a24';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#38e2ff';
    ctx.lineWidth = 8;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.fillStyle = '#38e2ff';
    ctx.font = '700 28px "Segoe UI", sans-serif';
    ctx.fillText('SECTOR 08 · NORTH QUAY', w * 0.5, h * 0.30);
    ctx.fillStyle = '#f2fbff';
    ctx.font = '900 54px "Arial Narrow", "Segoe UI", sans-serif';
    ctx.fillText('XCHANGI QUAY', w * 0.5, h * 0.66, w * 0.86);
  } else if (style === 'style-h') {
    // Classic Roman white marble / travertine engraved street plaque!
    ctx.fillStyle = '#f3ece0';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#3a342e';
    ctx.lineWidth = 9;
    ctx.strokeRect(12, 12, w - 24, h - 24);
    ctx.strokeStyle = '#7a6f64';
    ctx.lineWidth = 2;
    ctx.strokeRect(24, 24, w - 48, h - 48);
    ctx.fillStyle = '#2d2824';
    ctx.font = '700 26px Georgia, serif';
    ctx.fillText('RIONE XIII · TRASTEVERE', w * 0.5, h * 0.28);
    ctx.font = '800 54px Georgia, serif';
    ctx.fillText('VIA DEL CORSO', w * 0.5, h * 0.63, w * 0.84);
  } else if (style === 'style-c') {
    // Tokyo blue-and-white bilingual intersection street plate
    ctx.fillStyle = '#144c8c';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 7;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 58px "Noto Sans JP", sans-serif';
    ctx.fillText('表参道', w * 0.5, h * 0.40);
    ctx.font = '700 32px "Segoe UI", sans-serif';
    ctx.fillText('OMOTESANDO', w * 0.5, h * 0.74);
  } else if (style === 'style-e') {
    // California coastal green/white boulevard blade
    ctx.fillStyle = '#155c3c';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 8;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 66px "Trebuchet MS", sans-serif';
    ctx.fillText('SUNSET BLVD', w * 0.5, h * 0.53, w * 0.86);
  } else if (style === 'style-f') {
    // Mumbai BMC blue-and-white bilingual Devanagari + English street sign
    ctx.fillStyle = '#14437a';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 7;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 40px sans-serif';
    ctx.fillText('कोलाबा कॉजवे', w * 0.5, h * 0.36);
    ctx.font = '800 40px "Trebuchet MS", sans-serif';
    ctx.fillText('COLABA CAUSEWAY', w * 0.5, h * 0.70, w * 0.86);
  } else {
    // Hong Kong / Chinese iconic white-with-black-border bilingual street plaque!
    ctx.fillStyle = '#f8f8f6';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#181a1e';
    ctx.lineWidth = 10;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.fillStyle = '#16181c';
    ctx.font = '900 58px "Noto Sans SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('彌 敦 道', w * 0.5, h * 0.38);
    ctx.font = '800 38px "Trebuchet MS", sans-serif';
    ctx.fillText('NATHAN ROAD', w * 0.5, h * 0.74, w * 0.86);
  }

  ctx.restore();
}

// French enamel blade with a stepped gold border and double diamond finials.
// Keep short words upright. Longer Latin names run along the blade,
// with the descriptor on its own line so the two words stay legible.
function paintLegend(ctx:CanvasRenderingContext2D,parts:string[],family:string,outline:boolean){
  ctx.save();
  ctx.translate(128,488);
  const verticalScript=parts.every(p=>/^[一-龥ぁ-ヿー]+$/u.test(p));
  if(verticalScript&&parts.join('').length<=8)parts=[parts.join('')];
  const upright=verticalScript||
    (parts.length===1&&!parts[0].includes(' ')&&parts[0].length<=9);
  if(!upright)ctx.rotate(-Math.PI/2);
  parts.forEach((part,i)=>{
    const offset=parts.length===1?0:i?43:-35;
    const size=parts.length===1?157:i?61:82;
    const chars=Array.from(part);
    const step=740/chars.length;
    const font=(px:number)=>'bold '+px+'px '+family;
    ctx.font=font(upright?Math.min(step*.93,size):size);
    if(!upright)ctx.font=font(Math.min(size,size*735/Math.max(1,ctx.measureText(part).width)));
    const draw=(text:string,x:number,y:number,width:number)=>{
      if(outline)ctx.strokeText(text,x,y,width);
      else ctx.fillText(text,x,y,width);
    };
    if(upright)chars.forEach((ch,j)=>draw(ch,-offset,(j+.5)*step-370,size));
    else draw(part,0,offset,740);
  });
  ctx.restore();
}
function drawParisNeon(ctx:CanvasRenderingContext2D,parts:string[],pair:ReturnType<typeof neonPair>){
  ctx.save();
  ctx.fillStyle='#042728';ctx.fillRect(0,0,256,1024);
  ctx.lineJoin='round';ctx.textAlign='center';ctx.textBaseline='middle';
  for(const blur of [24,9,0]){
    ctx.shadowBlur=blur;ctx.shadowColor=(pair?.[1]??'#ffb644');
    ctx.strokeStyle=blur?(pair?.[1]??'#ffbc55'):'#fff5b8';ctx.lineWidth=blur?7:3;
    ctx.beginPath();
    for(const y of [67,957]){
      ctx.moveTo(86,y);ctx.lineTo(128,y-31);ctx.lineTo(170,y);ctx.lineTo(128,y+31);ctx.closePath();
    }
    ctx.stroke();
    for(const inset of [14,28]){
      ctx.beginPath();ctx.roundRect(inset,inset,256-2*inset,1024-2*inset,[54,54,54,54]);ctx.stroke();
    }
    ctx.shadowColor=(pair?.[0]??'#14ffcd');ctx.fillStyle=blur?(pair?.[0]??'#41efbe'):'#ebfff1';
    paintLegend(ctx,parts,'Georgia,serif',false);
  }
  ctx.restore();
}
function drawWesternNeon(ctx:CanvasRenderingContext2D,parts:string[],pair:ReturnType<typeof neonPair>){
  const {width:w,height:h}=ctx.canvas;
  ctx.save();
  ctx.scale(w/256,h/1024);
  ctx.fillStyle='#270d16';ctx.fillRect(0,0,256,1024);
  ctx.lineCap='round';ctx.lineJoin='round';
  ctx.textAlign='center';ctx.textBaseline='middle';
  for(const blur of [32,13,4,0]){
    ctx.shadowBlur=blur;
    ctx.shadowColor=(pair?.[0]??'#ff5121');
    ctx.strokeStyle=blur?(pair?.[0]??'#ff5121'):'#fff2b4';
    ctx.lineWidth=blur?9:3;
    ctx.beginPath();ctx.roundRect(15,15,226,994,32);ctx.stroke();
    ctx.fillStyle=blur?(pair?.[0]??'#ff652d'):'#fff3ce';
    paintLegend(ctx,parts,'Arial,sans-serif',false);
    ctx.strokeStyle=blur?(pair?.[1]??'#00edda'):'#c5fff9';
    ctx.shadowColor=(pair?.[1]??'#00edda');
    ctx.beginPath();ctx.moveTo(128,863);ctx.lineTo(128,970);
    ctx.moveTo(66,918);ctx.lineTo(128,980);ctx.lineTo(190,918);ctx.stroke();
    ctx.beginPath();ctx.moveTo(70,69);ctx.lineTo(186,69);
    ctx.moveTo(128,35);ctx.lineTo(128,103);
    ctx.moveTo(106,47);ctx.lineTo(150,91);ctx.moveTo(150,47);ctx.lineTo(106,91);ctx.stroke();
  }
  ctx.fillStyle='#fff4b4';ctx.shadowColor=(pair?.[0]??'#ff9700');ctx.shadowBlur=12;
  for(const x of [35,221])for(let y=50;y<1000;y+=42){
    ctx.beginPath();ctx.arc(x,y,5,0,Math.PI*2);ctx.fill();
  }
  ctx.restore();
}

// South Mumbai Deco / Colaba marquee blade with saffron-gold sunburst crown and vibrant teal/magenta glow.
function drawMumbaiNeon(ctx:CanvasRenderingContext2D,word:string,pair:ReturnType<typeof neonPair>){
  const {width:w,height:h}=ctx.canvas;
  ctx.save();
  ctx.scale(w/256,h/1024);
  ctx.fillStyle='#141f2a';ctx.fillRect(0,0,256,1024);
  ctx.lineJoin='round';ctx.lineCap='round';
  ctx.textAlign='center';ctx.textBaseline='middle';
  const [ink,trim]=pair??['#ffb319','#00f0d4'];
  const isDevanagari=/[\u0900-\u097F]/.test(word);
  for(const blur of [30,12,0]){
    ctx.shadowBlur=blur;
    ctx.shadowColor=trim;
    ctx.strokeStyle=blur?trim:'#e8fff9';
    ctx.lineWidth=blur?8:3;
    ctx.beginPath();ctx.roundRect(14,18,228,988,[96,96,36,36]);ctx.stroke();
    ctx.beginPath();ctx.roundRect(28,34,200,956,[82,82,26,26]);ctx.stroke();
    // Stepped Deco sunburst motif at top & bottom finials
    for(const cy of [86,944]){
      ctx.beginPath();ctx.arc(128,cy,26,0,Math.PI*2);ctx.stroke();
      for(let a=0;a<8;a++){
        const rad=a*Math.PI/4;
        ctx.beginPath();
        ctx.moveTo(128+Math.cos(rad)*32,cy+Math.sin(rad)*32);
        ctx.lineTo(128+Math.cos(rad)*46,cy+Math.sin(rad)*46);
        ctx.stroke();
      }
    }
    ctx.shadowColor=ink;ctx.fillStyle=blur?ink:'#fff7d6';
    if(isDevanagari){
      // Keep Devanagari ligatures & matras intact by rendering along the vertical marquee axis
      ctx.save();
      ctx.translate(128,512);
      ctx.rotate(-Math.PI/2);
      ctx.font='900 128px "Noto Sans Devanagari", "Kohinoor Devanagari", "Devanagari Sangam MN", sans-serif';
      ctx.fillText(word,0,0,720);
      ctx.restore();
    }else{
      const step=750/Math.max(1,word.length);
      ctx.font='900 '+Math.min(176,step*.98)+'px Georgia,serif';
      [...word].forEach((ch,i)=>ctx.fillText(ch,128,136+(i+.5)*step,158));
    }
  }
  ctx.restore();
}

function drawNeon(ctx:CanvasRenderingContext2D,s:BuildingSpec,style:StyleKey){
  const pair=neonPair(s),design=resolveNeon(style,s.neon),{parts}=neonText(s,style);
  if(design==='Western')return drawWesternNeon(ctx,parts,pair);
  if(design==='Paris')return drawParisNeon(ctx,parts,pair);
  if(design==='Mumbai')return drawMumbaiNeon(ctx,parts.join(' '),pair);
  const tokyo=design==='Tokyo',w=ctx.canvas.width,h=ctx.canvas.height;
  const [ink,trim]=pair??(tokyo?['#ff138e','#14edff']:['#ff2215','#ffbb22']);
  ctx.save();
  ctx.fillStyle=tokyo?'#100924':'#260603';ctx.fillRect(0,0,w,h);
  ctx.lineJoin='round';ctx.lineCap='round';
  for(const blur of [35,15,4,0]){
    ctx.shadowBlur=blur;ctx.shadowColor=trim;ctx.strokeStyle=blur?trim:'#fffbd3';
    ctx.lineWidth=blur?10:3;
    ctx.beginPath();ctx.roundRect(18,18,w-36,h-36,tokyo?55:8);ctx.stroke();
    if(!tokyo)ctx.strokeRect(35,36,w-70,h-72);
    ctx.shadowColor=ink;ctx.strokeStyle=blur?ink:'#fff4e7';
    ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.lineWidth=blur?9:2.5;
    paintLegend(ctx,parts,'"Noto Sans CJK JP",sans-serif',true);
    for(const y of [72,h-72]){
      ctx.beginPath();ctx.moveTo(84,y);ctx.lineTo(w-84,y);ctx.stroke();
    }
  }
  ctx.restore();
}
export class ShopfrontMaterials {
  public readonly texMgr: ACGTextureManager;
  public readonly barkMat: THREE.MeshStandardMaterial;
  public readonly foliageMat: THREE.MeshStandardMaterial;
  public readonly waterMat: THREE.MeshStandardMaterial;
  public readonly grassMat: THREE.MeshStandardMaterial;
  public readonly hillMat: THREE.MeshStandardMaterial;
  public readonly riverbedMat: THREE.MeshStandardMaterial;
  public readonly quayStoneMat: THREE.MeshStandardMaterial;

  private sets: Record<StyleKey, Record<ShopMatKey, THREE.Material>>;
  private envTargets: THREE.MeshStandardMaterial[] = [];
  private vitrineGlassMats: THREE.MeshStandardNodeMaterial[] = [];
  private upperGlassMats: THREE.MeshStandardNodeMaterial[] = [];
  private fasciaMats: THREE.MeshStandardMaterial[] = [];
  private bladeMats: THREE.MeshStandardMaterial[] = [];
  private warmGlowMats: THREE.MeshStandardMaterial[] = [];
  private lampGlobeMats: THREE.MeshStandardMaterial[] = [];
  private upperWarmMats: THREE.MeshStandardMaterial[] = [];
  private upperDimMats: THREE.MeshStandardMaterial[] = [];
  private interiorWallMats: THREE.MeshStandardMaterial[] = [];
  private interiorCeilMats: THREE.MeshStandardMaterial[] = [];
  private interiorFloorMats: THREE.MeshStandardMaterial[] = [];
  private streetMats: THREE.MeshStandardMaterial[] = [];

  private canvasTextures: THREE.CanvasTexture[] = [];
  private leafTextures: FoliageTextureMaps;
  private allMaterials: THREE.Material[] = [];

  constructor(onProgress?: (p: TextureLoadProgress) => void) {
    this.texMgr = new ACGTextureManager(onProgress);

    const paver = this.texMgr.loadSet('paver', { hasAO: true });
    const plaster = this.texMgr.loadSet('plaster');
    const brick = this.texMgr.loadSet('brick');
    const timber = this.texMgr.loadSet('timber', { hasAO: true });
    const walnut = this.texMgr.loadSet('walnut');
    const tiles = this.texMgr.loadSet('tiles');
    const fabric = this.texMgr.loadSet('fabric', { hasAO: true });
    const brass = this.texMgr.loadSet('brass', { hasMetalness: true });
    const metal = this.texMgr.loadSet('metal', { hasMetalness: true });
    const roof = this.texMgr.loadSet('roof');
    const asphalt = this.texMgr.loadSet('asphalt', { hasAO: true });
    const bark = this.texMgr.loadSet('bark', { hasAO: true });

    this.texMgr.finishQueuing();

    this.leafTextures = createBotanicalLeafSprigTextures(8);

    this.barkMat = this.track(
      new THREE.MeshStandardMaterial({
        map: bark.map,
        normalMap: bark.normalMap,
        normalScale: new THREE.Vector2(1.2, 1.2),
        roughnessMap: bark.roughnessMap,
        aoMap: bark.aoMap,
        aoMapIntensity: 0.85,
        color: '#b8a088',
        roughness: 0.9,
      })
    );

    this.foliageMat = this.track(
      new THREE.MeshStandardMaterial({
        map: this.leafTextures.map,
        normalMap: this.leafTextures.normalMap,
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: this.leafTextures.roughnessMap,
        vertexColors: true,
        alphaTest: 0.42,
        side: THREE.DoubleSide,
        roughness: 0.68,
        metalness: 0.02,
      })
    );

    // Procedural rippled river water normal map
    const waterNormalTex = createCanvasTexture(256, 256, (ctx, w, h) => {
      ctx.fillStyle = 'rgb(128,128,255)';
      ctx.fillRect(0, 0, w, h);
      const rng = seeded(88421);
      for (let i = 0; i < 420; i++) {
        const x = rng() * w;
        const y = rng() * h;
        const rx = 8 + rng() * 22;
        const ry = 2 + rng() * 5;
        const r = Math.round(114 + rng() * 28);
        const g = Math.round(112 + rng() * 32);
        ctx.fillStyle = `rgba(${r},${g},255,0.22)`;
        ctx.beginPath();
        ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    });
    waterNormalTex.colorSpace = THREE.NoColorSpace;
    waterNormalTex.wrapS = THREE.RepeatWrapping;
    waterNormalTex.wrapT = THREE.RepeatWrapping;
    waterNormalTex.repeat.set(3, 3);
    this.canvasTextures.push(waterNormalTex);

    this.waterMat = this.trackEnv(
      new THREE.MeshStandardMaterial({
        color: '#1c3f4d',
        normalMap: waterNormalTex,
        normalScale: new THREE.Vector2(0.38, 0.38),
        roughness: 0.10,
        metalness: 0.30,
        transparent: true,
        opacity: 0.92,
        envMapIntensity: 1.85,
      })
    );

    // Procedural mottled countryside meadow texture (earthy greens, dry grass & moss variation)
    const grassTex = createCanvasTexture(512, 512, (ctx, w, h) => {
      ctx.fillStyle = '#687d52';
      ctx.fillRect(0, 0, w, h);
      const rng = seeded(51937);
      const tones = ['#5a7046', '#72875a', '#7c8c5e', '#52663f', '#838b5c', '#607549'];
      for (let i = 0; i < 1600; i++) {
        const x = rng() * w;
        const y = rng() * h;
        const rad = 8 + rng() * 34;
        ctx.fillStyle = tones[Math.floor(rng() * tones.length)];
        ctx.globalAlpha = 0.16 + rng() * 0.18;
        ctx.beginPath();
        ctx.arc(x, y, rad, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    });
    grassTex.wrapS = THREE.RepeatWrapping;
    grassTex.wrapT = THREE.RepeatWrapping;
    this.canvasTextures.push(grassTex);

    this.grassMat = this.track(
      new THREE.MeshStandardMaterial({
        map: grassTex,
        normalMap: plaster.normalMap,
        normalScale: new THREE.Vector2(0.28, 0.28),
        color: '#c8d0be',
        roughness: 0.95,
        metalness: 0.0,
      })
    );

    // Seamless natural rolling-hills meadow/woodland texture (soft radial mottling, zero circles or stripes)
    const hillTex = createCanvasTexture(512, 512, (ctx, w, h) => {
      ctx.fillStyle = '#758b62';
      ctx.fillRect(0, 0, w, h);
      let s = 7731;
      const rnd = () => {
        s = (s * 16807) % 2147483647;
        return (s - 1) / 2147483646;
      };
      for (let i = 0; i < 240; i++) {
        const cx = rnd() * w;
        const cy = rnd() * h;
        const r = 28 + rnd() * 72;
        const tone = rnd();
        const col =
          tone < 0.4
            ? 'rgba(54, 72, 46, 0.085)'
            : tone < 0.78
              ? 'rgba(132, 150, 98, 0.075)'
              : 'rgba(104, 122, 108, 0.065)';
        // Draw wrapped copies so texture tiles seamlessly with zero seams
        for (const ox of [-w, 0, w]) {
          for (const oy of [-h, 0, h]) {
            const px = cx + ox;
            const py = cy + oy;
            if (px + r < 0 || px - r > w || py + r < 0 || py - r > h) continue;
            const rg = ctx.createRadialGradient(px, py, 0, px, py, r);
            rg.addColorStop(0, col);
            rg.addColorStop(1, 'rgba(117, 139, 98, 0)');
            ctx.fillStyle = rg;
            ctx.beginPath();
            ctx.arc(px, py, r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    });
    hillTex.wrapS = THREE.RepeatWrapping;
    hillTex.wrapT = THREE.RepeatWrapping;
    this.canvasTextures.push(hillTex);

    this.hillMat = this.track(
      new THREE.MeshStandardMaterial({
        map: hillTex,
        color: '#b6c4ab',
        roughness: 0.98,
        metalness: 0.0,
      })
    );

    this.riverbedMat = this.track(
      new THREE.MeshStandardMaterial({
        map: asphalt.map,
        color: '#26383b',
        roughness: 0.95,
        metalness: 0.0,
      })
    );

    this.quayStoneMat = this.track(
      new THREE.MeshStandardMaterial({
        map: paver.map,
        normalMap: paver.normalMap,
        normalScale: new THREE.Vector2(1.05, 1.05),
        roughnessMap: paver.roughnessMap,
        aoMap: paver.aoMap,
        aoMapIntensity: 0.8,
        color: '#b4ab9c',
        roughness: 0.88,
        metalness: 0.02,
      })
    );

    // Shared calibrated materials across styles
    const brassMat = this.trackEnv(
      new THREE.MeshStandardMaterial({
        map: brass.map,
        normalMap: brass.normalMap,
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: brass.roughnessMap,
        metalnessMap: brass.metalnessMap,
        color: '#ebd7a8',
        metalness: 0.88,
        roughness: 0.26,
        envMapIntensity: 1.15,
      })
    );

    const ironMat = this.trackEnv(
      new THREE.MeshStandardMaterial({
        normalMap: metal.normalMap,
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: metal.roughnessMap,
        color: '#464e5a',
        metalness: 0.72,
        roughness: 0.36,
        envMapIntensity: 1.15,
      })
    );

    const steelMat = this.trackEnv(
      new THREE.MeshStandardMaterial({
        map: metal.map,
        normalMap: metal.normalMap,
        normalScale: new THREE.Vector2(0.75, 0.75),
        roughnessMap: metal.roughnessMap,
        metalnessMap: metal.metalnessMap,
        color: '#dce0e6',
        metalness: 0.86,
        roughness: 0.24,
        envMapIntensity: 1.1,
      })
    );

    const roofMat = this.track(
      new THREE.MeshStandardMaterial({
        map: roof.map,
        normalMap: roof.normalMap,
        normalScale: new THREE.Vector2(1.0, 1.0),
        roughnessMap: roof.roughnessMap,
        color: '#8c929c',
        roughness: 0.86,
        metalness: 0.12,
      })
    );

    const sidewalkMat = this.track(
      new THREE.MeshStandardMaterial({
        map: paver.map,
        normalMap: paver.normalMap,
        normalScale: new THREE.Vector2(1.15, 1.15),
        roughnessMap: paver.roughnessMap,
        aoMap: paver.aoMap,
        aoMapIntensity: 0.75,
        color: '#dcd7ce',
        roughness: 0.86,
      })
    );

    const curbMat = this.track(
      new THREE.MeshStandardMaterial({
        map: plaster.map,
        normalMap: plaster.normalMap,
        normalScale: new THREE.Vector2(1.0, 1.0),
        roughnessMap: plaster.roughnessMap,
        color: '#c9c4bb',
        roughness: 0.82,
      })
    );

    // Rich multi-scale weathered urban asphalt with broad tonal mottling, tarmac patches, coarse stone aggregate, tire wear & tar-sealed cracks
    const asphaltRoadTex = createCanvasTexture(512, 512, (ctx, w, h) => {
      ctx.fillStyle = '#484c54';
      ctx.fillRect(0, 0, w, h);
      let s = 42019;
      const rnd = () => {
        s = (s * 16807) % 2147483647;
        return (s - 1) / 2147483646;
      };
      // Broad weathered tarmac tonal blotches so mipmaps stay richly textured at street level
      for (let i = 0; i < 140; i++) {
        const cx = rnd() * w;
        const cy = rnd() * h;
        const rx = 20 + rnd() * 52;
        const ry = 18 + rnd() * 48;
        const tone = rnd() > 0.5 ? 92 + Math.floor(rnd() * 24) : 44 + Math.floor(rnd() * 20);
        ctx.fillStyle = `rgba(${tone},${tone + 2},${tone + 5},0.16)`;
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, rnd() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
      // Subtle darker utility trench repair patch
      ctx.fillStyle = 'rgba(34,37,43,0.28)';
      ctx.fillRect(w * 0.14, h * 0.36, w * 0.28, h * 0.22);
      ctx.strokeStyle = 'rgba(20,22,26,0.45)';
      ctx.lineWidth = 2.0;
      ctx.strokeRect(w * 0.14, h * 0.36, w * 0.28, h * 0.22);

      // Longitudinal darker tire-wear tracks
      for (const bandY of [h * 0.24, h * 0.74]) {
        const g = ctx.createLinearGradient(0, bandY - 58, 0, bandY + 58);
        g.addColorStop(0, 'rgba(22,25,30,0)');
        g.addColorStop(0.5, 'rgba(22,25,30,0.34)');
        g.addColorStop(1, 'rgba(22,25,30,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, bandY - 58, w, 116);
      }
      // Medium coarse crushed-stone chips (survive grazing-angle mipmapping!)
      for (let i = 0; i < 2800; i++) {
        const x = rnd() * w;
        const y = rnd() * h;
        const sz = 2.2 + rnd() * 3.2;
        const tone = rnd() > 0.48 ? 112 + Math.floor(rnd() * 44) : 34 + Math.floor(rnd() * 24);
        ctx.fillStyle = `rgba(${tone},${tone + 2},${tone + 4},0.32)`;
        ctx.fillRect(x, y, sz, sz * (0.7 + rnd() * 0.6));
      }
      // Fine mineral aggregate grit
      for (let i = 0; i < 11000; i++) {
        const x = rnd() * w;
        const y = rnd() * h;
        const tone = rnd() > 0.5 ? 128 + Math.floor(rnd() * 46) : 28 + Math.floor(rnd() * 24);
        ctx.fillStyle = `rgba(${tone},${tone + 2},${tone + 5},0.38)`;
        ctx.fillRect(x, y, 1.6, 1.6);
      }
      // Crisp dark tar-sealed micro-cracks
      for (let c = 0; c < 7; c++) {
        let cx = rnd() * w;
        let cy = rnd() * h;
        ctx.strokeStyle = 'rgba(18,20,24,0.58)';
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        for (let st = 0; st < 14; st++) {
          cx += (rnd() - 0.35) * 28;
          cy += (rnd() - 0.5) * 24;
          ctx.lineTo(cx, cy);
        }
        ctx.stroke();
      }
    });
    asphaltRoadTex.wrapS = THREE.RepeatWrapping;
    asphaltRoadTex.wrapT = THREE.RepeatWrapping;
    this.canvasTextures.push(asphaltRoadTex);

    // Procedural interior room depth texture for lit apartment windows (ceiling lamp gradient, sheer curtains, Venetian blinds, silhouette)
    const warmInteriorTex = createCanvasTexture(256, 256, (ctx, w, h) => {
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0.0, '#ffefd0');
      grad.addColorStop(0.28, '#f5c27a');
      grad.addColorStop(0.68, '#b5723c');
      grad.addColorStop(1.0, '#3e2518');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Soft warm ceiling pendant light radial pool
      const lamp = ctx.createRadialGradient(w * 0.5, h * 0.22, 6, w * 0.5, h * 0.22, w * 0.52);
      lamp.addColorStop(0.0, 'rgba(255,250,230,0.75)');
      lamp.addColorStop(0.55, 'rgba(255,205,130,0.20)');
      lamp.addColorStop(1.0, 'rgba(0,0,0,0)');
      ctx.fillStyle = lamp;
      ctx.fillRect(0, 0, w, h);

      // Subtle interior room wall perspective & furniture silhouette at bottom
      ctx.fillStyle = 'rgba(42,24,14,0.34)';
      ctx.fillRect(0, h * 0.78, w, h * 0.22);
      ctx.fillStyle = 'rgba(32,18,10,0.42)';
      ctx.fillRect(w * 0.14, h * 0.64, w * 0.24, h * 0.18);
      ctx.fillRect(w * 0.64, h * 0.70, w * 0.22, h * 0.14);

      // Sheer vertical curtain drapes along left & right edges
      const leftCurtain = ctx.createLinearGradient(0, 0, w * 0.24, 0);
      leftCurtain.addColorStop(0.0, 'rgba(55,34,20,0.62)');
      leftCurtain.addColorStop(0.6, 'rgba(75,48,28,0.25)');
      leftCurtain.addColorStop(1.0, 'rgba(0,0,0,0)');
      ctx.fillStyle = leftCurtain;
      ctx.fillRect(0, 0, w * 0.24, h);

      const rightCurtain = ctx.createLinearGradient(w, 0, w * 0.76, 0);
      rightCurtain.addColorStop(0.0, 'rgba(55,34,20,0.62)');
      rightCurtain.addColorStop(0.6, 'rgba(75,48,28,0.25)');
      rightCurtain.addColorStop(1.0, 'rgba(0,0,0,0)');
      ctx.fillStyle = rightCurtain;
      ctx.fillRect(w * 0.76, 0, w * 0.24, h);

      // Subtle Venetian blind slats in upper third
      ctx.fillStyle = 'rgba(45,28,16,0.22)';
      for (let by = 8; by < h * 0.34; by += 12) {
        ctx.fillRect(0, by, w, 4);
      }
    });
    warmInteriorTex.wrapS = THREE.RepeatWrapping;
    warmInteriorTex.wrapT = THREE.RepeatWrapping;
    this.canvasTextures.push(warmInteriorTex);

    // Procedural dark reflective interior texture for unlit windows (deep slate gradient, curtains, subtle diagonal sky reflection)
    const dimInteriorTex = createCanvasTexture(256, 256, (ctx, w, h) => {
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0.0, '#1e2c42');
      grad.addColorStop(0.45, '#172233');
      grad.addColorStop(1.0, '#0e141f');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Soft diagonal sky reflection band
      const refl = ctx.createLinearGradient(0, 0, w, h * 0.75);
      refl.addColorStop(0.0, 'rgba(160,195,235,0.20)');
      refl.addColorStop(0.42, 'rgba(130,165,210,0.06)');
      refl.addColorStop(0.55, 'rgba(0,0,0,0)');
      ctx.fillStyle = refl;
      ctx.fillRect(0, 0, w, h);

      // Subtle vertical curtain folds & upper blind shadow
      ctx.fillStyle = 'rgba(10,14,22,0.48)';
      ctx.fillRect(0, 0, w * 0.16, h);
      ctx.fillRect(w * 0.84, 0, w * 0.16, h);
      ctx.fillStyle = 'rgba(15,22,34,0.35)';
      for (let by = 8; by < h * 0.42; by += 12) {
        ctx.fillRect(0, by, w, 4);
      }
    });
    dimInteriorTex.wrapS = THREE.RepeatWrapping;
    dimInteriorTex.wrapT = THREE.RepeatWrapping;
    this.canvasTextures.push(dimInteriorTex);

    // Subtle weathered architectural plaster/stucco with vertical rainwater runoff streaks & patch patina
    const weatheredPlasterTex = createCanvasTexture(512, 512, (ctx, w, h) => {
      ctx.fillStyle = '#eceae4';
      ctx.fillRect(0, 0, w, h);
      let s = 91843;
      const rnd = () => {
        s = (s * 16807) % 2147483647;
        return (s - 1) / 2147483646;
      };
      // Soft plaster blotches & tonal patina
      for (let i = 0; i < 65; i++) {
        const x = rnd() * w;
        const y = rnd() * h;
        const r = 24 + rnd() * 68;
        const dark = rnd() > 0.42;
        const g = ctx.createRadialGradient(x, y, 2, x, y, r);
        g.addColorStop(0, dark ? 'rgba(92,86,78,0.08)' : 'rgba(255,253,248,0.09)');
        g.addColorStop(1, 'rgba(120,115,108,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
      }
      // Subtle vertical rainwater runoff streaks (most intense near top of each course)
      for (let i = 0; i < 42; i++) {
        const x = rnd() * w;
        const y0 = rnd() * h * 0.45;
        const len = 70 + rnd() * 210;
        const sw = 2 + rnd() * 6;
        const g = ctx.createLinearGradient(0, y0, 0, y0 + len);
        g.addColorStop(0, 'rgba(72,68,62,0.13)');
        g.addColorStop(0.6, 'rgba(72,68,62,0.05)');
        g.addColorStop(1, 'rgba(72,68,62,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x, y0, sw, len);
      }
      // Faint horizontal masonry/formwork seam lines
      ctx.fillStyle = 'rgba(85,80,74,0.07)';
      for (let sy = 64; sy < h; sy += 128) {
        ctx.fillRect(0, sy, w, 2);
      }
      // Fine mineral speckle
      for (let i = 0; i < 3600; i++) {
        const x = rnd() * w;
        const y = rnd() * h;
        const v = rnd() > 0.5 ? 245 : 155;
        ctx.fillStyle = `rgba(${v},${v - 2},${v - 5},0.16)`;
        ctx.fillRect(x, y, 1.5, 1.5);
      }
    });
    weatheredPlasterTex.wrapS = THREE.RepeatWrapping;
    weatheredPlasterTex.wrapT = THREE.RepeatWrapping;
    this.canvasTextures.push(weatheredPlasterTex);

    // Rich aged Roman limewash plaster (mottled sun-baked pigment patches + pale lime undercoat bleed-through!)
    const romanLimewashTex = createCanvasTexture(512, 512, (ctx, w, h) => {
      ctx.fillStyle = '#e5ded2';
      ctx.fillRect(0, 0, w, h);
      let s = 314159;
      const rnd = () => {
        s = (s * 16807) % 2147483647;
        return (s - 1) / 2147483646;
      };
      // Broad organic limewash clouds (warm ochre/sienna & chalky aged patches)
      for (let i = 0; i < 110; i++) {
        const x = rnd() * w;
        const y = rnd() * h;
        const r = 28 + rnd() * 88;
        const kind = rnd();
        const g = ctx.createRadialGradient(x, y, 4, x, y, r);
        if (kind < 0.42) {
          g.addColorStop(0, 'rgba(255,248,236,0.22)');
        } else if (kind < 0.78) {
          g.addColorStop(0, 'rgba(130,88,58,0.14)');
        } else {
          g.addColorStop(0, 'rgba(92,74,60,0.11)');
        }
        g.addColorStop(1, 'rgba(180,160,140,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
      }
      // Vertical rain patina streaks under sills & cornices
      for (let i = 0; i < 48; i++) {
        const x = rnd() * w;
        const y0 = rnd() * h * 0.4;
        const len = 80 + rnd() * 230;
        const sw = 3 + rnd() * 7;
        const g = ctx.createLinearGradient(0, y0, 0, y0 + len);
        g.addColorStop(0, 'rgba(78,56,42,0.16)');
        g.addColorStop(0.6, 'rgba(78,56,42,0.06)');
        g.addColorStop(1, 'rgba(78,56,42,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x, y0, sw, len);
      }
      for (let i = 0; i < 4200; i++) {
        const x = rnd() * w;
        const y = rnd() * h;
        const v = rnd() > 0.5 ? 250 : 145;
        ctx.fillStyle = `rgba(${v},${v - 6},${v - 14},0.16)`;
        ctx.fillRect(x, y, 1.6, 1.6);
      }
    });
    romanLimewashTex.wrapS = THREE.RepeatWrapping;
    romanLimewashTex.wrapT = THREE.RepeatWrapping;
    this.canvasTextures.push(romanLimewashTex);

    // Classic Roman Sampietrini dark basalt cobblestone street paving for Trastevere
    const sampietriniTex = createCanvasTexture(512, 512, (ctx, w, h) => {
      ctx.fillStyle = '#5c5852';
      ctx.fillRect(0, 0, w, h);
      let s = 77317;
      const rnd = () => {
        s = (s * 16807) % 2147483647;
        return (s - 1) / 2147483646;
      };
      const rows = 24;
      const cols = 24;
      const cw = w / cols;
      const ch = h / rows;
      for (let r = 0; r < rows; r++) {
        const shift = (r % 2) * (cw * 0.5);
        for (let c = -1; c <= cols; c++) {
          const x = c * cw + shift;
          const y = r * ch;
          const lum = 68 + Math.floor(rnd() * 34);
          const warm = Math.floor(rnd() * 10);
          ctx.fillStyle = `rgb(${lum + warm},${lum + Math.floor(warm * 0.6)},${lum})`;
          ctx.fillRect(x + 1.8, y + 1.8, cw - 3.4, ch - 3.4);
          // Subtle polished basalt top highlight
          ctx.fillStyle = 'rgba(220,218,212,0.14)';
          ctx.fillRect(x + 2.5, y + 2.5, cw - 5.5, 2.5);
        }
      }
    });
    sampietriniTex.wrapS = THREE.RepeatWrapping;
    sampietriniTex.wrapT = THREE.RepeatWrapping;
    this.canvasTextures.push(sampietriniTex);

    const romanStreetMat = this.track(
      new THREE.MeshStandardMaterial({
        map: sampietriniTex,
        normalMap: asphalt.normalMap,
        normalScale: new THREE.Vector2(1.4, 1.4),
        roughnessMap: asphalt.roughnessMap,
        aoMap: asphalt.aoMap,
        aoMapIntensity: 0.72,
        color: '#b8b3aa',
        roughness: 0.76,
      })
    );

    // Classic Parisian granite pavés (warmer pale grey-beige setts) & NYC SoHo historic Belgian-block cobblestones
    const parisPaveStreetMat = this.track(
      new THREE.MeshStandardMaterial({
        map: sampietriniTex,
        normalMap: asphalt.normalMap,
        normalScale: new THREE.Vector2(1.3, 1.3),
        roughnessMap: asphalt.roughnessMap,
        aoMap: asphalt.aoMap,
        aoMapIntensity: 0.68,
        color: '#cbc6bc',
        roughness: 0.78,
      })
    );
    const sohoBelgianStreetMat = this.track(
      new THREE.MeshStandardMaterial({
        map: sampietriniTex,
        normalMap: asphalt.normalMap,
        normalScale: new THREE.Vector2(1.45, 1.45),
        roughnessMap: asphalt.roughnessMap,
        aoMap: asphalt.aoMap,
        aoMapIntensity: 0.76,
        color: '#9aa0a8',
        roughness: 0.74,
      })
    );

    const streetMat = this.track(
      new THREE.MeshStandardMaterial({
        map: asphaltRoadTex,
        normalMap: asphalt.normalMap,
        normalScale: new THREE.Vector2(1.3, 1.3),
        roughnessMap: asphalt.roughnessMap,
        aoMap: asphalt.aoMap,
        aoMapIntensity: 0.72,
        color: '#b8bcc2',
        roughness: 0.88,
      })
    );

    const caliCoastalStreetMat = this.track(
      new THREE.MeshStandardMaterial({
        map: asphaltRoadTex,
        normalMap: asphalt.normalMap,
        normalScale: new THREE.Vector2(1.15, 1.15),
        roughnessMap: asphalt.roughnessMap,
        aoMap: asphalt.aoMap,
        aoMapIntensity: 0.62,
        color: '#d4cfc6',
        roughness: 0.9,
      })
    );

    for (const sm of [romanStreetMat, parisPaveStreetMat, sohoBelgianStreetMat, streetMat, caliCoastalStreetMat]) {
      this.streetMats.push(sm);
      this.envTargets.push(sm);
    }

    const crosswalkMat = this.track(
      new THREE.MeshStandardMaterial({
        map: plaster.map,
        normalMap: asphalt.normalMap,
        normalScale: new THREE.Vector2(0.55, 0.55),
        roughnessMap: plaster.roughnessMap,
        color: '#f2f3f5',
        roughness: 0.84,
      })
    );

    const counterTopMat = this.trackEnv(
      new THREE.MeshStandardMaterial({
        map: plaster.map,
        normalMap: plaster.normalMap,
        normalScale: new THREE.Vector2(0.45, 0.45),
        roughnessMap: plaster.roughnessMap,
        color: '#f5f2eb',
        roughness: 0.24,
        metalness: 0.04,
        envMapIntensity: 0.75,
      })
    );

    const counterWoodMat = this.trackEnv(
      new THREE.MeshStandardMaterial({
        map: walnut.map,
        normalMap: walnut.normalMap,
        normalScale: new THREE.Vector2(1.15, 1.15),
        roughnessMap: walnut.roughnessMap,
        color: '#cfa988',
        roughness: 0.52,
        metalness: 0.05,
        envMapIntensity: 0.55,
      })
    );

    const rattanMat = this.track(
      new THREE.MeshStandardMaterial({
        map: fabric.map,
        normalMap: fabric.normalMap,
        normalScale: new THREE.Vector2(1.3, 1.3),
        roughnessMap: fabric.roughnessMap,
        aoMap: fabric.aoMap,
        aoMapIntensity: 0.85,
        color: '#dec394',
        roughness: 0.84,
      })
    );

    const soilMat = this.track(
      new THREE.MeshStandardMaterial({
        map: bark.map,
        normalMap: bark.normalMap,
        normalScale: new THREE.Vector2(1.1, 1.1),
        roughnessMap: bark.roughnessMap,
        color: '#5a4a3c',
        roughness: 0.96,
      })
    );

    const pastryGoldMat = this.track(
      new THREE.MeshStandardMaterial({
        map: plaster.map,
        normalMap: plaster.normalMap,
        normalScale: new THREE.Vector2(0.8, 0.8),
        color: '#dca052',
        roughness: 0.62,
      })
    );

    const porcelainMat = this.trackEnv(
      new THREE.MeshStandardMaterial({
        color: '#f6f4ef',
        roughness: 0.16,
        metalness: 0.04,
        envMapIntensity: 0.9,
      })
    );

    const bottleAmberMat = this.trackEnv(
      new THREE.MeshStandardMaterial({
        color: '#c97828',
        emissive: '#944a10',
        emissiveIntensity: 0.2,
        roughness: 0.15,
        metalness: 0.1,
        envMapIntensity: 0.95,
      })
    );

    const bottleGreenMat = this.trackEnv(
      new THREE.MeshStandardMaterial({
        color: '#346e4b',
        emissive: '#163d24',
        emissiveIntensity: 0.15,
        roughness: 0.16,
        metalness: 0.1,
        envMapIntensity: 0.95,
      })
    );

    // High-res procedural architectural Parisian cut ashlar limestone & standing-seam zinc PBR maps
    const parisLimestone = createParisianLimestoneTextures();
    const zincMaps = createStandingSeamZincTextures();
    const norenTex = createCanvasTexture(256, 320, (ctx, w, h) => drawNorenCanvas(ctx, w, h));
    const jpMenuTex=createCanvasTexture(256,512,(ctx,w,h)=>{ctx.fillStyle='#eee4cf';ctx.fillRect(0,0,w,h);});
    this.canvasTextures.push(jpMenuTex);
    const jpMenuMat=this.track(new THREE.MeshStandardMaterial({map:jpMenuTex,roughness:.85}));
    this.canvasTextures.push(
      parisLimestone.map,
      parisLimestone.normalMap,
      parisLimestone.roughnessMap,
      zincMaps.map,
      zincMaps.normalMap,
      zincMaps.roughnessMap,
      norenTex
    );

    const mansardZincMat = this.trackEnv(
      new THREE.MeshStandardMaterial({
        map: zincMaps.map,
        normalMap: zincMaps.normalMap,
        normalScale: new THREE.Vector2(1.35, 1.35),
        roughnessMap: zincMaps.roughnessMap,
        color: '#d4dce4',
        metalness: 0.56,
        roughness: 0.44,
        envMapIntensity: 0.95,
      })
    );

    const curtainMat = this.track(
      new THREE.MeshStandardMaterial({
        map: fabric.map,
        normalMap: fabric.normalMap,
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: fabric.roughnessMap,
        color: '#ebe3d3',
        emissive: new THREE.Color('#ffda9e'),
        emissiveIntensity: 0.05,
        roughness: 0.9,
      })
    );

    const norenMat = this.track(
      new THREE.MeshStandardMaterial({
        map: norenTex,
        normalMap: fabric.normalMap,
        normalScale: new THREE.Vector2(0.9, 0.9),
        roughnessMap: fabric.roughnessMap,
        roughness: 0.86,
        side: THREE.DoubleSide,
      })
    );

    const flowerRedMat = this.track(
      new THREE.MeshStandardMaterial({
        color: '#b8322c',
        roughness: 0.78,
        metalness: 0.0,
      })
    );

    const retailPalette={
      mint:this.track(new THREE.MeshStandardMaterial({color:'#009c78',roughness:.44})),
      denim:this.track(new THREE.MeshStandardMaterial({color:'#264677',roughness:.91})),
      rose:this.track(new THREE.MeshStandardMaterial({color:'#db8f94',roughness:.82})),
      coolLight:this.track(new THREE.MeshBasicMaterial({color:'#e5f9ff',toneMapped:false})),
    };
    const neonTex=createCanvasTexture(256,1024,()=>{});
    this.canvasTextures.push(neonTex);
    const neonPanel=this.track(new THREE.MeshBasicMaterial({map:neonTex,toneMapped:false}));
    // Cyberpunk poster atlas (4 cols × 2 rows of 1:2 portrait posters) — sampled with explicit UVs via addQuadUV
    const cyberBoardTex = createCanvasTexture(2048, 2048, (ctx, w, h) => drawCyberBillboardAtlas(ctx, w, h));
    this.canvasTextures.push(cyberBoardTex);
    const cyberBoard = this.track(
      new THREE.MeshStandardMaterial({
        map: cyberBoardTex,
        emissiveMap: cyberBoardTex,
        emissive: new THREE.Color('#ffffff'),
        emissiveIntensity: 0.9,
        roughness: 0.35,
        metalness: 0.0,
        side: THREE.DoubleSide,
      })
    );
    // Dense brutalist megatower curtain: tiling 8m × 8m (2 floors × 6 bays) dark window grid with ribs & lit rooms
    const cyberFacadeTex = createCanvasTexture(512, 512, (ctx, w, h) => drawCyberFacadeCanvas(ctx, w, h));
    cyberFacadeTex.wrapS = THREE.RepeatWrapping;
    cyberFacadeTex.wrapT = THREE.RepeatWrapping;
    this.canvasTextures.push(cyberFacadeTex);
    const cyberFacadeEmTex = createCanvasTexture(512, 512, (ctx, w, h) => drawCyberFacadeCanvas(ctx, w, h, true));
    cyberFacadeEmTex.wrapS = THREE.RepeatWrapping;
    cyberFacadeEmTex.wrapT = THREE.RepeatWrapping;
    this.canvasTextures.push(cyberFacadeEmTex);
    const cyberFacade = this.trackEnv(
      new THREE.MeshStandardMaterial({
        map: cyberFacadeTex,
        emissiveMap: cyberFacadeEmTex,
        emissive: new THREE.Color('#ffd9a0'),
        emissiveIntensity: 0.55,
        roughness: 0.62,
        metalness: 0.35,
        envMapIntensity: 0.7,
      })
    );
    const buildStyleSet = (style: StyleKey): Record<ShopMatKey, THREE.Material> => {
      const hotelTex=createCanvasTexture(1024,128,(ctx,w,h)=>{
        ctx.fillStyle='#202525';ctx.fillRect(0,0,w,h);
        ctx.fillStyle='#ffdfa1';ctx.font=style==='style-f'?'bold 64px "Noto Sans Devanagari", "Kohinoor Devanagari", sans-serif':'68px Georgia,serif';ctx.textAlign='center';
        const title =
          style==='style-a' ? 'H Ô T E L    ·    L U N E' :
          style==='style-b' ? 'H O T E L    ·    M E R C E R' :
          style==='style-c' ? 'H O T E L    ·    A O I' :
          style==='style-d' ? 'T H E    L E X I N G T O N' :
          style==='style-e' ? 'H O T E L    ·    S O L A N A' :
          style==='style-f' ? 'कोलाबा पॅलेस हॉटेल' :
          style==='style-g' ? '和 平 大 酒 店  ·  H O T E L' :
          style==='style-i' ? 'T I D E   ·   酒 店   H O T E L' :
                              'H O T E L   ·   R O M A';
        ctx.fillText(title,w/2,88,w*.91);
      });
      this.canvasTextures.push(hotelTex);
      const hotelSign=this.track(new THREE.MeshStandardMaterial({map:hotelTex,emissiveMap:hotelTex,emissive:style==='style-i'?0x4ce8ff:0xffe5be,emissiveIntensity:style==='style-i'?0.85:.52}));
      const rooftopTex = createCanvasTexture(1024, 256, (ctx, w, h) =>
        drawRooftopChineseSignCanvas(ctx, w, h, style === 'style-i' ? 'ECHO · 09' : '幸福公寓')
      );
      this.canvasTextures.push(rooftopTex);
      const rooftopSign = this.track(
        new THREE.MeshStandardMaterial({
          map: rooftopTex,
          emissiveMap: rooftopTex,
          emissive: new THREE.Color(style === 'style-i' ? '#24e2ff' : '#ff5540'),
          emissiveIntensity: style === 'style-i' ? 0.95 : 0.78,
          roughness: 0.32,
          metalness: 0.1,
        })
      );
      this.bladeMats.push(rooftopSign);

      const projATex = createCanvasTexture(1024, 512, (ctx, w, h) =>
        drawProjectingSignCanvas(ctx, w, h, style, 'A')
      );
      this.canvasTextures.push(projATex);
      const projSignA = this.trackEnv(
        new THREE.MeshStandardMaterial({
          map: projATex,
          emissiveMap: projATex,
          emissive: new THREE.Color(style === 'style-i' ? '#ffffff' : '#ffe0a8'),
          emissiveIntensity: style === 'style-i' ? 0.72 : 0.28,
          roughness: 0.28,
          metalness: 0.08,
          envMapIntensity: 0.55,
        })
      );
      this.bladeMats.push(projSignA);

      const projBTex = createCanvasTexture(1024, 512, (ctx, w, h) =>
        drawProjectingSignCanvas(ctx, w, h, style, 'B')
      );
      this.canvasTextures.push(projBTex);
      const projSignB = this.trackEnv(
        new THREE.MeshStandardMaterial({
          map: projBTex,
          emissiveMap: projBTex,
          emissive: new THREE.Color(style === 'style-i' ? '#d8f8ff' : '#ffe6b8'),
          emissiveIntensity: style === 'style-i' ? 0.68 : 0.24,
          roughness: 0.3,
          metalness: 0.08,
          envMapIntensity: 0.52,
        })
      );
      this.bladeMats.push(projSignB);

      const streetSignTex = createCanvasTexture(512, 256, (ctx, w, h) =>
        drawStreetNameSignCanvas(ctx, w, h, style)
      );
      this.canvasTextures.push(streetSignTex);
      const streetSign = this.trackEnv(
        new THREE.MeshStandardMaterial({
          map: streetSignTex,
          emissiveMap: style === 'style-i' ? streetSignTex : undefined,
          emissive: style === 'style-i' ? new THREE.Color('#38e2ff') : new THREE.Color('#000000'),
          emissiveIntensity: style === 'style-i' ? 0.45 : 0.0,
          roughness: style === 'style-h' ? 0.65 : 0.26,
          metalness: style === 'style-h' ? 0.02 : 0.16,
          envMapIntensity: style === 'style-h' ? 0.3 : 0.62,
        })
      );
      // Crystal-clear Fresnel vitrine glass (low floor opacity so 3D interior shines clearly!)
      const vitrineGlass = createFresnelGlass('#f0f6fa', 0.16, 0.035, 0.6, false);
      this.vitrineGlassMats.push(vitrineGlass);
      this.allMaterials.push(vitrineGlass);

      // Realistic dark architectural upper window glazing (shows subtle interior curtains/depth instead of flat blue!)
      const upperGlass = createFresnelGlass(style === 'style-d' || style === 'style-i' ? '#4a647a' : '#768899', 0.22, 0.075, 0.86, false);
      this.upperGlassMats.push(upperGlass);
      this.allMaterials.push(upperGlass);

      // Striped woven canvas awning texture
      const awningTex = createCanvasTexture(512, 256, (ctx, w, h) => {
        if (style === 'style-a') drawStripedAwningCanvas(ctx, w, h, '#224c3d', '#f5eee0', '#d5b97d');
        else if (style === 'style-b') drawStripedAwningCanvas(ctx, w, h, '#a8442a', '#f4ede2', '#35373e');
        else if (style === 'style-c') drawStripedAwningCanvas(ctx, w, h, '#203454', '#f3ede0', '#c7a96f');
        else if (style === 'style-d') drawStripedAwningCanvas(ctx, w, h, '#1e2836', '#e9e2d4', '#c9a65e');
        else if (style === 'style-e') drawStripedAwningCanvas(ctx, w, h, '#b85432', '#fbf4e6', '#2e6f73');
        else if (style === 'style-f') drawStripedAwningCanvas(ctx, w, h, '#1a5a5c', '#f8ebd0', '#d98a2b');
        else if (style === 'style-g') drawStripedAwningCanvas(ctx, w, h, '#254a78', '#f2f3f5', '#c9382b');
        else if (style === 'style-i') drawStripedAwningCanvas(ctx, w, h, '#1a222e', '#263140', '#2ad8ff');
        else drawStripedAwningCanvas(ctx, w, h, '#6c2422', '#f6ecd8', '#d4b16a');
      });
      awningTex.wrapS = THREE.RepeatWrapping;
      awningTex.wrapT = THREE.RepeatWrapping;
      this.canvasTextures.push(awningTex);

      const awningMat = this.track(
        new THREE.MeshStandardMaterial({
          map: awningTex,
          normalMap: fabric.normalMap,
          normalScale: new THREE.Vector2(1.25, 1.25),
          roughnessMap: fabric.roughnessMap,
          aoMap: fabric.aoMap,
          aoMapIntensity: 0.72,
          roughness: 0.88,
          metalness: 0.02,
          side: THREE.DoubleSide,
        })
      );

      // High-res fascia sign board
      const fasciaTex = createCanvasTexture(1024, 256, (ctx, w, h) =>
        drawFasciaSignCanvas(ctx, w, h, style)
      );
      this.canvasTextures.push(fasciaTex);
      const fasciaMat = this.trackEnv(
        new THREE.MeshStandardMaterial({
          map: fasciaTex,
          emissiveMap: fasciaTex,
          emissive: new THREE.Color('#ffe5b8'),
          emissiveIntensity: 0.12,
          roughness: 0.34,
          metalness: 0.14,
          envMapIntensity: 0.65,
        })
      );
      this.fasciaMats.push(fasciaMat);

      // Projecting backlit glowing blade sign
      const bladeTex = createCanvasTexture(512, 512, (ctx, w, h) =>
        drawBladeSignCanvas(ctx, w, h, style)
      );
      this.canvasTextures.push(bladeTex);
      const bladeMat = this.trackEnv(
        new THREE.MeshStandardMaterial({
          map: bladeTex,
          emissiveMap: bladeTex,
          emissive: new THREE.Color('#ffdea0'),
          emissiveIntensity: 0.25,
          roughness: 0.25,
          metalness: 0.05,
          envMapIntensity: 0.55,
        })
      );
      this.bladeMats.push(bladeMat);

      // A-frame chalkboard menu
      const chalkTex = createCanvasTexture(512, 640, (ctx, w, h) =>
        drawChalkboardCanvas(ctx, w, h, style)
      );
      this.canvasTextures.push(chalkTex);
      const chalkMat = this.track(
        new THREE.MeshStandardMaterial({
          map: chalkTex,
          normalMap: plaster.normalMap,
          normalScale: new THREE.Vector2(0.45, 0.45),
          roughness: 0.88,
          metalness: 0.02,
        })
      );

      // Warm glowing bulbs / backlit café interior coves
      const warmGlow = this.track(
        new THREE.MeshStandardMaterial({
          color: '#fff4d6',
          emissive: new THREE.Color('#ffbe66'),
          emissiveIntensity: 1.0,
          roughness: 0.2,
          metalness: 0.0,
        })
      );
      this.warmGlowMats.push(warmGlow);

      // Vintage streetlamp milk-glass globe
      const lampGlobe = this.trackEnv(
        new THREE.MeshStandardMaterial({
          color: '#fffaf0',
          emissive: new THREE.Color('#ffc975'),
          emissiveIntensity: 0.35,
          roughness: 0.18,
          metalness: 0.02,
          envMapIntensity: 0.7,
        })
      );
      this.lampGlobeMats.push(lampGlobe);

      // Upper window interior backing rooms (textured warm lit room vs dark reflective dim interior)
      const upperRoomWarm = this.trackEnv(
        new THREE.MeshStandardMaterial({
          map: warmInteriorTex,
          emissiveMap: warmInteriorTex,
          color: '#e6d8c5',
          emissive: new THREE.Color('#ffbe70'),
          emissiveIntensity: 0.15,
          roughness: 0.32,
          metalness: 0.08,
          envMapIntensity: 0.65,
        })
      );
      this.upperWarmMats.push(upperRoomWarm);

      const upperRoomDim = this.trackEnv(
        new THREE.MeshStandardMaterial({
          map: dimInteriorTex,
          emissiveMap: dimInteriorTex,
          color: '#cfd8e6',
          emissive: new THREE.Color('#5a6f8c'),
          emissiveIntensity: 0.04,
          roughness: 0.22,
          metalness: 0.14,
          envMapIntensity: 0.95,
        })
      );
      this.upperDimMats.push(upperRoomDim);

      // Style-specific architectural shell & interior materials
      let upperWall: THREE.MeshStandardMaterial;
      let shopfront: THREE.MeshStandardMaterial;
      let trim: THREE.MeshStandardMaterial;
      let cornice: THREE.MeshStandardMaterial;
      let accentWood: THREE.MeshStandardMaterial;
      let interiorFloor: THREE.MeshStandardMaterial;
      let interiorWall: THREE.MeshStandardMaterial;
      let chairAccent: THREE.MeshStandardMaterial;
      let planterPot: THREE.MeshStandardMaterial;

      if (style === 'style-a') {
        // Parisian Haussmann Bistro — warm dressed Lutetian ashlar limestone + deep lacquered emerald millwork!
        upperWall = this.track(
          new THREE.MeshStandardMaterial({
            map: parisLimestone.map,
            normalMap: parisLimestone.normalMap,
            normalScale: new THREE.Vector2(1.15, 1.15),
            roughnessMap: parisLimestone.roughnessMap,
            color: '#f7f3eb',
            roughness: 0.84,
          })
        );
        shopfront = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: timber.normalMap,
            normalScale: new THREE.Vector2(0.95, 0.95),
            roughnessMap: timber.roughnessMap,
            aoMap: timber.aoMap,
            aoMapIntensity: 0.65,
            color: '#1e3f33',
            roughness: 0.44,
            metalness: 0.08,
            envMapIntensity: 0.52,
          })
        );
        trim = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(0.85, 0.85),
            roughnessMap: plaster.roughnessMap,
            color: '#f2ede3',
            roughness: 0.74,
          })
        );
        cornice = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(1.0, 1.0),
            roughnessMap: plaster.roughnessMap,
            color: '#e8e0d0',
            roughness: 0.78,
          })
        );
        accentWood = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: walnut.map,
            normalMap: walnut.normalMap,
            normalScale: new THREE.Vector2(1.1, 1.1),
            roughnessMap: walnut.roughnessMap,
            color: '#cca886',
            roughness: 0.5,
            envMapIntensity: 0.5,
          })
        );
        interiorFloor = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: tiles.map,
            normalMap: tiles.normalMap,
            normalScale: new THREE.Vector2(0.95, 0.95),
            roughnessMap: tiles.roughnessMap,
            color: '#f2efe8',
            emissive: new THREE.Color('#ffd394'),
            emissiveIntensity: 0.04,
            roughness: 0.34,
            envMapIntensity: 0.6,
          })
        );
        interiorWall = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(0.8, 0.8),
            roughnessMap: plaster.roughnessMap,
            color: '#f2e8d6',
            emissive: new THREE.Color('#ffcf86'),
            emissiveIntensity: 0.08,
            roughness: 0.82,
          })
        );
        chairAccent = this.track(
          new THREE.MeshStandardMaterial({
            map: fabric.map,
            normalMap: fabric.normalMap,
            normalScale: new THREE.Vector2(1.1, 1.1),
            roughnessMap: fabric.roughnessMap,
            color: '#2b5446',
            roughness: 0.78,
          })
        );
        planterPot = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(1.0, 1.0),
            roughnessMap: plaster.roughnessMap,
            color: '#2f4e43',
            roughness: 0.68,
            metalness: 0.12,
          })
        );
      } else if (style === 'style-b') {
        // SoHo Historic Cast-Iron & Aged Terracotta Brick Loft
        upperWall = this.track(
          new THREE.MeshStandardMaterial({
            map: brick.map,
            normalMap: brick.normalMap,
            normalScale: new THREE.Vector2(1.55, 1.55),
            roughnessMap: brick.roughnessMap,
            color: '#b46f5a',
            roughness: 0.86,
          })
        );
        shopfront = this.trackEnv(
          new THREE.MeshStandardMaterial({
            normalMap: metal.normalMap,
            normalScale: new THREE.Vector2(0.95, 0.95),
            roughnessMap: metal.roughnessMap,
            color: '#282c34',
            metalness: 0.76,
            roughness: 0.36,
            envMapIntensity: 0.92,
          })
        );
        trim = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(0.95, 0.95),
            roughnessMap: plaster.roughnessMap,
            color: '#d8cfc0',
            roughness: 0.8,
          })
        );
        cornice = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(1.1, 1.1),
            roughnessMap: plaster.roughnessMap,
            color: '#cec4b4',
            roughness: 0.82,
          })
        );
        accentWood = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: walnut.map,
            normalMap: walnut.normalMap,
            normalScale: new THREE.Vector2(1.2, 1.2),
            roughnessMap: walnut.roughnessMap,
            color: '#cfa885',
            roughness: 0.48,
            envMapIntensity: 0.55,
          })
        );
        interiorFloor = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: timber.map,
            normalMap: timber.normalMap,
            normalScale: new THREE.Vector2(1.1, 1.1),
            roughnessMap: timber.roughnessMap,
            aoMap: timber.aoMap,
            aoMapIntensity: 0.7,
            color: '#dbc199',
            emissive: new THREE.Color('#ffca80'),
            emissiveIntensity: 0.04,
            roughness: 0.48,
            envMapIntensity: 0.45,
          })
        );
        interiorWall = this.track(
          new THREE.MeshStandardMaterial({
            map: brick.map,
            normalMap: brick.normalMap,
            normalScale: new THREE.Vector2(1.2, 1.2),
            roughnessMap: brick.roughnessMap,
            color: '#d4b2a0',
            emissive: new THREE.Color('#ffbe78'),
            emissiveIntensity: 0.07,
            roughness: 0.86,
          })
        );
        chairAccent = this.track(
          new THREE.MeshStandardMaterial({
            map: fabric.map,
            normalMap: fabric.normalMap,
            normalScale: new THREE.Vector2(1.15, 1.15),
            roughnessMap: fabric.roughnessMap,
            color: '#a84c32',
            roughness: 0.72,
          })
        );
        planterPot = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(1.1, 1.1),
            roughnessMap: plaster.roughnessMap,
            color: '#b46648',
            roughness: 0.84,
          })
        );
      } else if (style === 'style-c') {
        // Tokyo Timber / Kissa
        upperWall = this.track(
          new THREE.MeshStandardMaterial({
            map: weatheredPlasterTex,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(1.05, 1.05),
            roughnessMap: plaster.roughnessMap,
            color: '#f2ede4',
            roughness: 0.82,
          })
        );
        shopfront = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: timber.map,
            normalMap: timber.normalMap,
            normalScale: new THREE.Vector2(1.25, 1.25),
            roughnessMap: timber.roughnessMap,
            aoMap: timber.aoMap,
            aoMapIntensity: 0.75,
            color: '#dfb98a',
            roughness: 0.56,
            metalness: 0.04,
            envMapIntensity: 0.42,
          })
        );
        trim = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: walnut.map,
            normalMap: walnut.normalMap,
            normalScale: new THREE.Vector2(1.15, 1.15),
            roughnessMap: walnut.roughnessMap,
            color: '#b89474',
            roughness: 0.58,
            envMapIntensity: 0.4,
          })
        );
        cornice = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: metal.normalMap,
            normalScale: new THREE.Vector2(0.8, 0.8),
            roughnessMap: metal.roughnessMap,
            color: '#3c4048',
            roughness: 0.5,
            metalness: 0.35,
          })
        );
        accentWood = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: walnut.map,
            normalMap: walnut.normalMap,
            normalScale: new THREE.Vector2(1.15, 1.15),
            roughnessMap: walnut.roughnessMap,
            color: '#d2ae8a',
            roughness: 0.52,
            envMapIntensity: 0.45,
          })
        );
        interiorFloor = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: timber.map,
            normalMap: timber.normalMap,
            normalScale: new THREE.Vector2(1.05, 1.05),
            roughnessMap: timber.roughnessMap,
            aoMap: timber.aoMap,
            aoMapIntensity: 0.65,
            color: '#e0c59c',
            emissive: new THREE.Color('#ffcf86'),
            emissiveIntensity: 0.04,
            roughness: 0.46,
            envMapIntensity: 0.45,
          })
        );
        interiorWall = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(0.85, 0.85),
            roughnessMap: plaster.roughnessMap,
            color: '#f5f0e4',
            emissive: new THREE.Color('#ffd08a'),
            emissiveIntensity: 0.08,
            roughness: 0.84,
          })
        );
        chairAccent = this.track(
          new THREE.MeshStandardMaterial({
            map: fabric.map,
            normalMap: fabric.normalMap,
            normalScale: new THREE.Vector2(1.15, 1.15),
            roughnessMap: fabric.roughnessMap,
            color: '#293f60',
            roughness: 0.8,
          })
        );
        planterPot = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(1.05, 1.05),
            roughnessMap: plaster.roughnessMap,
            color: '#4b5058',
            roughness: 0.78,
          })
        );
      } else if (style === 'style-d') {
        // New York Midtown — Indiana Limestone Art Deco & Dark Bronze Commercial Avenue
        upperWall = this.track(
          new THREE.MeshStandardMaterial({
            map: parisLimestone.map,
            normalMap: parisLimestone.normalMap,
            normalScale: new THREE.Vector2(1.05, 1.05),
            roughnessMap: parisLimestone.roughnessMap,
            color: '#d4cfc5',
            roughness: 0.76,
            metalness: 0.06,
          })
        );
        shopfront = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: metal.map,
            normalMap: metal.normalMap,
            normalScale: new THREE.Vector2(0.85, 0.85),
            roughnessMap: metal.roughnessMap,
            color: '#282d36',
            roughness: 0.36,
            metalness: 0.58,
            envMapIntensity: 0.9,
          })
        );
        trim = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: metal.map,
            normalMap: metal.normalMap,
            normalScale: new THREE.Vector2(0.7, 0.7),
            roughnessMap: metal.roughnessMap,
            color: '#4a4742',
            roughness: 0.42,
            metalness: 0.48,
            envMapIntensity: 0.72,
          })
        );
        cornice = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(0.95, 0.95),
            roughnessMap: plaster.roughnessMap,
            color: '#ded8cc',
            roughness: 0.72,
          })
        );
        accentWood = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: walnut.map,
            normalMap: walnut.normalMap,
            normalScale: new THREE.Vector2(1.1, 1.1),
            roughnessMap: walnut.roughnessMap,
            color: '#8f694d',
            roughness: 0.44,
            envMapIntensity: 0.52,
          })
        );
        interiorFloor = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: tiles.map,
            normalMap: tiles.normalMap,
            normalScale: new THREE.Vector2(0.9, 0.9),
            roughnessMap: tiles.roughnessMap,
            color: '#e5e2db',
            emissive: new THREE.Color('#ffd99e'),
            emissiveIntensity: 0.04,
            roughness: 0.32,
            envMapIntensity: 0.65,
          })
        );
        interiorWall = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(0.8, 0.8),
            roughnessMap: plaster.roughnessMap,
            color: '#efeae0',
            emissive: new THREE.Color('#ffd38e'),
            emissiveIntensity: 0.08,
            roughness: 0.82,
          })
        );
        chairAccent = this.track(
          new THREE.MeshStandardMaterial({
            map: fabric.map,
            normalMap: fabric.normalMap,
            normalScale: new THREE.Vector2(1.1, 1.1),
            roughnessMap: fabric.roughnessMap,
            color: '#253347',
            roughness: 0.74,
          })
        );
        planterPot = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(1.0, 1.0),
            roughnessMap: plaster.roughnessMap,
            color: '#343840',
            roughness: 0.64,
            metalness: 0.22,
          })
        );
      } else if (style === 'style-e') {
        // California Suburb — Sun-washed Hand-Troweled Mission Stucco, Natural Redwood Timber & Terracotta Clay
        upperWall = this.track(
          new THREE.MeshStandardMaterial({
            map: romanLimewashTex,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(1.25, 1.25),
            roughnessMap: plaster.roughnessMap,
            color: '#f5ece0',
            roughness: 0.88,
          })
        );
        shopfront = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: timber.map,
            normalMap: timber.normalMap,
            normalScale: new THREE.Vector2(1.2, 1.2),
            roughnessMap: timber.roughnessMap,
            aoMap: timber.aoMap,
            aoMapIntensity: 0.68,
            color: '#9c5c3c',
            roughness: 0.62,
            envMapIntensity: 0.38,
          })
        );
        trim = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(0.95, 0.95),
            roughnessMap: plaster.roughnessMap,
            color: '#f7f1e6',
            roughness: 0.8,
          })
        );
        cornice = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(1.0, 1.0),
            roughnessMap: plaster.roughnessMap,
            color: '#e5d4be',
            roughness: 0.82,
          })
        );
        accentWood = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: walnut.map,
            normalMap: walnut.normalMap,
            normalScale: new THREE.Vector2(1.15, 1.15),
            roughnessMap: walnut.roughnessMap,
            color: '#a86b45',
            roughness: 0.58,
            envMapIntensity: 0.4,
          })
        );
        interiorFloor = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: tiles.map,
            normalMap: tiles.normalMap,
            normalScale: new THREE.Vector2(1.05, 1.05),
            roughnessMap: tiles.roughnessMap,
            color: '#d9a480',
            emissive: new THREE.Color('#ffd394'),
            emissiveIntensity: 0.04,
            roughness: 0.56,
            envMapIntensity: 0.42,
          })
        );
        interiorWall = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(0.85, 0.85),
            roughnessMap: plaster.roughnessMap,
            color: '#fbf5ea',
            emissive: new THREE.Color('#ffd492'),
            emissiveIntensity: 0.08,
            roughness: 0.84,
          })
        );
        chairAccent = this.track(
          new THREE.MeshStandardMaterial({
            map: fabric.map,
            normalMap: fabric.normalMap,
            normalScale: new THREE.Vector2(1.1, 1.1),
            roughnessMap: fabric.roughnessMap,
            color: '#2e6a70',
            roughness: 0.82,
          })
        );
        planterPot = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(1.15, 1.15),
            roughnessMap: plaster.roughnessMap,
            color: '#bf6542',
            roughness: 0.84,
          })
        );
      } else if (style === 'style-f') {
        // Mumbai — South Mumbai Heritage Art Deco / Kala Ghoda Monsoon-Weathered Plaster, White Bands & Vivid Teal Teak
        upperWall = this.track(
          new THREE.MeshStandardMaterial({
            map: romanLimewashTex,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(1.3, 1.3),
            roughnessMap: plaster.roughnessMap,
            color: '#edd4a0',
            roughness: 0.88,
          })
        );
        shopfront = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: timber.map,
            normalMap: timber.normalMap,
            normalScale: new THREE.Vector2(1.15, 1.15),
            roughnessMap: timber.roughnessMap,
            aoMap: timber.aoMap,
            aoMapIntensity: 0.7,
            color: '#1e5b5c',
            roughness: 0.52,
            metalness: 0.06,
            envMapIntensity: 0.45,
          })
        );
        trim = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(0.9, 0.9),
            roughnessMap: plaster.roughnessMap,
            color: '#f7f2e7',
            roughness: 0.78,
          })
        );
        cornice = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(0.95, 0.95),
            roughnessMap: plaster.roughnessMap,
            color: '#f5efe2',
            roughness: 0.76,
          })
        );
        accentWood = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: walnut.map,
            normalMap: walnut.normalMap,
            normalScale: new THREE.Vector2(1.15, 1.15),
            roughnessMap: walnut.roughnessMap,
            color: '#9e6840',
            roughness: 0.52,
            envMapIntensity: 0.46,
          })
        );
        interiorFloor = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: tiles.map,
            normalMap: tiles.normalMap,
            normalScale: new THREE.Vector2(0.95, 0.95),
            roughnessMap: tiles.roughnessMap,
            color: '#ede6d8',
            emissive: new THREE.Color('#ffd394'),
            emissiveIntensity: 0.05,
            roughness: 0.36,
            envMapIntensity: 0.58,
          })
        );
        interiorWall = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(0.85, 0.85),
            roughnessMap: plaster.roughnessMap,
            color: '#f6ebd4',
            emissive: new THREE.Color('#ffcf86'),
            emissiveIntensity: 0.09,
            roughness: 0.84,
          })
        );
        chairAccent = this.track(
          new THREE.MeshStandardMaterial({
            map: fabric.map,
            normalMap: fabric.normalMap,
            normalScale: new THREE.Vector2(1.1, 1.1),
            roughnessMap: fabric.roughnessMap,
            color: '#8f3028',
            roughness: 0.8,
          })
        );
        planterPot = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(1.1, 1.1),
            roughnessMap: plaster.roughnessMap,
            color: '#b85c38',
            roughness: 0.82,
          })
        );
      } else if (style === 'style-g') {
        // Chinese Urban Block — warm weathered off-white concrete plaster, raw grey slab bands & charcoal tiled plinth!
        upperWall = this.track(
          new THREE.MeshStandardMaterial({
            map: weatheredPlasterTex,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(1.25, 1.25),
            roughnessMap: plaster.roughnessMap,
            color: '#dddad0',
            roughness: 0.89,
          })
        );
        shopfront = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: tiles.map,
            normalMap: tiles.normalMap,
            normalScale: new THREE.Vector2(1.1, 1.1),
            roughnessMap: tiles.roughnessMap,
            color: '#34383e',
            roughness: 0.52,
            metalness: 0.14,
            envMapIntensity: 0.45,
          })
        );
        trim = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(0.85, 0.85),
            roughnessMap: plaster.roughnessMap,
            color: '#cfd2d6',
            roughness: 0.72,
          })
        );
        cornice = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(1.3, 1.3),
            roughnessMap: plaster.roughnessMap,
            color: '#9c9b94',
            roughness: 0.9,
          })
        );
        accentWood = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: walnut.map,
            normalMap: walnut.normalMap,
            normalScale: new THREE.Vector2(1.1, 1.1),
            roughnessMap: walnut.roughnessMap,
            color: '#8f674b',
            roughness: 0.56,
            envMapIntensity: 0.42,
          })
        );
        interiorFloor = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: tiles.map,
            normalMap: tiles.normalMap,
            normalScale: new THREE.Vector2(0.95, 0.95),
            roughnessMap: tiles.roughnessMap,
            color: '#e5e2db',
            emissive: new THREE.Color('#ffd394'),
            emissiveIntensity: 0.04,
            roughness: 0.42,
            envMapIntensity: 0.52,
          })
        );
        interiorWall = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(0.85, 0.85),
            roughnessMap: plaster.roughnessMap,
            color: '#f3efe6',
            emissive: new THREE.Color('#ffd08a'),
            emissiveIntensity: 0.08,
            roughness: 0.86,
          })
        );
        chairAccent = this.track(
          new THREE.MeshStandardMaterial({
            map: fabric.map,
            normalMap: fabric.normalMap,
            normalScale: new THREE.Vector2(1.05, 1.05),
            roughnessMap: fabric.roughnessMap,
            color: '#b83228',
            roughness: 0.78,
          })
        );
        planterPot = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(1.1, 1.1),
            roughnessMap: plaster.roughnessMap,
            color: '#b05d3c',
            roughness: 0.84,
          })
        );
      } else if (style === 'style-i') {
        // Cyberpunk Neo-Metro — weathered brutalist gunmetal concrete, dark obsidian-steel shopfronts, brushed titanium trim & sunlit terracotta promenade!
        upperWall = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(1.25, 1.25),
            roughnessMap: plaster.roughnessMap,
            color: '#4e5866',
            roughness: 0.72,
            metalness: 0.22,
            envMapIntensity: 0.78,
          })
        );
        shopfront = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: metal.map,
            normalMap: metal.normalMap,
            normalScale: new THREE.Vector2(0.85, 0.85),
            roughnessMap: metal.roughnessMap,
            color: '#1e2632',
            roughness: 0.42,
            metalness: 0.48,
            envMapIntensity: 0.95,
          })
        );
        trim = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: metal.map,
            normalMap: metal.normalMap,
            normalScale: new THREE.Vector2(0.65, 0.65),
            roughnessMap: metal.roughnessMap,
            color: '#7a8796',
            roughness: 0.38,
            metalness: 0.46,
            envMapIntensity: 0.92,
          })
        );
        cornice = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(1.05, 1.05),
            roughnessMap: plaster.roughnessMap,
            color: '#5f6b7a',
            roughness: 0.62,
            metalness: 0.26,
            envMapIntensity: 0.80,
          })
        );
        accentWood = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: walnut.map,
            normalMap: walnut.normalMap,
            normalScale: new THREE.Vector2(0.95, 0.95),
            roughnessMap: walnut.roughnessMap,
            color: '#7c533c',
            roughness: 0.56,
            metalness: 0.18,
          })
        );
        interiorFloor = this.track(
          new THREE.MeshStandardMaterial({
            map: tiles.map,
            normalMap: tiles.normalMap,
            normalScale: new THREE.Vector2(0.75, 0.75),
            roughnessMap: tiles.roughnessMap,
            color: '#343c48',
            roughness: 0.46,
          })
        );
        interiorWall = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(0.8, 0.8),
            roughnessMap: plaster.roughnessMap,
            color: '#d4e2ea',
            emissive: new THREE.Color('#66d8ff'),
            emissiveIntensity: 0.14,
            roughness: 0.78,
          })
        );
        chairAccent = this.track(
          new THREE.MeshStandardMaterial({
            map: fabric.map,
            normalMap: fabric.normalMap,
            normalScale: new THREE.Vector2(1.0, 1.0),
            roughnessMap: fabric.roughnessMap,
            color: '#1b6d7c',
            roughness: 0.68,
          })
        );
        planterPot = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: metal.map,
            normalMap: metal.normalMap,
            normalScale: new THREE.Vector2(0.9, 0.9),
            roughnessMap: metal.roughnessMap,
            color: '#2e3642',
            roughness: 0.48,
            metalness: 0.44,
          })
        );
      } else {
        // Italian / Rome Trastevere — sun-baked mottled Roman limewash (ochre/burnt sienna), slate-blue/walnut/olive shutters & travertine!
        upperWall = this.track(
          new THREE.MeshStandardMaterial({
            map: romanLimewashTex,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(1.35, 1.35),
            roughnessMap: plaster.roughnessMap,
            color: '#e29e5a',
            roughness: 0.88,
          })
        );
        shopfront = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: timber.normalMap,
            normalScale: new THREE.Vector2(1.05, 1.05),
            roughnessMap: timber.roughnessMap,
            aoMap: timber.aoMap,
            aoMapIntensity: 0.68,
            color: '#6e4934',
            roughness: 0.54,
            metalness: 0.05,
            envMapIntensity: 0.42,
          })
        );
        trim = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(0.9, 0.9),
            roughnessMap: plaster.roughnessMap,
            color: '#efe6d6',
            roughness: 0.76,
          })
        );
        cornice = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(1.15, 1.15),
            roughnessMap: plaster.roughnessMap,
            color: '#e5d8c2',
            roughness: 0.82,
          })
        );
        accentWood = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: walnut.map,
            normalMap: walnut.normalMap,
            normalScale: new THREE.Vector2(1.15, 1.15),
            roughnessMap: walnut.roughnessMap,
            color: '#784e34',
            roughness: 0.52,
            envMapIntensity: 0.46,
          })
        );
        interiorFloor = this.trackEnv(
          new THREE.MeshStandardMaterial({
            map: tiles.map,
            normalMap: tiles.normalMap,
            normalScale: new THREE.Vector2(0.95, 0.95),
            roughnessMap: tiles.roughnessMap,
            color: '#d9bfa2',
            emissive: new THREE.Color('#ffd08a'),
            emissiveIntensity: 0.04,
            roughness: 0.48,
            envMapIntensity: 0.5,
          })
        );
        interiorWall = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(0.85, 0.85),
            roughnessMap: plaster.roughnessMap,
            color: '#f5ebd8',
            emissive: new THREE.Color('#ffd08a'),
            emissiveIntensity: 0.08,
            roughness: 0.86,
          })
        );
        chairAccent = this.track(
          new THREE.MeshStandardMaterial({
            map: fabric.map,
            normalMap: fabric.normalMap,
            normalScale: new THREE.Vector2(1.05, 1.05),
            roughnessMap: fabric.roughnessMap,
            color: '#7a2520',
            roughness: 0.78,
          })
        );
        planterPot = this.track(
          new THREE.MeshStandardMaterial({
            map: plaster.map,
            normalMap: plaster.normalMap,
            normalScale: new THREE.Vector2(1.15, 1.15),
            roughnessMap: plaster.roughnessMap,
            color: '#b85c38',
            roughness: 0.82,
          })
        );
      }

      const styleRoofMat =
        style === 'style-e' || style === 'style-h'
          ? this.track(
              new THREE.MeshStandardMaterial({
                map: roof.map,
                normalMap: roof.normalMap,
                normalScale: new THREE.Vector2(1.3, 1.3),
                roughnessMap: roof.roughnessMap,
                color: '#b85636',
                roughness: 0.84,
                metalness: 0.04,
              })
            )
          : style === 'style-f'
            ? this.track(
                new THREE.MeshStandardMaterial({
                  map: roof.map,
                  normalMap: roof.normalMap,
                  normalScale: new THREE.Vector2(1.1, 1.1),
                  roughnessMap: roof.roughnessMap,
                  color: '#a38973',
                  roughness: 0.88,
                  metalness: 0.06,
                })
              )
            : roofMat;

      const interiorCeiling = this.track(
        new THREE.MeshStandardMaterial({
          map: plaster.map,
          color: '#f7f0e2',
          emissive: new THREE.Color('#ffcf88'),
          emissiveIntensity: 0.14,
          roughness: 0.85,
        })
      );

      this.interiorFloorMats.push(interiorFloor);
      this.interiorWallMats.push(interiorWall);
      this.interiorCeilMats.push(interiorCeiling);

      return {
        upperWall,
        shopfront,
        trim,
        cornice,
        accentWood,
        brass: brassMat,
        iron: ironMat,
        steel: steelMat,
        roof: styleRoofMat,
        sidewalk:
          style === 'style-i'
            ? this.trackEnv(
                new THREE.MeshStandardMaterial({
                  map: paver.map,
                  normalMap: paver.normalMap,
                  normalScale: new THREE.Vector2(0.95, 0.95),
                  roughnessMap: paver.roughnessMap,
                  color: '#c27e5d',
                  roughness: 0.68,
                  metalness: 0.04,
                  envMapIntensity: 0.65,
                })
              )
            : sidewalkMat,
        curb: curbMat,
        street:
          style === 'style-a'
            ? parisPaveStreetMat
            : style === 'style-b'
              ? sohoBelgianStreetMat
              : style === 'style-e'
                ? caliCoastalStreetMat
                : style === 'style-h'
                  ? romanStreetMat
                  : streetMat,
        crosswalk: crosswalkMat,
        vitrineGlass,
        upperGlass,
        awning: awningMat,
        ...retailPalette,hotelSign,neonPanel,rooftopSign,projSignA,projSignB,streetSign,cyberBoard,cyberFacade,
        fasciaSign: fasciaMat,
        bladeSign: bladeMat,
        chalkboard: chalkMat,
        interiorFloor,
        interiorWall,
        interiorCeiling,
        counterTop: counterTopMat,
        counterWood: counterWoodMat,
        chairAccent,
        rattan: rattanMat,
        planterPot,
        soil: soilMat,
        pastryGold: pastryGoldMat,
        porcelain: porcelainMat,
        bottleAmber: bottleAmberMat,
        bottleGreen: bottleGreenMat,
        warmGlow,
        lampGlobe,
        upperRoomWarm,
        upperRoomDim,
        mansardZinc: mansardZincMat,
        curtain: curtainMat,
        noren: norenMat,
        flowerRed: flowerRedMat,
        jpMenu: jpMenuMat,
      };
    };

    this.sets = {
      'style-a': buildStyleSet('style-a'),
      'style-b': buildStyleSet('style-b'),
      'style-c': buildStyleSet('style-c'),
      'style-d': buildStyleSet('style-d'),
      'style-e': buildStyleSet('style-e'),
      'style-f': buildStyleSet('style-f'),
      'style-g': buildStyleSet('style-g'),
      'style-h': buildStyleSet('style-h'),
      'style-i': buildStyleSet('style-i'),
    };
  }

  private track<T extends THREE.Material>(m: T): T {
    this.allMaterials.push(m);
    return m;
  }

  private trackEnv(m: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
    this.envTargets.push(m);
    this.allMaterials.push(m);
    return m;
  }

  public getStyleSet(style: StyleKey): Record<ShopMatKey, THREE.Material> {
    return this.sets[style];
  }

  private secondSets:Partial<Record<StyleKey,Record<ShopMatKey,THREE.Material>>>={};
  private extraTenantSets = new Map<string, Record<ShopMatKey, THREE.Material>>();
  private buildingSets = new Map<string, Record<ShopMatKey, THREE.Material>>();
  private currentEnvMap: THREE.Texture | null = null;

  private ensureBaseColor(m: THREE.MeshStandardMaterial): THREE.Color {
    let base = this.baseColors.get(m);
    if (!base) {
      base = m.color.clone();
      this.baseColors.set(m, base);
    }
    return base;
  }

  public tenantSet(style:StyleKey,spec:BuildingSpec){
    const base=this.sets[style];
    const set=this.secondSets[style]??={...base};
    // Keep per-tenant artwork separate while sharing all PBR maps.
    for(const key of ['fasciaSign','bladeSign','noren','jpMenu'] as const){
      const source=base[key] as THREE.MeshStandardMaterial;
      if(set[key]===source){
        const mat=this.track(source.clone());
        const {width,height}=source.map!.image as HTMLCanvasElement;
        mat.map=createCanvasTexture(width,height,()=>{});
        this.canvasTextures.push(mat.map as THREE.CanvasTexture);
        if(source.emissiveMap)mat.emissiveMap=mat.map;
        set[key]=mat;
      }
      (set[key] as THREE.MeshStandardMaterial).emissiveIntensity=source.emissiveIntensity;
    }
    this.drawIdentity(set,style,spec);
    return set;
  }

  public extraTenantSet(style: StyleKey, spec: BuildingSpec, slotIdx: number): Record<ShopMatKey, THREE.Material> {
    const cacheKey = `${style}:extra:${slotIdx}`;
    const base = this.sets[style];
    let set = this.extraTenantSets.get(cacheKey);
    if (!set) {
      set = { ...base };
      for (const key of ['fasciaSign', 'bladeSign', 'noren', 'jpMenu'] as const) {
        const source = base[key] as THREE.MeshStandardMaterial;
        const mat = this.track(source.clone());
        const { width, height } = source.map!.image as HTMLCanvasElement;
        mat.map = createCanvasTexture(width, height, () => {});
        this.canvasTextures.push(mat.map as THREE.CanvasTexture);
        if (source.emissiveMap) mat.emissiveMap = mat.map;
        set[key] = mat;
      }
      this.extraTenantSets.set(cacheKey, set);
    }
    for (const key of ['fasciaSign', 'bladeSign', 'noren', 'jpMenu'] as const) {
      (set[key] as THREE.MeshStandardMaterial).emissiveIntensity = (base[key] as THREE.MeshStandardMaterial).emissiveIntensity;
    }
    this.drawIdentity(set, style, spec);
    return set;
  }

  private palettePool = new Map<string, THREE.Material>();

  private getPooledTint(
    base: THREE.MeshStandardMaterial,
    key: string,
    hex: string,
    scalar: number,
    trackEnv: boolean
  ): THREE.MeshStandardMaterial {
    let mat = this.palettePool.get(key) as THREE.MeshStandardMaterial | undefined;
    if (!mat) {
      mat = base.clone();
      mat.color.set(hex).multiplyScalar(scalar);
      if (trackEnv) {
        this.trackEnv(mat);
        if (this.currentEnvMap) mat.envMap = this.currentEnvMap;
      } else {
        this.track(mat);
      }
      this.palettePool.set(key, mat);
    }
    return mat;
  }

  private getPooledAwning(
    base: THREE.MeshStandardMaterial,
    key: string,
    palette: [string, string, string]
  ): THREE.MeshStandardMaterial {
    let mat = this.palettePool.get(key) as THREE.MeshStandardMaterial | undefined;
    if (!mat) {
      mat = this.track(base.clone());
      const img = base.map!.image as HTMLCanvasElement;
      const tex = createCanvasTexture(img.width, img.height, (ctx, w, h) =>
        drawStripedAwningCanvas(ctx, w, h, palette[0], palette[1], palette[2])
      );
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      this.canvasTextures.push(tex);
      mat.map = tex;
      this.palettePool.set(key, mat);
    }
    return mat;
  }

  private ensureSlotCanvasMat(
    set: Record<ShopMatKey, THREE.Material>,
    base: Record<ShopMatKey, THREE.Material>,
    key: 'fasciaSign' | 'bladeSign' | 'noren' | 'jpMenu' | 'hotelSign'
  ): THREE.MeshStandardMaterial {
    if (set[key] !== base[key]) return set[key] as THREE.MeshStandardMaterial;
    const src = base[key] as THREE.MeshStandardMaterial;
    const cloned = src.clone();
    const img = src.map!.image as HTMLCanvasElement;
    const tex = createCanvasTexture(img.width, img.height, () => {});
    this.canvasTextures.push(tex);
    cloned.map = tex;
    if (src.emissiveMap) cloned.emissiveMap = tex;
    if (key === 'fasciaSign') {
      this.trackEnv(cloned);
      this.fasciaMats.push(cloned);
      if (this.currentEnvMap) cloned.envMap = this.currentEnvMap;
    } else if (key === 'bladeSign') {
      this.trackEnv(cloned);
      this.bladeMats.push(cloned);
      if (this.currentEnvMap) cloned.envMap = this.currentEnvMap;
    } else {
      this.track(cloned);
    }
    set[key] = cloned;
    return cloned;
  }

  public getBuildingSet(style: StyleKey, spec: BuildingSpec, slotKey: string): Record<ShopMatKey, THREE.Material> {
    const cacheKey = `${style}:${slotKey}`;
    const base = this.sets[style];
    let set = this.buildingSets.get(cacheKey);
    if (!set) {
      set = { ...base };
      this.buildingSets.set(cacheKey, set);
    }

    // Pool curated regional swatches so neighboring buildings look varied while still batching draw calls
    const rng = seeded(spec.seed ^ 0x51a9c3);
    const weatherBucket = spec.weathering >= 45 ? 1 : 0;
    const weatherMul = weatherBucket ? 0.91 : 0.98;

    const wallSwatches =
      style === 'style-a'
        ? ['#f7f3eb', '#ede3d0', '#e5dcd0', '#f1e5cf']
        : style === 'style-b'
          ? ['#b46f5a', '#965645', '#bd8262', '#7a645a']
          : style === 'style-c'
            ? ['#d8dbe0', '#e4ddd1', '#bcc3cc', '#a9b1bc']
            : style === 'style-d'
              ? ['#d4cfc5', '#c1c6cf', '#beb6a8', '#8d96a3']
              : style === 'style-e'
                ? ['#f6efe2', '#efd9c2', '#e7cdb4', '#e3e8dc']
                : style === 'style-f'
                  ? ['#efd59e', '#e5bc84', '#c9ded2', '#e2b3a0']
                  : style === 'style-g'
                    ? ['#dddad0', '#d0cec7', '#dcd2c4', '#ced5d0']
                    : style === 'style-i'
                      ? ['#4e5866', '#3c4452', '#5b6574', '#4d4744']
                      : ['#d4723e', '#e7ae52', '#e09964', '#e8cda0'];
    const shopSwatches =
      style === 'style-a'
        ? ['#1e3f33', '#522229', '#1e2e47', '#323c3e']
        : style === 'style-b'
          ? ['#2a2f38', '#22382f', '#522624', '#263448']
          : style === 'style-c'
            ? ['#5c4330', '#3a3430', '#24354e', '#2e403b']
            : style === 'style-d'
              ? ['#252a33', '#2d2823', '#1d2b3a', '#35322e']
              : style === 'style-e'
                ? ['#9a5838', '#2c666d', '#9b4a34', '#566d54']
                : style === 'style-f'
                  ? ['#1b5a5c', '#7d2a27', '#234069', '#2b593c']
                  : style === 'style-g'
                    ? ['#32363c', '#263a54', '#403434', '#2b3b36']
                    : style === 'style-i'
                      ? ['#1b232e', '#222c38', '#2b242c', '#182c32']
                      : ['#8396a3', '#6b4632', '#314c3a', '#6c2a24'];
    const awningPalettes: [string, string, string][] =
      style === 'style-a'
        ? [
            ['#224c3d', '#f5eee0', '#d5b97d'],
            ['#6c242c', '#f5eee0', '#d8bc82'],
            ['#1f3352', '#f3eee4', '#cbb382'],
            ['#344736', '#f4ede0', '#d2b87e'],
          ]
        : style === 'style-b'
          ? [
              ['#a8442a', '#f4ede2', '#35373e'],
              ['#243b32', '#f1ece0', '#c7a76c'],
              ['#273345', '#f2ede4', '#b88c5c'],
              ['#6b2826', '#f4ede2', '#2a2d33'],
            ]
          : style === 'style-c'
            ? [
                ['#203454', '#f3ede0', '#c7a96f'],
                ['#5a3428', '#f3ece0', '#c6a574'],
                ['#2b453a', '#f2ede2', '#bfa573'],
                ['#6c2c2c', '#f4ede0', '#c8aa74'],
              ]
            : style === 'style-d'
              ? [
                  ['#1e2836', '#ebe4d6', '#c9a65e'],
                  ['#20382e', '#ede6d8', '#c8aa66'],
                  ['#382124', '#f0e8da', '#cfa866'],
                  ['#2a2e35', '#e8e2d6', '#b89b62'],
                ]
              : style === 'style-e'
                ? [
                    ['#b85432', '#fbf4e6', '#2e6f73'],
                    ['#2a6c75', '#fbf4e6', '#d69f4c'],
                    ['#547352', '#faf3e4', '#c96f44'],
                    ['#c48636', '#fcf5e6', '#2f5f63'],
                  ]
                : style === 'style-f'
                  ? [
                      ['#1a5a5c', '#f8ebd0', '#d98a2b'],
                      ['#992e28', '#f9eccf', '#e0a538'],
                      ['#244675', '#f7ead2', '#d6922c'],
                      ['#c97b24', '#faf0d8', '#1d585a'],
                    ]
                  : style === 'style-g'
                    ? [
                        ['#254a78', '#f2f3f5', '#c9382b'],
                        ['#9c2822', '#f5eee2', '#d8a642'],
                        ['#265848', '#f0f3f1', '#c8b482'],
                        ['#3b424c', '#eceef0', '#c9382b'],
                      ]
                    : style === 'style-i'
                      ? [
                          ['#141b24', '#1b2430', '#2ad8ff'],
                          ['#181e28', '#222a36', '#ffb84d'],
                          ['#151c22', '#1e2832', '#38e8c8'],
                          ['#1b1d26', '#252834', '#ff5244'],
                        ]
                      : [
                          ['#6c2422', '#f6ecd8', '#d4b16a'],
                          ['#284b36', '#f5ecd8', '#c99b52'],
                          ['#8c3e26', '#f7eedc', '#2e4d3a'],
                          ['#b3682e', '#f8f0df', '#5c221d'],
                        ];

    const wi = Math.floor(rng() * wallSwatches.length);
    const si = Math.floor(rng() * shopSwatches.length);
    const ai = Math.floor(rng() * awningPalettes.length);

    set.upperWall = this.getPooledTint(
      base.upperWall as THREE.MeshStandardMaterial,
      `${style}:wall:${wi}:${weatherBucket}`,
      wallSwatches[wi],
      weatherMul,
      false
    );
    set.shopfront = this.getPooledTint(
      base.shopfront as THREE.MeshStandardMaterial,
      `${style}:shop:${si}:${weatherBucket}`,
      shopSwatches[si],
      weatherMul,
      true
    );
    set.awning = this.getPooledAwning(
      base.awning as THREE.MeshStandardMaterial,
      `${style}:awning:${ai}`,
      awningPalettes[ai]
    );
    set.trim = base.trim;
    set.cornice = base.cornice;

    // Lazily allocate & draw ONLY the sign canvases this building actually uses
    if (spec.type === 'Hotel') {
      const hotelMat = this.ensureSlotCanvasMat(set, base, 'hotelSign');
      const hotelNames =
        style === 'style-a'
          ? ['H Ô T E L   ·   L U N E', 'H Ô T E L   ·   M A R A I S', 'H Ô T E L   ·   V E N D Ô M E', 'H Ô T E L   ·   B E L L E V U E']
          : style === 'style-b'
            ? ['H O T E L   ·   M E R C E R', 'H O T E L   ·   C R O S B Y', 'H O T E L   ·   L U D L O W', 'H O T E L   ·   B O W E R Y']
            : style === 'style-c'
              ? ['H O T E L   ·   A O I', 'H O T E L   ·   S A K U R A', 'H O T E L   ·   G I N Z A', 'H O T E L   ·   A O Y A M A']
              : style === 'style-d'
                ? ['T H E   L E X I N G T O N', 'T H E   V A N D E R B I L T', 'H O T E L   B R Y A N T', 'T H E   M A D I S O N']
                : style === 'style-e'
                  ? ['H O T E L   S O L A N A', 'L A U R E L   I N N', 'C A S A   P A L M A', 'T H E   V E N T U R A']
                  : style === 'style-f'
                    ? ['कोलाबा पॅलेस हॉटेल', 'हॉटेल मरीन ड्राईव्ह', 'काला घोडा इन', 'मुंबई ग्रँड हॉटेल']
                    : style === 'style-g'
                      ? ['和 平 大 酒 店', '东 方 宾 馆', '幸 福 饭 店', '长 安 酒 店']
                      : ['H O T E L   ·   R O M A', 'P A L A Z Z O   N A V O N A', 'V I L L A   B O R G H E S E', 'G R A N D   T R A S T E V E R E'];
      const hTex = hotelMat.map as THREE.CanvasTexture;
      const hc = hTex.image as HTMLCanvasElement;
      const hctx = hc.getContext('2d')!;
      hctx.fillStyle = '#202525';
      hctx.fillRect(0, 0, hc.width, hc.height);
      hctx.fillStyle = '#ffdfa1';
      hctx.font = style === 'style-f' ? 'bold 64px "Noto Sans Devanagari", "Kohinoor Devanagari", sans-serif' : '68px Georgia,serif';
      hctx.textAlign = 'center';
      const title = hotelNames[Math.floor(seeded(spec.seed + 19)() * hotelNames.length)];
      hctx.fillText(title, hc.width / 2, 88, hc.width * 0.91);
      hTex.needsUpdate = true;
    }

    if (spec.neon && spec.neon !== 'Off') {
      if (set.neonPanel === base.neonPanel) {
        const neonSrc = base.neonPanel as THREE.MeshBasicMaterial;
        const neonClone = this.track(neonSrc.clone());
        const neonImg = neonSrc.map!.image as HTMLCanvasElement;
        const neonTex = createCanvasTexture(neonImg.width, neonImg.height, () => {});
        this.canvasTextures.push(neonTex);
        neonClone.map = neonTex;
        set.neonPanel = neonClone;
      }
      const nMap = (set.neonPanel as THREE.MeshBasicMaterial).map!;
      drawNeon((nMap.image as HTMLCanvasElement).getContext('2d')!, spec, style);
      nMap.needsUpdate = true;
    }

    if (spec.business !== 'None') {
      const fasciaMat = this.ensureSlotCanvasMat(set, base, 'fasciaSign');
      const bladeMat = this.ensureSlotCanvasMat(set, base, 'bladeSign');
      fasciaMat.emissiveIntensity = (base.fasciaSign as THREE.MeshStandardMaterial).emissiveIntensity;
      bladeMat.emissiveIntensity = (base.bladeSign as THREE.MeshStandardMaterial).emissiveIntensity;
      if (style === 'style-c' && ['Ramen shop', 'Sushi bar', 'Izakaya'].includes(spec.business)) {
        this.ensureSlotCanvasMat(set, base, 'noren');
        this.ensureSlotCanvasMat(set, base, 'jpMenu');
      }
      this.drawIdentity(set, style, spec);
    }

    return set;
  }

  public getBuildingTenantSet(style: StyleKey, spec: BuildingSpec, slotKey: string): Record<ShopMatKey, THREE.Material> {
    return this.getBuildingSet(style, spec, `${slotKey}:second`);
  }

  /**
   * Pooled material set for settlements (villages/towns/cities): reuses signage & neon canvases
   * by (type, business, neon, variant) so 60–150+ buildings batch into a compact set of draw calls.
   */
  public getSettlementBuildingSet(style: StyleKey, spec: BuildingSpec): Record<ShopMatKey, THREE.Material> {
    const variant = Math.abs(spec.seed) % 3;
    const isHotel = spec.type === 'Hotel' ? 'H' : 'B';
    const hasNeon = spec.neon && spec.neon !== 'Off' ? 'N' : '0';
    const pooledKey = `settle:${isHotel}:${spec.business}:${hasNeon}:${variant}`;
    return this.getBuildingSet(style, spec, pooledKey);
  }

  private identityKey = '';
  private baseColors = new Map<THREE.MeshStandardMaterial, THREE.Color>();
  public applyIdentity(style:StyleKey,spec?:BuildingSpec,imperfection = 0.35):void {
    const key=style+JSON.stringify(spec??null)+':'+imperfection.toFixed(2);
    if(this.identityKey===key)return;
    this.identityKey=key;
    const set=this.sets[style];
    for(const [m,c] of this.baseColors)m.color.copy(c);
    const impFactor = 1 - Math.max(0, Math.min(1, imperfection)) * 0.14;
    for(const k of ['upperWall','shopfront','trim','cornice'] as ShopMatKey[]){
      const m=set[k] as THREE.MeshStandardMaterial;
      const baseCol=this.ensureBaseColor(m);
      if(spec){
        const r=seeded(spec.seed+k.length*37);
        m.color.copy(baseCol).multiplyScalar((.88+r()*.16)*(1-spec.weathering*.0017)*impFactor);
      } else {
        m.color.copy(baseCol).multiplyScalar(impFactor);
      }
    }
    if(style==='style-g'){
      const titles=['幸福公寓','和平大厦','阳光花园','东方广场'];
      const pick=titles[Math.floor(seeded((spec?.seed??17)+99)()*titles.length)];
      const rtMap=(set.rooftopSign as THREE.MeshStandardMaterial).map as THREE.CanvasTexture;
      const rc=rtMap.image as HTMLCanvasElement;
      drawRooftopChineseSignCanvas(rc.getContext('2d')!,rc.width,rc.height,pick);
      rtMap.needsUpdate=true;
    }
    if(spec?.neon && spec.neon!=='Off'){
      const map=(set.neonPanel as THREE.MeshBasicMaterial).map!;
      drawNeon((map.image as HTMLCanvasElement).getContext('2d')!,spec,style);
      map.needsUpdate=true;
    }
    this.drawIdentity(set,style,spec);
  }
  private drawIdentity(set:Record<ShopMatKey,THREE.Material>,style:StyleKey,spec?:BuildingSpec){
    const fascia=(set.fasciaSign as THREE.MeshStandardMaterial).map as THREE.CanvasTexture;
    const blade=(set.bladeSign as THREE.MeshStandardMaterial).map as THREE.CanvasTexture;
    const fc=fascia.image as HTMLCanvasElement,bc=blade.image as HTMLCanvasElement;
    const ctx=fc.getContext('2d')!, bctx=bc.getContext('2d')!;
    if(!spec){drawFasciaSignCanvas(ctx,fc.width,fc.height,style);drawBladeSignCanvas(bctx,bc.width,bc.height,style);}
    else {
      const {name,label,color}=signIdentity(spec,style);
      const draw=(c:CanvasRenderingContext2D,w:number,h:number,isBlade:boolean)=>{
        c.fillStyle=color;c.fillRect(0,0,w,h);
        c.strokeStyle='#e9d5a9';c.lineWidth=5;c.strokeRect(12,12,w-24,h-24);
        if(spec.business==='Convenience store'){c.fillStyle='#ebc161';c.fillRect(0,0,w,h*.12);c.fillStyle='#d75841';c.fillRect(0,h*.88,w,h*.12);}
        c.fillStyle='#fff6e7';c.textAlign='center';c.textBaseline='middle';
        c.font='700 '+Math.round(h*(isBlade?.14:.28))+'px sans-serif';c.fillText(label,w/2,h*.43,w*.88);
        c.font='500 '+Math.round(h*(isBlade?.09:.15))+'px sans-serif';c.fillText(name,w/2,h*.72,w*.82);
      };
      draw(ctx,fc.width,fc.height,false);draw(bctx,bc.width,bc.height,true);
    }
    const noren=(set.noren as THREE.MeshStandardMaterial).map as THREE.CanvasTexture;
    const nc=noren.image as HTMLCanvasElement,nctx=nc.getContext('2d')!;
    const menu=(set.jpMenu as THREE.MeshStandardMaterial).map as THREE.CanvasTexture;
    const mc=menu.image as HTMLCanvasElement,mctx=mc.getContext('2d')!;
    if(spec && style==='style-c' && ['Ramen shop','Sushi bar','Izakaya'].includes(spec.business)){
      const {label}=signIdentity(spec,style),ramen=spec.business==='Ramen shop',sushi=spec.business==='Sushi bar';
      // Three panels share one continuous Japanese word, with no coffee branding.
      nctx.fillStyle=ramen?'#ac271a':sushi?'#34455d':'#833c2c';nctx.fillRect(0,0,nc.width,nc.height);
      nctx.fillStyle='#f7eedd';nctx.textAlign='center';nctx.textBaseline='middle';
      if(spec.signage!==false){
        const glyphs=Array.from(label);
        nctx.font='bold 152px serif';
        glyphs.forEach((glyph,i)=>nctx.fillText(glyph,nc.width*(i+.5)/glyphs.length,nc.height*.49,nc.width*.78/glyphs.length));
      }
      nctx.strokeStyle='#e4d4ad';nctx.lineWidth=4;nctx.beginPath();nctx.moveTo(10,nc.height*.80);nctx.lineTo(nc.width-10,nc.height*.80);nctx.stroke();
      mctx.fillStyle='#e9dfc7';mctx.fillRect(0,0,mc.width,mc.height);
      mctx.fillStyle='#252522';mctx.textAlign='center';mctx.textBaseline='middle';mctx.font='bold 35px sans-serif';mctx.fillText(label,mc.width/2,45,mc.width*.92);
      const rows=ramen?['醤油ラーメン','味噌ラーメン','塩ラーメン','餃子']:sushi?['にぎり','まぐろ','おまかせ','味噌汁']:['焼き鳥','枝豆','唐揚げ','お酒'];
      rows.forEach((item,i)=>{
        const y=108+i*91;
        mctx.fillStyle='#8d342b';mctx.beginPath();mctx.arc(45,y,24,0,Math.PI*2);mctx.fill();
        mctx.fillStyle='#f2d49b';mctx.beginPath();mctx.ellipse(45,y-3,16,10,0,0,Math.PI*2);mctx.fill();
        mctx.fillStyle='#282723';mctx.textAlign='left';mctx.font='bold 20px sans-serif';mctx.fillText(item,80,y-12,160);
        mctx.font='18px sans-serif';mctx.fillText('¥'+(ramen?850+i*100:600+i*180),80,y+18);
      });
      mctx.strokeStyle='#a48a70';mctx.strokeRect(6,6,mc.width-12,mc.height-12);
      // High contrast, large shop-name lettering in place of a gilded cafe sign.
      ctx.fillStyle=ramen?'#a82d23':sushi?'#e9dfc7':'#42342d';ctx.fillRect(0,0,fc.width,fc.height);
      ctx.fillStyle=sushi?'#20272b':'#fff3d8';ctx.textAlign='center';ctx.textBaseline='middle';
      ctx.font='900 '+Math.round(fc.height*.49)+'px sans-serif';ctx.fillText(label,fc.width*.50,fc.height*.43,fc.width*.88);
      ctx.font='600 '+Math.round(fc.height*.16)+'px sans-serif';ctx.fillText(signIdentity(spec,style).name,fc.width*.5,fc.height*.83,fc.width*.9);
      if(ramen){
        ctx.fillStyle='#eed3a0';ctx.fillRect(0,0,fc.width,fc.height);
        const grain=seeded(spec.seed);
        for(let i=0;i<480;i++){
          ctx.fillStyle='rgba(103,51,18,.09)';
          ctx.fillRect(grain()*fc.width,grain()*fc.height,grain()*440,1+grain()*2);
        }
        ctx.fillStyle='#241915';ctx.font='900 216px "Noto Serif CJK JP",serif';
        ctx.fillText('中華そば',535,126,715);
        ctx.fillStyle='#ae2e18';ctx.fillRect(909,135,76,80);
        ctx.fillStyle='#ffefd3';ctx.font='bold 56px serif';ctx.fillText('麺',947,172);
      }
    }else drawNorenCanvas(nctx,nc.width,nc.height);
    noren.needsUpdate=true;menu.needsUpdate=true;
    fascia.needsUpdate=true;blade.needsUpdate=true;
  }

  public setEnvironmentMap(envMap: THREE.Texture | null): void {
    this.currentEnvMap = envMap;
    for (const m of this.envTargets) {
      m.envMap = envMap;
      m.needsUpdate = true;
    }
    for (const g of this.vitrineGlassMats) {
      g.envMap = envMap;
      g.needsUpdate = true;
    }
    for (const g of this.upperGlassMats) {
      g.envMap = envMap;
      g.needsUpdate = true;
    }
  }

  public applyMood(lighting: LightingKey): void {
    const isMorning = lighting === 'mood-a';
    const isApero = lighting === 'mood-b';
    const isEvening = lighting === 'mood-c';

    // CRITICAL: keep vitrine glass envMapIntensity LOW (0.22) at evening so the warm 3D café interior shines crystal-clear!
    const vitrineEnv = isEvening ? 0.22 : isApero ? 0.64 : 0.56;
    const upperEnv = isEvening ? 0.28 : isApero ? 0.92 : 0.82;
    for (const g of this.vitrineGlassMats) g.envMapIntensity = vitrineEnv;
    for (const g of this.upperGlassMats) g.envMapIntensity = upperEnv;

    const fasciaGlow = isEvening ? 1.45 : isApero ? 0.48 : 0.12;
    for (const m of this.fasciaMats) m.emissiveIntensity = fasciaGlow;

    const bladeGlow = isEvening ? 1.12 : isApero ? 0.55 : 0.16;
    for (const m of this.bladeMats) m.emissiveIntensity = bladeGlow;

    const bulbGlow = isEvening ? 3.2 : isApero ? 1.5 : 0.85;
    for (const m of this.warmGlowMats) m.emissiveIntensity = bulbGlow;

    const globeGlow = isEvening ? 3.3 : isApero ? 1.15 : 0.22;
    for (const m of this.lampGlobeMats) m.emissiveIntensity = globeGlow;

    // Warm cozy illuminated interior walls/ceiling/floor at evening so the whole café glows warmly inside
    const wallGlow = isEvening ? 0.58 : isApero ? 0.22 : 0.08;
    const ceilGlow = isEvening ? 0.72 : isApero ? 0.28 : 0.14;
    const floorGlow = isEvening ? 0.34 : isApero ? 0.12 : 0.04;
    for (const m of this.interiorWallMats) m.emissiveIntensity = wallGlow;
    for (const m of this.interiorCeilMats) m.emissiveIntensity = ceilGlow;
    for (const m of this.interiorFloorMats) m.emissiveIntensity = floorGlow;

    // Upper apartment windows: cozy warm glow in some rooms at night
    const upWarm = isEvening ? 1.45 : isApero ? 0.38 : 0.1;
    const upDim = isEvening ? 0.16 : isApero ? 0.06 : 0.02;
    for (const m of this.upperWarmMats) m.emissiveIntensity = upWarm;
    for (const m of this.upperDimMats) m.emissiveIntensity = upDim;

    // Subtle after-rain wet-asphalt reflection sheen in Evening mode so neon & streetlamps shimmer on the road
    const roadRough = isEvening ? 0.42 : isApero ? 0.78 : 0.86;
    const roadEnv = isEvening ? 1.45 : isApero ? 0.60 : 0.45;
    for (const m of this.streetMats) {
      m.roughness = roadRough;
      m.envMapIntensity = roadEnv;
    }

    void isMorning;
  }

  public dispose(): void {
    this.texMgr.dispose();
    for (const t of this.canvasTextures) t.dispose();
    this.leafTextures.map.dispose();
    this.leafTextures.normalMap.dispose();
    this.leafTextures.roughnessMap.dispose();
    for (const m of this.allMaterials) m.dispose();
  }
}
