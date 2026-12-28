import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

// https://vite.dev/config/
export default defineConfig({
  build: {
    rolldownOptions: {
      output: {
        // Packages change less often than app code. In their own files, they
        // stay in the cache of installed clients through most deploys.
        codeSplitting: {
          groups: [
            // Only what the first screen loads anyway.
            { name: "libs", test: /node_modules/, tags: ["$initial"] },
            // The todo editor. Its name keeps it out of the precache below.
            {
              name: "TodoDetail-libs",
              test: /node_modules[\\/](@tiptap|prosemirror-)/,
            },
          ],
        },
      },
    },
  },
  server: {
    port: 5174,
    strictPort: true,
  },
  preview: {
    port: 5174,
    strictPort: true,
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      workbox: {
        globIgnores: [
          "**/TodoDetail-*.js",
          "**/TodoListEmojiPickerContent-*.js",
          "**/todo-list-emoji-data-*.js",
        ],
        runtimeCaching: [
          {
            urlPattern:
              /\/assets\/(?:TodoDetail|TodoListEmojiPickerContent|todo-list-emoji-data)-[^/]+\.js$/,
            handler: "CacheFirst",
            options: {
              cacheName: "ritodo-optional-features",
              expiration: {
                maxEntries: 8,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
            },
          },
        ],
      },
      includeAssets: [
        "favicon.ico",
        "favicon.svg",
        "apple-touch-icon-180x180.png",
      ],
      manifest: {
        id: "/",
        name: "RiTodo",
        short_name: "RiTodo",
        description:
          "A quiet todo workspace with regular and sectioned lists, notes on every task, and lists you can share through an invite link.",
        theme_color: "#f6f1e8",
        background_color: "#f6f1e8",
        display: "standalone",
        start_url: "/",
        // Android lists RiTodo in the share menu; pages land on /share.
        share_target: {
          action: "/share",
          method: "GET",
          params: { title: "title", text: "text", url: "url" },
        },
        categories: ["productivity"],
        icons: [
          {
            src: "pwa-64x64.png",
            sizes: "64x64",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "pwa-192x192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "pwa-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "maskable-icon-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@convex": path.resolve(__dirname, "./convex"),
    },
  },
});
