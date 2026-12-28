import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { actors } from '../state/actors';
import { ARC_LIFETIME_MS, thoughtArcs } from '../state/arcs';
import { heightAt } from './relief';

/** 原住民思考时，从当值宿主（或区块天顶）连到它头顶的脑波细束；不随网格图层开关 */
const MAX_BEAMS = 9;
const SEGMENTS = 20;
const HEAD_Y = 1.7;
const SKY_Y = 14;
const COLORS = [new THREE.Color('#b39bff'), new THREE.Color('#5fe0e8')];

export const NativeBeams = () => {
  const lines = useMemo(() => Array.from({ length: MAX_BEAMS }, (_, i) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array((SEGMENTS + 1) * 3), 3));
    const material = new THREE.LineBasicMaterial({ color: COLORS[i % COLORS.length], transparent: true, depthWrite: false, toneMapped: false });
    const line = new THREE.Line(geometry, material);
    line.frustumCulled = false;
    line.visible = false;
    return line;
  }), []);
  useEffect(() => () => lines.forEach((l) => {
    l.geometry.dispose();
    (l.material as THREE.Material).dispose();
  }), [lines]);

  useFrame(() => {
    const now = Date.now();
    const beams = thoughtArcs.list.filter((a) => a.kind === 'native' && now - a.at < ARC_LIFETIME_MS && actors.has(a.to)).slice(-MAX_BEAMS);
    lines.forEach((line, i) => {
      const beam = beams[i];
      line.visible = !!beam;
      if (!beam) return;
      const to = actors.get(beam.to)!.pos;
      const host = actors.get(beam.from)?.pos;
      const from = host ?? { x: to.x, z: to.z };
      const start = host ? HEAD_Y + heightAt(from.x, from.z) : SKY_Y;
      const end = HEAD_Y + heightAt(to.x, to.z);
      const positions = line.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let k = 0; k <= SEGMENTS; k += 1) {
        const u = k / SEGMENTS;
        const lift = host ? 4 * u * (1 - u) * 2.2 : 0;
        positions.setXYZ(k, from.x + (to.x - from.x) * u, start + (end - start) * u + lift, from.z + (to.z - from.z) * u);
      }
      positions.needsUpdate = true;
      (line.material as THREE.LineBasicMaterial).opacity = 1 - (now - beam.at) / ARC_LIFETIME_MS;
    });
  });

  return <>{lines.map((line) => <primitive key={line.uuid} object={line} />)}</>;
};
