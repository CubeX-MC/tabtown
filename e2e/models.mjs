// 模型兼容性检查：用真实的配置、分词器与计算图，权重一律以零代替（不下载 GB 级文件），
// 证明目录里的模型确实能被当前推理库装载并跑完一次生成。需要联网与 WebGPU；不检验说话质量。
import { createServer as createHttp } from 'node:http';
import { Readable } from 'node:stream';
import { createServer } from 'vite';
import { createReport, launchProfile, sleep } from './harness.mjs';

const HUB = 'https://huggingface.co';
const ZEROS = Buffer.alloc(1 << 20);
const isWeight = (path) => /params_shard_\d+\.bin$|\.onnx_data(_\d+)?$/.test(path);
const only = process.argv[2] ?? '';
const r = createReport('模型兼容性（零权重）');

const hub = createHttp(async (req, res) => {
  const head = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-expose-headers': '*' };
  if (req.method === 'OPTIONS') return res.writeHead(204, head).end();
  try {
    if (!isWeight(req.url)) {
      const up = await fetch(HUB + req.url);
      const body = Buffer.from(await up.arrayBuffer());
      return res.writeHead(up.status, { ...head, 'content-length': body.length, 'content-type': up.headers.get('content-type') ?? 'application/octet-stream' }).end(body);
    }
    const up = await fetch(HUB + req.url, { method: 'HEAD' });
    let left = Number(up.headers.get('content-length'));
    res.writeHead(up.status, { ...head, 'content-length': left });
    const zeros = function* () { for (; left > 0; left -= ZEROS.length) yield left >= ZEROS.length ? ZEROS : ZEROS.subarray(0, left); };
    return Readable.from(zeros()).on('error', () => res.destroy()).pipe(res);
  } catch (e) { return res.headersSent ? res.destroy() : res.writeHead(502, head).end(String(e)); }
});
await new Promise((ok) => { hub.listen(0, '127.0.0.1', ok); });
const source = `http://127.0.0.1:${hub.address().port}`;
/** 由本地服务真实返回空白页；拦截伪造的页面会被浏览器当作外网来源，不许访问本机 */
const blank = { name: 'blank', configureServer: (s) => void s.middlewares.use('/blank', (_q, res) => res.setHeader('content-type', 'text/html').end('<!doctype html>')) };
const [chrome, dev] = await Promise.all([launchProfile(), createServer({ plugins: [blank], logLevel: 'error', optimizeDeps: { include: ['@huggingface/transformers', '@mlc-ai/web-llm'] }, server: { port: 0, host: '127.0.0.1' } }).then((s) => s.listen())]);
try {
  const page = await chrome.newPage();
  await page.goto(`${dev.resolvedUrls.local[0]}blank`);
  const models = (await page.evaluate(async () => (await import('/src/agent/modelCatalog.ts')).MODELS)).filter((m) => m.id.includes(only));
  for (const m of models) {
    const out = await page.evaluate(async ({ m, source }) => {
      const at = performance.now(); let last = '';
      const files = { webllm: 'webllmEngine', transformers: 'transformersEngine' };
      try {
        const lib = await import(`/src/agent/engines/${files[m.backend]}.ts`);
        const make = lib.createWebllmEngine ?? lib.createTransformersEngine;
        const engine = await make(m.id, (_p, text) => { last = text; }, source);
        const text = await engine.generate([{ role: 'system', content: '你是居民。' }, { role: 'user', content: '你好' }], 6);
        await engine.dispose();
        return { ok: typeof text === 'string', info: `${Math.round(performance.now() - at)} ms，输出 ${text.length} 字` };
      } catch (e) { return { ok: false, info: `${e} @ ${last}`.slice(0, 400) }; }
    }, { m, source });
    r.check(`${m.label} 可装载并生成`, out.ok, out.info);
    await page.evaluate(async () => { for (const k of await caches.keys()) await caches.delete(k); });
    await sleep(500);
  }
} catch (e) { r.check('流程异常', false, e.stack.split('\n').slice(0, 3).join(' ')); } finally { r.end(); await Promise.all([chrome.close(), dev.close()]); hub.close(); }
