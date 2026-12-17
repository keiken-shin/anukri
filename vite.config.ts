import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { resolve } from "path";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig(async () => ({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
    },
  },
  build: {
    rolldownOptions: {
      output: {
        // React itself in its own file. Pages and the graph editor already
        // load on first use (App.tsx, AppShell.tsx).
        codeSplitting: {
          groups: [{ name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ }],
        },
      },
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // None of these feed the frontend bundle, and watching them is actively
      // harmful: creating a file under scripts/ while the dev server is up
      // killed it with EBUSY, which took the running app down with it.
      ignored: [
        "**/src-tauri/**",
        "**/scripts/**",
        "**/docs/**",
        "**/dist/**",
      ],
    },
  },
}));
