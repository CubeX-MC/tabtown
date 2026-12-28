import { VOXEL_CELLS, VOXEL_MATERIALS, VOXEL_SIZE, VoxelDelta, voxelIndex, type VoxelEntry } from './voxel';

/**
 * 16×16 像素画板（纯逻辑，无渲染/UI）。
 * 画板立到体素地块远边（z=15）成一面墙：行 0 在墙顶（y=15），
 * 列 0 对应 x=15——从广场一侧看墙时左右不镜像，画什么样墙上就是什么样。
 * 发布只发与墙面现状不同的格子，拆成不超过单条上限的签名差分，
 * 同步与防 griefing 规则与手工堆方块完全共用，不另开通道。
 */
export const PIXEL_BOARD_SIZE = VOXEL_SIZE;
export const PIXEL_WALL_Z = VOXEL_SIZE - 1;
export const PIXEL_CELLS = PIXEL_BOARD_SIZE * PIXEL_BOARD_SIZE;

export type PixelBoard = Uint8Array;

const checkBoard = (board: PixelBoard) => {
  if (board.length !== PIXEL_CELLS) throw new RangeError(`画板须为 ${PIXEL_CELLS} 格`);
};
const checkCell = (col: number, row: number) => {
  if (!Number.isInteger(col) || col < 0 || col >= PIXEL_BOARD_SIZE) throw new RangeError(`col 超出 0..15：${col}`);
  if (!Number.isInteger(row) || row < 0 || row >= PIXEL_BOARD_SIZE) throw new RangeError(`row 超出 0..15：${row}`);
};
const checkMaterial = (material: number) => {
  if (!Number.isInteger(material) || material < 0 || material >= VOXEL_MATERIALS) {
    throw new RangeError(`material 超出 0..15：${material}`);
  }
};

export const emptyPixelBoard = (): PixelBoard => new Uint8Array(PIXEL_CELLS);

export const pixelAt = (board: PixelBoard, col: number, row: number): number => {
  checkBoard(board); checkCell(col, row);
  return board[row * PIXEL_BOARD_SIZE + col]!;
};

/** 涂一格，返回新画板；涂成原样时返回原引用，方便 UI 跳过重渲染 */
export const paintPixel = (board: PixelBoard, col: number, row: number, material: number): PixelBoard => {
  checkBoard(board); checkCell(col, row); checkMaterial(material);
  const index = row * PIXEL_BOARD_SIZE + col;
  if (board[index] === material) return board;
  const next = new Uint8Array(board);
  next[index] = material;
  return next;
};

/** 洪水填充：把与起点同色且四连通的区域整片换色 */
export const floodFillPixel = (board: PixelBoard, col: number, row: number, material: number): PixelBoard => {
  checkBoard(board); checkCell(col, row); checkMaterial(material);
  const target = board[row * PIXEL_BOARD_SIZE + col]!;
  if (target === material) return board;
  const next = new Uint8Array(board);
  const stack: [number, number][] = [[col, row]];
  while (stack.length) {
    const [x, y] = stack.pop()!;
    if (x < 0 || x >= PIXEL_BOARD_SIZE || y < 0 || y >= PIXEL_BOARD_SIZE) continue;
    const index = y * PIXEL_BOARD_SIZE + x;
    if (next[index] !== target) continue;
    next[index] = material;
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  return next;
};

/** 画板格 → 墙面体素坐标（见文件头朝向约定） */
export const pixelWallEntry = (col: number, row: number, material: number): VoxelEntry => {
  checkCell(col, row); checkMaterial(material);
  return { x: PIXEL_BOARD_SIZE - 1 - col, y: PIXEL_BOARD_SIZE - 1 - row, z: PIXEL_WALL_Z, material };
};

/** 从地块快照读回墙面现在的画；非法材质按空气处理，不拖垮画板 */
export const pixelBoardFromVoxels = (cells: Uint8Array): PixelBoard => {
  if (cells.length !== VOXEL_CELLS) throw new RangeError('区块数组须为 4096 字节');
  const board = emptyPixelBoard();
  for (let row = 0; row < PIXEL_BOARD_SIZE; row += 1) {
    for (let col = 0; col < PIXEL_BOARD_SIZE; col += 1) {
      const { x, y, z } = pixelWallEntry(col, row, 0);
      const material = cells[voxelIndex(x, y, z)]!;
      board[row * PIXEL_BOARD_SIZE + col] = material < VOXEL_MATERIALS ? material : 0;
    }
  }
  return board;
};

/** 与墙面现状不同的格子，即这次发布真正要改的格子 */
export const pixelBoardChanges = (board: PixelBoard, cells: Uint8Array): VoxelEntry[] => {
  checkBoard(board);
  if (cells.length !== VOXEL_CELLS) throw new RangeError('区块数组须为 4096 字节');
  const changes: VoxelEntry[] = [];
  for (let row = 0; row < PIXEL_BOARD_SIZE; row += 1) {
    for (let col = 0; col < PIXEL_BOARD_SIZE; col += 1) {
      const material = board[row * PIXEL_BOARD_SIZE + col]!;
      checkMaterial(material);
      const entry = pixelWallEntry(col, row, material);
      if (cells[voxelIndex(entry.x, entry.y, entry.z)] !== material) changes.push(entry);
    }
  }
  return changes;
};

/** 改动拆成差分批：每批不超过单条编辑上限，整幅新画至多四批 */
export const pixelBoardDeltas = (board: PixelBoard, cells: Uint8Array, maxPerEdit: number): VoxelDelta[] => {
  if (!Number.isInteger(maxPerEdit) || maxPerEdit < 1) throw new RangeError(`maxPerEdit 须为正整数：${maxPerEdit}`);
  const changes = pixelBoardChanges(board, cells);
  const deltas: VoxelDelta[] = [];
  for (let i = 0; i < changes.length; i += maxPerEdit) {
    const delta = new VoxelDelta();
    changes.slice(i, i + maxPerEdit).forEach((entry) => delta.set(entry));
    deltas.push(delta);
  }
  return deltas;
};
