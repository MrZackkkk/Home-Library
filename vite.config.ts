import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const API_PORT = process.env.PORT || '3000';

/**
 * Injects the exact hashed production asset paths & content version into dist/sw.js
 * so the PWA Service Worker precaches the app shell and self-hosted fonts cleanly.
 */
function shelfScaleSwManifestPlugin(): Plugin {
  let outDir = 'dist';
  return {
    name: 'shelfscale-sw-manifest',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    closeBundle() {
      const distRoot = path.resolve(process.cwd(), outDir);
      const swPath = path.join(distRoot, 'sw.js');
      const assetsDir = path.join(distRoot, 'assets');
      if (!fs.existsSync(swPath)) return;

      const precacheAssets: string[] = [];
      if (fs.existsSync(assetsDir)) {
        const entries = fs.readdirSync(assetsDir).sort();
        for (const file of entries) {
          // Precache core Reader shell JS/CSS and modern woff2 latin/cyrillic fonts;
          // lazy admin chunks and extra font subsets cache on-demand via fetch handler.
          const isLazyAdmin = /^AdminPage-.*\.js$/i.test(file);
          if (isLazyAdmin) continue;
          const isCoreBundle = /\.(js|css|svg|png)$/i.test(file);
          const isCoreFont =
            /\.woff2$/i.test(file) && /(latin|cyrillic)(?!-ext)/i.test(file);
          if (isCoreBundle || isCoreFont) {
            precacheAssets.push(`/assets/${file}`);
          }
        }
      }

      const versionHash = crypto
        .createHash('sha256')
        .update(precacheAssets.join('|'))
        .digest('hex')
        .slice(0, 12);

      const rawSw = fs.readFileSync(swPath, 'utf8');
      const stampedSw = rawSw
        .replace('__SHELFSCALE_CACHE_VERSION__', versionHash || 'v1')
        .replace('__SHELFSCALE_PRECACHE_ASSETS__', JSON.stringify(precacheAssets));
      fs.writeFileSync(swPath, stampedSw, 'utf8');
    },
  };
}

export default defineConfig({
  plugins: [react(), shelfScaleSwManifestPlugin()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${API_PORT}`,
        changeOrigin: true,
      },
    },
    watch: {
      ignored: ['**/data/**'],
    },
  },
});
