// Only the server knows the destination. Never log request bodies or provider errors.
const inbox = process.env.STACK_SUPPORT_TO
const domain = process.env.RESEND_EMAIL_DOMAIN
const key = process.env.RESEND_API_KEY
const origins = new Set(['https://www.stackhabits.co','https://stackhabits.co','https://stack-habits.vercel.app','https://stack-kylewestaway.vercel.app','https://stack-git-main-kylewestaway.vercel.app'])
const counters = new Map()
function withinLimit(ip) {
  // Short-lived, per-instance burst protection. No persistent visitor records.
  const now = Date.now()
  let entry = counters.get(ip)
  if (!entry || entry.expires <= now) {
    if (counters.size >= 2000) {
      for (const [k,v] of counters) if (v.expires <= now) counters.delete(k)
      if (counters.size >= 2000) return false
    }
    entry = { count:0, expires:now + 600000 }
    counters.set(ip,entry)
  }
  return ++entry.count <= 4
}
let verifiedUntil = 0
async function ready() {
  if (!inbox || !key || domain !== 'mail.stackhabits.co') return false
  if (Date.now() < verifiedUntil) return true
  try {
    const r = await fetch('https://api.resend.com/domains', {
      headers:{ Authorization:'Bearer '+key }, signal:AbortSignal.timeout(5000)
    })
    if (!r.ok || !(await r.json()).data.some(d=>d.name===domain && d.status==='verified')) return false
    verifiedUntil = Date.now()+3600000
    return true
  } catch { return false }
}
module.exports = async (req,res) => {
  res.setHeader('Cache-Control','no-store')
  const reply = (status,ok=false) => res.status(status).json({ok})
  if (req.method === 'GET') {
    res.setHeader('Cache-Control','public, max-age=0, s-maxage=60')
    return reply(200,await ready())
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow','GET, POST')
    return reply(405)
  }
  if (!origins.has(req.headers.origin)) return reply(403)
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')) return reply(415)
  if (+req.headers['content-length'] > 24000) return reply(413)
  let body
  try { body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body }
  catch { return reply(400) }
  const {email,message,company,id} = body || {}
  if (company) return reply(400)
  if (typeof email !== 'string' || email.length > 254 ||
      !/^[a-z0-9_+.'%-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email) ||
      typeof message !== 'string' || !message.trim() || message.length>4000 ||
      typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) return reply(400)
  const ip = (req.headers['x-vercel-forwarded-for'] || req.headers['x-forwarded-for'] || 'unknown').split(',')[0].trim()
  if (!withinLimit(ip)) return reply(429)
  if (!await ready()) return reply(503)
  try {
    const response = await fetch('https://api.resend.com/emails',{
      method:'POST',signal:AbortSignal.timeout(9000),
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','Idempotency-Key':'stack-contact/'+id},
      body:JSON.stringify({
        from:'Stack Support <contact@'+domain+'>',to:[inbox],reply_to:email,
        subject:'Stack support request',text:'Message from the Stack support form:\n\n'+message.trim()
      })
    })
    if (response.ok && (await response.json()).id) return reply(200,true)
    return reply(502)
  } catch { return reply(502) }
}
