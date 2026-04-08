import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
      // Socket.IO connects directly to backend, not through Vite proxy.
      // The dashboard client uses the full backend URL for WebSocket.
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
});
