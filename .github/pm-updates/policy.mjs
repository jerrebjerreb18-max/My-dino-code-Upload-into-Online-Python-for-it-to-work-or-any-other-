import {createHash} from 'node:crypto'
import {readFileSync, readdirSync, writeFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'

export function revision(html) {
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1] ?? html
  return createHash('sha256').update(main.replace(/\s+/g,' ').trim()).digest('hex').slice(0,24)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const read = path => readFileSync(path,'utf8')
  const privacy = read('privacy.html')
  if (!privacy.includes('</main>')) throw Error('Missing privacy policy content')
  const version = revision(privacy)
  for (const [file,key] of [['policy-gate.js','const version'],['worker/index.js','const SITE_POLICY_VERSION']]) {
    const updated = read(file).replace(new RegExp(key+' = "[^"]+"'),key+' = "'+version+'"')
    if (!updated.includes(key+' = "'+version+'"')) throw Error('Missing version in '+file)
    writeFileSync(file,updated)
  }
  for (const file of readdirSync('.').filter(p=>p.endsWith('.html'))) {
    const html = read(file)
    if (html.includes('policy-gate.js')) writeFileSync(file,html.replace(/policy-gate\.js(?:\?v=[\w-]+)?/g,'policy-gate.js?v='+version))
  }
}
