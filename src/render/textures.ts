import * as THREE from 'three';

type TextureKey = 'brick' | 'wood' | 'slate' | 'stone' | 'ballast' | 'window';

const cache = new Map<TextureKey, THREE.CanvasTexture>();

function makeCanvasTexture(
  key: TextureKey,
  size: number,
  draw: (ctx: CanvasRenderingContext2D, size: number) => void,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture | null {
  const existing = cache.get(key);
  if (existing) return existing;
  if (typeof document === 'undefined') return null;

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  draw(ctx, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  cache.set(key, tex);
  return tex;
}

export function getBrickTexture(): THREE.CanvasTexture | null {
  return makeCanvasTexture(
    'brick',
    128,
    (ctx, s) => {
      ctx.fillStyle = '#c9bfae';
      ctx.fillRect(0, 0, s, s);
      const rows = 8;
      const cols = 4;
      const rh = s / rows;
      const cw = s / cols;
      const tones = ['#944133', '#87392c', '#a14b3b', '#7b3428', '#994737'];
      for (let r = 0; r < rows; r++) {
        const offset = (r % 2) * (cw * 0.5);
        for (let c = -1; c <= cols; c++) {
          ctx.fillStyle = tones[Math.abs(r * 7 + c * 11) % tones.length];
          ctx.fillRect(c * cw + offset + 1.5, r * rh + 1.5, cw - 3, rh - 3);
        }
      }
    },
    2,
    2
  );
}

export function getWoodPlankTexture(): THREE.CanvasTexture | null {
  return makeCanvasTexture(
    'wood',
    128,
    (ctx, s) => {
      ctx.fillStyle = '#735032';
      ctx.fillRect(0, 0, s, s);
      const planks = 6;
      const pw = s / planks;
      const shades = ['#6d4c30', '#7b5636', '#654428', '#755233'];
      for (let i = 0; i < planks; i++) {
        ctx.fillStyle = shades[i % shades.length];
        ctx.fillRect(0, i * pw + 1, s, pw - 2);
        ctx.fillStyle = 'rgba(42, 26, 14, 0.25)';
        ctx.fillRect(0, i * pw + pw * 0.45, s, 1.5);
      }
    },
    1,
    1
  );
}

export function getSlateRoofTexture(): THREE.CanvasTexture | null {
  return makeCanvasTexture(
    'slate',
    128,
    (ctx, s) => {
      ctx.fillStyle = '#333b44';
      ctx.fillRect(0, 0, s, s);
      const rows = 8;
      const cols = 6;
      const rh = s / rows;
      const cw = s / cols;
      const shades = ['#3a434d', '#434d58', '#2f3740', '#3f4852'];
      for (let r = 0; r < rows; r++) {
        const off = (r % 2) * (cw * 0.5);
        for (let c = -1; c <= cols; c++) {
          ctx.fillStyle = shades[Math.abs(r * 5 + c * 9) % shades.length];
          ctx.fillRect(c * cw + off + 1, r * rh + 1, cw - 2, rh - 2);
        }
      }
    },
    2,
    2
  );
}

export function getStoneMasonryTexture(): THREE.CanvasTexture | null {
  return makeCanvasTexture(
    'stone',
    128,
    (ctx, s) => {
      ctx.fillStyle = '#6f6b63';
      ctx.fillRect(0, 0, s, s);
      const rows = 6;
      const cols = 4;
      const rh = s / rows;
      const cw = s / cols;
      const shades = ['#89857c', '#7c7870', '#928e85', '#827e75'];
      for (let r = 0; r < rows; r++) {
        const off = (r % 2) * (cw * 0.45);
        for (let c = -1; c <= cols; c++) {
          ctx.fillStyle = shades[Math.abs(r * 3 + c * 7) % shades.length];
          ctx.fillRect(c * cw + off + 1.5, r * rh + 1.5, cw - 3, rh - 3);
        }
      }
    },
    2,
    2
  );
}

export function getBallastTexture(): THREE.CanvasTexture | null {
  return makeCanvasTexture(
    'ballast',
    128,
    (ctx, s) => {
      ctx.fillStyle = '#7e766b';
      ctx.fillRect(0, 0, s, s);
      const specks = ['#676057', '#948c80', '#5a534b', '#a39b8e'];
      let h = 1337;
      for (let i = 0; i < 420; i++) {
        h = (h * 1664525 + 1013904223) >>> 0;
        const x = (h % s);
        const y = ((h >>> 8) % s);
        const r = 1 + ((h >>> 16) % 3);
        ctx.fillStyle = specks[i % specks.length];
        ctx.fillRect(x, y, r, r);
      }
    },
    1,
    4
  );
}

export function getWarmWindowTexture(): THREE.CanvasTexture | null {
  return makeCanvasTexture(
    'window',
    64,
    (ctx, s) => {
      ctx.fillStyle = '#ffcb6b';
      ctx.fillRect(0, 0, s, s);
      ctx.fillStyle = '#ffd98e';
      ctx.fillRect(6, 6, s - 12, s - 12);
      // Window mullions
      ctx.fillStyle = '#402c1b';
      ctx.fillRect(s * 0.46, 0, s * 0.08, s);
      ctx.fillRect(0, s * 0.46, s, s * 0.08);
      ctx.strokeStyle = '#362516';
      ctx.lineWidth = 4;
      ctx.strokeRect(2, 2, s - 4, s - 4);
    },
    1,
    1
  );
}
