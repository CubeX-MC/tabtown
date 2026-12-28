// node e2e/regions.mjs：打印中心附近的区域地图与稀有景观位置，挑选截图或游玩地点时用
import { createServer } from 'vite';

const RANGE = 6;
const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const { regionOf } = await server.ssrLoadModule('/src/world/biomes.ts');
  const { layoutOf } = await server.ssrLoadModule('/src/world/layout.ts');
  const axis = Array.from({ length: RANGE * 2 + 1 }, (_, i) => i - RANGE);
  console.log(`      ${axis.map((x) => String(x).padEnd(6)).join('')}`);
  axis.forEach((z) => console.log(String(z).padEnd(6) + axis.map((x) => regionOf(`${x}_${z}`).id.slice(0, 5).padEnd(6)).join('')));
  const sites = axis.flatMap((z) => axis.map((x) => `${x}_${z}`)).map((key) => ({ key, wonder: layoutOf(key).wonder })).filter((s) => s.wonder);
  sites.forEach(({ key, wonder }) => console.log(key, regionOf(key).id, wonder.kind, wonder.x, wonder.z));
} finally {
  await server.close();
}
