import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";


const proxy = {
  "/api": {
    target: "http://127.0.0.1:8000",
    changeOrigin: true,
    rewrite: (path) => path.replace(/^\/api/, ""),
  },
};


const hosts = [".ngrok-free.dev", ".ngrok-free.app", ".ngrok.app"];


export default defineConfig({
  plugins: [react()],
  server: { proxy, allowedHosts: hosts },
  preview: { proxy, allowedHosts: hosts },
});