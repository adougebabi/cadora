// Loaded by the verifier's Playwright scripts: launches the space's own Chromium, the Playwright the
// space installed and checks (browser.json, written by the space next to this file). Every run then
// uses the same tested browser; a run that went looking found another run's copy or the system
// Chrome, which failed inside the engine's sandbox (net::ERR_ACCESS_DENIED).
const fs = require('node:fs')
const path = require('node:path')

function playwright() {
  let dir = ''
  try {
    dir = JSON.parse(fs.readFileSync(path.join(__dirname, 'browser.json'), 'utf8')).playwright || ''
  } catch {}
  for (const name of [dir, 'playwright', '@playwright/test', '../../web/node_modules/@playwright/test'].filter(Boolean)) {
    try {
      return require(name)
    } catch {}
  }
  throw Error('找不到空间自带的 Playwright（browser.json 未给出可用路径）')
}

module.exports = async function launch(options = {}) {
  if (options.executablePath || options.channel) throw Error('不要指定 executablePath 或 channel：用空间自带的 Chromium')
  return playwright().chromium.launch(options)
}
module.exports.playwright = playwright
