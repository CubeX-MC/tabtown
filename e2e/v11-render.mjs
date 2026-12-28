// v1.1 验收（单机部分，不联机）：推理期间限 30 帧、WebGL 上下文丢失恢复、兼容推理运行时可加载。
import { createServer } from 'vite';
import { createReport, launch, openTown, sleep, until } from './harness.mjs';
const r = createReport('v1.1：显卡保护与兼容推理运行时');
const [chrome, dev] = await Promise.all([launch(), createServer({ logLevel: 'error', optimizeDeps: { include: ['@huggingface/transformers', 'onnxruntime-web/wasm'] }, server: { port: 0, host: '127.0.0.1' } }).then((s) => s.listen())]);
const offline = { nostr: ['wss://127.0.0.1:1'], torrent: [], mqtt: [], stun: ['stun:127.0.0.1:1', 'stun:127.0.0.1:2', 'stun:127.0.0.1:3', 'stun:127.0.0.1:4'] };
try {
  const url = dev.resolvedUrls.local[0];
  const w = await openTown(chrome, url, { name: '甲', relays: offline }); const external = [];
  w.page.on('request', (q) => { if (/^https?:/.test(q.url()) && !q.url().startsWith(url)) external.push(q.url()); });
  await sleep(2500);
  const rendered = () => w.page.evaluate(async () => { const t = window.__town; const { tick } = t; let n = 0; t.tick = (dt) => { n += 1; tick(dt); }; await new Promise((ok) => setTimeout(ok, 3000)); t.tick = tick; return Math.round(n / 3); });
  const setInferring = (v) => w.page.evaluate(async (x) => (await import('/src/state/useTownStore.ts')).patchTown({ isInferring: x }), v);
  const normal = await rendered(); await setInferring(true); await sleep(200); const capped = await rendered(); await setInferring(false); await sleep(200); const after = await rendered();
  r.check('模型生成期间画面限为 30 帧，结束后恢复', normal >= 55 && capped >= 27 && capped <= 32 && after >= 55, `${normal} → ${capped} → ${after}`);

  const lose = () => w.page.evaluate(() => { const c = document.querySelector('canvas'); c.dataset.mark = 'old'; window.__lose = c.getContext('webgl2').getExtension('WEBGL_lose_context'); window.__town.self.pos.x = 5; window.__lose.loseContext(); });
  const pixel = () => w.page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => { const c = document.querySelector('canvas'); const s = Object.assign(document.createElement('canvas'), { width: 8, height: 8 }); const x = s.getContext('2d'); x.drawImage(c, 0, 0, 8, 8); ok(x.getImageData(0, 0, 8, 8).data.some((v, i) => i % 4 !== 3 && v > 30)); })));
  await lose(); await until(w, () => /恢复/.test(window.__town.debug().state.toast ?? ''), null, 3000); await sleep(500); await w.page.evaluate(() => window.__lose.restoreContext());
  await until(w, () => window.__town.debug().state.toast === '画面已恢复', null, 3000); await sleep(800);
  r.check('上下文丢失后原画布恢复', await w.page.evaluate(() => document.querySelector('canvas').dataset.mark === 'old' && !document.querySelector('canvas').getContext('webgl2').isContextLost()));
  await lose(); await until(w, () => document.querySelector('canvas') && document.querySelector('canvas').dataset.mark !== 'old', null, 8000); await sleep(1500);
  r.check('无法恢复时重建画布，世界状态不丢', await w.page.evaluate(() => !document.querySelector('canvas').getContext('webgl2').isContextLost() && Math.abs(window.__town.self.pos.x - 5) < 0.5 && window.__town.debug().state.actorIds.length > 0));
  const shot = await w.page.locator('canvas').screenshot(); r.check('重建后画面有内容', shot.length > 40_000, `${shot.length} 字节`); void pixel;

  // 手工编码的最小 ONNX 模型（Identity），只验证运行时与 WASM 能从本站加载并执行，不下载任何权重
  const out = await w.page.evaluate(async () => {
    const enc = new TextEncoder(); const len = (f, b) => [(f << 3) | 2, b.length, ...b]; const str = (f, s) => len(f, [...enc.encode(s)]); const int = (f, v) => [f << 3, v];
    const value = (n) => [...str(1, n), ...len(2, len(1, [...int(1, 1), ...len(2, len(1, int(1, 1)))]))];
    const node = [...str(1, 'x'), ...str(2, 'y'), ...str(4, 'Identity')];
    const graph = [...len(1, node), ...str(2, 'g'), ...len(11, value('x')), ...len(12, value('y'))];
    const model = new Uint8Array([...int(1, 8), ...len(7, graph), ...len(8, int(2, 13))]);
    const lib = await (await import('/src/agent/engines/transformersEngine.ts')).loadTransformers();
    const ort = await import('/@id/onnxruntime-web/wasm'); ort.env.wasm.wasmPaths = lib.env.backends.onnx.wasm.wasmPaths; ort.env.wasm.numThreads = 1;
    const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] });
    const { y } = await session.run({ x: new ort.Tensor('float32', new Float32Array([42]), [1]) });
    return { y: y.data[0], wasm: lib.env.backends.onnx.wasm.wasmPaths.wasm };
  });
  r.check('兼容推理运行时可执行，且 WASM 来自本站', out.y === 42 && out.wasm.startsWith(url) && external.length === 0, external[0] ?? '');
  const bad = w.logs.filter((l) => /^pageerror/.test(l)); r.check('无未捕获异常', bad.length === 0, bad.slice(0, 2).join(' | '));
} catch (e) { r.check('流程异常', false, e.stack.split('\n').slice(0, 3).join(' ')); } finally { r.end(); await Promise.all([chrome.close(), dev.close()]); }
