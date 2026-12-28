import * as THREE from 'three';
import { mulberry32 } from './random';

/**
 * 超高画质共用的噪声图：四个通道各是一种首尾相接的纹理，带多级缩略，远处不会闪烁。
 * r、g 为两张互不相关的云状噪声，b 为龟裂状的格子，a 为细颗粒。现场算出，不下载图片。
 */
export const GRAIN_SIZE = 256;

const smooth = (t: number) => t * t * (3 - 2 * t);
/** 一行或一列上每个像素落在哪两个格点之间、偏向哪边；整张图共用，省得逐像素重算 */
const axisOf = (size: number, period: number) => {
  const at = Float64Array.from({ length: size }, (_, i) => (i / size) * period);
  const low = Uint16Array.from(at, Math.floor);
  return { low, high: low.map((i) => (i + 1) % period), mix: at.map((v, i) => smooth(v - low[i]!)) };
};
/** 把一层以 period 为周期的格点噪声按 weight 叠进 out */
const addLattice = (out: Float32Array, size: number, seed: number, period: number, weight: number): void => {
  const knots = Float32Array.from({ length: period * period }, mulberry32(seed));
  const { low, high, mix } = axisOf(size, period);
  for (let y = 0, i = 0; y < size; y += 1) {
    const [top, bottom, fy] = [low[y]! * period, high[y]! * period, mix[y]!];
    for (let x = 0; x < size; x += 1, i += 1) {
      const [l, r, fx] = [low[x]!, high[x]!, mix[x]!];
      const upper = knots[top + l]! * (1 - fx) + knots[top + r]! * fx;
      const lower = knots[bottom + l]! * (1 - fx) + knots[bottom + r]! * fx;
      out[i]! += (upper * (1 - fy) + lower * fy) * weight;
    }
  }
};
const layered = (size: number, seed: number, period: number, octaves: number): Float32Array => {
  const out = new Float32Array(size * size);
  for (let i = 0; i < octaves; i += 1) addLattice(out, size, seed + i * 31, period << i, 0.55 ** i);
  return out;
};
/** 到最近格心的距离 */
const cells = (size: number, seed: number, period: number): Float32Array => {
  const spots = Float64Array.from({ length: period * period * 2 }, mulberry32(seed));
  const nearest = (x: number, y: number): number => {
    const [ix, iy] = [Math.floor(x), Math.floor(y)];
    let best = Infinity;
    for (let cy = iy - 1; cy <= iy + 1; cy += 1) for (let cx = ix - 1; cx <= ix + 1; cx += 1) {
      const spot = (((cy + period) % period) * period + ((cx + period) % period)) * 2;
      const dx = cx + spots[spot]! - x;
      const dy = cy + spots[spot + 1]! - y;
      best = Math.min(best, dx * dx + dy * dy);
    }
    return Math.sqrt(best);
  };
  return Float32Array.from({ length: size * size }, (_, i) => nearest(((i % size) / size) * period, (Math.floor(i / size) / size) * period));
};
/** 拉伸到 0..255，写进第 channel 个通道 */
const pour = (pixels: Uint8Array, raw: Float32Array, channel: number): void => {
  let [low, high] = [Infinity, -Infinity];
  for (const v of raw) {
    low = Math.min(low, v);
    high = Math.max(high, v);
  }
  for (let i = 0; i < raw.length; i += 1) pixels[i * 4 + channel] = Math.round(((raw[i]! - low) / (high - low)) * 255);
};

export const grainPixels = (size = GRAIN_SIZE): Uint8Array<ArrayBuffer> => {
  const pixels = new Uint8Array(size * size * 4);
  [layered(size, 11, 6, 5), layered(size, 97, 6, 5), cells(size, 53, 14), layered(size, 211, 64, 2)].forEach((raw, channel) => pour(pixels, raw, channel));
  return pixels;
};

let shared: THREE.DataTexture | null = null;
export const grainTexture = (): THREE.DataTexture => {
  shared ??= Object.assign(new THREE.DataTexture(grainPixels(), GRAIN_SIZE, GRAIN_SIZE), {
    wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter,
    generateMipmaps: true, anisotropy: 4, needsUpdate: true,
  });
  return shared;
};
