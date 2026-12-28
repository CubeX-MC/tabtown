import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useTown } from '../app/context';
import { DAY_LENGTH_S } from '../types/world';
import { skyAt } from './dayCycle';
import { glowMaterial } from './geometry';
import { mulberry32 } from './random';

const SHADOW_RANGE = 34;
const SKY_RADIUS = 150;
const RAIN_COUNT = 500;
const RAIN_AREA = 40;
const RAIN_HEIGHT = 18;

const skyVertex = `varying float h; void main(){ h = normalize(position).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;
const skyFragment = `uniform vec3 top; uniform vec3 horizon; varying float h;
void main(){ gl_FragColor = vec4(mix(horizon, top, smoothstep(0.02, 0.6, h)), 1.0);
#include <colorspace_fragment>
}`;

const rainGeometry = (): THREE.BufferGeometry => {
  const rng = mulberry32(9);
  const points = Array.from({ length: RAIN_COUNT }, () => {
    const x = (rng() - 0.5) * RAIN_AREA;
    const y = rng() * RAIN_HEIGHT;
    const z = (rng() - 0.5) * RAIN_AREA;
    return [x, y, z, x, y + 0.5, z];
  }).flat();
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
};

export const SkyAndLight = ({ hasShadows }: { hasShadows: boolean }) => {
  const town = useTown();
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const sun = useRef<THREE.DirectionalLight>(null);
  const hemi = useRef<THREE.HemisphereLight>(null);
  const dome = useRef<THREE.Mesh>(null);
  const rain = useRef<THREE.LineSegments>(null);

  const uniforms = useMemo(() => ({ top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() } }), []);
  const mix = useMemo(() => new THREE.Color(), []);
  const drops = useMemo(rainGeometry, []);
  const fog = useMemo(() => new THREE.Fog('#dcebe6', 42, 110), []);
  const stars = useRef<THREE.Points>(null);
  const starGeo = useMemo(() => { const rng = mulberry32(42); const pts = Array.from({ length: 420 }, () => { const a = rng() * Math.PI * 2; const e = Math.asin(rng() * 0.95); const r = 140; return [Math.cos(a) * Math.cos(e) * r, Math.sin(e) * r + 4, Math.sin(a) * Math.cos(e) * r]; }).flat(); return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); }, []);

  useEffect(() => {
    scene.fog = fog;
    return () => {
      scene.fog = null;
      drops.dispose();
      starGeo.dispose();
    };
  }, [scene, fog, drops, starGeo]);

  useFrame((_, dt) => {
    const seconds = town.clock.seconds();
    const { from, to, k } = skyAt(seconds);
    const isRaining = town.clock.weather() === 'rain';
    const dim = isRaining ? 0.65 : 1;
    uniforms.top.value.set(from.top).lerp(mix.set(to.top), k).multiplyScalar(dim);
    uniforms.horizon.value.set(from.horizon).lerp(mix.set(to.horizon), k).multiplyScalar(dim);
    fog.color.copy(uniforms.horizon.value);
    glowMaterial.color.setScalar(THREE.MathUtils.lerp(from.glow, to.glow, k));
    dome.current?.position.copy(camera.position);
    if (stars.current) { stars.current.position.copy(camera.position); const m = stars.current.material as THREE.PointsMaterial; m.opacity = Math.max(0, THREE.MathUtils.lerp(from.glow, to.glow, k) - 0.55) * (isRaining ? 0.2 : 1); }
    if (hemi.current) {
      hemi.current.intensity = THREE.MathUtils.lerp(from.ambient, to.ambient, k);
      hemi.current.color.copy(uniforms.horizon.value);
    }
    const { x, z } = town.self.pos;
    if (sun.current) {
      const angle = ((seconds % DAY_LENGTH_S) / DAY_LENGTH_S) * Math.PI * 2;
      sun.current.intensity = THREE.MathUtils.lerp(from.sunIntensity, to.sunIntensity, k) * dim;
      sun.current.color.set(from.sun).lerp(mix.set(to.sun), k);
      sun.current.position.set(x + Math.cos(angle) * 22, 32, z + 16 + Math.sin(angle) * 8);
      sun.current.target.position.set(x, 0, z);
      sun.current.target.updateMatrixWorld();
    }
    if (rain.current) {
      rain.current.visible = isRaining;
      rain.current.position.set(x, (rain.current.position.y - dt * 14) % (RAIN_HEIGHT / 3), z);
    }
  });

  return (
    <>
      <hemisphereLight ref={hemi} groundColor="#7d8a5c" />
      <directionalLight
        ref={sun}
        castShadow={hasShadows}
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0006}
        shadow-normalBias={0.04}
        shadow-camera-left={-SHADOW_RANGE}
        shadow-camera-right={SHADOW_RANGE}
        shadow-camera-top={SHADOW_RANGE}
        shadow-camera-bottom={-SHADOW_RANGE}
        shadow-camera-far={90}
      />
      <mesh ref={dome} renderOrder={-1} frustumCulled={false}>
        <sphereGeometry args={[SKY_RADIUS, 24, 12]} />
        <shaderMaterial args={[{ uniforms, vertexShader: skyVertex, fragmentShader: skyFragment, side: THREE.BackSide, depthWrite: false, fog: false }]} />
      </mesh>
      <points ref={stars} geometry={starGeo} frustumCulled={false}>
        <pointsMaterial color="#eaf0ff" size={0.55} sizeAttenuation transparent opacity={0} depthWrite={false} fog={false} />
      </points>
      <lineSegments ref={rain} geometry={drops} visible={false} frustumCulled={false}>
        <lineBasicMaterial color="#cfe3ea" transparent opacity={0.45} />
      </lineSegments>
    </>
  );
};
