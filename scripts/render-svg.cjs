/**
 * Rasterizza un SVG in PNG con trasparenza, usando il canvas di Electron.
 *
 * `qlmanage` (QuickLook) aggiunge uno sfondo bianco al thumbnail: gli angoli
 * arrotondati dell'icona diventavano quadrati bianchi nel Dock e nel Finder.
 * Il canvas del renderer conserva l'alpha del vettoriale.
 *
 *   electron scripts/render-svg.cjs <input.svg> <output.png> [size]
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')

const [input, output, sizeArg] = process.argv.slice(-3)
const size = Number(sizeArg) || 1024

app.disableHardwareAcceleration()

app.whenReady().then(async () => {
  try {
    const svg = fs.readFileSync(input, 'utf8')
    const svgUrl = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
    const win = new BrowserWindow({
      show: false,
      width: size,
      height: size,
      webPreferences: { offscreen: true }
    })
    const html = `<!doctype html><html><body style="margin:0;background:transparent"><img id="src" src="${svgUrl}" width="${size}" height="${size}"></body></html>`
    await win.loadURL(`data:text/html;base64,${Buffer.from(html).toString('base64')}`)
    const dataUrl = await win.webContents.executeJavaScript(
      `(async () => {
        const img = document.getElementById('src')
        if (img.decode) await img.decode()
        const canvas = document.createElement('canvas')
        canvas.width = ${size}
        canvas.height = ${size}
        const ctx = canvas.getContext('2d')
        ctx.clearRect(0, 0, ${size}, ${size})
        ctx.drawImage(img, 0, 0, ${size}, ${size})
        return canvas.toDataURL('image/png')
      })()`
    )
    fs.writeFileSync(output, Buffer.from(String(dataUrl).split(',')[1], 'base64'))
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
