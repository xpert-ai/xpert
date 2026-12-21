// Static App cover, built with Anatomy (MIT), upstream 1482e8469b0a9e0d8cc18ea2740a01423d29ae80.
// Concept: a skill cartridge is refined on a precision proving bench, checked against
// a reference comb, and stored in a release magazine. This is a metaphor, not telemetry.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as k from './anatomy/iso-kit.mjs'

// The static artwork combines English captions with the published Chinese Assistant titles.
const en = JSON.parse(readFileSync(new URL('../../src/locales/en.json', import.meta.url), 'utf8'))
const zh = JSON.parse(readFileSync(new URL('../../src/locales/zh-Hans.json', import.meta.url), 'utf8'))

// Parts: bedplate and four feet, rails, carriage, ruler, skill cartridge and
// contacts, reference comb, two version magazines, and two robot Assistants.
// Each robot has grounded legs, a torso and neck, a visor head, articulated
// arms and grippers. Independent evaluation is represented by a test station.
const width = 1600,
  height = 900
const base = { x: -178, y: -76, w: 356, d: 152, r: 5 }
const P = k.fitProjection([...k.boxCorners(base, -20, 0), [-5, -38, 116], [56, 38, 116]], width, height, {
  pad: 165,
  azimuth: 60,
  elevation: 30
})
const parts = []
const line = (d, tone = 'faint', extra = {}) => k.lineSvg(d, { tone, ...extra })
const at = (p) => k.iso(p, P)
function slab(name, x, y, w, d, z, h, tone = 'mid', details = true) {
  const plan = { x, y, w, d, r: Math.min(1.2, w / 8, d / 8) }
  const top = z + h
  const detail =
    details && w >= 12 && d >= 12
      ? line(k.planOutline(k.insetPlan(plan, 2.2), top, P)) +
        k.dotsSvg(
          k.corners(plan, 3.6).map(([a, b]) => at([a, b, top])),
          { size: 0.6, tone: 'mid' }
        )
      : ''
  const svg =
    k.solidSvg(k.slabOf(plan, z, h, P, 5, Math.min(0.7, h / 3)), {
      tone,
      lit: name === 'tested-skill',
      inner: h > 5 ? line(k.sideSeam(plan, z + 2, P, 5)) : ''
    }) + detail
  parts.push({ name, plan, z, h, svg, centre: [x + w / 2, y + d / 2, z + h / 2] })
  return parts.at(-1)
}
for (const [x, y] of k.corners(base, 18)) slab('isolating-foot', x - 7, y - 7, 14, 14, -20, 7, 'lo')
slab('precision-bed', base.x, base.y, base.w, base.d, -13, 13, 'lo')
for (const y of [-22, 22]) {
  slab('rail-foot', -83, y - 3, 173, 6, 0, 4, 'lo', false)
  slab('ground-rail', -83, y - 2, 173, 4, 4, 4, 'hi', false)
}
for (const x of [-90, 90]) slab('travel-stop', x, -30, 7, 64, 0, 12)
const ruler = slab('ruler', -148, 58, 296, 7, 0, 1, 'lo', false)
const ticks = k.topTicks(-144, 144, 4, 5, 58, 1, [2.5, 3.6], P)
ruler.svg += line(ticks.minor, 'lo') + line(ticks.major, 'mid')
for (const x of [-25, 28]) slab('bearing', x, -25, 13, 54, 8, 6, 'mid')
slab('sliding-carriage', -29, -30, 74, 64, 14, 6)
for (const x of [-29, 38]) slab('locating-jaw', x, -16, 7, 40, 20, 12, 'mid', false)
slab('tested-skill', -16, -12, 44, 32, 20, 12, 'hi')
const chip = slab('cartridge-contact-plate', -10, -6, 32, 20, 32, 1, 'hi')
for (let i = 0; i < 4; i++) slab('contact', -9 + i * 8, 15, 5, 5, 32, 0.7, 'hi', false)
chip.svg += k.faceTextSvg(k.topMatrix([6, 3], 33, P, 'x'), 'SKILL.md', { size: 5.4, tone: 'hi', anchor: 'middle' })
parts.find(({ name }) => name === 'tested-skill').svg += k.faceTextSvg(
  k.sideMatrix([-12, 20], 24, P, 'left'),
  en.coverTest,
  { size: 4, tone: 'hi' }
)
slab('reference-comb', 42, -58, 43, 10, 0, 8, 'mid', false)
for (let i = 0; i < 4; i++) slab('reference-tooth', 44 + 10 * i, -48, 5, 12, 0, 8, 'hi', false)
function magazine(x, release) {
  slab('magazine-tray', x, -37, 58, 84, 0, 6, 'lo')
  slab('magazine-back', x, -37, 58, 4, 6, 28, 'mid', false)
  for (const dx of [0, 54]) slab('magazine-cheek', x + dx, -33, 4, 80, 6, 28, 'mid', false)
  for (const y of [12, 34]) {
    slab('magazine-partition', x + 4, y, 50, 2, 6, 10, 'mid', false)
    const card = slab(
      release ? 'released-cartridge' : 'candidate-cartridge',
      x + 8,
      y - 13,
      42,
      9,
      6,
      release ? 30 : 23,
      'hi',
      false
    )
    card.svg += k.faceTextSvg(k.sideMatrix([x + 12, y - 4], release ? 27 : 22, P, 'left'), 'SKILL.md', {
      size: 4.8,
      tone: 'hi'
    })
    card.svg += k.faceTextSvg(
      k.sideMatrix([x + 12, y - 4], release ? 17 : 13, P, 'left'),
      release ? en.coverReleased : en.coverInput,
      { size: 3.5, tone: 'mid' }
    )
    const label = slab('version-inlay', x + 15, y - 12, 28, 7, release ? 36 : 29, 0.6, 'mid', false)
    const strokeZ = release ? 36.6 : 29.6
    label.svg += line(k.lineOnTop([x + 19, y - 8.5], [x + 39, y - 8.5], strokeZ, P), 'lo', { free: true })
  }
}
magazine(-160, false)
magazine(106, true)
// Physical robot silhouettes make the collaborating execution roles recognizable
// even when the cover is displayed as a small marketplace thumbnail.
function assistantRobot(x, role, title) {
  for (const dx of [-12, 4]) slab('robot-boot-leg', x + dx, -62, 8, 14, 0, 24, 'mid', false)
  const torso = slab('robot-torso', x - 15, -62, 30, 14, 24, 29, 'hi', false)
  torso.svg += k.faceTextSvg(k.sideMatrix([x, -48], 49, P, 'left'), title, { size: 3.6, tone: 'hi', anchor: 'middle' })
  torso.svg += k.faceTextSvg(k.sideMatrix([x, -48], 36, P, 'left'), role, { size: 3.2, tone: 'hi', anchor: 'middle' })
  slab('robot-neck', x - 5, -59, 10, 8, 53, 6, 'mid', false)
  const head = slab('robot-head', x - 19, -66, 38, 20, 59, 27, 'hi', false)
  const face = k.sideMatrix([x - 15, -46], 81, P, 'left')
  head.svg += `<g transform="${face}"><rect width="30" height="16" rx="4" fill="var(--anatomy-hi)"/><rect x="6" y="5" width="5" height="5" rx="1" fill="var(--anatomy-top)"/><rect x="19" y="5" width="5" height="5" rx="1" fill="var(--anatomy-top)"/></g>`
  for (const dx of [-21, 15]) {
    slab('robot-upper-arm', x + dx, -61, 6, 13, 36, 13, 'mid', false)
    slab('robot-forearm', x + dx, -48, 6, 16, 40, 7, 'hi', false)
    const hand = slab('robot-gripper', x + dx, -36, 6, 6, 34, 6, 'mid', false)
    hand.svg += line(k.lineOnTop([x + dx + 3, -36], [x + dx + 3, -30], 40, P), 'mid')
  }
}
assistantRobot(-132, zh.coverFeedback, zh.dailyTitle)
assistantRobot(0, zh.coverImprove, zh.leadTitle)
slab('evaluation-mount', 111, -68, 46, 20, 0, 6, 'lo')
slab('evaluation-pedestal', 127, -63, 14, 12, 6, 36, 'mid', false)
const evaluator = slab('evaluation-station', 111, -68, 46, 20, 42, 36, 'hi', false)
const evaluationFace = k.sideMatrix([115, -48], 73, P, 'left')
evaluator.svg += `<g transform="${evaluationFace}"><rect width="38" height="26" rx="2" fill="var(--anatomy-shade-0)" stroke="var(--anatomy-mid)" stroke-width=".5"/><text x="19" y="12" text-anchor="middle" font-size="9" fill="var(--anatomy-hi)" font-family="sans-serif">✓</text><text x="19" y="21" text-anchor="middle" font-size="4" fill="var(--anatomy-hi)" font-family="sans-serif">${zh.evaluationLane}</text></g>`

// Reproduce the depth order measured by Anatomy's ray-cast audit. Geometry edits
// require re-running with --anatomy-dir /path/to/anatomy; normal builds are standalone.
const geometryHash = createHash('sha256')
  .update(JSON.stringify(parts.map(({ svg, ...geometry }) => geometry)))
  .digest('hex')
const orderFile = new URL('./depth-order.json', import.meta.url)
const anatomyDir = process.argv[process.argv.indexOf('--anatomy-dir') + 1]
if (process.argv.includes('--anatomy-dir')) {
  const A = await import(pathToFileURL(`${anatomyDir}/kit/audit.mjs`))
  const R = A.recorder(P, { ground: (shape) => shape.name.startsWith('isolating-foot') })
  parts.forEach((part, index) => {
    const name = `${part.name}.${index}`
    R.put({
      name,
      index,
      at: part.centre,
      svg: part.svg,
      shapes: [R.solid(A.slab(part.plan, part.z, part.h, { name, owner: name }, 5))]
    })
  })
  A.settle(R, P, { states: [0] })
  A.auditOrExit(R, P, { frames: [0], apart: false })
  writeFileSync(
    orderFile,
    JSON.stringify({ geometryHash, order: R.items.sort((a, b) => a.key - b.key).map(({ index }) => index) }, null, 2)
  )
}
const measured = JSON.parse(readFileSync(orderFile, 'utf8'))
if (measured.geometryHash !== geometryHash) throw new Error('Cover geometry changed: rerun the Anatomy depth audit.')
const ordered = measured.order.map((index) => parts[index])
const out = fileURLToPath(new URL('../../assets/', import.meta.url))
mkdirSync(out, { recursive: true })
// The marketplace rasterizes SVG with librsvg, which does not resolve CSS custom
// properties. Bake the selected theme into standalone exports for that renderer.
function fixedTheme(svg, theme) {
  const values = new Map()
  for (const [, css] of svg.matchAll(/<style>([\s\S]*?)<\/style>/g)) {
    for (const [, selector, declarations] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!['.iso', `.iso[data-theme="${theme}"]`].includes(selector.trim())) continue
      for (const [, name, value] of declarations.matchAll(/(--[\w-]+):([^;]+);/g)) values.set(name, value)
    }
  }
  return svg.replace(/var\((--[\w-]+)(?:,([^)]*))?\)/g, (_, name, fallback) => {
    const value = values.get(name) ?? fallback
    if (!value) throw new Error(`Unresolved cover color: ${name}`)
    return value
  })
}
for (const theme of ['light', 'dark']) {
  const paper = theme === 'light' ? '#f2f2ef' : '#131313'
  const ink = theme === 'light' ? '#57575a' : '#a3a3a3'
  const body = [
    `<style>.iso[data-theme="light"]{--anatomy-top:#f8f8f5;--anatomy-shade-0:#b9bfbe;--anatomy-shade-1:#ccd1cf;--anatomy-shade-2:#dce0dc;--anatomy-shade-3:#e9ebe6;--anatomy-mid:#636b69;--anatomy-lo:#8f9894;--anatomy-faint:#bbc1bc;--anatomy-weight:1px}.iso[data-theme="dark"]{--anatomy-top:#303735;--anatomy-shade-0:#191e1c;--anatomy-shade-1:#202623;--anatomy-shade-2:#262d29;--anatomy-shade-3:#2b322f;--anatomy-mid:#9da9a1;--anatomy-lo:#636f67;--anatomy-faint:#444e47;--anatomy-weight:1px}</style>`,
    `<rect width="${width}" height="${height}" fill="${paper}"/>`,
    `<rect x="42" y="42" width="1516" height="816" rx="8" fill="none" stroke="${ink}" stroke-opacity=".22"/>`,
    `<text x="78" y="94" fill="${ink}" font-size="16" letter-spacing="3" font-family="monospace">${en.appTitle.toUpperCase()}</text>`,
    `<text x="1520" y="94" text-anchor="end" fill="${ink}" font-size="14" letter-spacing="2" font-family="monospace">${en.coverTagline}</text>`,
    `<path class="iso-halo" d="${k.haloOf(base, -20, 13, P)}"/>`,
    ...ordered.map(({ name, svg }) => `<g data-part="${name}">${svg}</g>`),
    `<text x="78" y="814" fill="${ink}" font-size="19" letter-spacing="2" font-family="monospace">${en.coverVersions}</text>`,
    `<text x="1520" y="814" text-anchor="end" fill="${ink}" font-size="14" letter-spacing="2" font-family="monospace">${en.coverTeam}</text>`
  ]
  const svg = k.figureSvg({
    width,
    height,
    standalone: theme,
    label: en.coverDescription,
    body
  })
  writeFileSync(`${out}/skill-engineering-cover${theme === 'dark' ? '-dark' : ''}.svg`, fixedTheme(svg, theme))
}
console.log(`Built Anatomy cover: ${parts.length} physical parts; light and dark SVG, ${width} × ${height}.`)
