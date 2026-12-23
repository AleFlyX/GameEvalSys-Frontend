import { defineConfig } from 'vitest/config';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    include: ['src/**/__tests__/*.{js,ts}', 'src/**/*.{spec,test}.{js,ts}', 'src/**/__tests__/**/*.{js,ts}'],
    setupFiles: ['src/test/setup.js'],
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  // 避免加载项目中的 Vite 插件
  plugins: []
});
