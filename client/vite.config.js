import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import { editorServer } from './scripts/editorServer.js'

export default defineConfig({
  plugins: [
    tailwindcss(),
    editorServer(),
  ],
  server: {
    allowedHosts: ["quaking-plop-congenial.ngrok-free.dev"],
  }
})
