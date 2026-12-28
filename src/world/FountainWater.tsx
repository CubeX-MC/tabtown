import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { isRichFinish } from './atmosphere';
import { createWater as createClearWater, type WaterLook } from './waterMaterial';

/** 水花落点的涟漪：在普通受光材质上改颜色与透明度，夜里会跟着变暗 */
const createWater = (color: string, scale: number) => {
  const time = { value: 0 };
  const material = new THREE.MeshLambertMaterial({ color, transparent: true, opacity: 0.92 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.time = time;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWater;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWater = position.xy;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float time;\nvarying vec2 vWater;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float d = length(vWater) * ${scale.toFixed(1)};
        float a = atan(vWater.y, vWater.x);
        float rings = sin(d * 5.0 - time * 3.2 + sin(a * 3.0 + time * 0.6) * 0.7);
        float glint = smoothstep(0.72, 1.0, rings);
        diffuseColor.rgb += vec3(0.05) * rings + vec3(0.32) * glint;`);
  };
  return { material, time };
};

const POOLS = [
  { radius: 3.05, y: 0.71, color: '#5fb0c0', scale: 1 },
  { radius: 1.27, y: 2.355, color: '#8ccad4', scale: 1.8 },
] as const;

/** 超高画质下的三片水面共用一套着色，只是池底与深浅不同 */
const CLEAR: readonly { radius: number; y: number; look: WaterLook }[] = [
  { radius: 3.05, y: 0.71, look: { floor: '#a5d8d6', deep: '#3f94a6', depth: 0.42, ripple: 0.05 } },
  { radius: 1.27, y: 2.355, look: { floor: '#b9e2df', deep: '#58a9b6', depth: 0.22, ripple: 0.06 } },
];
const POND_LOOK: WaterLook = { floor: '#a9b99c', deep: '#3d8088', depth: 0.7, ripple: 0 };
export const POND_RADIUS = 4.72;

const Pool = ({ radius, look, position }: { radius: number; look: WaterLook; position: readonly [number, number, number] }) => {
  const material = useMemo(() => createClearWater(look, radius), [look, radius]);
  useEffect(() => () => material.dispose(), [material]);
  return (
    <mesh position={[...position]} rotation-x={-Math.PI / 2} material={material} receiveShadow>
      <circleGeometry args={[radius, 48]} />
    </mesh>
  );
};
export const PondWater = ({ x, y, z }: { x: number; y: number; z: number }) => <Pool radius={POND_RADIUS} look={POND_LOOK} position={[x, y, z]} />;

export const FountainWater = () => (isRichFinish() ? <>{CLEAR.map(({ radius, y, look }) => <Pool key={y} radius={radius} look={look} position={[0, y, 0]} />)}</> : <PaintedWater />);

const PaintedWater = () => {
  const waters = useMemo(() => POOLS.map(({ color, scale }) => createWater(color, scale)), []);
  useEffect(() => () => waters.forEach((w) => w.material.dispose()), [waters]);
  useFrame(({ clock }) => {
    waters.forEach((w) => { w.time.value = clock.elapsedTime; });
  });
  return (
    <>
      {POOLS.map(({ radius, y }, i) => (
        <mesh key={y} position={[0, y, 0]} rotation-x={-Math.PI / 2} material={waters[i]!.material} receiveShadow>
          <circleGeometry args={[radius, 32]} />
        </mesh>
      ))}
    </>
  );
};
