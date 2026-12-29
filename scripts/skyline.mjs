// Contribution Skyline -> animated SVG (light + dark) for the profile README.
// Port of the ContributionSkyline React component: same grid, levels, camera and
// wave, baked into SMIL keyframes because GitHub strips JavaScript from READMEs.
//
//   GITHUB_TOKEN=... node scripts/skyline.mjs <login> [outDir]
//   node scripts/skyline.mjs --demo [outDir]      # fake data, no token needed
//
// No dependencies. Needs Node 20+.

import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"

// ---------- settings ----------
const W = 900
const H = 520
const STEPS = 10 // keyframes per morph
const HOLD_2D = 2.5 // seconds
const MORPH = 1.6
const HOLD_3D = 9
const THEMES = {
  dark: { fg: "#e6edf3", muted: "#8b949e", empty: "#1c232c", levels: ["#0f3d2a", "#1b7a50", "#37bd7d", "#76f6b0"], accent: "#76f6b0" },
  light: { fg: "#1f2328", muted: "#59636e", empty: "#e6eaef", levels: ["#a9ebc8", "#58cf95", "#1f9d63", "#0b5c38"], accent: "#0f7a4a" },
}

// ---------- maths (from the component) ----------
const DAY_MS = 86400000
const clamp01 = (v) => Math.min(1, Math.max(0, v))
const lerp = (a, b, t) => a + (b - a) * t
const easeInOutCubic = (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2)
const easeOutCubic = (x) => 1 - (1 - clamp01(x)) ** 3
const toKey = (ms) => new Date(ms).toISOString().slice(0, 10)
const dayMs = (key) => Date.parse(key + "T00:00:00Z")

const levelOf = (count, busy) => (count <= 0 ? 0 : 1 + Math.min(3, Math.floor((count / busy) * 4)))
const barHeight = (count, max) => (count > 0 ? 0.4 + (count / max) ** 0.85 * 7.2 : 0)
const WAVE = 0.42
const riseAt = (t, week, weeks, day) => easeOutCubic((t - (week / (weeks - 1)) * 0.36 - (day / 6) * 0.06) / (1 - WAVE))

const camera = (e) => {
  const yaw = lerp(0, Math.PI / 4, e)
  const elev = lerp(Math.PI / 2, (34 * Math.PI) / 180, e)
  return { cs: Math.cos(yaw), sn: Math.sin(yaw), se: Math.sin(elev), ce: Math.cos(elev) }
}
const project = (c, x, y, z) => [x * c.cs - y * c.sn, (x * c.sn + y * c.cs) * c.se - z * c.ce]

function buildGrid(days) {
  const counts = new Map(days.map((d) => [d.date, d.count]))
  const end = Math.max(...days.map((d) => dayMs(d.date)))
  let start = end - 364 * DAY_MS
  start -= new Date(start).getUTCDay() * DAY_MS
  const cells = []
  for (let ms = start, i = 0; ms <= end; ms += DAY_MS, i++) {
    const date = toKey(ms)
    cells.push({ date, count: counts.get(date) ?? 0, week: Math.floor(i / 7), day: i % 7 })
  }
  const nz = cells.map((c) => c.count).filter(Boolean).sort((a, b) => a - b)
  const busy = nz[Math.floor(0.95 * (nz.length - 1))] ?? 0
  const max = nz.at(-1) ?? 0
  for (const c of cells) {
    c.level = levelOf(c.count, busy)
    c.h = barHeight(c.count, max)
  }
  return { cells, weeks: cells.at(-1).week + 1 }
}

function computeStats(cells) {
  const none = { days: 0, start: null, end: null }
  let total = 0
  let busiest = { count: 0, date: null }
  let longest = none
  let run = none
  for (const c of cells) {
    total += c.count
    if (c.count > busiest.count) busiest = c
    run = c.count ? { days: run.days + 1, start: run.start ?? c.date, end: c.date } : none
    if (run.days > longest.days) longest = run
  }
  // Today isn't over: an empty last day does not break the streak.
  let j = cells.length - 1
  if (cells[j].count === 0) j--
  let current = none
  for (; j >= 0 && cells[j].count > 0; j--) current = { days: current.days + 1, start: cells[j].date, end: current.end ?? cells[j].date }
  return { total, busiest, longest, current }
}

function monthLabels(cells, weeks) {
  const out = []
  let prev = null
  for (let w = 0; w < weeks; w++) {
    const { date } = cells[w * 7]
    const m = date.slice(5, 7)
    if (m !== prev) out.push({ week: w, label: fmt(date, { month: "short" }) })
    prev = m
  }
  if (out.length > 1 && out[1].week - out[0].week < 3) out.shift()
  return out
}

// ---------- formatting ----------
const fmt = (key, opts = { month: "short", day: "numeric" }) => new Intl.DateTimeFormat("en-US", { ...opts, timeZone: "UTC" }).format(dayMs(key))
const num = (n) => new Intl.NumberFormat("en-US").format(n)
const plural = (n, word) => (n === 1 ? word : word + "s")
const range = (s) => (s.days ? fmt(s.start) + " – " + fmt(s.end) : "—")
const shade = (hex, k) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * k).toString(16).padStart(2, "0")).join("")

// ---------- scene ----------
/** Everything needed to draw the grid at linear morph time t (0 = flat, 1 = skyline). */
function poseAt(t, { cells, weeks }) {
  const e = easeInOutCubic(t)
  const cam = camera(e)
  const w = lerp(0.78, 0.9, e)
  const off = (1 - w) / 2
  const z = cells.map((c) => c.h * riseAt(t, c.week, weeks, c.day))
  let [minx, maxx, miny, maxy] = [Infinity, -Infinity, Infinity, -Infinity]
  const add = (...p) => {
    const [x, y] = project(cam, ...p)
    minx = Math.min(minx, x); maxx = Math.max(maxx, x)
    miny = Math.min(miny, y); maxy = Math.max(maxy, y)
  }
  cells.forEach((c, i) => {
    for (const dx of [off, off + w]) for (const dy of [off, off + w]) for (const h of [0, z[i]]) add(c.week + dx, c.day + dy, h)
  })
  add(0, 7 + 1.5 * e, 0)
  add(weeks, 7 + 1.5 * e, 0)
  const pad = lerp(4, 14, e)
  const left = pad + 34 * (1 - e)
  const s = Math.min((W - left - pad) / (maxx - minx), (H - 2 * pad) / (maxy - miny))
  const ox = left + (W - left - pad - (maxx - minx) * s) / 2 - minx * s
  const oy = (H - (maxy - miny) * s) / 2 - miny * s
  const at = (x, y, h = 0) => {
    const p = project(cam, x, y, h)
    return [ox + p[0] * s, oy + p[1] * s]
  }
  return { at, w, off, z }
}

// The SVG uses tenths of a pixel so every coordinate is a short integer.
const quad = (pts) => {
  const p = pts.map(([x, y]) => [Math.round(x * 10), Math.round(y * 10)])
  let d = "M" + p[0][0] + " " + p[0][1] + "l"
  for (let i = 1; i < 4; i++) d += (i > 1 ? " " : "") + (p[i][0] - p[i - 1][0]) + " " + (p[i][1] - p[i - 1][1])
  return (d + "z").replace(/ -/g, "-")
}

function faces(pose, c, i) {
  const x0 = c.week + pose.off
  const y0 = c.day + pose.off
  const [x1, y1] = [x0 + pose.w, y0 + pose.w]
  const h = pose.z[i]
  const { at } = pose
  return {
    top: quad([at(x0, y0, h), at(x1, y0, h), at(x1, y1, h), at(x0, y1, h)]),
    left: quad([at(x0, y1), at(x1, y1), at(x1, y1, h), at(x0, y1, h)]),
    right: quad([at(x1, y0), at(x1, y1), at(x1, y1, h), at(x1, y0, h)]),
  }
}

function render(grid, stats, login, theme) {
  const T = HOLD_2D + MORPH + HOLD_3D + MORPH
  const poses = Array.from({ length: STEPS + 1 }, (_, k) => poseAt(k / STEPS, grid))
  const flat = poses[0]
  const iso = poses[STEPS]

  // One loop: flat, rise, skyline, settle. The way back replays the rise in reverse.
  const at = (sec) => +(sec / T).toFixed(4)
  const up = poses.map((_, k) => at(HOLD_2D + (k / STEPS) * MORPH))
  const down = poses.map((_, k) => at(HOLD_2D + MORPH + HOLD_3D + (k / STEPS) * MORPH))
  down[STEPS] = 1
  const times = [0, ...up, ...down].join(";")
  const loop = (frames) => [frames[0], ...frames, ...frames.toReversed()].join(";")
  const path = (fill, frames) =>
    `<path fill="${fill}" d="${frames[STEPS]}"><animate attributeName="d" dur="${T}s" repeatCount="indefinite" keyTimes="${times}" values="${loop(frames)}"/></path>`

  const tagged = grid.cells.map((c, i) => ({ c, i }))
  // Empty days stay on the ground and never hide anything, so they share one path.
  const empty = tagged.filter(({ c }) => !c.count)
  let body = empty.length ? path(theme.empty, poses.map((p) => empty.map(({ c, i }) => faces(p, c, i).top).join(""))) : ""
  // Painter's order: this back-to-front sort holds for every yaw between the two views.
  const bars = tagged.filter(({ c }) => c.count).sort((a, b) => a.c.week + a.c.day - b.c.week - b.c.day)
  for (const { c, i } of bars) {
    const f = poses.map((p) => faces(p, c, i))
    const color = theme.levels[c.level - 1]
    body += `<g>${path(shade(color, 0.84), f.map((x) => x.left))}${path(shade(color, 0.68), f.map((x) => x.right))}${path(color, f.map((x) => x.top))}</g>`
  }

  // Labels belong to one view each and fade with the morph.
  const fade = (on3d) => {
    const v = on3d ? "0;0;1;1;0;0" : "1;1;0;0;1;1"
    const a = HOLD_2D + MORPH * (on3d ? 0.7 : 0)
    const b = HOLD_2D + MORPH * (on3d ? 1 : 0.3)
    const c = HOLD_2D + MORPH + HOLD_3D + MORPH * (on3d ? 0 : 0.7)
    const d = HOLD_2D + MORPH + HOLD_3D + MORPH * (on3d ? 0.3 : 1)
    const k = [0, at(a), at(b), at(c), on3d ? at(d) : 0.9999, 1].join(";")
    return `<animate attributeName="opacity" dur="${T}s" repeatCount="indefinite" keyTimes="${k}" values="${v}"/>`
  }
  const text = (x, y, s, attrs = "") => `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}"${attrs}>${s}</text>`
  const labels = (pose, on3d) => {
    let out = ""
    let edge = -Infinity
    for (const m of monthLabels(grid.cells, grid.weeks)) {
      const [x, y] = on3d ? pose.at(m.week + 0.5, 7.3) : pose.at(m.week + pose.off, 0)
      if (x < edge || x + 22 > W) continue
      out += text(x, on3d ? y + 11 : y - 6, m.label)
      edge = x + 30
    }
    if (!on3d) for (const [d, l] of [[1, "Mon"], [3, "Wed"], [5, "Fri"]]) out += text(pose.at(0, 0)[0] - 7, pose.at(0, d + 0.5)[1] + 4, l, ' text-anchor="end"')
    return `<g class="m" font-size="11" opacity="${on3d ? 1 : 0}">${out}${fade(on3d)}</g>`
  }

  const stat = (x, y, anchor, label, value, unit, sub) =>
    `<g text-anchor="${anchor}">${text(x, y, label, ' class="m" font-size="13"')}` +
    `<text x="${x}" y="${y + 36}"><tspan class="a" font-size="36" font-weight="700">${value}</tspan><tspan class="f" font-size="14" dx="7">${unit}</tspan></text>` +
    `${text(x, y + 55, sub, ' class="m" font-size="12"')}</g>`
  const { total, busiest, longest, current } = stats
  const R = W - 8
  const corners =
    stat(R, 20, "end", "Last 12 months", num(total), plural(total, "contribution"), fmt(grid.cells[0].date, { month: "short", year: "numeric" }) + " – " + fmt(grid.cells.at(-1).date, { month: "short", year: "numeric" })) +
    stat(R, 106, "end", "Busiest day", num(busiest.count), plural(busiest.count, "contribution"), busiest.date ? fmt(busiest.date) : "—") +
    stat(8, H - 151, "start", "Longest streak", longest.days, plural(longest.days, "day"), range(longest)) +
    stat(8, H - 65, "start", "Current streak", current.days, plural(current.days, "day"), range(current))

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" font-family="ui-monospace,SFMono-Regular,'JetBrains Mono',Menlo,Consolas,monospace">` +
    `<title>${login}: ${num(total)} contributions in the last 12 months</title>` +
    `<style>.m{fill:${theme.muted}}.f{fill:${theme.fg}}.a{fill:${theme.accent}}</style>` +
    `<g transform="scale(.1)">${body}</g>${labels(flat, false)}${labels(iso, true)}${corners}</svg>\n`
  )
}

// ---------- data ----------
async function fetchDays(login) {
  const token = process.env.GITHUB_TOKEN
  if (!token) throw new Error("GITHUB_TOKEN is missing (or use --demo)")
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json", "user-agent": "contribution-skyline" },
    body: JSON.stringify({
      query: "query($login:String!){user(login:$login){contributionsCollection{contributionCalendar{weeks{contributionDays{date contributionCount}}}}}}",
      variables: { login },
    }),
  })
  if (!res.ok) throw new Error("GitHub API answered " + res.status + ": " + (await res.text()).slice(0, 200))
  const json = await res.json()
  const weeks = json.data?.user?.contributionsCollection.contributionCalendar.weeks
  if (!weeks) throw new Error("GitHub API: " + JSON.stringify(json.errors ?? json))
  return weeks.flatMap((w) => w.contributionDays).map((d) => ({ date: d.date, count: d.contributionCount }))
}

function demoDays() {
  let a = 7
  const r = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), a | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const today = dayMs(toKey(Date.now()))
  return Array.from({ length: 371 }, (_, i) => {
    const heat = 0.3 + Math.exp(-(((i - 90) / 25) ** 2)) + 1.3 * Math.exp(-(((i - 270) / 35) ** 2))
    return { date: toKey(today - (370 - i) * DAY_MS), count: r() < 0.35 + heat * 0.35 ? 1 + Math.floor(-Math.log(1 - r()) * (1 + heat * 6)) : 0 }
  })
}

// ---------- main ----------
const [who, outDir = "dist"] = process.argv.slice(2)
if (!who) {
  console.error("usage: node scripts/skyline.mjs <login>|--demo [outDir]")
  process.exit(1)
}
const demo = who === "--demo"
const grid = buildGrid(demo ? demoDays() : await fetchDays(who))
const stats = computeStats(grid.cells)
mkdirSync(outDir, { recursive: true })
for (const [name, theme] of Object.entries(THEMES)) {
  const svg = render(grid, stats, demo ? "DEMO" : who, theme)
  const file = join(outDir, `skyline-${name}.svg`)
  writeFileSync(file, svg)
  console.log(file, Math.round(svg.length / 1024) + " KB")
}
console.log(JSON.stringify(stats))
