import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { DOWN_FRAGMENT, FINAL_FRAGMENT, NOOK_FRAGMENT, SCREEN_VERTEX, UP_FRAGMENT } from './postShaders';

const BLOOM_LEVELS = 5;
const SAMPLES = 4;
const BLOOM_KEEP = 1.05;
const BLOOM_POWER = 0.32;

const screenMaterial = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, extra: THREE.ShaderMaterialParameters = {}) =>
  new THREE.ShaderMaterial({ vertexShader: SCREEN_VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false, ...extra });
const halfFloat = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });

const createPipeline = () => {
  const scene = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: SAMPLES, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) });
  const nook = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  const levels = Array.from({ length: BLOOM_LEVELS }, halfFloat);
  const materials = {
    nook: screenMaterial(NOOK_FRAGMENT, { depth: { value: scene.depthTexture }, lens: { value: new THREE.Vector4() }, texel: { value: new THREE.Vector2() } }),
    down: screenMaterial(DOWN_FRAGMENT, { image: { value: null }, texel: { value: new THREE.Vector2() }, keep: { value: 0 } }),
    up: screenMaterial(UP_FRAGMENT, { image: { value: null }, texel: { value: new THREE.Vector2() } }, { blending: THREE.AdditiveBlending, transparent: true }),
    final: screenMaterial(FINAL_FRAGMENT, {
      image: { value: scene.texture }, bloom: { value: levels[0]!.texture }, nook: { value: nook.texture }, nookTexel: { value: new THREE.Vector2() }, glow: { value: BLOOM_POWER },
    }, { toneMapped: true }),
  };
  const quad = new FullScreenQuad();

  const resize = (w: number, h: number) => {
    if (scene.width === w && scene.height === h) return;
    scene.setSize(w, h);
    nook.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1));
    levels.forEach((level, i) => level.setSize(Math.max(1, w >> (i + 1)), Math.max(1, h >> (i + 1))));
    (materials.nook.uniforms.texel!.value as THREE.Vector2).set(1 / w, 1 / h);
    (materials.final.uniforms.nookTexel!.value as THREE.Vector2).set(1 / nook.width, 1 / nook.height);
  };
  const pass = (gl: THREE.WebGLRenderer, material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null) => {
    quad.material = material;
    gl.setRenderTarget(target);
    quad.render(gl);
  };
  const feed = (material: THREE.ShaderMaterial, from: THREE.WebGLRenderTarget) => {
    material.uniforms.image!.value = from.texture;
    (material.uniforms.texel!.value as THREE.Vector2).set(1 / from.width, 1 / from.height);
  };
  const bloom = (gl: THREE.WebGLRenderer) => {
    levels.forEach((level, i) => {
      feed(materials.down, i ? levels[i - 1]! : scene);
      materials.down.uniforms.keep!.value = i ? 0 : BLOOM_KEEP;
      pass(gl, materials.down, level);
    });
    for (let i = BLOOM_LEVELS - 1; i > 0; i -= 1) {
      feed(materials.up, levels[i]!);
      pass(gl, materials.up, levels[i - 1]!);
    }
  };
  return {
    render: (gl: THREE.WebGLRenderer, world: THREE.Scene, camera: THREE.PerspectiveCamera) => {
      const size = gl.getDrawingBufferSize(new THREE.Vector2());
      resize(size.x, size.y);
      const tall = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
      (materials.nook.uniforms.lens!.value as THREE.Vector4).set(camera.near, camera.far, tall * camera.aspect, tall);
      gl.setRenderTarget(scene);
      gl.render(world, camera);
      const wasAutoClear = gl.autoClear;
      gl.autoClear = false;
      pass(gl, materials.nook, nook);
      bloom(gl);
      pass(gl, materials.final, null);
      gl.autoClear = wasAutoClear;
    },
    dispose: () => {
      [scene, nook, ...levels].forEach((t) => t.dispose());
      scene.depthTexture?.dispose();
      Object.values(materials).forEach((m) => m.dispose());
      quad.dispose();
    },
  };
};

/** 接管最后的绘制：场景先画进高动态范围画布，再合成到屏幕 */
export const PostPipeline = () => {
  const pipeline = useMemo(createPipeline, []);
  const gl = useThree((s) => s.gl);
  useEffect(() => () => {
    gl.setRenderTarget(null);
    pipeline.dispose();
  }, [pipeline, gl]);
  useFrame(({ scene, camera }) => pipeline.render(gl, scene, camera as THREE.PerspectiveCamera), 1);
  return null;
};
