import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

// Builds into ../static, which the FastAPI backend already serves under /static.
// `npm run dev` proxies the API to a running backend on port 8010.
export default defineConfig({
  plugins: [react()],
  base: "/static/",
  build: {
    outDir: resolve(__dirname, "../static"),
    emptyOutDir: true,
    rollupOptions: {
      input: { index: resolve(__dirname, "index.html"), staff: resolve(__dirname, "staff.html") },
    },
  },
  server: {
    proxy: { "/api": "http://127.0.0.1:8010" },
  },
});
