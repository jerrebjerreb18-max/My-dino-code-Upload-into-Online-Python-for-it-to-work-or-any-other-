import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { roundups } from './roundup.mjs'

// Real Git trees in a throwaway repo. No commits, checkout changes or external calls.
test('website and wiki roundups', async t => {
  const cwd = process.cwd()
  const temp = resolve(tmpdir())
  const dir = mkdtempSync(join(temp, 'pm-roundups-'))
  t.after(() => {
    process.chdir(cwd)
    assert.equal(dirname(dir), temp)
    rmSync(dir, {recursive: true, force: true})
  })
  process.chdir(dir)
  const git = (...args) => execFileSync('git', args, {encoding: 'utf8'}).trim()
  git('init', '-q')
  function tree(files) {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(path), {recursive: true})
      if (content === null) rmSync(path)
      else writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content))
    }
    git('-c', 'core.autocrlf=false', 'add', '-A')
    return git('write-tree')
  }

  const empty = tree({})
  const infra = tree({
    '.github/workflows/deploy.yml': 'CI', 'worker/index.test.mjs': 'test',
    'README.md': 'notes', 'dashboard-config.js': 'generated config', 'assets/LICENSE.txt': 'terms',
  })
  const noPosts = {website: null, wiki: null}
  await t.test('rejects refs and excludes infrastructure and empty diffs', () => {
    assert.throws(() => roundups('--help', infra))
    assert.deepEqual(roundups(empty, infra), noPosts)
    assert.deepEqual(roundups(infra, infra), noPosts)
  })

  const website = tree({'index.html': '<main>games</main>', 'assets/hatch-a-planet.mp4': 'movie'})
  await t.test('a web release only links to the affected PM pages', () => {
    const post = roundups(infra, website)
    assert.equal(post.wiki, null)
    assert.match(post.website.fields[0].value, /#hatch-a-planet/)
    assert.equal(post.website.url, 'https://potentialmillionaires.xyz/')
  })

  const wiki = tree({
    'wiki.html': '<main>wiki</main>', 'assets/wiki-hatch.webp': 'image',
    'wiki-guides.json': {draw: [{id: 'about'}], hatch: [{id: 'codes'}]},
    'wiki-planets.json': [{name: 'Moon'}, {name: 'Sun'}],
  })
  await t.test('a new wiki does not trigger a general website post', () => {
    const post = roundups(website, wiki)
    assert.equal(post.website, null)
    const content = JSON.stringify(post.wiki)
    assert.match(content, /#draw-about/)
    assert.match(content, /#hatch-codes/)
    assert.match(content, /Browse 2 collectibles/)
    assert.match(content, /Artwork/)
  })

  const revision = tree({
    'wiki-guides.json': {draw: [{id: 'about'}], hatch: [{id: 'codes', title: '@everyone'}, {id: 'https://example.net'}]},
    'wiki-planets.json': [{name: 'Sun', note: 'private text'}, {name: 'Mars'}],
    'index.html': '<header>new menu</header><main>games</main>',
    'dashboard-app.js': 'private text',
  })
  await t.test('mixed releases name only changed guides, without echoing source text', () => {
    const post = roundups(wiki, revision)
    assert.match(JSON.stringify(post.website), /Dashboards|dashboards/)
    assert.match(JSON.stringify(post.website), /layout and navigation/)
    assert.doesNotMatch(JSON.stringify(post.website), /Homepage and game previews|#hatch-codes/)
    assert.match(JSON.stringify(post.wiki), /#hatch-codes/)
    assert.match(JSON.stringify(post.wiki), /1 added · 1 revised · 1 removed/)
    assert.doesNotMatch(JSON.stringify(post.wiki), /#draw-about|dashboards/)
    assert.doesNotMatch(JSON.stringify(post), /@everyone|example\.net|private text|footer/)
  })

  await t.test('removing a guide does not link to the missing article', () => {
    const removed = tree({'wiki-guides.json': null})
    const post = roundups(revision, removed)
    assert.equal(post.website, null)
    assert.match(JSON.stringify(post.wiki), /retired/)
    assert.doesNotMatch(JSON.stringify(post.wiki), /#hatch-codes/)
  })

  await t.test('large releases fit Discord embeds and leave room for the publisher footer', () => {
    const pages = ['index.html', 'home.css', 'drawcoaster.html', 'dashboards.html', 'support.html', 'staff.html',
      'plans.html', 'news.html', 'cookies.html', 'privacy.html', 'policies.html', 'policy-gate.js', 'script.js', 'extra.html']
    const head = tree({
      ...Object.fromEntries(pages.map(page => [page, 'page'])),
      'wiki-guides.json': {draw: Array.from({length: 500}, (_, i) => ({id: 'unknown-' + i}))},
    })
    for (const embed of Object.values(roundups(empty, head))) {
      assert.ok(embed.fields.length > 0 && embed.fields.length < 25)
      assert.ok(embed.fields.every(f => f.value.length <= 1024 && f.name.length <= 256))
      assert.ok(JSON.stringify(embed).length < 5000)
    }
  })
})
