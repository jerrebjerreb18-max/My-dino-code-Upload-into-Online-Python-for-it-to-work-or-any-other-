import { execFileSync } from 'node:child_process'
import { isDeepStrictEqual } from 'node:util'
import {revision} from './policy.mjs'

const site = 'https://potentialmillionaires.xyz/'
const wiki = site + 'wiki.html'
const isWiki = path => /^wiki\.(html|css|js)$|^wiki-[a-z0-9-]+\.(json|css|js|html)$|^assets\/wiki[/-]/.test(path)
const git = (...args) => execFileSync('git', args, {
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 8 * 1024 * 1024,
})

// Every link and label is editorial copy. Never quote a commit, filename, or
// arbitrary content from the site in the bot’s public posts.
const areas = [
  [/^(hatch\.(css|js)|assets\/hatch-)/, 'Hatch a Planet! feature and freecam tour', '#hatch-a-planet'],
  [/^(drawcoaster\.|assets\/drawcoaster-)/, 'DrawCoaster game page and previews', 'drawcoaster.html'],
  [/^(index\.html|home\.(css|js))$/, 'Homepage and game previews', ''],
  [/^(dashboards?\.html|dashboard\.(css|js)|dashboard-app\.js)$/, 'Discord and ER:LC dashboards', 'dashboards.html'],
  [/^support\.(html|css|js)$/, 'Discord support and command guides', 'support.html'],
  [/^staff\.html$/, 'Staff teams and applications', 'staff.html'],
  [/^plans\.(html|css)$/, 'CommunityDesk plans', 'plans.html'],
  [/^news\.html$/, 'Studio news', 'news.html'],
  [/^(cookies\.html|cookie-notice\.(css|js))$/, 'Cookie choices and browser storage', 'cookies.html'],
  [/^privacy\.html$/, 'Privacy policy', 'privacy.html'],
  [/^(terms|acceptable-use|community-guidelines|policies)\.html$|^legal\.css$/, 'Community rules and policies', 'policies.html'],
  [/^policy-gate\.js$/, 'Policy review and acceptance', 'policies.html'],
  [/^(site-navigation\.css|studio\.css|style\.css|script\.js|assets\/[^/]+\.(woff2?|ttf))$/, 'Site layout and navigation', ''],
]

function websiteSummary(paths, versions) {
  const links = new Set()
  for (const path of paths) {
    if (path.includes('/') && !path.startsWith('assets/')) continue
    let area = areas.find(([pattern]) => pattern.test(path))
    if (!area && /^(?!dashboard-config\.js$)[a-z0-9-]+\.(?:html|css|js)$/.test(path)) area = [null, 'Studio pages', '']
    if (!area && /^assets\/.+\.(?:avif|gif|jpe?g|png|svg|webp|mp4|webm|mov|ico|mp3|wav|pdf)$/i.test(path)) area = [null, 'Artwork and media', '']
    if (!area) continue
    // A shared header change should not announce a dozen separate page updates.
    if (path.endsWith('.html')) {
      const [old, current] = versions(path)
      const main = html => html.match(/<main\b[^>]*>[\s\S]*?<\/main>/i)?.[0]
      if (main(old) && main(old) === main(current)) area = areas.at(-1)
      if (!current) area = [null, 'Studio pages', '']
    }
    const [, label, anchor] = area
    links.add('• [' + label + '](' + site + anchor + ')')
  }
  if (!links.size) return null
  const rows = [...links]
  const fields = []
  for (let i = 0; i < rows.length; i += 7)
    fields.push({ name: i === 0 ? 'Updated sections' : 'More changes', value: rows.slice(i, i + 7).join('\n') })
  return {
    title: 'What’s new on the PM website', url: site, color: 0xc7f56f,
    description: 'The latest website changes are live.',
    fields,
  }
}

const guides = {
  draw: {
    name: 'DrawCoaster', route: 'drawcoaster',
    topics: {
      about: 'What is DrawCoaster?', 'first-ride': 'Your first coaster', 'track-tools': 'Track types and pads',
      'editor-controls': 'Drawing controls', 'station-run': 'Station Run', 'ride-controls': 'Ride controls and cameras',
      'daily-challenges': 'Daily challenges and Thrill Score', troubleshooting: 'Fixing a stalled ride',
    },
  },
  hatch: {
    name: 'Hatch a Planet!', route: 'hatch-a-planet',
    topics: {
      'first-hatch': 'Your first hatch', 'planet-facts': 'Planet sizes and rarity', codes: 'Current codes',
      sectors: 'Sector gates and Wardens', station: 'Incubators, floors and lifts', raids: 'Raids and shields',
      'planet-bag': 'Equipping and fusing planets', voyages: 'Voyages and Cosmic rewards',
      rebirth: 'Rebirths', potions: 'Quests and potions', settings: 'Calm Mode and controls',
    },
  },
}

function changes(before, after, key) {
  const old = new Map(before.map(item => [item[key], item]))
  const added = [], edited = []
  for (const item of after) {
    const id = item[key]
    if (!old.has(id)) added.push(id)
    else if (!isDeepStrictEqual(old.get(id), item)) edited.push(id)
    old.delete(id)
  }
  return { added, edited, removed: old.size }
}

function wikiSummary(paths, versions) {
  if (!paths.length) return null
  const fields = []
  function read(path, empty) {
    try { return versions(path).map(text => text ? JSON.parse(text) : empty) }
    catch { throw new Error('Unable to read the published wiki data.') }
  }
  if (paths.includes('wiki-guides.json')) {
    const [before, after] = read('wiki-guides.json', {})
    for (const [game, { name, route, topics }] of Object.entries(guides)) {
      const { added, edited, removed } = changes(before[game] || [], after[game] || [], 'id')
      const ids = [...added, ...edited]
      if (!ids.length && !removed) continue
      const links = ids.filter(id => typeof id === 'string' && Object.hasOwn(topics, id)).slice(0, 4)
        .map(id => '• [' + topics[id] + '](' + wiki + '#' + game + '-' + id + ')')
      const counts = [added.length && added.length + ' new', edited.length && edited.length + ' revised',
        removed && removed + ' retired'].filter(Boolean).join(' · ')
      fields.push({ name, value: ['[Guides](' + wiki + '#' + route + ') · ' + counts, ...links].join('\n') })
    }
  }
  if (paths.includes('wiki-planets.json')) {
    const [before, after] = read('wiki-planets.json', [])
    const { added, edited, removed } = changes(before, after, 'name')
    const counts = [added.length && added.length + ' added', edited.length && edited.length + ' revised',
      removed && removed + ' removed'].filter(Boolean).join(' · ')
    if (after.length && counts) fields.push({
      name: 'Planet index',
      value: '[Browse ' + after.length + (after.length === 1 ? ' collectible' : ' collectibles') +
        '](' + wiki + '#hatch-index) · ' + counts,
    })
  }
  if (paths.includes('wiki.css') || (!fields.length && paths.some(p => p === 'wiki.js' || p === 'wiki.html')))
    fields.push({ name: 'Guide browser', value: 'The game wiki interface has been updated.' })
  if (paths.some(p => p.startsWith('assets/wiki')))
    fields.push({ name: 'Artwork', value: 'The game wiki artwork has changed.' })
  if (!fields.length) fields.push({ name: 'Guide library', value: 'The wiki’s guide collection has been updated.' })
  return {
    title: 'What’s new on the game wiki', url: wiki, color: 0x9baeff,
    description: 'Explore the latest changes to the [game wiki](' + wiki + ').',
    fields,
  }
}

export function roundups(base, head) {
  for (const sha of [base, head]) {
    if (typeof sha !== 'string' || !/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i.test(sha))
      throw new Error('Expected two full Git commit IDs.')
  }
  const diff = git('diff', '--name-status', '--no-renames', '--no-ext-diff', '--no-textconv', '-z', base, head, '--').split('\0')
  const status = new Map()
  for (let i = 0; i + 1 < diff.length; i += 2) status.set(diff[i + 1], diff[i])
  const versions = path => [
    status.get(path) === 'A' ? '' : git('cat-file', 'blob', base + ':' + path),
    status.get(path) === 'D' ? '' : git('cat-file', 'blob', head + ':' + path),
  ]
  const paths = [...status.keys()]
  const website = websiteSummary(paths.filter(p => !isWiki(p)), versions)
  if (website && status.get('privacy.html') === 'M') {
    const [before,after] = versions('privacy.html')
    if (revision(before) !== revision(after)) {
      website.privacyChanged = true
      website.title = 'Privacy Policy updated'
      website.url = site+'privacy.html'
      website.description = 'Please [review the updated Privacy Policy]('+website.url+') and [accept the policies again]('+site+'policies.html) before continuing on the website.'
    }
  }
  return {
    website,
    wiki: wikiSummary(paths.filter(isWiki), versions),
  }
}
