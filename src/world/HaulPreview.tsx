import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useTown } from '../app/context';
import { haulPlacementReason, lerpAngle } from '../app/haulRuntime';
import { patchTown, useTownStore } from '../state/useTownStore';
import { t } from '../i18n';
import { buildHaulPreviewGeos, disposeHaulPreviewGeos } from './haulPreviewGeometry';
import { heightAt } from './relief';

const CLEAR_HEX = '#2dc99e';
const BLOCKED_HEX = '#ef6f5c';

/**
 * Crisp glowing ground footprint outline + canonical +Z front-facing chevron arrow
 * rendered directly beneath the artifact the local player is actively hauling.
 */
export const HaulPreviewOverlay = () => {
  const town = useTown();
  const haul = useTownStore((s) => s.activeHauls.find((h) => h.leaderId === town.peerId));
  const artifact = useTownStore((s) => (haul ? s.artifacts.find((a) => a.artifactId === haul.artifactId) : undefined));
  const groupRef = useRef<THREE.Group>(null);
  const arrowMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const outlineMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const fillMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const smoothRotRef = useRef(0);
  const lastIdRef = useRef<string | null>(null);
  const lastIssueRef = useRef<string | null>(null);

  const geos = useMemo(() => (artifact ? buildHaulPreviewGeos(artifact) : null), [artifact?.artifactId]);
  useEffect(() => () => {
    if (geos) disposeHaulPreviewGeos(geos);
  }, [geos]);
  useEffect(() => {
    if (!haul || !artifact) {
      lastIssueRef.current = null;
      patchTown({ haulPlacementIssue: null });
    }
  }, [haul?.artifactId, artifact?.artifactId]);
  useEffect(() => () => { patchTown({ haulPlacementIssue: null }); }, []);

  useFrame(({ clock }, dt) => {
    const g = groupRef.current;
    if (!g || !haul || !artifact) return;
    if (lastIdRef.current !== haul.artifactId) {
      lastIdRef.current = haul.artifactId;
      smoothRotRef.current = haul.rot;
    } else {
      const alpha = 1 - Math.exp(-Math.min(dt, 0.08) * 14);
      smoothRotRef.current = lerpAngle(smoothRotRef.current, haul.rot, alpha);
    }
    const all = useTownStore.getState().artifacts;
    // P1-22：红色预览同时给出具体原因（合力不足 / 会撞墙 / 受约束限制），并与 finishHaul 共用同一判定。
    const holderPos = artifact.holderPeerId === town.peerId ? town.self.pos : undefined;
    const issue = !haul.canMove
      ? t('合力不足：喊人搭把手')
      : haulPlacementReason(artifact, haul.x, haul.z, haul.rot, all, { holderPos });
    const blocked = !!issue;
    if (lastIssueRef.current !== issue) {
      lastIssueRef.current = issue;
      patchTown({ haulPlacementIssue: issue });
    }
    const tint = blocked ? BLOCKED_HEX : CLEAR_HEX;
    const pulse = 0.72 + Math.sin(clock.elapsedTime * 4.5) * 0.16;
    if (outlineMatRef.current) {
      outlineMatRef.current.color.set(tint);
      outlineMatRef.current.opacity = pulse;
    }
    if (fillMatRef.current) {
      fillMatRef.current.color.set(tint);
      fillMatRef.current.opacity = blocked ? 0.24 : 0.14;
    }
    if (arrowMatRef.current) {
      arrowMatRef.current.color.set(blocked ? '#ff8b78' : '#58f0c8');
      arrowMatRef.current.opacity = 0.85 + Math.sin(clock.elapsedTime * 5.2) * 0.12;
    }
    const y = heightAt(haul.x, haul.z) + 0.045;
    g.position.set(haul.x, y, haul.z);
    g.rotation.y = smoothRotRef.current;
  });

  if (!haul || !artifact || !geos) return null;
  return (
    <group ref={groupRef} name="haul-preview-overlay" renderOrder={3}>
      <mesh geometry={geos.fill}>
        <meshBasicMaterial ref={fillMatRef} color={CLEAR_HEX} transparent opacity={0.14} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh geometry={geos.outline}>
        <meshBasicMaterial ref={outlineMatRef} color={CLEAR_HEX} transparent opacity={0.82} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh geometry={geos.arrow} position={[0, 0.01, 0]}>
        <meshBasicMaterial ref={arrowMatRef} color="#58f0c8" transparent opacity={0.92} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} />
      </mesh>
    </group>
  );
};
