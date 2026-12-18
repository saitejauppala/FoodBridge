import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
const proxy = {
  "/api/": { target: "http://127.0.0.1:8080", changeOrigin: true },
};
export default defineConfig(({ mode, command }) => {
  const api = loadEnv(mode, ".", "VITE_").VITE_API_URL;
  if (
    command === "build" &&
    api &&
    api !== "/api" &&
    !/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+\/api$/i.test(api)
  ) {
    throw Error(
      "Set VITE_API_URL to an HTTPS endpoint ending in /api or use /api",
    );
  }
  return {
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            material: [
              "@mui/material/Button",
              "@mui/material/Popover",
              "@mui/material/Dialog",
              "@mui/material/Alert",
            ],
          },
        },
      },
    },
    plugins: [react()],
    server: { host: "localhost", strictPort: true, proxy },
    preview: { host: "127.0.0.1", proxy },
  };
});
