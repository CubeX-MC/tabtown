import * as THREE from 'three';
import { breathe } from './atmosphere';

export interface WaterLook {
  /** 池底的颜色与水的颜色 */
  floor: string;
  deep: string;
  depth: number;
  /** 水花落点的涟漪从中心向外扩散 */
  ripple: number;
}

/**
 * 超高画质的水：不画成半透明，而是按折射方向直接算出池底该看到哪一点，再叠上光斑与水色。
 * 倒影由后期补上：这里只在透明度通道留下记号。
 */
const WATER = ({ depth, ripple }: WaterLook) => `
  { vec3 way = normalize(vAir - cameraPosition); vec2 slope = waveSlope(vAir.xz, airTime); float r = length(vPool);
    slope += normalize(vPool + 0.001) * cos(r * 7.0 - airTime * 5.0) * ${ripple.toFixed(3)} * exp(-r * 0.55);
    float down = max(0.28, -way.y); vec2 at = vAir.xz + way.xz / down * ${(depth * 0.72).toFixed(3)} + slope * ${(depth * 1.6).toFixed(3)};
    vec3 bed = poolFloor * (0.86 + 0.28 * texture2D(airGrain, at * 0.05).r);
    vec2 c = at * 0.16; float ca = texture2D(airGrain, c + airTime * vec2(0.009, 0.006)).b, cb = texture2D(airGrain, c * 1.23 - airTime * vec2(0.007, -0.008)).b;
    float net = pow(clamp(1.0 - abs(ca - cb) * 3.4, 0.0, 1.0), 5.0); bed *= 1.0 + net * 0.9 * (1.0 - 0.8 * airWet);
    float murk = 1.0 - exp(-${depth.toFixed(3)} / down * 1.15); float rim = smoothstep(poolRadius - 0.16, poolRadius, r + texture2D(airGrain, vAir.xz * 0.4 + airTime * 0.01).r * 0.08);
    diffuseColor.rgb = mix(bed, poolDeep, murk); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.75, 0.86, 0.88), rim * 0.35);
    ownGloss = 0.0; ownMirror = 1.0; poolSlope = slope; }`;

export const createWater = (look: WaterLook, radius: number): THREE.MeshLambertMaterial => {
  const material = new THREE.MeshLambertMaterial();
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { poolFloor: { value: new THREE.Color(look.floor) }, poolDeep: { value: new THREE.Color(look.deep) }, poolRadius: { value: radius } });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPool;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPool = position.xy;');
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform vec3 poolFloor; uniform vec3 poolDeep; uniform float poolRadius; varying vec2 vPool; vec2 poolSlope;\nvoid main() {')
      .replace('#include <color_fragment>', WATER(look))
      // 太阳在波面上的碎光
      .replace('#include <opaque_fragment>', `{ vec3 up = normalize((viewMatrix * vec4(-poolSlope.x * 1.6, 1.0, -poolSlope.y * 1.6, 0.0)).xyz), eye = normalize(vViewPosition);
        float glint = pow(max(dot(up, normalize(directLight.direction + eye)), 0.0), 420.0); outgoingLight += directLight.color * glint * 5.0; }
        #include <opaque_fragment>`);
  };
  return breathe(material, { look: 'own' });
};
