/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ command, mode }) => {
  // Only VITE_* keys from the repository-root .env are read here.
  const env = loadEnv(mode, '../../', 'VITE_');

  // Vite copies NODE_ENV from any loaded .env file into the build (VITE_USER_NODE_ENV).
  // A development NODE_ENV would silently produce a development React bundle, so fail loudly.
  const userNodeEnv = process.env.VITE_USER_NODE_ENV;
  if (command === 'build' && userNodeEnv !== undefined && userNodeEnv !== 'production') {
    throw new Error(
      `Refusing to build the web app with NODE_ENV=${userNodeEnv} from a .env file. ` +
        'Remove NODE_ENV from .env (the API defaults to development; Compose sets production).',
    );
  }

  return {
    plugins: [react(), tailwindcss()],
    server: {
      port: 5173,
      strictPort: true,
      // The SPA always calls same-origin /api; in development Vite forwards it to the API.
      proxy: { '/api': { target: env.VITE_API_PROXY_TARGET ?? 'http://localhost:3000' } },
    },
    preview: { port: 4173, strictPort: true },
    build: { sourcemap: true },
    test: { environment: 'node', include: ['src/**/*.test.ts'] },
  };
});
