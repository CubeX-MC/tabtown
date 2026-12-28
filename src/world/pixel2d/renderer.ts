import { actors, type ActorRuntime } from '../../state/actors';
import { thoughtArcs, ARC_LIFETIME_MS } from '../../state/arcs';
import { stageOf } from '../../state/decay';
import { useTownStore } from '../../state/useTownStore';
import { holderOf } from '../../net/claims';
import type { ChunkKey, Vec3 } from '../../types/protocol';
import { CHUNK_SIZE, chunkCenter, parseChunkKey, TOWN_SEED } from '../../types/world';
import { regionOf } from '../biomes';
import { skyAt } from '../dayCycle';
import { layoutOf, PLOT_SIZE, ROAD_HALF_WIDTH, type LayoutItem } from '../layout';
import { hashSeed, mulberry32 } from '../random';
import { buildingsOfChunk, districtsOfChunk, type BuildingMeta } from '../townBuildings';
import { resourceNodesForChunk } from '../../../packages/core/src/protocol/items';
import { chunkLocalVoxelToWorld, unpackVoxelIndexKey, VOXEL_CHUNK_W, worldToChunkLocalVoxel } from '../../../packages/core/src/protocol/voxels';
import { clustersOf, mergedVoxelGridOf } from '../../state/voxelWorld';
import { getContainerPixelSprite, getItemPixelSprite, getVoxelTileSprite } from '../pixelAtlas';
import { ITEM_VISUALS } from '../itemCatalog';
import { drawPixelBot, drawPixelCat, drawPixelCharacter, drawPixelPigeon } from './characters';
import { OUTLINE, pixelPaletteForBiome } from './palette';
import {
  drawArtifactTotem,
  drawBellTower,
  drawBoard,
  drawBush,
  drawFlowers,
  drawFountain,
  drawHouse,
  drawLamp,
  drawLibrary,
  drawNoteBox,
  drawPlacedProp,
  drawPlaceLabel,
  drawPortal,
  drawRock,
  drawStall,
  drawTree,
  GROUND_SQUASH,
  PX_PER_M,
} from './sprites';
import { projectToScreen, type PixelCamera } from './projection';

export type { PixelCamera };

const CHUNK_PX = CHUNK_SIZE * PX_PER_M; // 1024px wide per chunk
const CHUNK_PY = Math.round(CHUNK_SIZE * PX_PER_M * GROUND_SQUASH); // 737px tall matching 3/4 oblique ground plane
const TILE_PX = 8;
const chunkCache = new Map<ChunkKey, HTMLCanvasElement>();

/** 渲染单区块静态像素地砖缓存（严格遵循 3/4 斜顶正交压缩 GROUND_SQUASH = 0.72） */
export const buildChunkTerrainCanvas = (chunk: ChunkKey): HTMLCanvasElement => {
  const existing = chunkCache.get(chunk);
  if (existing) return existing;

  const canvas = document.createElement('canvas');
  canvas.width = CHUNK_PX;
  canvas.height = CHUNK_PY;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;

  const layout = layoutOf(chunk);
  const { id: biomeId } = regionOf(chunk);
  const pal = pixelPaletteForBiome(chunk === '0_0' ? 'meadow' : biomeId === 'meadow' || biomeId === 'blossom' || biomeId === 'tropic' || biomeId === 'maple' ? 'meadow' : biomeId);
  const [cx, cz] = parseChunkKey(chunk);
  const rng = mulberry32(hashSeed(TOWN_SEED, cx, cz, 404));
  const halfX = CHUNK_PX / 2;
  const halfY = CHUNK_PY / 2;
  const py = (m: number) => m * PX_PER_M * GROUND_SQUASH;
  const plazaPx = layout.plazaRadius * PX_PER_M;
  const plazaPy = py(layout.plazaRadius);
  const roadHalfPx = ROAD_HALF_WIDTH * PX_PER_M;
  const roadHalfPy = py(ROAD_HALF_WIDTH);

  // 1. 温润柔和的橄榄鼠尾草草地（统一主色调，彻底消除相邻区块绿缝）
  ctx.fillStyle = pal.grassA;
  ctx.fillRect(0, 0, CHUNK_PX, CHUNK_PY);
  for (let i = 0; i < 180; i += 1) {
    const px0 = Math.floor(rng() * CHUNK_PX);
    const py0 = Math.floor(rng() * CHUNK_PY);
    const pw = 32 + Math.floor(rng() * 58);
    const ph = Math.round((24 + Math.floor(rng() * 42)) * GROUND_SQUASH);
    ctx.fillStyle = rng() > 0.45 ? pal.grassB : pal.grassLight;
    ctx.globalAlpha = 0.22;
    ctx.beginPath(); ctx.ellipse(px0, py0, pw / 2, ph / 2, 0, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  for (let ty = 0; ty < CHUNK_PY; ty += TILE_PX * 3) {
    for (let tx = 0; tx < CHUNK_PX; tx += TILE_PX * 3) {
      const noise = rng();
      if (noise > 0.78) {
        const ox = tx + Math.floor(rng() * 14);
        const oy = ty + Math.floor(rng() * 14);
        ctx.fillStyle = pal.grassDark;
        ctx.fillRect(ox, oy + 2, 2, 3);
        ctx.fillRect(ox + 3, oy + 3, 2, 2);
        ctx.fillStyle = pal.grassLight;
        ctx.fillRect(ox + 1, oy, 2, 2);
      } else if (noise < 0.04) {
        const ox = tx + Math.floor(rng() * 14);
        const oy = ty + Math.floor(rng() * 14);
        ctx.fillStyle = pal.grassDark;
        ctx.fillRect(ox, oy + 2, 2, 2);
        ctx.fillStyle = pal.flowers[Math.floor(rng() * pal.flowers.length)]!;
        ctx.fillRect(ox - 1, oy, 3, 2);
      }
    }
  }

  // 2. 自然弯曲的泥土小径（与建筑真实投影门口坐标 1:1 对齐）
  const sqW = Math.round(plazaPx * 1.98);
  const sqH = Math.round(plazaPy * 1.72);
  const sqX = Math.round(halfX - sqW / 2);
  const sqY = Math.round(halfY - sqH / 2);
  const clampToPlaza = (tx: number, ty: number): [number, number] => [
    Math.max(sqX + 10, Math.min(sqX + sqW - 10, tx)),
    Math.max(sqY + 10, Math.min(sqY + sqH - 10, ty)),
  ];
  const paintDirtPath = (ax: number, ay: number, bx: number, by: number, widthPx: number, bend = 0) => {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const mx = (ax + bx) / 2 + bend;
    const my = (ay + by) / 2 - bend * 0.45 * GROUND_SQUASH;
    ctx.strokeStyle = pal.roadEdge;
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = widthPx + 8;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.quadraticCurveTo(mx, my, bx, by); ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = pal.roadB;
    ctx.lineWidth = widthPx;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.quadraticCurveTo(mx, my, bx, by); ctx.stroke();
    ctx.strokeStyle = pal.roadA;
    ctx.lineWidth = Math.max(4, widthPx - 8);
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.quadraticCurveTo(mx, my, bx, by); ctx.stroke();
    ctx.restore();
  };
  paintDirtPath(0, halfY, CHUNK_PX, halfY, roadHalfPy * 1.35);
  paintDirtPath(halfX, 0, halfX, CHUNK_PY, roadHalfPx * 1.25);
  for (const b of buildingsOfChunk(chunk)) {
    const doorX = halfX + b.x * PX_PER_M;
    const doorY = halfY + py(b.z);
    const [edgeX, edgeY] = clampToPlaza(doorX, doorY);
    const bend = (b.itemIndex % 2 === 0 ? 1 : -1) * 16;
    paintDirtPath(edgeX, edgeY, doorX, doorY, 20, bend);
  }

  // 3. 立体石砌矩形中心广场（含可见南侧石阶立面与压地落影，与建筑台基和喷泉厚度完全统一）
  ctx.fillStyle = 'rgba(22, 28, 30, 0.18)';
  ctx.beginPath(); ctx.roundRect(sqX - 2, sqY + 6, sqW + 10, sqH + 8, 16); ctx.fill();
  ctx.fillStyle = '#7c7161';
  ctx.beginPath(); ctx.roundRect(sqX - 3, sqY + 2, sqW + 6, sqH + 5, 16); ctx.fill();
  ctx.fillStyle = pal.plazaRim;
  ctx.beginPath(); ctx.roundRect(sqX - 3, sqY - 3, sqW + 6, sqH + 4, 15); ctx.fill();
  ctx.save();
  ctx.beginPath(); ctx.roundRect(sqX, sqY, sqW, sqH, 12); ctx.clip();
  ctx.fillStyle = pal.plazaA;
  ctx.fillRect(sqX, sqY, sqW, sqH);
  const brickH = Math.round(14 * GROUND_SQUASH);
  for (let y = sqY; y < sqY + sqH; y += brickH) {
    const shift = (Math.floor((y - sqY) / brickH) % 2) * 10;
    for (let x = sqX + shift - 20; x < sqX + sqW; x += 20) {
      const tone = rng();
      ctx.fillStyle = tone > 0.6 ? pal.plazaB : tone < 0.14 ? pal.roadEdge : pal.plazaA;
      ctx.globalAlpha = tone < 0.14 ? 0.25 : 0.9;
      ctx.fillRect(x + 1, y + 1, 18, brickH - 2);
      ctx.globalAlpha = 0.22;
      ctx.fillStyle = '#fff9ec';
      ctx.fillRect(x + 1, y + 1, 18, 1);
      ctx.fillStyle = '#5c4e3d';
      ctx.fillRect(x + 1, y + brickH - 2, 18, 1);
    }
  }
  ctx.globalAlpha = 1;
  ctx.restore();
  ctx.strokeStyle = pal.mosaicTeal;
  ctx.globalAlpha = 0.42;
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.roundRect(sqX + 12, sqY + 10, sqW - 24, sqH - 20, 9); ctx.stroke();
  ctx.globalAlpha = 1;

  // 4. 方块建造地块细框
  const px0 = Math.round(halfX + layout.plot.x * PX_PER_M);
  const py0 = Math.round(halfY + py(layout.plot.z));
  const pW = Math.round(PLOT_SIZE * PX_PER_M);
  const pH = Math.round(py(PLOT_SIZE));
  ctx.strokeStyle = 'rgba(138, 102, 66, 0.55)';
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  ctx.strokeRect(px0, py0, pW, pH);
  ctx.setLineDash([]);

  // 5. 若区块含池塘奇观，绘制统一压缩比的像素池塘
  if (layout.wonder?.kind === 'pond') {
    const wx = halfX + layout.wonder.x * PX_PER_M;
    const wy = halfY + py(layout.wonder.z);
    const wrx = layout.wonder.r * PX_PER_M;
    const wry = py(layout.wonder.r);
    ctx.fillStyle = pal.roadEdge;
    ctx.beginPath(); ctx.ellipse(wx, wy, wrx + 4, wry + 4, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = pal.waterDeep;
    ctx.beginPath(); ctx.ellipse(wx, wy, wrx, wry, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = pal.waterMid;
    ctx.beginPath(); ctx.ellipse(wx, wy, wrx - 6, wry - 5, 0, 0, Math.PI * 2); ctx.fill();
  }

  chunkCache.set(chunk, canvas);
  return canvas;
};

export interface PixelHitTarget {
  kind: 'actor' | 'artifact' | 'building';
  id: string;
  sx: number;
  sy: number;
  r: number;
}

export interface RenderFrameResult {
  hits: PixelHitTarget[];
}

const actorForPeer = (peerId: string): ActorRuntime | undefined =>
  actors.get(`${peerId.slice(0, 24)}:self`) ?? [...actors.values()].find((a) => a.ownerPeerId === peerId && a.kind !== 'sprite');

const drawBubbleAndName = (
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  actor: ActorRuntime,
  isSelf: boolean,
  isTuring: boolean,
  zoom: number,
) => {
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  const kindColor = actor.kind === 'human' ? '#c8553d' : actor.kind === 'hybrid_afk' ? '#d9a441' : '#3d8586';
  const label = isSelf ? '' : (!isTuring && actor.kind !== 'human' ? `${actor.name}` : actor.name);
  if (label) {
    ctx.font = `600 ${Math.round(Math.max(10, Math.min(13, 4.5 * zoom)))}px "PingFang SC","Microsoft YaHei",system-ui,sans-serif`;
    const tw = ctx.measureText(label).width;
    const dot = isTuring ? 0 : 9;
    const bw = Math.ceil(tw + 14 + dot);
    const bh = 20;
    const bx = Math.round(sx - bw / 2);
    const by = Math.round(sy - 33 * zoom - bh);
    ctx.fillStyle = 'rgba(255, 253, 246, 0.92)';
    ctx.strokeStyle = 'rgba(92, 68, 48, 0.45)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 999);
    ctx.fill();
    ctx.stroke();
    if (!isTuring) {
      ctx.fillStyle = kindColor;
      ctx.beginPath();
      ctx.arc(bx + 10, by + bh / 2, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#2d231c';
    ctx.fillText(label, bx + bw / 2 + (dot ? 4 : 0), by + bh / 2 + 0.5);
  }

  const now = Date.now();
  if (actor.bubble && now < actor.bubbleUntil) {
    const text = actor.bubble.length > 36 ? `${actor.bubble.slice(0, 35)}…` : actor.bubble;
    ctx.font = `500 ${Math.round(Math.max(11, Math.min(13, 4.6 * zoom)))}px "PingFang SC","Microsoft YaHei",system-ui,sans-serif`;
    const maxW = 196;
    const lines: string[] = [];
    let cur = '';
    for (const ch of text) {
      if (ctx.measureText(cur + ch).width > maxW && cur) {
        lines.push(cur);
        cur = ch;
      } else cur += ch;
    }
    if (cur) lines.push(cur);
    const lh = 16;
    const bw = Math.ceil(Math.max(...lines.map((l) => ctx.measureText(l).width)) + 18);
    const bh = lines.length * lh + 10;
    const bx = Math.round(sx - bw / 2);
    const by = Math.round(sy - 33 * zoom - (label ? 24 : 0) - bh - 6);
    ctx.fillStyle = 'rgba(255, 253, 248, 0.96)';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 8);
    ctx.fill();
    ctx.stroke();
    // 尖角尾巴（先用填充色盖住底边线，再描两侧斜边，无缝一体）
    ctx.fillStyle = 'rgba(255, 253, 248, 0.96)';
    ctx.beginPath();
    ctx.moveTo(sx - 4, by + bh - 2);
    ctx.lineTo(sx, by + bh + 5);
    ctx.lineTo(sx + 4, by + bh - 2);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = OUTLINE;
    ctx.beginPath();
    ctx.moveTo(sx - 4, by + bh);
    ctx.lineTo(sx, by + bh + 5);
    ctx.lineTo(sx + 4, by + bh);
    ctx.stroke();
    ctx.fillStyle = '#2b2019';
    lines.forEach((line, idx) => ctx.fillText(line, sx, by + 5 + lh * (idx + 0.5)));
  }
  ctx.restore();
};

const drawNativeBeams = (ctx: CanvasRenderingContext2D, toScreen: (x: number, z: number) => [number, number], zoom: number) => {
  const now = Date.now();
  for (const a of thoughtArcs.list) {
    const to = actors.get(a.to);
    if (a.kind !== 'native' || !to || now - a.at >= ARC_LIFETIME_MS) continue;
    const [tx, ty] = toScreen(to.pos.x, to.pos.z);
    const host = actors.get(a.from);
    const [fx, fy] = host ? toScreen(host.pos.x, host.pos.z) : [tx, ty - 140 * zoom];
    ctx.save();
    ctx.globalAlpha = 1 - (now - a.at) / ARC_LIFETIME_MS;
    ctx.strokeStyle = '#a58cff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(fx, fy - 20 * zoom);
    ctx.quadraticCurveTo((fx + tx) / 2, Math.min(fy, ty) - 60 * zoom, tx, ty - 24 * zoom);
    ctx.stroke();
    ctx.restore();
  }
};

const drawMeshOverlay2D = (
  ctx: CanvasRenderingContext2D,
  toScreen: (x: number, z: number) => [number, number],
  selfPos: Vec3,
  t: number,
  hiddenFn: (peerId: string) => boolean,
) => {
  const { viewMode, meshLayers, peers, standing, exchange, credits, props, witnessLinks } = useTownStore.getState();

  const arc = (a: { x: number; z: number }, b: { x: number; z: number }, color: string, width: number, dashed = false, lift = 28) => {
    const [ax, ay] = toScreen(a.x, a.z);
    const [bx, by] = toScreen(b.x, b.z);
    const mx = (ax + bx) / 2;
    const my = (ay + by) / 2 - lift - Math.hypot(bx - ax, by - ay) * 0.14;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    if (dashed) ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.moveTo(ax, ay - 12);
    ctx.quadraticCurveTo(mx, my, bx, by - 12);
    ctx.stroke();
    ctx.restore();
  };

  const ring = (pos: { x: number; z: number }, r: number, color: string, width = 2.5) => {
    const [x, y] = toScreen(pos.x, pos.z);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * 0.52, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  };

  if (meshLayers.network) {
    if (viewMode !== 'observer' && standing.score >= 1) ring(selfPos, 24 + Math.sin(t * 2.5) * 2, '#ffc93c', standing.isLighthouse ? 3.5 : 2.2);
    if (viewMode !== 'observer') {
      for (const actor of actors.values()) {
        if (actor.isLocal || !actor.id.endsWith(':self') || hiddenFn(actor.ownerPeerId)) continue;
        arc(selfPos, actor.pos, 'rgba(18, 169, 156, 0.85)', 2, false, 20);
      }
    }
    const now = Date.now();
    for (const a of thoughtArcs.list) {
      const [from, to] = [actors.get(a.from), actors.get(a.to)];
      if (a.kind !== 'native' && from && to && now - a.at < ARC_LIFETIME_MS) {
        arc(from.pos, to.pos, a.kind === 'support' ? 'rgba(232,70,124,0.9)' : 'rgba(245,154,0,0.9)', 2.5, false, 34);
      }
    }
  }
  if (meshLayers.economy) {
    const seen = new Set<string>();
    const drawClaim = (fromPeer: string, toPeer: string) => {
      const key = `${fromPeer}|${toPeer}`;
      if (fromPeer === toPeer || seen.has(key)) return;
      seen.add(key);
      const [a, b] = [actorForPeer(fromPeer), actorForPeer(toPeer)];
      if (a && b) arc(a.pos, b.pos, 'rgba(255, 179, 0, 0.95)', 3.2, false, 38);
    };
    for (const h of exchange.holdings) drawClaim(h.claim.terms.issuerPeerId, holderOf(h.claim));
    for (const i of exchange.issued) drawClaim(i.claim.terms.issuerPeerId, holderOf(i.claim));
    for (const g of exchange.given) drawClaim(g.terms.issuerPeerId, holderOf(g));
  }
  if (meshLayers.trust) {
    for (const actor of actors.values()) {
      if (actor.kind === 'sprite' || hiddenFn(actor.ownerPeerId)) continue;
      if (viewMode === 'observer' && Math.hypot(actor.pos.x - selfPos.x, actor.pos.z - selfPos.z) < 0.01 && actor.isLocal && actor.id.endsWith(':self')) continue;
      const tag = credits[actor.ownerPeerId];
      const peer = peers.find((p) => p.peerId === actor.ownerPeerId);
      const color = tag === 'defaulted' || peer?.isListed || peer?.isFlagged ? '#d9483b' : tag === 'reliable' || peer?.isTrusted ? '#3ea87b' : '#4f8a8b';
      ring(actor.pos, 22, color, 2.8);
    }
    for (const d of exchange.disputes) {
      const [a, b] = [actorForPeer(d.complainantPeerId), actorForPeer(d.accusedPeerId)];
      if (a && b) arc(a.pos, b.pos, 'rgba(217, 72, 59, 0.92)', 2.4, true, 24);
    }
  }
  if (meshLayers.entropy) {
    for (const prop of props.slice(0, 48)) {
      const stage = stageOf(prop);
      if (stage === 'forgotten') continue;
      ring(prop.pos, 20, stage === 'fresh' ? '#35c2a1' : stage === 'weathered' ? '#e69f22' : '#5ca8f0', 2);
    }
    for (const w of witnessLinks) {
      const from = actorForPeer(w.witnessPeerId);
      const to = w.targetPos ?? actorForPeer(w.targetPeerId)?.pos;
      if (from && to) arc(from.pos, to, 'rgba(100, 217, 232, 0.85)', 2, false, 30);
    }
  }
};

export interface PixelSceneState {
  self: ActorRuntime;
  seconds: number;
  weather: 'sunny' | 'dusk' | 'night' | 'rain';
  time: number;
  walkMarker: { x: number; z: number; until: number } | null;
  hiddenFn: (peerId: string) => boolean;
  hoveredBuildingId?: string | null;
  pinnedBuildingIds?: ReadonlySet<string>;
}

/** 渲染一帧完整的 2D 像素小镇（含地形缓存、Y 排序深度、日夜暖灯、雨滴、气泡与四层态势图） */
export const renderPixelTownFrame = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cam: PixelCamera,
  state: PixelSceneState,
): RenderFrameResult => {
  const store = useTownStore.getState();
  const zoom = cam.zoom;
  const scale = PX_PER_M * zoom;
  const scaleY = scale * GROUND_SQUASH;
  const toScreen = (wx: number, wz: number): [number, number] => projectToScreen(wx, wz, cam, width, height);

  // 清屏背景（匹配当前天光地平色）
  const { from, to, k } = skyAt(state.seconds);
  const glow = from.glow + (to.glow - from.glow) * k;
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = glow > 0.7 ? '#24324f' : '#708c54';
  ctx.fillRect(0, 0, width, height);

  // 1. 贴入可见区块的像素地砖缓存
  const visibleChunks = store.window.length > 0 ? store.window : (['0_0'] as ChunkKey[]);
  const lamps: [number, number][] = [];
  const drawables: { z: number; draw: () => void }[] = [];
  const labels: { text: string; sx: number; sy: number; subtle?: boolean }[] = [];
  const hits: PixelHitTarget[] = [];

  for (const chunk of visibleChunks) {
    const center = chunkCenter(chunk);
    const tileCanvas = buildChunkTerrainCanvas(chunk);
    const [cx0, cy0] = toScreen(center.x - CHUNK_SIZE / 2, center.z - CHUNK_SIZE / 2);
    const sizeW = Math.ceil(CHUNK_SIZE * scale);
    const sizeH = Math.ceil(CHUNK_SIZE * scaleY);
    if (cx0 + sizeW < 0 || cx0 > width || cy0 + sizeH < 0 || cy0 > height) continue;
    ctx.drawImage(tileCanvas, cx0, cy0, sizeW, sizeH);

    const layout = layoutOf(chunk);
    const bMetaByIndex = new Map<number, BuildingMeta>(buildingsOfChunk(chunk).map((b) => [b.itemIndex, b]));
    for (const d of districtsOfChunk(chunk)) {
      const [lx, ly] = toScreen(center.x + d.x, center.z + d.z);
      labels.push({ text: d.name, sx: lx, sy: ly, subtle: true });
    }

    layout.items.forEach((item, itemIdx) => {
      const wx = center.x + item.x;
      const wz = center.z + item.z;
      const [sx, sy] = toScreen(wx, wz);
      if (sx < -220 || sx > width + 220 || sy < -220 || sy > height + 220) return;
      if (item.kind === 'lamp') lamps.push([sx, sy - 34 * zoom]);
      if (item.kind === 'portal') lamps.push([sx, sy - 18 * zoom]);
      if ((item.kind === 'house' || item.kind === 'library') && glow > 0.32) lamps.push([sx, sy - 14 * zoom]);
      const meta = bMetaByIndex.get(itemIdx);
      const isPeekOpen = !!meta && (state.hoveredBuildingId === meta.id || !!state.pinnedBuildingIds?.has(meta.id));
      if (meta) {
        hits.push({ kind: 'building', id: meta.id, sx, sy: sy - 24 * zoom, r: Math.max(40, meta.w * PX_PER_M * 0.45) * zoom });
        labels.push({ text: meta.name, sx, sy: sy - (meta.role === 'library' ? 84 : 66) * zoom });
      }

      const drawItem = (it: LayoutItem, bm: BuildingMeta | undefined, peek: boolean) => () => {
        ctx.save();
        ctx.translate(sx, sy);
        ctx.scale(zoom, zoom);
        if (it.kind === 'house') drawHouse(ctx, 0, 0, it, glow, state.time, bm, peek);
        else if (it.kind === 'library') drawLibrary(ctx, 0, 0, it, glow, peek);
        else if (it.kind === 'fountain') drawFountain(ctx, 0, 0, state.time);
        else if (it.kind === 'bell') drawBellTower(ctx, 0, 0, state.time);
        else if (it.kind === 'board') drawBoard(ctx, 0, 0);
        else if (it.kind === 'stall') drawStall(ctx, 0, 0, glow);
        else if (it.kind === 'notebox') drawNoteBox(ctx, 0, 0, state.time);
        else if (it.kind === 'portal') drawPortal(ctx, 0, 0, state.time);
        else if (it.kind === 'lamp') drawLamp(ctx, 0, 0, glow);
        else if (it.kind === 'bush') drawBush(ctx, 0, 0, it);
        else if (it.kind === 'flowers') drawFlowers(ctx, 0, 0, it);
        else if (it.kind === 'rock') drawRock(ctx, 0, 0, it);
        else if (it.kind === 'fence') {
          ctx.fillStyle = OUTLINE;
          ctx.fillRect(-13, -10, 26, 5);
          ctx.fillRect(-9, -13, 5, 15);
          ctx.fillRect(4, -13, 5, 15);
          ctx.fillStyle = '#a6794d';
          ctx.fillRect(-12, -9, 24, 3);
          ctx.fillRect(-8, -12, 3, 13);
          ctx.fillRect(5, -12, 3, 13);
          ctx.fillStyle = '#c99c6e';
          ctx.fillRect(-8, -12, 3, 2);
          ctx.fillRect(5, -12, 3, 2);
        } else {
          drawTree(ctx, 0, 0, it, state.time);
        }
        // 掀顶透视模式下，直接在室内渲染绑定的 SemanticArtifact 交互图腾
        if (peek && bm) {
          bm.artifacts.forEach((spec) => {
            const art = store.artifacts.find((a) => a.artifactId === `bld:${bm.id}:${spec.slot}`);
            if (art) drawArtifactTotem(ctx, spec.ox, spec.oy, art, state.time);
          });
        }
        ctx.restore();
      };
      if (isPeekOpen && meta) {
        meta.artifacts.forEach((spec) => {
          hits.push({ kind: 'artifact', id: `bld:${meta.id}:${spec.slot}`, sx: sx + spec.ox * zoom, sy: sy + (spec.oy - 12) * zoom, r: 16 * zoom });
        });
      }
      const sortBias = item.kind === 'flowers' ? -2 : item.kind === 'fountain' ? -0.4 : 0;
      drawables.push({ z: wz + sortBias, draw: drawItem(item, meta, isPeekOpen) });
    });
  }

  // 2. 地面点击目标涟漪
  if (state.walkMarker && Date.now() < state.walkMarker.until) {
    const [mx, my] = toScreen(state.walkMarker.x, state.walkMarker.z);
    const p = 1 - (state.walkMarker.until - Date.now()) / 500;
    ctx.strokeStyle = `rgba(255, 250, 224, ${(1 - p).toFixed(2)})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(mx, my, (6 + p * 14) * zoom * 0.5, (3 + p * 7) * zoom * 0.5, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 3. 玩家摆放的物件 / 蓝图
  for (const prop of store.props) {
    const [sx, sy] = toScreen(prop.pos.x, prop.pos.z);
    if (sx < -80 || sx > width + 80 || sy < -80 || sy > height + 80) continue;
    const stage = stageOf(prop);
    drawables.push({
      z: prop.pos.z,
      draw: () => {
        ctx.save();
        ctx.translate(sx, sy);
        ctx.scale(zoom, zoom);
        drawPlacedProp(ctx, 0, 0, prop, stage);
        ctx.restore();
      },
    });
  }

  // 4. v2.1 可变语义物件微图腾
  for (const art of store.artifacts) {
    const spot = art.parentKind === 'chunk_ground'
      ? art.pos
      : art.parentKind === 'prop'
        ? store.props.find((p) => p.id === art.parentId)?.pos
        : undefined;
    if (!spot) continue;
    const ax = spot.x + (art.parentKind === 'prop' ? 0.9 : 0);
    const [sx, sy] = toScreen(ax, spot.z);
    if (sx < -40 || sx > width + 40 || sy < -40 || sy > height + 40) continue;
    hits.push({ kind: 'artifact', id: art.artifactId, sx, sy: sy - 14 * zoom, r: 16 * zoom });
    drawables.push({
      z: spot.z + 0.1,
      draw: () => {
        ctx.save();
        ctx.translate(sx, sy);
        ctx.scale(zoom, zoom);
        drawArtifactTotem(ctx, 0, 0, art, state.time);
        ctx.restore();
      },
    });
  }

  // 5. 小镇可爱环境生物（橘猫、白鸽、方盒小机器人）
  const catX = -2.8 + Math.sin(state.time * 0.18) * 1.4;
  const catZ = 4.6 + Math.cos(state.time * 0.18) * 0.5;
  const [csx, csy] = toScreen(catX, catZ);
  drawables.push({
    z: catZ,
    draw: () => { ctx.save(); ctx.translate(csx, csy); ctx.scale(zoom, zoom); drawPixelCat(ctx, 0, 0, state.time); ctx.restore(); },
  });
  const botX = 1.9 + Math.cos(state.time * 0.45) * 0.9;
  const botZ = 5.4 + Math.sin(state.time * 0.45) * 0.5;
  const [bsx, bsy] = toScreen(botX, botZ);
  drawables.push({
    z: botZ,
    draw: () => { ctx.save(); ctx.translate(bsx, bsy); ctx.scale(zoom, zoom); drawPixelBot(ctx, 0, 0, state.time); ctx.restore(); },
  });
  for (let i = 0; i < 3; i += 1) {
    const a = state.time * 0.7 + i * 2.1;
    const pxW = Math.cos(a) * 3.1;
    const pzW = Math.sin(a) * 2.2;
    const [psx, psy] = toScreen(pxW, pzW);
    drawables.push({
      z: pzW + 0.2,
      draw: () => { ctx.save(); ctx.translate(psx, psy - 18 * zoom); ctx.scale(zoom, zoom); drawPixelPigeon(ctx, 0, 0, state.time + i); ctx.restore(); },
    });
  }

  // 5.5 v2.5: 全区块体素（64×64×16 3/4 斜顶像素砖 + 动态掀顶透视 cutaway + 命名气泡）
  const focusChunk = store.chunk;
  const focusLocal = worldToChunkLocalVoxel(state.self.pos.x, state.self.pos.y, state.self.pos.z, focusChunk);
  const activeClusters = clustersOf(focusChunk);
  const insideCluster = activeClusters.find((c) =>
    c.enclosureRatio >= 0.5 &&
    focusLocal.x >= c.bounds.minX && focusLocal.x <= c.bounds.maxX &&
    focusLocal.z >= c.bounds.minZ && focusLocal.z <= c.bounds.maxZ,
  );
  const cutawayY = insideCluster ? focusLocal.y + 2 : 99;
  for (const ch of store.window) {
    const grid = mergedVoxelGridOf(ch);
    const chCenter = chunkCenter(ch);
    for (const [k, mat] of grid) {
      if (mat === 0) continue;
      const { x, y, z } = unpackVoxelIndexKey(k);
      if (ch === focusChunk && insideCluster && y >= cutawayY &&
        x >= insideCluster.bounds.minX && x <= insideCluster.bounds.maxX &&
        z >= insideCluster.bounds.minZ && z <= insideCluster.bounds.maxZ) {
        continue; // Dynamic roof cutaway so interior chests/loot/combat remain crisp & readable
      }
      const wx = chCenter.x - VOXEL_CHUNK_W / 2 + x + 0.5;
      const wz = chCenter.z - VOXEL_CHUNK_W / 2 + z + 0.5;
      const [vsx, vsy] = toScreen(wx, wz);
      if (vsx < -28 || vsx > width + 28 || vsy < -60 || vsy > height + 40) continue;
      const sprite = getVoxelTileSprite(mat);
      const liftPx = y * 9 * zoom;
      drawables.push({
        z: wz + y * 0.001,
        draw: () => {
          ctx.save();
          ctx.imageSmoothingEnabled = false;
          ctx.translate(vsx, vsy - liftPx);
          ctx.scale(zoom, zoom);
          ctx.drawImage(sprite, -8, -12, 16, 16);
          ctx.restore();
        },
      });
    }
    // Observer / Deictic cluster naming pills (top subjectiveNames[0] + competing name badge)
    for (const cl of clustersOf(ch)) {
      const topName = cl.subjectiveNames[0];
      if (!topName) continue;
      const mx = (cl.bounds.minX + cl.bounds.maxX) / 2;
      const mz = (cl.bounds.minZ + cl.bounds.maxZ) / 2;
      const worldMid = chunkLocalVoxelToWorld(mx, cl.bounds.maxY + 1, mz, ch);
      const [lsx, lsy] = toScreen(worldMid.x, worldMid.z);
      if (lsx < -80 || lsx > width + 80 || lsy < -80 || lsy > height + 80) continue;
      const competing = Math.max(0, cl.subjectiveNames.length - 1);
      const text = competing > 0 ? `${topName.label} (+${competing})` : topName.label;
      labels.push({ sx: lsx, sy: lsy - (cl.bounds.maxY + 1.5) * 9 * zoom, text, subtle: false });
    }
  }

  // 5.6 v2.4: 资源采集点、地面掉落物与实体容器（严格 Y 排序与 16-bit 像素精灵图集）
  for (const ch of store.window) {
    for (const node of resourceNodesForChunk(ch)) {
      const [nsx, nsy] = toScreen(node.pos.x, node.pos.z);
      if (nsx < -40 || nsx > width + 40 || nsy < -40 || nsy > height + 40) continue;
      const sprite = getItemPixelSprite(node.itemId);
      drawables.push({
        z: node.pos.z,
        draw: () => {
          ctx.save();
          ctx.imageSmoothingEnabled = false;
          ctx.translate(nsx, nsy);
          ctx.scale(zoom, zoom);
          ctx.fillStyle = 'rgba(42, 32, 24, 0.25)';
          ctx.beginPath(); ctx.ellipse(0, 1, 7, 3.5, 0, 0, Math.PI * 2); ctx.fill();
          ctx.drawImage(sprite, -7, -11, 14, 14);
          ctx.restore();
        },
      });
    }
  }
  for (const drop of store.groundItems) {
    const [gsx, gsy] = toScreen(drop.pos.x, drop.pos.z);
    if (gsx < -40 || gsx > width + 40 || gsy < -40 || gsy > height + 40) continue;
    const itemId = drop.slot.kind === 'item' ? drop.slot.itemId : 'bearer_token';
    const spec = ITEM_VISUALS[itemId];
    const sprite = getItemPixelSprite(itemId);
    const bob = Math.sin(state.time * 3 + drop.pos.x) * 2;
    drawables.push({
      z: drop.pos.z + 0.05,
      draw: () => {
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.translate(gsx, gsy);
        ctx.scale(zoom, zoom);
        ctx.fillStyle = 'rgba(42, 32, 24, 0.24)';
        ctx.beginPath(); ctx.ellipse(0, 1, 6, 3, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = spec.ringColor;
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.ellipse(0, 1, 7.5, 3.8, 0, 0, Math.PI * 2); ctx.stroke();
        if (spec.emissive) lamps.push([gsx, gsy - 4 * zoom]);
        ctx.drawImage(sprite, -6, -12 + bob, 12, 12);
        ctx.restore();
      },
    });
  }
  for (const box of store.containers) {
    const [bsx0, bsy0] = toScreen(box.pos.x, box.pos.z);
    if (bsx0 < -40 || bsx0 > width + 40 || bsy0 < -40 || bsy0 > height + 40) continue;
    const dmgRatio = 1 - Math.max(0, box.durability) / Math.max(1, box.maxDurability);
    const sprite = getContainerPixelSprite(box.kind, { isLocked: box.durability > 0 && box.lockKind !== 'unlocked', damageRatio: dmgRatio });
    drawables.push({
      z: box.pos.z,
      draw: () => {
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.translate(bsx0, bsy0);
        ctx.scale(zoom, zoom);
        ctx.fillStyle = 'rgba(42, 32, 24, 0.28)';
        ctx.beginPath(); ctx.ellipse(0, 2, 10, 4.5, 0, 0, Math.PI * 2); ctx.fill();
        ctx.drawImage(sprite, -8, -14, 16, 16);
        ctx.restore();
      },
    });
  }

  // 6. 所有角色（Y 排序穿插于建筑与树冠前后）
  const shownActors: { actor: ActorRuntime; sx: number; sy: number; isSelf: boolean }[] = [];
  for (const actor of actors.values()) {
    if (actor.kind === 'sprite' || state.hiddenFn(actor.ownerPeerId)) continue;
    const isSelf = actor.id === state.self.id;
    if (isSelf && store.viewMode === 'observer') continue;
    const [sx, sy] = toScreen(actor.pos.x, actor.pos.z);
    if (sx < -60 || sx > width + 60 || sy < -80 || sy > height + 60) continue;
    const meta = store.metabolicByPeer[actor.ownerPeerId];
    const isDormantNative = actor.id.startsWith('native:') && actor.anim === 'sit';
    const alpha = isDormantNative ? 0.45 : store.viewMode === 'observer' && meta?.tier === 'faint' ? 0.58 : 1;
    shownActors.push({ actor, sx, sy, isSelf });
    hits.push({ kind: 'actor', id: actor.id, sx, sy: sy - 14 * zoom, r: 16 * zoom });
    drawables.push({
      z: actor.pos.z,
      draw: () => {
        ctx.save();
        ctx.translate(sx, sy);
        ctx.scale(zoom, zoom);
        drawPixelCharacter(ctx, 0, 0, actor, state.time, { isSelf, alpha });
        ctx.restore();
      },
    });
  }

  drawables.sort((a, b) => a.z - b.z);
  for (const item of drawables) item.draw();

  // 7. 昼夜色温滤镜 + 暖金路灯/窗户/传送门光晕（深邃蓝夜色 + 琥珀暖光池，更具 HD-2D 质感）
  const isRaining = state.weather === 'rain';
  if (glow > 0.34 || isRaining) {
    const nightAmt = Math.min(1, Math.max(0, (glow - 0.32) / 0.68));
    ctx.fillStyle = state.weather === 'night' || nightAmt > 0.64
      ? `rgba(11, 18, 48, ${(0.36 + nightAmt * 0.32).toFixed(2)})`
      : state.weather === 'dusk'
        ? `rgba(196, 98, 52, ${(0.20 + nightAmt * 0.10).toFixed(2)})`
        : 'rgba(46, 66, 92, 0.16)';
    ctx.fillRect(0, 0, width, height);

    if (glow > 0.34) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const [lx, ly] of lamps) {
        const radius = 84 * zoom * (0.82 + nightAmt * 0.5);
        const grad = ctx.createRadialGradient(lx, ly, 2, lx, ly, radius);
        grad.addColorStop(0, `rgba(255, 224, 134, ${(0.52 * nightAmt + 0.12).toFixed(2)})`);
        grad.addColorStop(0.45, `rgba(255, 178, 76, ${(0.22 * nightAmt).toFixed(2)})`);
        grad.addColorStop(1, 'rgba(255, 178, 76, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(lx, ly, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // 8. 漂浮萤火 / 金色花粉微粒
  ctx.fillStyle = glow > 0.55 ? 'rgba(255, 232, 138, 0.8)' : 'rgba(255, 250, 224, 0.55)';
  for (let i = 0; i < 18; i += 1) {
    const mx = ((i * 197 + state.time * 14 * ((i % 3) + 1) * 0.4) % width);
    const my = ((i * 131 + Math.sin(state.time * 1.1 + i) * 28) % height + height) % height;
    ctx.fillRect(Math.round(mx), Math.round(my), 2, 2);
  }

  // 9. 像素雨丝
  if (isRaining) {
    ctx.strokeStyle = 'rgba(205, 232, 245, 0.52)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 55; i += 1) {
      const rx = ((i * 97 - state.time * 140) % width + width) % width;
      const ry = ((i * 61 + state.time * 360) % height);
      ctx.beginPath(); ctx.moveTo(rx, ry); ctx.lineTo(rx - 4, ry + 11); ctx.stroke();
    }
  }

  // 9.5 世界原住民的脑波光束（不随态势图开关）
  drawNativeBeams(ctx, toScreen, zoom);

  // 10. 四层宏观社会态势图（2D 原生渲染）
  if (store.isMeshVisible) {
    drawMeshOverlay2D(ctx, toScreen, state.self.pos, state.time, state.hiddenFn);
  }

  // 10.5 建筑与区域白边浮点标签
  for (const lb of labels) {
    drawPlaceLabel(ctx, lb.sx, lb.sy, lb.text, zoom, lb.subtle);
  }

  // 11. 斯坦福小镇式对话气泡与精致名牌（顶层绘制，不被遮挡）
  for (const s of shownActors) {
    drawBubbleAndName(ctx, s.sx, s.sy, s.actor, s.isSelf, store.isTuring, zoom);
  }

  return { hits };
};
