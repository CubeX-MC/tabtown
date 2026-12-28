import * as THREE from 'three';

const PHANTOM_BLUE = '#8fdcff';
const base = { transparent: true, depthWrite: false, toneMapped: false } as const;

export const phantomMaterial = new THREE.MeshBasicMaterial({ ...base, color: PHANTOM_BLUE, wireframe: true, opacity: 0.35 });
export const blueprintMaterial = new THREE.MeshBasicMaterial({ ...base, color: '#9fd4ff', opacity: 0.28 });
export const residueMaterial = new THREE.MeshBasicMaterial({ ...base, color: '#a9dcf5', opacity: 0.4 });

const RISING_VERTEX = `attribute float phase; uniform float time; uniform float speed; uniform float height; uniform float size; varying float life;
void main(){ life = fract(phase + time * speed); vec3 p = position; p.y += life * height; p.x += sin((life + phase) * 9.0) * 0.12;
vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = size * 30.0 / -mv.z; }`;
const RISING_FRAGMENT = `uniform vec3 color; uniform float opacity; varying float life;
void main(){ float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard; gl_FragColor = vec4(color, opacity * sin(life * 3.14159) * (1.0 - d));
#include <colorspace_fragment>
}`;

export interface RisingOptions {
  color: string;
  speed: number;
  height: number;
  size: number;
  opacity: number;
}
/** 上升微粒：位置在显卡上推算，CPU 每帧只更新一个时间值 */
export const createRisingMaterial = ({ color, speed, height, size, opacity }: RisingOptions): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexShader: RISING_VERTEX, fragmentShader: RISING_FRAGMENT,
    uniforms: {
      time: { value: 0 }, speed: { value: speed }, height: { value: height }, size: { value: size }, opacity: { value: opacity }, color: { value: new THREE.Color(color) },
    },
  });
export const moteMaterial = createRisingMaterial({ color: '#bfeaff', speed: 0.12, height: 3.2, size: 5, opacity: 0.9 });
