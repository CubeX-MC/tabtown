import { readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { createLogger, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/**
 * P3-6 chunk layout:
 * - vendor-three / vendor-react / vendor-yjs / vendor-net: long-term cached vendors.
 * - agent-runtime / world-props: heavy app subsystems split out of the entry so the
 *   entry stays lean and warning-free without moving anything off the first screen.
 * - Low-frequency panels (Settings with uqr, map, modals, archive, …) are lazy chunks.
 * - Model engines live in Worker-emitted chunks/assets loaded only when the user
 *   starts a local model; they are intentionally excluded from the size warning policy.
 */
const VENDOR_CHUNKS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\/node_modules\/(three|@react-three\/[^/]+)\//, 'vendor-three'],
  [/\/node_modules\/(react|react-dom|scheduler)\//, 'vendor-react'],
  [/\/node_modules\/(yjs|y-indexeddb|lib0)\//, 'vendor-yjs'],
  [/\/node_modules\/(@trystero-p2p|@noble)\//, 'vendor-net'],
];

const APP_CHUNKS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\/src\/agent\/|\/packages\/core\/src\/agent\//, 'agent-runtime'],
  [/\/src\/world\/(ArtifactsLayer|ArtifactPropsLayer|artifactModels|BuildingsLayer|mbtiAvatars)\./, 'world-props'],
];

const chunkNameFor = (id: string): string | undefined => {
  const normalized = id.replace(/\\/g, '/');
  const app = APP_CHUNKS.find(([pattern]) => pattern.test(normalized));
  if (app) return app[1];
  if (!normalized.includes('/node_modules/')) return undefined;
  return VENDOR_CHUNKS.find(([pattern]) => pattern.test(normalized))?.[1];
};

const CHUNK_WARN_LIMIT_KB = 500;
/** Model engines (Worker-only, lazy) and the single-module three engine vendor are deliberate exceptions. */
const CHUNK_WARNING_ALLOWLIST = /^(vendor-three|transformers|web-llm|onnx|model|lib)/i;

const logger = createLogger();
const baseWarn = logger.warn.bind(logger);
// Vite's reporter only prints a generic "Some chunks are larger than …" line without
// naming offending files; our plugin below applies the allowlist and reports exact offenders.
logger.warn = (msg, options) => {
  if (typeof msg === 'string' && msg.includes('Some chunks are larger than')) return;
  baseWarn(msg, options);
};

/** Emit size warnings only for non-allowlisted chunks above the default 500 kB budget. */
const chunkBudgetPolicyPlugin = (): Plugin => {
  let outDir = 'dist';
  return {
    name: 'p64-chunk-budget-policy',
    apply: 'build' as const,
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      let files: string[] = [];
      try {
        files = readdirSync(join(outDir, 'assets')).filter((name) => name.endsWith('.js'));
      } catch {
        return;
      }
      const offenders: string[] = [];
      for (const name of files) {
        try {
          const sizeKb = statSync(join(outDir, 'assets', name)).size / 1000;
          if (sizeKb > CHUNK_WARN_LIMIT_KB && !CHUNK_WARNING_ALLOWLIST.test(name)) {
            offenders.push(`${name} (${sizeKb.toFixed(1)} kB)`);
          }
        } catch {
          /* ignore transient files */
        }
      }
      if (offenders.length > 0) {
        this.warn(`chunks larger than ${CHUNK_WARN_LIMIT_KB} kB: ${offenders.join(', ')}`);
      }
    },
  };
};

export default defineConfig({
  // 相对路径：同一份产物可直接放到 GitHub Pages 子路径、Cloudflare Pages 或 IPFS。
  base: './',
  plugins: [react(), chunkBudgetPolicyPlugin()],
  customLogger: logger,
  // 兼容回退只用 CPU：换成纯 WASM 运行时，体积减半，也不超过 Cloudflare Pages 单文件 25 MiB 的上限
  resolve: { alias: { 'onnxruntime-web/webgpu': 'onnxruntime-web/wasm' } },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    // Restored to Vite's default warning budget; see CHUNK_WARNING_ALLOWLIST for the
    // two intentional exceptions (Worker model engines + single-module three vendor).
    chunkSizeWarningLimit: CHUNK_WARN_LIMIT_KB,
    rollupOptions: {
      output: {
        manualChunks: (id) => chunkNameFor(id),
      },
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    setupFiles: ['fake-indexeddb/auto', './tests/setup.ts'],
    coverage: {
      provider: 'v8',
      // 渲染层与浏览器网络胶水由 e2e/ 的真实浏览器验收覆盖
      thresholds: { statements: 80, branches: 81, functions: 80, lines: 80 },
      include: ['src/crypto/**', 'src/net/**', 'src/state/**', 'src/agent/**', 'src/i18n/**', 'src/world/*.ts'],
      // MBTI GLB 模型加载、Canvas 贴图采样依赖浏览器 DOM / WebGL，由真实浏览器 E2E 验收覆盖
      exclude: ['src/world/mbtiAvatars.ts'],
    },
  },
});
