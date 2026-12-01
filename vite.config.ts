import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  // GitHub Pages serves the app from https://gsnido.github.io/bread-app/,
  // while the dev server keeps using http://localhost:5173/
  base: command === 'build' ? '/bread-app/' : '/',
  plugins: [
    react(),
    VitePWA({
      // Ask before switching to a new version, so a reload never interrupts an edit.
      registerType: 'prompt',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Bread log',
        short_name: 'Bread log',
        description: 'Recipes, baking sessions, photos and notes for home bread baking.',
        lang: 'en',
        theme_color: '#a0522d',
        background_color: '#faf7f2',
        display: 'standalone',
        start_url: '.',
        scope: '.',
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Everything the app needs is cached on first visit, so it works offline.
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
      },
    }),
  ],
}))
