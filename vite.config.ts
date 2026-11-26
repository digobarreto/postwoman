import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "./",
  plugins: [
    react(),
    {
      name: "production-csp",
      apply: "build",
      transformIndexHtml: () => [{
        tag: "meta",
        attrs: { "http-equiv": "Content-Security-Policy", content: "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-src 'none'" },
        injectTo: "head"
      }]
    }
  ],
  server: { strictPort: true, port: 5173 }
});
