// Disposable desktop input target. No account, network content or app profile.
const { app, BrowserWindow } = require('electron')
let window
app.whenReady().then(() => {
  window = new BrowserWindow({ webPreferences: { sandbox: true } })
  window.loadURL('about:blank')
})
