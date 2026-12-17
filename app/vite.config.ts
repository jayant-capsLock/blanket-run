import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Local dev: the web app talks to the API server on :8787.
// In production (Amplify Hosting) the API base URL comes from VITE_API_URL.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8787',
        changeOrigin: true,
      },
    },
  },
});
