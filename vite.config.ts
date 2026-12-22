import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';
import {configuredSiteUrl, HOME_HEAD, renderHead, withHead} from './src/server/page-head.ts';

// The home page is served as a plain file, so its search and link-preview tags go in at build time.
// The server fills in the same markers for every other page.
const homePageHead: Plugin = {
  name: 'home-page-head',
  transformIndexHtml: (html) => withHead(html, renderHead(HOME_HEAD, configuredSiteUrl(process.env))),
};

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), homePageHead],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      // The site's security headers do not allow fonts embedded in the stylesheet.
      assetsInlineLimit: (file: string) => (file.endsWith('.woff2') ? false : undefined),
    },
    server: {
      fs: {
        // Vite's defaults plus SQLite files, which hold member data and live under the project root.
        deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '*.db', '*.db-*'],
      },
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
