import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import pino from 'pino'
import { createWorker } from 'tesseract.js'
import makeWASocket, {
  useMultiFileAuthState, DisconnectReason, Browsers,
  downloadMediaMessage, jidNormalizedUser
} from '@whiskeysockets/baileys'
import config from './config.js'

const authDir = path.join(config.dataDir, 'auth')
const settingsFile = path.join(config.dataDir, 'settings.json')
const logoFile = path.join(config.dataDir, 'logo.jpg')
fs.mkdirSync(authDir, { recursive: true })

let db = { ...config.defaults }
try { db = { ...db, ...JSON.parse(fs.readFileSync(settingsFile, 'utf8')) } } catch {}
const save = () => fs.writeFileSync(settingsFile, JSON.stringify(db, null, 2))

http.createServer((_, res) => res.end(`${config.botName} is running`)).listen(config.port)

/* ---------- AI ---------- */
const history = new Map()

async function getJson(url, options = {}) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(45000) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

const providers = [
  { path: '/api/ai/chatgpt-ai', params: q => ({ q }), pick: j => j?.result?.response },
  { path: '/api/ai/chatday/chat', params: q => ({ prompt: q, model: 'openai/gpt-5.4' }), pick: j => j?.result?.result },
  { path: '/api/ai/ai/openai', params: q => ({ q }), pick: j => j?.result?.result }
]

let ocrWorker
async function readPhoto(image) {
  ocrWorker ||= createWorker(['eng', 'sin'], 1, { cachePath: config.dataDir })
    .catch(e => { ocrWorker = undefined; throw e })
  const { data } = await (await ocrWorker).recognize(image)
  return data.text.trim()
}

async function askAI(chat, text) {
  const past = history.get(chat) || []
  const prompt = `${config.persona}\n\n${past.join('\n')}\nParishilakaya: ${text.slice(0, 1500)}\nSahayaka:`
  let answer
  for (const p of providers) {
    if (!config.supunKey) break
    try {
      const url = new URL('https://supunofc.site' + p.path)
      url.search = new URLSearchParams({ ...p.params(prompt), apikey: config.supunKey })
      const j = await getJson(url)
      answer = j?.success && p.pick(j)
      if (answer) break
    } catch (e) { console.log('API fail', p.path, e.message) }
  }
  if (!answer) throw new Error('API eken uththarayak awe na')
  history.set(chat, [...past, `Parishilakaya: ${text.slice(0, 300)}`, `Sahayaka: ${String(answer).slice(0, 300)}`].slice(-6))
  return String(answer)
}

const squash = s => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '')

function isSubProof(words) {
  const channel = squash(db.channelName)
  return !!channel && /subscribed/i.test(words) && squash(words).includes(channel)
}

/* ---------- helpers ---------- */
const num = jid => (jid || '').split('@')[0].split(':')[0]

function unwrap(m) {
  return m?.ephemeralMessage?.message || m?.viewOnceMessageV2?.message ||
    m?.documentWithCaptionMessage?.message || m
}

const fill = (tpl, user, group = '') => tpl
  .replaceAll('@user', '@' + num(user))
  .replaceAll('@group', group)
  .replaceAll('@bot', config.botName)

async function sendCard(sock, jid, text, mentions, quoted) {
  let image = db.logo && fs.existsSync(logoFile) ? fs.readFileSync(logoFile) : null
  if (!image) {
    try { image = { url: await sock.profilePictureUrl(jid, 'image') } } catch {}
  }
  await sock.sendMessage(jid, image ? { image, caption: text, mentions } : { text, mentions }, { quoted })
}

const HELP = `*${config.botName}* 🤖
.ai <prashnaya>
.menu

*Owner commands*
.setgroup <group link>  – group ekata join wela on karanawa
.on / .off  – me group eke AI on/off
.setwelcome <msg>
.setmsg <msg>  – subscribe proof ekata yana msg eka
.setchannel <channel name> | <link>
.setlogo  – photo ekaka caption eka widihata
.autodm on/off
.settings

Msg walata @user @group @bot daanna puluwan.`

/* ---------- messages ---------- */
async function onMessage(sock, msg) {
  const jid = msg.key.remoteJid
  const m = unwrap(msg.message)
  if (!m || !jid || jid === 'status@broadcast' || jid.endsWith('@newsletter')) return

  const isGroup = jid.endsWith('@g.us')
  const sender = isGroup ? msg.key.participant : jid
  const ids = [sender, msg.key.participantAlt, msg.key.remoteJidAlt]
  const isOwner = msg.key.fromMe || (!!config.ownerNumber && ids.some(i => num(i) === config.ownerNumber))
  const img = m.imageMessage
  const text = (m.conversation || m.extendedTextMessage?.text || img?.caption || '').trim()
  const isCmd = text.startsWith('.')
  if (msg.key.fromMe && !isCmd) return   // bot ge reply walata ayeth reply nokarai

  const reply = t => sock.sendMessage(jid, { text: t }, { quoted: msg })
  const [raw, ...rest] = text.split(/\s+/)
  const cmd = isCmd ? raw.toLowerCase() : ''
  const arg = text.slice(raw.length).trim()
  const download = () => downloadMediaMessage(msg, 'buffer', {})

  if (cmd === '.menu' || cmd === '.help') return reply(HELP)

  const ownerCmds = ['.setgroup', '.setgrup', '.on', '.off', '.setwelcome', '.setmsg', '.setmg', '.setchannel', '.setlogo', '.autodm', '.settings']
  if (ownerCmds.includes(cmd)) {
    if (!isOwner) return reply('⛔ Meka owner ta witharai.')
    if (cmd === '.setgroup' || cmd === '.setgrup') {
      const code = arg.match(/chat\.whatsapp\.com\/([A-Za-z0-9]+)/)?.[1]
      if (!code) return reply('Use: .setgroup https://chat.whatsapp.com/xxxx')
      const info = await sock.groupGetInviteInfo(code)
      try { await sock.groupAcceptInvite(code) }
      catch (e) {
        const mine = await sock.groupFetchAllParticipating()
        if (!mine[info.id]) return reply('❌ Join wenna bari una: ' + e.message)
      }
      db.groups = [...new Set([...db.groups, info.id])]; save()
      return reply(`✅ *${info.subject}* ekata AI assistant on kala. (Admin approval thiyenawanam approve karanna.)`)
    }
    if (cmd === '.on' || cmd === '.off') {
      if (!isGroup) return reply('Group ekaka use karanna.')
      db.groups = db.groups.filter(g => g !== jid)
      if (cmd === '.on') db.groups.push(jid)
      save(); return reply(cmd === '.on' ? '✅ AI on' : '🔕 AI off')
    }
    if (cmd === '.setlogo') {
      if (!img) return reply('Logo photo eka yawala caption eka .setlogo kiyala danna.')
      fs.writeFileSync(logoFile, await download()); db.logo = true; save()
      return reply('✅ Logo save una.')
    }
    if (cmd === '.settings') return reply(JSON.stringify(db, null, 2))
    if (!arg) return reply('Command ekata passe value eka danna.')
    if (cmd === '.setwelcome') db.welcome = arg
    if (cmd === '.setmsg' || cmd === '.setmg') db.subMsg = arg
    if (cmd === '.setchannel') {
      const [name, link = ''] = arg.split('|').map(s => s.trim())
      db.channelName = name; db.channelLink = link
    }
    if (cmd === '.autodm') db.autoDm = rest[0] === 'on'
    save(); return reply('✅ Save una.')
  }

  const enabled = isGroup && db.groups.includes(jid)
  if (isGroup && !enabled && !(isOwner && cmd === '.ai')) return

  const ctx = m.extendedTextMessage?.contextInfo || img?.contextInfo
  const me = [sock.user?.id, sock.user?.lid].filter(Boolean).map(num)
  const called = cmd === '.ai' ||
    (ctx?.mentionedJid || []).some(j => me.includes(num(j))) ||
    me.includes(num(ctx?.participant))
  const talk = cmd === '.ai' ? arg : text
  if (isCmd && cmd !== '.ai') return
  const chatKey = isGroup ? jid + sender : jid

  if (img) {
    if (!isGroup && !db.autoDm && !called) return
    const words = await readPhoto(await download())
    if (enabled) {
      if (isSubProof(words)) return sendCard(sock, jid, fill(db.subMsg, sender), [sender], msg)
      if (!called) return
    }
    if (!words) return reply('😕 මේ photo එකේ කියවන්න පුළුවන් අකුරු හම්බුණේ නැහැ.')
    return reply(await askAI(chatKey, `${talk || 'Meke thiyena de pahadili karanna.'}\n[Photo eken kiyawapu akuru]\n${words.slice(0, 1000)}`))
  }

  if (!talk) return
  if (isGroup ? !called : !(db.autoDm || called)) return
  await sock.sendPresenceUpdate('composing', jid)
  await reply(await askAI(chatKey, talk.replace(/@\d+/g, '').trim() || 'හායි'))
}

/* ---------- connection ---------- */
async function start() {
  const { state, saveCreds } = await useMultiFileAuthState(authDir)
  const sock = makeWASocket({
    auth: state,
    logger: pino({ level: 'silent' }),
    browser: Browsers.macOS('Chrome'),
    markOnlineOnConnect: false
  })
  sock.ev.on('creds.update', saveCreds)

  let asked = false
  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr && !state.creds.registered && !asked) {
      asked = true
      if (!config.pairNumber) return console.log('PAIR_NUMBER env eka danna!')
      try { console.log('🔑 PAIRING CODE:', await sock.requestPairingCode(config.pairNumber)) }
      catch (e) { console.log('Pairing fail:', e.message) }
    }
    if (connection === 'open') console.log('✅ Connected')
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode
      console.log('Disconnected', code)
      if (code === DisconnectReason.loggedOut) fs.rmSync(authDir, { recursive: true, force: true })
      setTimeout(() => start().catch(console.error), 5000)
    }
  })

  sock.ev.on('group-participants.update', async ({ id, participants, action }) => {
    if (action !== 'add' || !db.groups.includes(id)) return
    try {
      const { subject } = await sock.groupMetadata(id)
      for (const p of participants) {
        const user = jidNormalizedUser(typeof p === 'string' ? p : p.id)
        await sendCard(sock, id, fill(db.welcome, user, subject), [user])
      }
    } catch (e) { console.log('welcome error', e.message) }
  })

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return
    for (const msg of messages) {
      try { await onMessage(sock, msg) }
      catch (e) {
        console.log('msg error', e.message)
        if (!msg.key.fromMe && !msg.key.remoteJid.endsWith('@g.us'))
          await sock.sendMessage(msg.key.remoteJid, { text: '😕 පොඩි ප්‍රශ්නයක් වුණා, ටිකකින් ආයෙ try කරන්න.' }).catch(() => {})
      }
    }
  })
}

start().catch(console.error)
