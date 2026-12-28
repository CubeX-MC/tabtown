import * as THREE from 'three';
import { breathe } from './atmosphere';
import { mulberry32 } from './random';

/** 超高画质的树冠：在原来的树冠表面铺满成簇的叶片，轮廓不再是多面体 */
const MAX_CARD = 0.55;
const MAX_PER_FACE = 9;
const FACE_PER_CARD = 0.22;
const CORNERS = [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]] as const;
const SHEET = 128;
const LEAVES = 15;

const drawSheet = (): THREE.CanvasTexture => {
  const canvas = Object.assign(document.createElement('canvas'), { width: SHEET, height: SHEET });
  const pen = canvas.getContext('2d')!;
  const rng = mulberry32(77);
  for (let i = 0; i < LEAVES; i += 1) {
    const angle = i * 2.4;
    const r = 9 + Math.sqrt(i / LEAVES) * 36;
    const light = 218 + Math.floor(rng() * 37);
    pen.save();
    pen.translate(SHEET / 2 + Math.cos(angle) * r, SHEET / 2 + Math.sin(angle) * r);
    pen.rotate(angle + (rng() - 0.5));
    pen.fillStyle = `rgb(${light},${light},${light})`;
    pen.beginPath();
    pen.moveTo(-15, 0);
    pen.quadraticCurveTo(0, -11, 17, 0);
    pen.quadraticCurveTo(0, 11, -15, 0);
    pen.fill();
    pen.restore();
  }
  return Object.assign(new THREE.CanvasTexture(canvas), { colorSpace: THREE.NoColorSpace, anisotropy: 4 });
};

let shared: THREE.MeshLambertMaterial | null = null;
export const leafCardMaterial = (): THREE.MeshLambertMaterial => {
  if (shared) return shared;
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, map: drawSheet(), alphaTest: 0.45, alphaToCoverage: true, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    // 法线取自树冠的走向而不是面片本身，整棵树受光才柔和；背面不翻转
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
  };
  shared = breathe(material, { isSeeThrough: true, isSwaying: true, look: 'leaf' });
  return shared;
};

const [a, b, c, middle, out, right, up] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as const;
/** 每个三角面上按面积放若干面片 */
export const leafCards = (foliage: THREE.BufferGeometry): THREE.BufferGeometry => {
  const at = foliage.getAttribute('position');
  const color = foliage.getAttribute('color');
  const result = new THREE.BufferGeometry();
  if (!at) return result;
  const rng = mulberry32(at.count);
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  for (let i = 0; i < at.count; i += 3) {
    a.fromBufferAttribute(at, i); b.fromBufferAttribute(at, i + 1); c.fromBufferAttribute(at, i + 2);
    out.copy(b).sub(a).cross(right.copy(c).sub(a));
    const area = out.length() / 2;
    if (area < 1e-4) continue;
    out.normalize();
    const size = Math.min(MAX_CARD, 0.24 + Math.sqrt(area) * 0.62);
    const cards = Math.min(MAX_PER_FACE, Math.ceil(area / FACE_PER_CARD));
    for (let n = 0; n < cards; n += 1) {
      // 大面上均匀撒点，小面只放正中一张
      const [p, q] = [Math.sqrt(rng()), rng()];
      if (cards === 1) middle.copy(a).add(b).add(c).multiplyScalar(1 / 3);
      else middle.copy(a).multiplyScalar(1 - p).addScaledVector(b, p * (1 - q)).addScaledVector(c, p * q);
      // 面片大致贴着树冠表面，再随机翻起一些
      right.set(rng() - 0.5, rng() - 0.5, rng() - 0.5).cross(out).normalize();
      up.copy(out).cross(right).addScaledVector(out, (rng() - 0.35) * 1.1).normalize();
      middle.addScaledVector(out, size * 0.12);
      const light = 1.0 + rng() * 0.16;
      for (const [u, v] of CORNERS) {
        const [du, dv] = [(u - 0.5) * 2 * size, (v - 0.5) * 2 * size];
        positions.push(middle.x + right.x * du + up.x * dv, middle.y + right.y * du + up.y * dv, middle.z + right.z * du + up.z * dv);
        normals.push(out.x, out.y * 0.8 + 0.3, out.z);
        colors.push(color.getX(i) * light, color.getY(i) * light, color.getZ(i) * light);
        uvs.push(u, v);
      }
    }
  }
  return result
    .setAttribute('position', new THREE.Float32BufferAttribute(positions, 3)).setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
    .setAttribute('color', new THREE.Float32BufferAttribute(colors, 3)).setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
};
