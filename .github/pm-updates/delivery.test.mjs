import test from 'node:test'
import assert from 'node:assert/strict'
import {publish, verifyLaunchNotice} from './discord.mjs'
import {publishedRange} from './deploy.mjs'

const website = '1582536630500335727'
const wiki = '1582537033908232312'
const guild = '1566446603743789066'
const bot = '1568360900648243281'
const sha = 'a'.repeat(40)
const updates = {website:{title:'Website'},wiki:{title:'Wiki'}}
test('pre-announced release needs a matching video and policy ping from the bot', async () => {
  const id='1234567890123456789', revision='a'.repeat(24)
  const message = {id,channel_id:'1584347346857369862',author:{id:bot},mention_everyone:true,
    content:'https://potentialmillionaires.xyz/privacy.html?v='+revision+'#cindro',
    attachments:[{filename:'Cindro-Launch.mp4',size:100}]}
  const check = changes => verifyLaunchNotice(id,revision,async (path,body) => {
    assert.equal(body,undefined)
    assert.equal(path,'/channels/'+message.channel_id+'/messages/'+id)
    return {...message,...changes}
  })
  await check({})
  for (const change of [{author:{}},{mention_everyone:false},{content:'old policy'},{attachments:[]}]) {
    await assert.rejects(check(change),/Cannot verify/)
  }
})
function mock(blocked) {
  const posts = []
  async function request(path, data) {
    if (path === '/users/@me') return {id:bot,bot:true}
    const [, root, id, type, message] = path.split('/')
    assert.equal(root,'channels')
    assert.ok([website,wiki].includes(id))
    if (!type) return {guild_id:id === blocked ? '0' : guild, type:0, id}
    if (!data) return message ? posts.find(m => m.id === message) : posts.filter(m => m.channel_id === id)
    assert.equal(data.embeds[0].title, id === wiki ? 'Wiki':'Website')
    assert.deepEqual(data.allowed_mentions.parse,[])
    assert.equal(data.flags,4096)
    assert.equal(data.enforce_nonce,true)
    assert.ok(!posts.some(m => m.nonce === data.nonce))
    const result = {...data, id:'12345678901234567' + posts.length, channel_id:id,author:{id:bot}}
    posts.push(result)
    return result
  }
  return {request, posts}
}

test('published notes only reach the chosen channels and a rerun reconciles both',async()=>{
  const {request,posts}=mock()
  await publish(updates,sha,request)
  await publish(updates,sha,request)
  assert.deepEqual(posts.map(m=>m.channel_id),[website,wiki])
})
test('unavailable website room never falls back to wiki and does not block it',async()=>{
  const {request,posts}=mock(website)
  await assert.rejects(publish(updates,sha,request),/website/)
  assert.deepEqual(posts.map(m=>m.channel_id),[wiki])
})
test('no changes make no Discord request and a wrong bot cannot post',async()=>{
  await publish({},sha,()=>assert.fail())
  await assert.rejects(publish(updates,sha,async()=>({bot:true,id:'0'})),/identity/)
})
test('only the run that actually shipped announces, diffing from last success',async()=>{
  const run = {id:12,head_sha:sha,conclusion:'success',event:'push',path:'.github/workflows/deploy.yml',head_branch:'main'}
  const old = 'b'.repeat(40)
  const data = {
    '/deployments?environment=github-pages&per_page=50': [{id:9,sha},{id:8,sha:'c'.repeat(40)},{id:7,sha:old}],
    '/deployments/9/statuses':[{state:'success',log_url:'https://github.com/x/y/actions/runs/12/job/5'}],
    '/deployments/8/statuses':[{state:'failure'}],
    '/deployments/7/statuses':[{state:'inactive'},{state:'success'}],
  }
  for(const path of [run.path,'.github/workflows/deploy-worker.yml']){
    assert.deepEqual(await publishedRange({...run,path},k=>data[k]),[old,sha])
  }
  for (const bad of [{id:1},{conclusion:'failure'},{event:'pull_request'},{head_branch:'development'}])
    assert.equal(await publishedRange({...run,...bad},k=>data[k]),undefined)
})
