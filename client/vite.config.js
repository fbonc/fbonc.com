import { defineConfig } from 'vite'
import { editorServer } from './scripts/editorServer.js'

export default defineConfig({
  plugins: [
    editorServer(),
  ],
  server: {
    allowedHosts: ["quaking-plop-congenial.ngrok-free.dev"],
  }
})
