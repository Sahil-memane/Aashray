import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'health-page',
      enforce: 'post',
      generateBundle(_, bundle) {
        const page = bundle['index.html']
        if (page?.type !== 'asset') this.error('Missing app HTML entry')
        this.emitFile({ type: 'asset', fileName: 'health/index.html', source: page.source })
      },
    },
  ],
})
