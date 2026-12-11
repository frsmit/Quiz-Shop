import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Identifies this build. The service worker is compiled with it, and
 * `build-info.json` beside it lets a shared backend offer the build to other
 * computers and lets a running extension notice that its files on disk were
 * replaced (see src/background/updates.ts).
 */
const builtAt = new Date().toISOString();
const buildInfo = {
  buildId: `${builtAt.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}-${randomBytes(3).toString('hex')}`,
  builtAt,
};

function writeBuildInfo(): Plugin {
  return {
    name: 'build-info',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'build-info.json',
        source: `${JSON.stringify(buildInfo, null, 2)}\n`,
      });
    },
  };
}

/**
 * Builds the two ES-module targets: the options page and the MV3 service
 * worker. The content script is built separately (see vite.content.config.ts)
 * because content scripts must be a single classic script, not an ES module.
 */
export default defineConfig(({ mode }) => ({
  plugins: [react(), writeBuildInfo()],
  define: {
    __BUILD_INFO__: JSON.stringify(buildInfo),
  },
  build: {
    outDir: 'dist',
    // In watch mode (scripts/dev.mjs) both builds write into dist/ side by
    // side, so emptying it here would delete content.js on every rebuild.
    // dev.mjs clears dist/ once before either watcher starts instead.
    emptyOutDir: mode !== 'development',
    target: 'chrome114',
    sourcemap: true,
    rollupOptions: {
      input: {
        options: fileURLToPath(new URL('./options.html', import.meta.url)),
        popup: fileURLToPath(new URL('./popup.html', import.meta.url)),
        'service-worker': fileURLToPath(new URL('./src/background/service-worker.ts', import.meta.url)),
      },
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: 'chunks/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
}));
