// 3D 渲染性能基准（Issue #35）：在真实页面里注入合成 agent，统计 draw calls / 三角形 / 帧率。
// 用法示例：
//   node scripts/perf-agent-scaling.mjs --agents 0,30,60,100,150 --throttle 1,6 --duration 2500
//   node scripts/perf-agent-scaling.mjs --throttle 6 --agents 0,100 --json --out perf.json
// 注意：依赖 Playwright 的 Chromium 与 GPU；无头环境不保证与真实浏览器一致的绝对帧率，重在相对比较与 draw call 预算。
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { launch, openTown, sleep, frameStats } from '../e2e/harness.mjs';

const args = new Map();
for (let i = 2; i < process.argv.length; i += 1) {
  const arg = process.argv[i];
  if (!arg.startsWith('--')) continue;
  const [key, inline] = arg.slice(2).split('=');
  if (inline !== undefined) args.set(key, inline);
  else if (process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) { args.set(key, process.argv[i + 1]); i += 1; }
  else args.set(key, '1');
}
const agentsList = (args.get('agents') ?? '0,10,30,60,100,150').split(',').map((n) => Math.max(0, Number(n) || 0));
const throttleList = (args.get('throttle') ?? '1').split(',').map((n) => Math.max(1, Number(n) || 1));
const dpr = Math.max(0.5, Number(args.get('dpr') ?? 1));
const quality = args.get('quality') ?? 'normal';
const duration = Math.max(1000, Number(args.get('duration') ?? 2500));
const settle = Math.max(1000, Number(args.get('settle') ?? 3000));
const jsonOut = args.has('json');
const outFile = args.get('out');
// 可选 draw-call 预算门禁：--max-draws "0:200,100:260"（只检查不节流的行）
const maxDraws = new Map();
for (const part of (args.get('max-draws') ?? '').split(',')) {
  if (!part) continue;
  const [agentsKey, limit] = part.split(':');
  if (agentsKey !== undefined && limit !== undefined) maxDraws.set(agentsKey, Number(limit));
}
const viewport = { width: 1280, height: 760 };
const offlineRelays = { nostr: ['wss://127.0.0.1:65534'], torrent: [], mqtt: [], stun: ['stun:127.0.0.1:65533'] };

/** 在页面加载前安装 WebGL draw 计数与帧计数；序列化成字符串传给 addInitScript。 */
const instrument = () => {
  const stat = (window.__perfStat = { draws: 0, tris: 0, frames: 0 });
  const wrap = (proto, names) => {
    if (!proto) return;
    for (const fn of names) {
      const orig = proto[fn];
      if (!orig) continue;
      Object.defineProperty(proto, fn, {
        configurable: true,
        writable: true,
        value: function (...callArgs) {
          stat.draws += 1;
          const mode = callArgs[0];
          const instanced = fn.includes('Instanced');
          const count = instanced ? (fn === 'drawElementsInstanced' ? callArgs[1] : callArgs[2]) : (fn === 'drawElements' ? callArgs[1] : callArgs[2]);
          const instances = instanced ? callArgs[fn === 'drawElementsInstanced' ? 4 : 3] : 1;
          if (mode === 4) stat.tris += (count / 3) * instances;
          return orig.apply(this, callArgs);
        },
      });
    }
  };
  const names = ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced'];
  wrap(window.WebGL2RenderingContext && WebGL2RenderingContext.prototype, names);
  wrap(window.WebGLRenderingContext && WebGLRenderingContext.prototype, names);
  const loop = () => { stat.frames += 1; requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
};

let server;
let chrome;
const rows = [];
try {
  [server, chrome] = await Promise.all([
    createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'error', server: { port: 0, host: '127.0.0.1' } }).then((s) => s.listen()),
    launch(),
  ]);
  const url = server.resolvedUrls.local[0];
  for (const throttle of throttleList) {
    for (const agents of agentsList) {
      const init = `localStorage.setItem('tabtown-quality', ${JSON.stringify(quality)}); (${instrument.toString()})();`;
      const ctx = await chrome.newContext({ viewport, deviceScaleFactor: dpr, ignoreHTTPSErrors: true });
      let row;
      try {
        const w = await openTown(chrome, url, { name: 'Perf', relays: offlineRelays, context: ctx, init });
        await w.page.evaluate(async (count) => {
          const { actors, createActor } = await import('/src/state/actors.ts');
          const { patchTown } = await import('/src/state/useTownStore.ts');
          const self = [...actors.values()].find((a) => a.isLocal);
          const ox = self.pos.x; const oz = self.pos.z;
          for (let i = 0; i < count; i += 1) {
            const id = `perf:${i}:agent`;
            const angle = (i * 2.399963) % (Math.PI * 2);
            const radius = 2.5 + (i % 6) * 1.6;
            const actor = createActor({
              id, ownerPeerId: `perf:${i}`, kind: 'agent', name: `Agent${i}`, avatarSeed: 1000 + i * 7919,
              pos: { x: ox + Math.cos(angle) * radius, y: 0, z: oz + Math.sin(angle) * radius },
            }, false);
            actor.interpolator = null;
            actors.set(id, actor);
          }
          patchTown({ actorIds: [...actors.keys()] });
          // 合成 actor 不会被网络刷新 lastSeen，定时续期防止被 pruneActors 清掉
          setInterval(() => { const now = Date.now(); for (const [id, actor] of actors) if (id.startsWith('perf:')) actor.lastSeen = now; }, 400);
        }, agents);
        await sleep(settle);
        const client = await ctx.newCDPSession(w.page);
        if (throttle > 1) await client.send('Emulation.setCPUThrottlingRate', { rate: throttle });
        await sleep(300);
        const before = await w.page.evaluate(() => ({ ...window.__perfStat }));
        const frame = await frameStats(w, duration);
        const after = await w.page.evaluate(() => ({ ...window.__perfStat }));
        if (throttle > 1) await client.send('Emulation.setCPUThrottlingRate', { rate: 1 }).catch(() => {});
        const actual = await w.page.evaluate(() => window.__town.debug().state.actorIds.length);
        const frames = Math.max(1, after.frames - before.frames);
        row = {
          agents, actors: actual, throttle, dpr, quality, viewport: `${viewport.width}x${viewport.height}`,
          drawCalls: Number(((after.draws - before.draws) / frames).toFixed(1)),
          triangles: Math.round((after.tris - before.tris) / frames),
          fps: frame.fps, p95Ms: frame.p95, maxMs: frame.max,
        };
      } finally {
        await ctx.close();
      }
      rows.push(row);
      if (!jsonOut) {
        console.log(`${String(row.agents).padStart(4)} agents (${String(row.actors).padStart(3)} actors)  throttle=${row.throttle}x dpr=${row.dpr}  draws=${String(row.drawCalls).padStart(7)}  tris=${String(row.triangles).padStart(8)}  fps=${String(row.fps).padStart(3)}  p95=${row.p95Ms}ms  max=${row.maxMs}ms`);
      }
    }
  }
  // 斜率：同一节流倍率下，agent 增加带来的边际成本
  const slopes = throttleList.map((throttle) => {
    const group = rows.filter((r) => r.throttle === throttle && r.actors > 0).sort((a, b) => a.actors - b.actors);
    if (group.length < 2) return null;
    const a = group[0]; const b = group[group.length - 1];
    const da = Math.max(1, b.actors - a.actors);
    return { throttle, actorsFrom: a.actors, actorsTo: b.actors, drawsPerAgent: Number(((b.drawCalls - a.drawCalls) / da).toFixed(2)), trisPerAgent: Math.round((b.triangles - a.triangles) / da) };
  }).filter(Boolean);
  if (slopes.length) {
    console.log('marginal cost:', JSON.stringify(slopes));
  }
  let violations = 0;
  if (maxDraws.size) {
    for (const row of rows) {
      if (row.throttle !== 1) continue;
      const limit = maxDraws.get(String(row.agents));
      if (limit === undefined) continue;
      if (row.drawCalls > limit) {
        console.error(`[perf] draw-call budget exceeded at ${row.agents} agents: ${row.drawCalls} > ${limit}`);
        violations += 1;
      }
    }
    if (!violations) console.log('[perf] draw-call budgets OK');
  }
  if (outFile) writeFileSync(outFile, JSON.stringify({ rows, slopes, violations }, null, 2));
  if (jsonOut) console.log(JSON.stringify({ rows, slopes, violations }, null, 2));
  if (violations) process.exitCode = 1;
} catch (err) {
  console.error('[perf] failed:', err?.stack ?? err);
  process.exitCode = 1;
} finally {
  await Promise.allSettled([chrome?.close(), server?.close()]);
}
