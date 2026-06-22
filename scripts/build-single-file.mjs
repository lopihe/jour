import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'

const distDir = resolve('dist')
const indexPath = resolve(distDir, 'index.html')
const outputPath = resolve(distDir, 'jour-single.html')

const html = readFileSync(indexPath, 'utf8')
const scriptMatch = html.match(/<script defer src="([^"]+)"><\/script>/)
const styleMatch = html.match(/<link rel="stylesheet" href="([^"]+)">/)
const iconMatch = html.match(/<link rel="icon" type="image\/svg\+xml" href="([^"]+)" \/>/)

if (!scriptMatch || !styleMatch) {
  throw new Error('Expected built index.html to reference one script and one stylesheet.')
}

const scriptPath = resolve(distDir, scriptMatch[1])
const stylePath = resolve(distDir, styleMatch[1])

const script = readFileSync(scriptPath, 'utf8').replace(/<\/script/gi, '<\\/script')
const style = readFileSync(stylePath, 'utf8')

let output = html

if (iconMatch) {
  const iconPath = resolve(distDir, iconMatch[1])
  const icon = readFileSync(iconPath, 'utf8')
  const dataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(icon)}`
  output = output.replace(iconMatch[0], `<link rel="icon" type="image/svg+xml" href="${dataUri}" />`)
}

output = output.replace(
  /<meta\s+http-equiv="Content-Security-Policy"\s+content="[^"]*"\s*\/>/,
  `<meta http-equiv="Content-Security-Policy" content="default-src 'self' data: blob: file:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data: blob: file:; font-src 'none'; connect-src 'self' file: ws: http: https:; object-src 'none'; base-uri 'none'; form-action 'none'" />`,
)

output = output.replace(styleMatch[0], `<style>\n${style}\n</style>`)
output = output.replace(scriptMatch[0], '')
output = output.replace('</body>', `  <script>\n${script}\n</script>\n  </body>`)

mkdirSync(dirname(outputPath), { recursive: true })
writeFileSync(outputPath, output)

console.log(`Wrote ${basename(outputPath)}`)
