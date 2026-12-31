import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";
import { VitePWA } from "vite-plugin-pwa";

// https://vitejs.dev/config/
// Version stamp of the web bundle inside an APK. Same format as the OTA
// manifest (UTC YYYY.MM.DD.HHMM) so an older OTA bundle can never replace a
// newer built-in one. CI may still set VITE_OTA_BUNDLE_VERSION explicitly.
const pad = (value: number) => String(value).padStart(2, "0");
const now = new Date();
const buildStamp = `${now.getUTCFullYear()}.${pad(now.getUTCMonth() + 1)}.${pad(now.getUTCDate())}.${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}`;

export default defineConfig(({ mode, command }) => ({
  define: command === "build"
    ? { "import.meta.env.VITE_OTA_BUNDLE_VERSION": JSON.stringify(process.env.VITE_OTA_BUNDLE_VERSION || buildStamp) }
    : {},
  server: {
    host: "::",
    port: 8080,
    hmr: {
      overlay: false,
    },
  },
  plugins: [
    react(),
    mode === "development" && componentTagger(),
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: null, // registered explicitly in main.tsx, web only

      includeAssets: ["favicon.ico", "data/**/*"],
      workbox: {
        // تحديث فوري: لا تنتظر إغلاق كل التبويبات
        clientsClaim: true,
        skipWaiting: true,
        // حذف caches النسخ القديمة تلقائيًا
        cleanupOutdatedCaches: true,
        globPatterns: ["**/*.{js,css,html,ico,png,svg,woff,woff2,txt,xml,json}"],
        maximumFileSizeToCacheInBytes: 10 * 1024 * 1024, // 10MB for large data files
        navigateFallbackDenylist: [/^\/~oauth/],
        runtimeCaching: [
          {
            urlPattern: /\/data\/.*/,
            handler: "CacheFirst",
            options: {
              cacheName: "quran-data-cache",
              expiration: { maxEntries: 50, maxAgeSeconds: 30 * 24 * 60 * 60 },
            },
          },
        ],
      },
      manifest: {
        name: "القارئ المُعين - معاني غريب القرآن",
        short_name: "القارئ المُعين",
        description: "تطبيق لتعلم معاني غريب القرآن الكريم والتحفيظ",
        theme_color: "#B8860B",
        background_color: "#F7F5F0",
        display: "standalone",
        orientation: "portrait",
        start_url: "/",
        scope: "/",
        dir: "rtl",
        lang: "ar",
        icons: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
    }),
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
    dedupe: ["react", "react-dom", "react/jsx-runtime"],
  },
}));
