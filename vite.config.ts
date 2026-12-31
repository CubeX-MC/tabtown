import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // 相对路径：同一份产物可直接放到 GitHub Pages 子路径、Cloudflare Pages 或 IPFS。
  base: './',
  plugins: [react()],
  // 兼容回退只用 CPU：换成纯 WASM 运行时，体积减半，也不超过 Cloudflare Pages 单文件 25 MiB 的上限
  resolve: { alias: { 'onnxruntime-web/webgpu': 'onnxruntime-web/wasm' } },
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1400 },
  test: {
    include: ['tests/**/*.test.ts'],
    setupFiles: ['fake-indexeddb/auto', './tests/setup.ts'],
    coverage: {
      provider: 'v8',
      // 渲染层与浏览器网络胶水由 e2e/ 的真实浏览器验收覆盖
      thresholds: { statements: 80, branches: 80, functions: 80, lines: 80 },
      include: ['src/crypto/**', 'src/net/**', 'src/state/**', 'src/agent/**', 'src/i18n/**', 'src/world/*.ts'],
      // MBTI GLB 模型加载、Canvas 贴图采样依赖浏览器 DOM / WebGL，由真实浏览器 E2E 验收覆盖
      exclude: ['src/world/mbtiAvatars.ts'],
    },
  },
});
