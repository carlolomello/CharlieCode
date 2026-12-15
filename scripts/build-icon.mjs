/**
 * Rigenera le icone dell'app da `build/icon.svg`.
 *
 * macOS: `qlmanage` rasterizza il vettoriale con WebKit (nessuna dipendenza
 * npm), `sips` produce le taglie, `iconutil` impacchetta il `.icns`.
 * L'`.ico` è un PNG 256 dentro un header ICO: Windows lo accetta da Vista.
 *
 *   pnpm icon
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const svg = join(root, 'build', 'icon.svg')
const scratch = join(tmpdir(), `charliecode-icon-${Date.now()}`)
mkdirSync(scratch, { recursive: true })

// Electron's canvas keeps transparency; QuickLook's thumbnail paints white
// corners over the rounded icon shape.
const electron = createRequire(import.meta.url)('electron')
execFileSync(electron, [join(root, 'scripts', 'render-svg.cjs'), svg, join(scratch, 'icon.png'), '1024'], {
  stdio: 'pipe'
})
const source = join(scratch, 'icon.png')

const iconset = join(root, 'build', 'icons.iconset')
rmSync(iconset, { recursive: true, force: true })
mkdirSync(iconset, { recursive: true })
for (const size of [16, 32, 128, 256, 512]) {
  for (const scale of [1, 2]) {
    const pixels = size * scale
    execFileSync(
      'sips',
      ['-z', String(pixels), String(pixels), source, '--out', join(iconset, `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`)],
      { stdio: 'ignore' }
    )
  }
}
execFileSync('iconutil', ['-c', 'icns', iconset, '-o', join(root, 'build', 'icon.icns')])

execFileSync('sips', ['-z', '512', '512', source, '--out', join(root, 'build', 'icon.png')], {
  stdio: 'ignore'
})

// ICO: una sola immagine 256×256, con i byte PNG incollati dopo l'header.
const png256 = join(scratch, 'icon-256.png')
execFileSync('sips', ['-z', '256', '256', source, '--out', png256], { stdio: 'ignore' })
const image = readFileSync(png256)
const header = Buffer.alloc(22)
header.writeUInt16LE(0, 0) // reserved
header.writeUInt16LE(1, 2) // type: icon
header.writeUInt16LE(1, 4) // one image
header[6] = 0 // width: 0 means 256
header[7] = 0 // height: 0 means 256
header.writeUInt16LE(1, 10) // planes
header.writeUInt16LE(32, 12) // bits per pixel
header.writeUInt32LE(image.length, 14)
header.writeUInt32LE(22, 18) // offset of the image
writeFileSync(join(root, 'build', 'icon.ico'), Buffer.concat([header, image]))

rmSync(scratch, { recursive: true, force: true })
console.log('build/icon.icns, build/icon.ico, build/icon.png e build/icons.iconset aggiornati')
