import { vitePlugin as remix } from "@remix-run/dev";
import { defineConfig } from "vite";
import { resolve } from "path";

export default defineConfig({
  server: {
    port: Number(process.env.PORT || 3000),
    warmup: {
      clientFiles: [
        "./app/entry.client.tsx",
        "./app/root.tsx",
        "./app/routes/**/*.tsx",
      ],
    },
  },
  plugins: [
    remix({
      ignoredRouteFiles: ["**/.*"],
      future: {
        v3_fetcherPersist: true,
        v3_relativeSplatPath: true,
        v3_throwAbortReason: true,
        v3_singleFetch: false,
        v3_lazyRouteDiscovery: true,
      },
    }),
  ],
  resolve: {
    alias: {
      "~": resolve(__dirname, "app"),
    },
  },
  build: {
    assetsInlineLimit: 0,
  },
  ssr: {
    noExternal: [
      "@react-pdf/renderer",
      "@react-pdf/font",
      "@react-pdf/layout",
      "@react-pdf/render",
      "@react-pdf/fns",
      "@react-pdf/pdfkit",
      "@react-pdf/primitives",
      "@react-pdf/reconciler",
    ],
  },
  optimizeDeps: {
    include: ["react", "react-dom"],
  },
});
