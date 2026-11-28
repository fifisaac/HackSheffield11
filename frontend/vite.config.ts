import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // Same origin in the browser, so the login cookie works.
    proxy: { "/api": "http://127.0.0.1:8000" },
    // Lets the app import contracts/ (types and sample data).
    fs: { allow: [".."] },
  },
});
