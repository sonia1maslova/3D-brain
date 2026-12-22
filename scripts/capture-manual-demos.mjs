import { createServer } from 'node:http'
import { createReadStream, existsSync, statSync, writeFileSync } from 'node:fs'
import { resolve, sep, extname, join } from 'node:path'
import { once } from 'node:events'
import { mkdtemp, mkdir, copyFile, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'

const viewport = { width: 1280, height: 760 }
const root = resolve('docs')
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.wasm': 'application/wasm'
}
const server = createServer((request, response) => {
  const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname)
  const file = resolve(root, pathname === '/' ? 'index.html' : '.' + pathname)
  if (!file.startsWith(root + sep) || !existsSync(file)) {
    response.writeHead(404).end()
    return
  }
  response.setHeader('Content-Type', types[extname(file)] ?? 'application/octet-stream')
  createReadStream(file).on('error', () => response.destroy()).pipe(response)
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const url = `http://127.0.0.1:${server.address().port}/?atlas=aal3&notrack=1&lang=zh`
const modernEncoder = join(
  'D:/Antigravity_projects/视频制作/线性代数/.tooling',
  'ffmpeg-9.1-essentials_build/bin/ffmpeg.exe'
)
const binary = existsSync(modernEncoder) ? modernEncoder : 'ffmpeg'
const output = resolve('public/guide-assets')
const scratch = await mkdtemp(join(tmpdir(), 'manual-demos-'))
// Playwright looks up a versioned executable even when ffmpeg is on PATH.
process.env.PLAYWRIGHT_BROWSERS_PATH = scratch
const encoder = join(scratch, 'ffmpeg-1011')
await mkdir(encoder)
const recorderBinary = existsSync(modernEncoder)
  ? modernEncoder
  : 'D:/workbench/bin_windows64/ffmpeg.exe'
await copyFile(recorderBinary, join(encoder, 'ffmpeg-win64.exe'))
const { chromium } = await import('playwright-core')
const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args: ['--use-gl=angle', '--enable-webgl', '--ignore-gpu-blocklist']
})

// Playwright 1.56 rounds each screencast interval separately, stretching fast
// movement. Keep the source timestamps alongside the unmodified VP8 recording.
const { VideoRecorder } = await import(
  '../node_modules/playwright-core/lib/server/chromium/videoRecorder.js'
)
const originalWriteFrame = VideoRecorder.prototype.writeFrame
const timestamps = []
VideoRecorder.prototype.writeFrame = function (frame, timestamp) {
  const previous = timestamps.at(-1)
  if (previous !== undefined) {
    const copies = Math.max(1, Math.round(25 * (timestamp - previous)))
    for (let index = 1; index < copies; index += 1) timestamps.push(previous)
  }
  timestamps.push(timestamp)
  return originalWriteFrame.call(this, frame, timestamp)
}

const positions = new WeakMap()

function installPointer() {
  const hideStyle = document.createElement('style')
  hideStyle.textContent = `
    #editionSwitch, #betaLabButton, #linkedTractsProfile, #openCoordTableBtn, #subscribePromptBar {
      display: none !important;
    }
  `
  document.head.append(hideStyle)
  const pointer = document.createElement('div')
  pointer.style.cssText = `
    position: fixed;
    inset: 0 auto auto 0;
    z-index: 999999;
    pointer-events: none;
    transform: translate(480px, 540px);
    filter: drop-shadow(0 1px 2px #0005);
  `
  pointer.innerHTML = `
    <svg width="24" height="30" viewBox="0 0 24 30">
      <path d="M1 1 L2 23 L8 17 L13 28 L18 26 L13 15 L22 15 Z"
        fill="#172137" stroke="white" stroke-width="2" stroke-linejoin="round"/>
    </svg>`
  document.body.append(pointer)
  // Dialogs and popovers paint above all ordinary stacking contexts.
  function updateLayer() {
    const layer = document.querySelector('dialog[open], :popover-open') ?? document.body
    if (layer !== pointer.parentNode) layer.append(pointer)
  }
  new MutationObserver(updateLayer).observe(document.body, {
    attributes: true,
    subtree: true,
    attributeFilter: ['open']
  })
  document.addEventListener('toggle', updateLayer, true)
  document.addEventListener('pointermove', event => {
    pointer.style.transform = `translate(${event.clientX}px, ${event.clientY}px)`
  }, true)
  document.addEventListener('pointerdown', () => {
    const ring = document.createElement('div')
    ring.style.cssText = `
      position: absolute;
      left: -20px;
      top: -20px;
      width: 40px;
      height: 40px;
      border: 3px solid #2f5cf2;
      border-radius: 50%;
    `
    pointer.append(ring)
    ring.animate([
      { transform: 'scale(.25)', opacity: 1 },
      { transform: 'scale(1.3)', opacity: 0 }
    ], { duration: 380, easing: 'ease-out' }).finished.then(() => ring.remove())
  }, true)
  const marker = document.createElement('div')
  marker.id = 'trimMarker'
  marker.style.cssText = `
    position: fixed;
    inset: 0 auto auto 0;
    background: magenta;
    width: 32px;
    height: 32px;
    z-index: 999999;
  `
  document.body.append(marker)
}

async function glide(page, target, durationMs) {
  let destination = target
  if (typeof target === 'string') {
    const control = page.locator(target)
    await control.waitFor()
    const box = await control.boundingBox()
    destination = [box.x + box.width / 2, box.y + box.height / 2]
  }
  const origin = positions.get(page) ?? [480, 540]
  const start = performance.now()
  while (true) {
    const t = Math.min(1, (performance.now() - start) / durationMs)
    const weight = t < 0.5 ? 4 * t ** 3 : 1 - 4 * (1 - t) ** 3
    const point = origin.map((value, index) => value + weight * (destination[index] - value))
    await page.mouse.move(...point)
    if (t === 1) break
    await wait(20)
  }
  positions.set(page, destination)
}

async function glideAndClick(page, selectorOrCoords, durationMs) {
  await glide(page, selectorOrCoords, durationMs)
  await page.mouse.down()
  await wait(55)
  await page.mouse.up()
}

async function orbit(page, distance) {
  await glide(page, [620, 360], 620)
  await page.mouse.down()
  await glide(page, [620 - distance, 360], 1300)
  await page.mouse.up()
  await wait(450)
}

async function convertScreenshot(page, findParcel = false) {
  const png = await page.screenshot()
  return page.evaluate(async ({ source, findParcel }) => {
    const frame = new Image()
    frame.src = 'data:image/png;base64,' + source
    await frame.decode()
    const canvas = document.createElement('canvas')
    canvas.width = frame.width
    canvas.height = frame.height
    const ctx = canvas.getContext('2d')
    ctx.drawImage(frame, 0, 0)
    if (!findParcel) return canvas.toDataURL('image/webp', 0.90).split(',')[1]

    // Locate the strongest blue patch after the real camera drag has settled.
    ctx.filter = 'blur(8px)'
    ctx.drawImage(frame, 0, 0)
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    let best = 35
    let point
    for (let y = 190; y < 550; y += 4) {
      for (let x = 435; x < 845; x += 4) {
        const index = (y * canvas.width + x) * 4
        const score = pixels[index + 2] - pixels[index]
        if (score > best) {
          best = score
          point = [x, y]
        }
      }
    }
    if (!point) throw Error('No highlighted language parcel')
    return point
  }, { source: png.toString('base64'), findParcel })
}

async function choreograph(page, id) {
  await page.evaluate(() => document.querySelector('#trimMarker').remove())
  const start = performance.now()
  const elapsed = () => (performance.now() - start) / 1000
  const until = seconds => wait(Math.max(0, (seconds - elapsed()) * 1000))
  const click = (target, duration) => glideAndClick(page, target, duration)
  const phases = [0]
  const slices = id === 'probe' || id === 'region'
  // Capture true opening frame at t ~ 0.08s so Guided Tour Beat 1 has zero poster flash.
  await wait(80)
  const poster = Buffer.from(await convertScreenshot(page), 'base64')
  let selection
  if (id === 'network') {
    await click('#lensNetwork', 650)
    await wait(520)
    await click('#networkSchemeBtn', 560)
    await wait(620)
    await click('#networkSchemeMenu :text("DU15NET")', 580)
    await wait(520)
    selection = '#networkPills :text-is("语言")'
  } else if (id === 'function') {
    await click('#lensFunction', 650)
    await wait(520)
    await click('#functionSearch', 560)
    await wait(360)
    await page.keyboard.type('working memory', { delay: 92 })
    await wait(620)
    selection = '.function-option[data-concept-id="trm_4a3fd79d0b5a7"]'
  } else {
    if (id === 'probe') {
      await click('#lensProbe', 580)
      await wait(480)
    }
    await click('#globalSearchButton', 620)
    await wait(420)
    if (id === 'region') {
      await page.keyboard.insertText('海')
      await wait(340)
      await page.keyboard.insertText('马')
      await wait(680)
      selection = '#globalSearchResults [data-atlas="aal3"][data-region="41"]'
    } else {
      await page.keyboard.type('-25, -22, -11', { delay: 92 })
      await wait(620)
      selection = '#globalSearchResults button'
    }
  }
  await until(3.6)
  await click(selection, 560)
  phases.push(elapsed())
  await wait(620)
  let peak
  if (id === 'probe') {
    await glide(page, [234, 410], 560)
    await page.locator('#crossAtlasProfile').evaluate(panel => {
      panel.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
    await page.locator('#crossAtlasRows dd').first().waitFor()
  } else {
    await orbit(page, id === 'network' ? 85 : 70)
    if (id === 'network') peak = await convertScreenshot(page, true)
  }
  await until(7.1)
  const checkpointPoster = id === 'region'
    ? Buffer.from(await convertScreenshot(page), 'base64')
    : null
  await until(7.45)
  phases.push(elapsed())
  if (slices) {
    await click('#settingsButton', 620)
    await wait(850)
    await click('#openInspector', 580)
    await wait(550)
    await page.keyboard.press('Escape')
    await page.locator('#slices canvas').first().waitFor()
    await page.locator('#sliceUnderlayToggle[aria-pressed="true"]').waitFor()
    await glide(page, [900, 150], 450)
  } else {
    await click(peak ?? '.function-result-row[data-region-id="6"]', 720)
    await page.locator('#selectedName').waitFor()
    await wait(450)
    await glide(page, [900, 520], 480)
  }
  await until(12.0)
  console.log(id, (await page.innerText('#floatingCard')).slice(0, 340))
  await until(12.95)
  return { phases, poster, checkpointPoster }
}

function ffmpeg(...args) {
  return execFileSync(binary, ['-loglevel', 'error', '-y', ...args])
}

function encode(raw, file) {
  const frameSize = viewport.width * viewport.height * 3 / 2
  const decoded = execFileSync(binary, [
    '-loglevel', 'error', '-i', raw, '-vf', 'scale=in_range=full:out_range=tv',
    '-pix_fmt', 'yuv420p', '-f', 'rawvideo', '-'
  ], { maxBuffer: 1024 ** 3 })
  let lastMarker = -1
  const area = viewport.width * viewport.height
  for (let index = 0; index < decoded.length; index += frameSize) {
    // Magenta has high values in both chroma planes of the top-left patch.
    if (decoded[index + area] > 175 && decoded[index + area * 1.25] > 175) {
      lastMarker = index / frameSize
    }
  }
  if (lastMarker < 0) throw Error('Missing trim marker')
  const first = lastMarker + 1
  const frames = 320
  const duration = frames / 25
  if (Math.abs(timestamps.length - 1 - decoded.length / frameSize) > 1) {
    throw Error('Frame timestamps do not match the recording')
  }
  const clip = Buffer.alloc(frames * frameSize)
  let sourceIndex = first
  for (let index = 0; index < frames; index += 1) {
    const time = timestamps[first] + index / 25
    while (sourceIndex + 1 < decoded.length / frameSize && timestamps[sourceIndex + 1] <= time) {
      sourceIndex += 1
    }
    decoded.copy(clip, index * frameSize, sourceIndex * frameSize, (sourceIndex + 1) * frameSize)
  }

  // Blend the last eight frames back into the loaded opening view.
  for (let step = 1; step <= 8; step += 1) {
    const offset = (frames - 9 + step) * frameSize
    for (let index = 0; index < frameSize; index += 1) {
      clip[offset + index] = (clip[offset + index] * (8 - step) + clip[index] * step) / 8
    }
  }
  const source = join(scratch, 'loop.yuv')
  writeFileSync(source, clip)
  for (const crf of ['23', '25', '27', '29']) {
    ffmpeg('-f', 'rawvideo', '-s', '1280x760', '-pix_fmt', 'yuv420p', '-r', '25',
      '-i', source, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', crf,
      '-preset', 'medium', '-movflags', '+faststart', '-an', file)
    const bytes = execFileSync(binary, [
      '-loglevel', 'error', '-i', file, '-vf', 'crop=16:16:0:0', '-pix_fmt', 'gray',
      '-f', 'rawvideo', '-'
    ])
    if (bytes.length !== frames * 256) throw Error('Unexpected frame count')
    if (statSync(file).size <= 1150000) return duration
  }
  throw Error('File exceeds 1150 KB')
}

async function record(id) {
  timestamps.length = 0
  const context = await browser.newContext({
    viewport,
    colorScheme: 'light',
    serviceWorkers: 'block',
    recordVideo: { dir: scratch, size: viewport }
  })
  const page = await context.newPage()
  page.setDefaultTimeout(4500)
  await page.goto(url)
  await page.locator('#loading').waitFor({ state: 'hidden' })
  await page.evaluate(() => document.fonts.ready)
  await wait(1450)
  await page.evaluate(installPointer)
  await wait(450)
  const { phases, poster, checkpointPoster } = await choreograph(page, id)
  await context.close()
  const raw = await page.video().path()
  const video = `demo-lens-${id}.mp4`
  const posterName = `demo-lens-${id}-poster.webp`
  const file = join(output, video)
  const duration = encode(raw, file)
  const header = (await readFile(file)).toString('ascii', 4, 8)
  if (header !== 'ftyp' || !/^RIFF....WEBP/s.test(poster.toString('latin1', 0, 12))) {
    throw Error('Unexpected media format')
  }
  await writeFile(join(output, posterName), poster)
  if (checkpointPoster) {
    await writeFile(join(output, 'demo-lens-topbar-poster.webp'), checkpointPoster)
  }
  const entry = {
    id,
    video,
    poster: posterName,
    ...viewport,
    duration,
    phases: phases.map(time => Number(time.toFixed(3)))
  }
  console.log(entry, statSync(file).size, poster.length)
  return entry
}

try {
  const filter = process.argv.slice(2)
  const manifestPath = join(output, 'manual-demos-manifest.json')
  const existing = filter.length && existsSync(manifestPath)
    ? JSON.parse(await readFile(manifestPath, 'utf8'))
    : []
  const byId = new Map(existing.map(item => [item.id, item]))
  const targets = filter.length ? filter : ['region', 'network', 'probe', 'function']
  for (const id of targets) {
    byId.set(id, await record(id))
  }
  const entries = ['region', 'network', 'probe', 'function'].map(id => byId.get(id)).filter(Boolean)
  await writeFile(manifestPath, JSON.stringify(entries, null, 2) + '\n')
} finally {
  await browser.close()
  server.close()
  await rm(scratch, { recursive: true, force: true, maxRetries: 3 })
}

