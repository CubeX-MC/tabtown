/** 可以走进去的建筑：墙、门洞与家具的平面数据，画面与碰撞共用一份，两者不会对不上。 */

export interface Slab {
  x: number;
  z: number;
  hx: number;
  hz: number;
}
export interface RoomSeat {
  x: number;
  z: number;
  rotY: number;
  /** 坐面离地高度 */
  y: number;
}
export type RoomKind = 'house' | 'library';
type Size = readonly [number, number, number];

export const WALL_M = 0.26;
export const DOOR_HEIGHT = 2.35;
const DOOR_HALF: Record<RoomKind, number> = { house: 1, library: 1.3 };
export const doorHalf = (kind: RoomKind): number => DOOR_HALF[kind];

/** 以建筑中心为原点、门朝 +z 的五段墙：左、右、后、门左、门右 */
export const wallSlabs = (kind: RoomKind, [w, , d]: Size): Slab[] => {
  const t = WALL_M / 2;
  const gap = DOOR_HALF[kind];
  const side = (w / 2 - gap) / 2;
  return [
    { x: -w / 2 + t, z: 0, hx: t, hz: d / 2 },
    { x: w / 2 - t, z: 0, hx: t, hz: d / 2 },
    { x: 0, z: -d / 2 + t, hx: w / 2, hz: t },
    { x: -gap - side, z: d / 2 - t, hx: side, hz: t },
    { x: gap + side, z: d / 2 - t, hx: side, hz: t },
  ];
};

/** 家具：靠墙放，门口到屋心始终留出通道 */
export const furnitureSlabs = (kind: RoomKind, [w, , d]: Size): Record<string, Slab> => (kind === 'library'
  ? {
    shelfBack: { x: 0, z: -d / 2 + 0.6, hx: w / 2 - 0.9, hz: 0.3 },
    shelfLeft: { x: -w / 2 + 0.6, z: -0.6, hx: 0.3, hz: d / 2 - 1.9 },
    shelfRight: { x: w / 2 - 0.6, z: -0.6, hx: 0.3, hz: d / 2 - 1.9 },
    table: { x: 0, z: -1.2, hx: 1.5, hz: 0.6 },
  }
  : {
    bed: { x: -w / 2 + 0.95, z: -d / 2 + 1.35, hx: 0.6, hz: 1 },
    shelf: { x: w / 2 - 0.95, z: -d / 2 + 0.48, hx: 0.6, hz: 0.2 },
    table: { x: w / 2 - 0.85, z: 0.1, hx: 0.45, hz: 0.55 },
  });

/** 屋里能坐的位置 */
export const roomSeats = (kind: RoomKind, size: Size): RoomSeat[] => {
  const [w, , d] = size;
  if (kind === 'library') return [-0.9, 0.9].flatMap((x) => [{ x, z: -0.1, rotY: Math.PI, y: 0.45 }, { x, z: -2.3, rotY: 0, y: 0.45 }]);
  return [{ x: w / 2 - 1.75, z: 0.1, rotY: Math.PI / 2, y: 0.45 }, { x: -w / 2 + 1.35, z: -d / 2 + 1.35, rotY: Math.PI / 2, y: 0.5 }];
};

/** 凳子坐面的碰撞半边长（米）；绘制与碰撞都从同一份 roomStoolSeats 派生 */
export const roomSeatObstacleHalfExtentM = 0.24;

/** 画面里真正画出圆凳的座位（床边 y=0.5 的坐位没有凳子模型） */
export const roomStoolSeats = (kind: RoomKind, size: Size): RoomSeat[] =>
  roomSeats(kind, size).filter((seat) => seat.y === 0.45);

/** 室内凳子对应的静态碰撞块；与 buildings.ts 的 stools() 共用 roomStoolSeats，避免“可见却可穿过” */
export const roomStoolSlabs = (kind: RoomKind, size: Size): Slab[] =>
  roomStoolSeats(kind, size).map((seat) => ({
    x: seat.x, z: seat.z, hx: roomSeatObstacleHalfExtentM, hz: roomSeatObstacleHalfExtentM,
  }));

/** 随建筑一起转向（只会是 90° 的整数倍）并平移 */
export const turnSlab = (slab: Slab, x: number, z: number, rotY: number): Slab => {
  const [c, s] = [Math.round(Math.cos(rotY)), Math.round(Math.sin(rotY))];
  return {
    x: x + slab.x * c + slab.z * s, z: z - slab.x * s + slab.z * c,
    hx: s ? slab.hz : slab.hx, hz: s ? slab.hx : slab.hz,
  };
};
export const turnSeat = (seat: RoomSeat, x: number, z: number, rotY: number): RoomSeat => {
  const at = turnSlab({ x: seat.x, z: seat.z, hx: 0, hz: 0 }, x, z, rotY);
  return { x: at.x, z: at.z, rotY: seat.rotY + rotY, y: seat.y };
};
