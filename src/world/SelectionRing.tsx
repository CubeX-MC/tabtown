import { selectionRingFor } from './artifactVisuals';

/** Shared ground ring visual used by all three artifact layers. */
export const SelectionRing = ({ radius, selected, hovered = false }: { radius: number; selected: boolean; hovered?: boolean }) => {
  const spec = selectionRingFor(radius, selected, hovered);
  if (!spec) return null;
  return (
    <mesh position={[0, spec.y, 0]} rotation-x={-Math.PI / 2} renderOrder={1}>
      <ringGeometry args={[spec.innerRadius, spec.outerRadius, 32]} />
      <meshBasicMaterial color={spec.color} transparent opacity={spec.opacity} depthWrite={false} toneMapped={false} />
    </mesh>
  );
};
