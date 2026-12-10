/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The backend (FastAPI) runs on :8000 in development; /api is proxied to it.
const API_TARGET = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.SKETCH2LIFE_API ?? 'http://127.0.0.1:8000';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: { '/api': { target: API_TARGET, changeOrigin: true } },
    fs: { allow: ['..'] }, // shared/examples.json lives one level up
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
