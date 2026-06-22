import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'
import { defineConfig } from 'vite'

function localFileCompatPlugin(): Plugin {
  return {
    name: 'local-file-compat',
    closeBundle() {
      const indexPath = resolve(__dirname, 'dist/index.html')
      let html = readFileSync(indexPath, 'utf8')

      html = html.replace(
        /<script type="module" crossorigin src="(\.\/assets\/[^"]+\.js)"><\/script>/,
        '<script defer src="$1"></script>',
      )

      html = html.replace(
        /<link rel="stylesheet" crossorigin href="(\.\/assets\/[^"]+\.css)">/,
        '<link rel="stylesheet" href="$1">',
      )

      html = html.replace(
        `content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'none'; connect-src 'self' ws: http:; object-src 'none'; base-uri 'none'; form-action 'none'"`,
        `content="default-src 'self' file:; script-src 'self' file:; style-src 'self' file: 'unsafe-inline'; img-src 'self' file: data: blob:; font-src 'none'; connect-src 'self' file: ws: http: https:; object-src 'none'; base-uri 'none'; form-action 'none'"`,
      )

      writeFileSync(indexPath, html)
    },
  }
}

export default defineConfig({
  base: './',
  build: {
    modulePreload: false,
  },
  plugins: [localFileCompatPlugin()],
})
