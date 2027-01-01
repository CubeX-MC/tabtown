import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { air, sunlight } from './atmosphere';
import { grainTexture } from './noiseTexture';
import { BLEND_FRAGMENT, DOWN_FRAGMENT, FINAL_FRAGMENT, NOOK_FRAGMENT, SCREEN_VERTEX, SHAFT_FRAGMENT, UP_FRAGMENT } from './postShaders';

const BLOOM_LEVELS = 4;
const SAMPLES = 2;
const BLOOM_KEEP = 0.88;
const BLOOM_POWER = 0.2;
/** 光束的浓度：太阳越低越明显 */
const MIST_LOW = 1.7;
const MIST_HIGH = 0.42;

const screenMaterial = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, extra: THREE.ShaderMaterialParameters = {}) =>
  new THREE.ShaderMaterial({ vertexShader: SCREEN_VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false, ...extra });
const halfFloat = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });

const createTargets = () => ({
  scene: new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: SAMPLES, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) }),
  nook: halfFloat(), shaft: halfFloat(), lit: halfFloat(), levels: Array.from({ length: BLOOM_LEVELS }, halfFloat),
});
type Targets = ReturnType<typeof createTargets>;

const createMaterials = ({ scene, nook, shaft, lit, levels }: Targets) => {
  // 几个通道都要由深度还原位置，共用同一组参数
  const space = { depth: { value: scene.depthTexture }, lens: { value: new THREE.Vector4() }, texel: { value: new THREE.Vector2() }, eyeMatrix: { value: new THREE.Matrix4() } };
  const beam = { value: new THREE.Color() };
  const mist = { value: 1 };
  const lightRay = { value: new THREE.Vector4() };
  return {
    space, beam, mist, lightRay,
    nook: screenMaterial(NOOK_FRAGMENT, { ...space, lightRay, image: { value: scene.texture } }),
    shaft: screenMaterial(SHAFT_FRAGMENT, { ...space, shade: { value: null }, shadeMatrix: { value: new THREE.Matrix4() }, orbWay: { value: new THREE.Vector3(0, 1, 0) }, mist, grain: { value: grainTexture() }, time: air.time }),
    blend: screenMaterial(BLEND_FRAGMENT, {
      ...space, image: { value: scene.texture }, nook: { value: nook.texture }, shaft: { value: shaft.texture }, halfTexel: { value: new THREE.Vector2() }, beam, viewMatrix_: { value: new THREE.Matrix4() },
      grain: { value: grainTexture() }, time: air.time, skyTop: air.skyTop, skyHorizon: air.skyHorizon, orbTint: air.orbTint, orbWay: air.orbWay, wet: air.wet,
    }),
    down: screenMaterial(DOWN_FRAGMENT, { image: { value: null }, texel: { value: new THREE.Vector2() }, keep: { value: 0 } }),
    up: screenMaterial(UP_FRAGMENT, { image: { value: null }, texel: { value: new THREE.Vector2() } }, { blending: THREE.AdditiveBlending, transparent: true }),
    final: screenMaterial(FINAL_FRAGMENT, {
      image: { value: lit.texture }, bloom: { value: levels[0]!.texture }, glow: { value: BLOOM_POWER }, warmth: { value: 1 },
    }, { toneMapped: true }),
  };
};
type Materials = ReturnType<typeof createMaterials>;

const resize = ({ scene, nook, shaft, lit, levels }: Targets, { space, blend }: Materials, w: number, h: number) => {
  if (scene.width === w && scene.height === h) return;
  const half = (size: number, times: number) => Math.max(1, size >> times);
  [scene, lit].forEach((t) => t.setSize(w, h));
  [nook, shaft].forEach((t) => t.setSize(half(w, 1), half(h, 1)));
  levels.forEach((level, i) => level.setSize(half(w, i + 1), half(h, i + 1)));
  space.texel.value.set(1 / w, 1 / h);
  (blend.uniforms.halfTexel!.value as THREE.Vector2).set(1 / nook.width, 1 / nook.height);
};

/** 每帧跟着镜头与太阳走的参数 */
const follow = ({ space, beam, mist, shaft, blend, final }: Materials, camera: THREE.PerspectiveCamera) => {
  const tall = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  space.lens.value.set(camera.near, camera.far, tall * camera.aspect, tall);
  space.eyeMatrix.value.copy(camera.matrixWorld);
  (blend.uniforms.viewMatrix_!.value as THREE.Matrix4).copy(camera.matrixWorldInverse);
  final.uniforms.warmth!.value = 1 - air.night.value * 0.7;
  const light = sunlight.current;
  if (!light) return;
  beam.value.copy(light.color).multiplyScalar(light.intensity * 0.5);
  const way = shaft.uniforms.orbWay!.value as THREE.Vector3;
  way.copy(light.position).sub(light.target.position).normalize();
  mist.value = THREE.MathUtils.mapLinear(THREE.MathUtils.clamp(way.y, 0.3, 0.8), 0.3, 0.8, MIST_LOW, MIST_HIGH) * (1 - air.wet.value * 0.4);
  shaft.uniforms.shade!.value = light.shadow.map?.texture ?? null;
  (shaft.uniforms.shadeMatrix!.value as THREE.Matrix4).copy(light.shadow.matrix);
};

const createPipeline = () => {
  const targets = createTargets();
  const materials = createMaterials(targets);
  const { scene, nook, shaft, lit, levels } = targets;
  const quad = new FullScreenQuad();
  const size = new THREE.Vector2();
  const lightDir = new THREE.Vector3();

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
      feed(materials.down, i ? levels[i - 1]! : lit);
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
      gl.getDrawingBufferSize(size);
      resize(targets, materials, size.x, size.y);
      air.mirrorMark.value = 1;
      gl.setRenderTarget(scene);
      gl.render(world, camera);
      air.mirrorMark.value = 0;
      follow(materials, camera);
      const sun = world.getObjectByName('town-sun');
      if (sun instanceof THREE.DirectionalLight && sun.visible) {
        lightDir.subVectors(sun.position, sun.target.position).transformDirection(camera.matrixWorldInverse);
        materials.lightRay.value.set(lightDir.x, lightDir.y, lightDir.z, Math.min(1, sun.intensity / 2));
      } else {
        materials.lightRay.value.set(0, 0, 0, 0);
      }
      const wasAutoClear = gl.autoClear;
      gl.autoClear = false;
      pass(gl, materials.nook, nook);
      pass(gl, materials.shaft, shaft);
      pass(gl, materials.blend, lit);
      bloom(gl);
      pass(gl, materials.final, null);
      gl.autoClear = wasAutoClear;
    },
    dispose: () => {
      [scene, nook, shaft, lit, ...levels].forEach((t) => t.dispose());
      scene.depthTexture?.dispose();
      [materials.nook, materials.shaft, materials.blend, materials.down, materials.up, materials.final].forEach((m) => m.dispose());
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
