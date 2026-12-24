import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const basePath = process.env.VITE_BASE_PATH || '/';

export default defineConfig({
  base: basePath,
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['app-icon.jpg', 'icon.svg'],
      manifest: {
        id: basePath,
        start_url: basePath,
        scope: basePath,
        name: '老杨盈利榜 · 德州扑克战绩与水平评估',
        short_name: '老杨盈利榜',
        description: '跨国线下德州扑克双账记录与四维综合水平评估（离线可用）',
        theme_color: '#0f3d33',
        background_color: '#f4f5f2',
        display: 'standalone',
        lang: 'zh-CN',
        icons: [
          {
            src: 'app-icon.jpg',
            sizes: '1024x1024',
            type: 'image/jpeg',
            purpose: 'any maskable'
          },
          {
            src: 'icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any'
          }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,jpg,ico,webmanifest}']
      }
    })
  ]
});
