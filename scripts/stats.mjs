// GitHub stats + top languages -> two SVG cards for the profile README.
//
//   GITHUB_TOKEN=... node scripts/stats.mjs <login> [outDir]
//
// Counts public, non-fork repositories. No dependencies. Needs Node 20+.

import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const W = 495
const C = { bg: "#11131a", line: "#2e3340", title: "#7ee787", text: "#8b91a0", value: "#e8eaf0", fallback: "#8b949e" }
const MAX_LANGS = 8

const [login, outDir = "dist"] = process.argv.slice(2)
const token = process.env.GITHUB_TOKEN
if (!login || !token) {
  console.error("usage: GITHUB_TOKEN=... node scripts/stats.mjs <login> [outDir]")
  process.exit(1)
}

const QUERY = `query($login:String!,$after:String){user(login:$login){
  followers{totalCount}
  pullRequests{totalCount}
  issues{totalCount}
  contributionsCollection{totalCommitContributions}
  repositories(first:100,after:$after,ownerAffiliations:OWNER,isFork:false,privacy:PUBLIC){
    totalCount pageInfo{hasNextPage endCursor}
    nodes{stargazerCount languages(first:20,orderBy:{field:SIZE,direction:DESC}){edges{size node{name color}}}}
  }}}`

async function page(after) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json", "user-agent": "profile-stats" },
    body: JSON.stringify({ query: QUERY, variables: { login, after } }),
  })
  if (!res.ok) throw new Error("GitHub API answered " + res.status)
  const json = await res.json()
  if (!json.data?.user) throw new Error("GitHub API: " + JSON.stringify(json.errors ?? json))
  return json.data.user
}

const repos = []
let user
let after = null
do {
  user = await page(after)
  repos.push(...user.repositories.nodes)
  after = user.repositories.pageInfo.hasNextPage ? user.repositories.pageInfo.endCursor : null
} while (after)

const num = (n) => new Intl.NumberFormat("en-US").format(n)
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c])
const card = (h, title, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${h}" width="${W}" height="${h}" role="img" font-family="ui-monospace,SFMono-Regular,'JetBrains Mono',Menlo,Consolas,monospace">` +
  `<title>${title}</title><rect x=".5" y=".5" width="${W - 1}" height="${h - 1}" rx="7" fill="${C.bg}" stroke="${C.line}"/>` +
  `<text x="25" y="36" font-size="18" font-weight="600" fill="${C.title}">${title}</text>${body}</svg>\n`

// ---------- stats ----------
const rows = [
  ["Public commits (1y)", user.contributionsCollection.totalCommitContributions],
  ["Public repositories", user.repositories.totalCount],
  ["Stars earned", repos.reduce((s, r) => s + r.stargazerCount, 0)],
  ["Pull requests", user.pullRequests.totalCount],
  ["Issues", user.issues.totalCount],
  ["Followers", user.followers.totalCount],
]
const stats = rows
  .map(([label, value], i) => {
    const x = i % 2 ? 260 : 25
    const y = 78 + Math.floor(i / 2) * 40
    return `<text x="${x}" y="${y}" font-size="13" fill="${C.text}">${label}</text><text x="${x + 210}" y="${y}" font-size="13" font-weight="700" text-anchor="end" fill="${C.value}">${num(value)}</text>`
  })
  .join("")

// ---------- languages ----------
const sizes = new Map()
for (const r of repos)
  for (const { size, node } of r.languages.edges) {
    const l = sizes.get(node.name) ?? { name: node.name, color: node.color ?? C.fallback, size: 0 }
    l.size += size
    sizes.set(node.name, l)
  }
const langs = [...sizes.values()].sort((a, b) => b.size - a.size).slice(0, MAX_LANGS)
const sum = langs.reduce((s, l) => s + l.size, 0) || 1
const barW = W - 50
let x = 25
let bar = `<clipPath id="r"><rect x="25" y="54" width="${barW}" height="10" rx="5"/></clipPath><g clip-path="url(#r)">`
let legend = ""
langs.forEach((l, i) => {
  const w = (l.size / sum) * barW
  bar += `<rect x="${x.toFixed(2)}" y="54" width="${(w + 0.5).toFixed(2)}" height="10" fill="${l.color}"/>`
  x += w
  const lx = i % 2 ? 260 : 25
  const ly = 92 + Math.floor(i / 2) * 25
  legend += `<circle cx="${lx + 5}" cy="${ly - 5}" r="5" fill="${l.color}"/><text x="${lx + 18}" y="${ly}" font-size="13" fill="${C.value}">${esc(l.name)} <tspan fill="${C.text}">${((l.size / sum) * 100).toFixed(1)}%</tspan></text>`
})

// both cards share one height so they line up side by side
const height = 92 + Math.ceil(langs.length / 2) * 25 - 5
mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, "stats.svg"), card(height, "$ gh stats", stats))
writeFileSync(join(outDir, "languages.svg"), card(height, "$ gh languages", bar + "</g>" + legend))
console.log(rows, langs)
