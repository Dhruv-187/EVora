import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: true,
    port: 5173,
    proxy: {
      "/api/ops": {
        target: "http://127.0.0.1:8002",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/ops/, ""),
      },
      "/api/ml": {
        target: "http://127.0.0.1:8003",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/ml/, ""),
      },
      "/ws/ml": {
        target: "ws://127.0.0.1:8003",
        ws: true,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/ws\/ml/, ""),
      },
    },
  },
  preview: {
    host: true,
    port: 5173,
    proxy: {
      "/api/ops": {
        target: "http://127.0.0.1:8002",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/ops/, ""),
      },
      "/api/ml": {
        target: "http://127.0.0.1:8003",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/ml/, ""),
      },
    },
  },
});
