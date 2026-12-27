import { defineConfig } from 'vitest/config';
import { fileURLToPath, URL } from 'node:url';
import vue from '@vitejs/plugin-vue';

const vueComponents = vue({ include: [/\/scoring-std\/components\/.*\.vue$/, /\/SubmissionConfigForm\.vue$/] });
const transformVue = vueComponents.transform.handler;
// Component tests mount client render functions in a Node custom renderer.
vueComponents.transform.handler = function (code, id, options) {
  const renderingOptions = id.includes('/scoring-std/components/') ? { ...options, ssr: false } : options;
  return transformVue.call(this, code, id, renderingOptions);
};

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
  plugins: [vueComponents],
});
