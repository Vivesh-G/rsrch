import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const rawPort = env.VITE_PORT || process.env.VITE_PORT
  const parsedPort = rawPort ? Number(rawPort) : 5173
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 5173
  const backendUrl = (
    env.VITE_BACKEND_URL ||
    process.env.VITE_BACKEND_URL ||
    'http://127.0.0.1:8000'
  ).replace(/\/+$/, '')

  return {
    plugins: [react()],
    server: {
      port,
      proxy: {
        '/api': {
          target: backendUrl,
          changeOrigin: true,
        },
      },
    },
  }
})
