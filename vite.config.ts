import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    // 只忽略 Rust 构建产物：resources/skills/*.md 会被前端以 ?raw 直接 import，
    // 整目录忽略 src-tauri 会导致改 md 后页面永远读到旧副本。
    watch: { ignored: ["**/src-tauri/target/**", "**/src-tauri/target_ck/**"] },
  },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    target: "chrome110",
    minify: "esbuild",
    sourcemap: false,
  },
});