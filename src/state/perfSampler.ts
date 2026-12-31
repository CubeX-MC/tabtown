import { useFrame, useThree } from '@react-three/fiber';
import { useState } from 'react';
import { actors } from './actors';
import { useTownStore } from './useTownStore';

export interface PerfSnapshot {
  fps: number;
  frameMs: number;
  worstMs: number;
  drawCalls: number;
  triangles: number;
  programs: number;
  geometries: number;
  textures: number;
  actors: number;
  artifacts: number;
}

export const perfSnapshot: PerfSnapshot = {
  fps: 0, frameMs: 0, worstMs: 0, drawCalls: 0, triangles: 0, programs: 0, geometries: 0, textures: 0, actors: 0, artifacts: 0,
};

const SAMPLE_MS = 500;

/** 在 Canvas 内采样帧率与 WebGLRenderer.info；只写模块对象，不触发 React 渲染。 */
export const PerfSampler = () => {
  const gl = useThree((s) => s.gl);
  const [sample] = useState(() => ({ last: performance.now(), since: performance.now(), frames: 0, worst: 0 }));
  useFrame(() => {
    const now = performance.now();
    const gap = now - sample.last;
    sample.last = now;
    // 标签页切回来后第一帧的 gap 很大，重新开始采样以免污染数字
    if (gap > 2000) {
      sample.since = now;
      sample.frames = 0;
      sample.worst = 0;
      return;
    }
    sample.frames += 1;
    if (gap > sample.worst) sample.worst = gap;
    const elapsed = now - sample.since;
    if (elapsed < SAMPLE_MS) return;
    perfSnapshot.fps = Math.round((sample.frames * 1000) / elapsed);
    perfSnapshot.frameMs = Number((elapsed / sample.frames).toFixed(1));
    perfSnapshot.worstMs = Number(sample.worst.toFixed(1));
    const info = gl.info;
    perfSnapshot.drawCalls = info.render.calls;
    perfSnapshot.triangles = info.render.triangles;
    perfSnapshot.programs = info.programs?.length ?? 0;
    perfSnapshot.geometries = info.memory.geometries;
    perfSnapshot.textures = info.memory.textures;
    perfSnapshot.actors = actors.size;
    perfSnapshot.artifacts = useTownStore.getState().artifacts.length;
    sample.since = now;
    sample.frames = 0;
    sample.worst = 0;
  });
  return null;
};
