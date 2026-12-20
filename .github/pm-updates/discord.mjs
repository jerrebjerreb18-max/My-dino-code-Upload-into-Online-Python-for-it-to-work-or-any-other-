import {createHash} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'

const guild = '1566446603743789066'
const bot = '1568360900648243281'
const channels = Object.freeze({website: '1582536630500335727', wiki: '1582537033908232312'})

// A launch video in Important Updates can also carry the policy notice.
// Check the actual message and policy revision before counting it as delivered.
export async function verifyLaunchNotice(id, revision, request = discord) {
  const channel = '1584347346857369862'
  if (!/^\d{17,20}$/.test(id) || !/^[0-9a-f]{24}$/.test(revision)) throw Error('Invalid release receipt')
  const message = await request('/channels/' + channel + '/messages/' + id)
  if (message.id !== id || message.channel_id !== channel || message.author?.id !== bot ||
      !message.mention_everyone || !message.content?.includes('https://potentialmillionaires.xyz/privacy.html?v=' + revision + '#cindro') ||
      !message.attachments?.some(a => a.filename === 'Cindro-Launch.mp4' && a.size > 0)) {
    throw Error('Cannot verify the launch notice. Check Important Updates before retrying.')
  }
}

export async function publish(updates, sha, request = discord) {
  if (!/^[a-f0-9]{40}$/.test(sha)) throw Error('Invalid release revision')
  const active = Object.keys(channels).filter(kind => updates[kind])
  if (!active.length) {
    console.log('No public changes to announce.')
    return
  }
  const who = await request('/users/@me')
  if (who.id !== bot || who.bot !== true) throw Error('Wrong bot identity')
  const failed = []
  for (const kind of active) {
    const id = channels[kind]
    try {
      const path = '/channels/' + id
      const channel = await request(path)
      if (channel.id !== id || channel.guild_id !== guild || ![0, 5].includes(channel.type))
        throw Error('Destination is not a PM text or announcement channel')
      // Reconcile after an interrupted send and use a stable Discord nonce for concurrent retries.
      const marker = 'Potential Millionaires • ' + (kind === 'wiki' ? 'Wiki' : 'Website') + ' · ' + sha.slice(0, 12)
      const matches = m => m.author?.id === bot && m.channel_id === id && m.embeds?.some(e => e.footer?.text === marker)
      const history = await request(path + '/messages?limit=100')
      const {privacyChanged, ...embed} = updates[kind]
      const ping = kind === 'website' && privacyChanged === true
      const msg = history.find(matches) || await request(path + '/messages', {
        ...(ping ? {content:'@everyone'} : {flags:4096}),
        allowed_mentions: {parse: ping ? ['everyone'] : [], replied_user: false},
        nonce: createHash('sha256').update(id + '/' + sha).digest('hex').slice(0, 24), enforce_nonce: true,
        embeds: [{...embed, footer: {text: marker}}],
      })
      if (!matches(msg) || Boolean(msg.mention_everyone)!==ping || !/^\d{17,20}$/.test(msg.id) ||
        !matches(await request(path + '/messages/' + msg.id))) throw Error('Discord post could not be verified')
      console.log('PM receipt ' + kind + ' https://discord.com/channels/' + guild + '/' + id + '/' + msg.id)
    } catch (error) {
      // One unavailable channel must never reroute or block the other announcement.
      failed.push(kind + ' – ' + error.message)
    }
  }
  if (failed.length) throw Error(failed.join('; '))
}

async function discord(path, body) {
  const token = (process.env.DISCORD_BOT_TOKEN || '').trim()
  if (!token) throw Error('Millionaire Bot is not configured')
  for (let i = 0; i < 4; i++) {
    const response = await fetch('https://discord.com/api/v10' + path, {
      method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: {Authorization: 'Bot ' + token, 'Content-Type': 'application/json'},
      redirect: 'error', signal: AbortSignal.timeout(20000),
    })
    if (response.ok) return response.json()
    const issue = await response.json().catch(() => ({}))
    if (response.status === 429 && i < 3 && Number(issue.retry_after) <= 30) {
      await wait(1000 * issue.retry_after + 200)
      continue
    }
    throw Error('Discord HTTP ' + response.status + ' (' + (Number(issue.code) || 'no code') + ')')
  }
}
