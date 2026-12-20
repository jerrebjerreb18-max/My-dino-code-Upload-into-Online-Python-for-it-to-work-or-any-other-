import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {execFileSync} from 'node:child_process'
import {publish, verifyLaunchNotice} from './discord.mjs'
import {revision} from './policy.mjs'
import {roundups} from './roundup.mjs'

// A backend push starts both workflows, but only one deploys Pages. Match the
// actual successful deployment, including when a previous run was cancelled.
export async function publishedRange(run, get) {
  if (!['.github/workflows/deploy.yml', '.github/workflows/deploy-worker.yml'].includes(run.path) ||
      run.conclusion !== 'success' || run.head_branch !== 'main' ||
      !['push', 'workflow_dispatch'].includes(run.event)) return
  const deployments = await get('/deployments?environment=github-pages&per_page=50')
  let head
  for (const deployment of deployments) {
    if (!head && deployment.sha !== run.head_sha) continue
    const states = await get('/deployments/' + deployment.id + '/statuses')
    const ok = states.find(s => s.state === 'success')
    if (!ok) continue
    if (head) return [deployment.sha, head]
    if (ok.log_url?.includes('/actions/runs/' + run.id + '/')) head = deployment.sha
  }
  if (head) throw Error('Cannot determine the preceding successful Pages deployment')
}

async function github(path) {
  const response = await fetch('https://api.github.com/repos/' + process.env.GITHUB_REPOSITORY + path, {
    headers: {Authorization: 'Bearer ' + process.env.GH_TOKEN},
    redirect: 'error', signal: AbortSignal.timeout(20000),
  })
  if (!response.ok) throw Error('Deployment lookup HTTP ' + response.status)
  return response.json()
}

async function main() {
  const {workflow_run: run} = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))
  if (run.head_repository?.full_name !== process.env.GITHUB_REPOSITORY) throw Error('Unexpected repository')
  const range = await publishedRange(run, github)
  if (!range) {
    console.log('No matching successful Pages deployment.')
    return
  }
  console.log('PM deployment', ...range)
  const updates=roundups(...range)
  const subject=execFileSync('git',['show','-s','--format=%s',range[1]],{encoding:'utf8'})
  const launch = /^Publish Cindro departments and community wiki \(announced (\d{17,20})\)$/.exec(subject.trim())
  if (launch) {
    const policy = execFileSync('git',['show',range[1]+':privacy.html'],{encoding:'utf8'})
    await verifyLaunchNotice(launch[1], revision(policy))
    console.log('Confirmed launch and policy announcement in Important Updates. No duplicate post.')
    return
  }
  if(!updates.website?.privacyChanged && !subject.startsWith('[announce] ')){
    console.log('Quiet deployment. No Discord post.')
    return
  }
  await publish(updates, range[1])
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
