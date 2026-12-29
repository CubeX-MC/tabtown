// 验收测试公共设施：静态文件服务器 + 相互隔离的浏览器窗口。
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import { homedir, tmpdir } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';
import { chromium } from 'playwright';

const ROOT = resolve(import.meta.dirname, '../dist');
export const OUTPUT = resolve(import.meta.dirname, 'output');
mkdirSync(OUTPUT, { recursive: true });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.glb': 'model/gltf-binary', '.png': 'image/png', '.svg': 'image/svg+xml' };

/** 每次运行使用独立的联机房间：脚本可并行，也不会闯进真实小镇 */
const PUBLIC_APP_ID = 'symbiotic-town-v2';
const TEST_APP_ID = `symbiotic-town-e2e-${randomUUID()}`;
const isolate = (source) => source.replaceAll(PUBLIC_APP_ID, TEST_APP_ID);

/** 子路径托管，模拟 GitHub Pages 项目页 */
export const BASE = '/symbiotic-town/';
/** 临时自签证书，仅用于在本机模拟 HTTPS 托管 */
const selfSigned = () => {
  const dir = mkdtempSync(join(tmpdir(), 'town-tls-'));
  const [key, cert] = [join(dir, 'k.pem'), join(dir, 'c.pem')];
  const conf = join(dir, 'o.cnf');
  writeFileSync(conf, '[req]\ndistinguished_name=dn\n[dn]\n');
  try {
    execFileSync('openssl', ['req', '-config', conf, '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=localhost'], { stdio: 'ignore' });
    return { key: readFileSync(key), cert: readFileSync(cert) };
  } finally { rmSync(dir, { recursive: true, force: true }); }
};

export const serveDist = ({ https = false, isolateAppId = true } = {}) => new Promise((ok) => {
  const handler = (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    const file = normalize(join(ROOT, path.startsWith(BASE) ? path.slice(BASE.length) || 'index.html' : '404'));
    if (!file.startsWith(ROOT) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
    if (isolateAppId && extname(file) === '.js') res.end(isolate(readFileSync(file, 'utf8')));
    else createReadStream(file).pipe(res);
  };
  const server = https ? createTlsServer(selfSigned(), handler) : createServer(handler);
  server.listen(0, '127.0.0.1', () => ok({ url: `${https ? 'https' : 'http'}://127.0.0.1:${server.address().port}${BASE}`, close: () => server.close() }));
});

const findChromium = () => {
  const base = join(homedir(), 'AppData/Local/ms-playwright');
  if (!existsSync(base)) return undefined;
  const dir = readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().at(-1);
  const exe = dir && ['chrome-win64', 'chrome-win'].map((s) => join(base, dir, s, 'chrome.exe')).find(existsSync);
  return exe || undefined;
};
const ARGS = ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--disable-backgrounding-occluded-windows'];
export const launch = (kind = 'chromium', extra = []) =>
  chromium.launch({ headless: true, args: [...ARGS, ...extra], ...(kind === 'edge' ? { channel: 'msedge' } : { executablePath: findChromium(), channel: undefined }) });

/** 普通（非无痕）档案，缓存真正落盘；关闭时一并清掉临时目录 */
export const launchProfile = async () => {
  const dir = mkdtempSync(join(tmpdir(), 'town-profile-'));
  const ctx = await chromium.launchPersistentContext(dir, { headless: true, args: ARGS, executablePath: findChromium() });
  ctx.on('close', () => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }));
  return ctx;
};

/** 每个窗口使用独立的 BrowserContext（等价无痕窗口：独立 IndexedDB 与身份） */
export const openTown = async (browser, url, { context, name, relays, viewport = { width: 1280, height: 760 }, init, device = {} } = {}) => {
  const ctx = context ?? await browser.newContext({ viewport, ignoreHTTPSErrors: true, ...device });
  const page = await ctx.newPage();
  const logs = [];
  page.on('console', (m) => logs.push(`${m.type()}: ${m.text()}`));
  page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
  // 统计存活的 RTCPeerConnection，用于检查连接泄漏
  await page.addInitScript(() => {
    const all = []; const Native = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends Native { constructor(...args) { super(...args); all.push(new WeakRef(this)); } };
    window.__openPcs = () => all.map((x) => x.deref()).filter((pc) => pc && pc.connectionState === 'connected').length;
  });
  // 既有验收按“拖动视角 + 中文”编写；要测锁定鼠标或别的语言时由 init 覆盖
  await page.addInitScript(() => { localStorage.setItem('tabtown-controls', 'drag'); localStorage.setItem('tabtown-lang', 'zh'); });
  // QUALITY=ultra 可让任意脚本在指定画质下重跑
  if (process.env.QUALITY) await page.addInitScript((level) => localStorage.setItem('tabtown-quality', level), process.env.QUALITY);
  if (init) await page.addInitScript(init);
  if (relays) {
    await page.addInitScript((value) => {
      const req = indexedDB.open('symbiotic-town', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('kv').put(value, 'relay-config');
      req.onsuccess = () => req.result.close();
    }, relays);
  }
  await page.goto(url);
  await page.waitForFunction(() => window.__town, null, { timeout: 20_000 });
  if (name) await page.evaluate((n) => window.__town.updateProfile({ displayName: n }), name);
  return { page, ctx, logs };
};

export const debug = (w) => w.page.evaluate(() => JSON.parse(JSON.stringify(window.__town.debug())));
export const until = (w, fn, arg, timeout = 20_000) => w.page.waitForFunction(fn, arg, { timeout, polling: 100 });
/** 读取本机 IndexedDB 中的一个键 */
export const readKv = (w, key) => w.page.evaluate((k) => new Promise((ok, no) => {
  const req = indexedDB.open('symbiotic-town', 1); req.onerror = () => no(req.error);
  req.onsuccess = () => { const got = req.result.transaction('kv').objectStore('kv').get(k); got.onsuccess = () => { req.result.close(); ok(got.result); }; };
}), key);
/** waitForFunction 会把返回的 Promise 当成真值，凡是要查 IndexedDB 的等待都用它 */
export const untilKv = async (w, key, test, timeout = 20_000) => {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await readKv(w, key);
    if (test(value)) return value;
    if (Date.now() > end) throw new Error(`等待本地数据 ${key} 超时`);
    await sleep(300);
  }
};
/** 模拟本机 OpenAI 兼容服务：没有真模型就没有居民，凡是要用到居民的验收都先接上它 */
export const mockLlm = async (answer = '桥接模型在此。') => {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' };
  const prompts = [];
  const server = createServer(async (req, res) => {
    if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
    let body = ''; for await (const part of req) body += part;
    if (body) prompts.push(body);
    return res.writeHead(200, cors).end(JSON.stringify(req.url.endsWith('/models') ? { data: [] } : { choices: [{ message: { content: answer } }] }));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { baseUrl: `http://127.0.0.1:${server.address().port}/v1`, prompts, close: () => server.close() };
};
export const connectModel = async (w, llm) => {
  await w.page.evaluate((baseUrl) => window.__town.setEngine({ tier: 3, backend: 'bridge', baseUrl, model: 'mock' }), llm.baseUrl);
  await until(w, () => { const e = window.__town.debug().state.engine; return e.tier === 3 && e.state === 'ready'; });
};
/**
 * 居民只在主人选了这个角色时登场，用的是独立密钥（刷新后生效）：
 * 选角色、刷新、再接模型。进镇几秒后居民才到，调用方自己等。
 */
export const connectResident = async (w, llm) => {
  await w.page.evaluate(() => window.__town.setCasting({ role: 'resident' }));
  await until(w, () => !!window.__town.debug().state.sovereignPeerId);
  await w.page.reload();
  await w.page.waitForFunction(() => window.__town, null, { timeout: 20_000 });
  await connectModel(w, llm);
};
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const frameStats = (w, ms = 4000) => w.page.evaluate((duration) => new Promise((done) => {
  const deltas = []; let last = performance.now(); const start = last;
  const loop = (t) => { deltas.push(t - last); last = t; if (t - start < duration) requestAnimationFrame(loop); else {
    const d = deltas.slice(1).sort((a, b) => a - b);
    done({ fps: Math.round(1000 / (d.reduce((a, b) => a + b, 0) / d.length)), p95: +d[Math.floor(d.length * 0.95)].toFixed(1), max: +d.at(-1).toFixed(1) });
  } };
  requestAnimationFrame(loop);
}), ms);

export const createReport = (title) => {
  let failed = 0;
  console.log(`\n== ${title}`);
  return {
    check: (label, ok, detail = '') => { if (!ok) failed += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail !== '' ? `  [${detail}]` : ''}`); },
    info: (label) => console.log(`      ${label}`),
    end: () => { console.log(failed ? `== ${failed} 项失败` : '== 全部通过'); process.exitCode = failed ? 1 : 0; },
  };
};
