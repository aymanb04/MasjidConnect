import { Ratelimit } from '@upstash/ratelimit'
import { Redis } from '@upstash/redis'

// Per-route limits: requests allowed per hour per caller
const LIMITS: Record<string, number> = {
  '/api/user/anonymize':  3,
  '/api/user/delete':     3,
  '/api/user/archive':    30,
  // Hands back a working credential, so it is worth more to an attacker than
  // the other admin actions. A whole class can still be reset in one sitting.
  '/api/user/set-password': 40,
  // An export is a complete dossier in one response — the most concentrated
  // personal data the API ever returns. Low enough to make bulk harvesting
  // impractical, high enough for a school working through a batch of requests.
  '/api/export':          10,
  '/api/user/reactivate': 30,
  '/api/invite':          30,
  '/api/feedback':        10,
  // Public route, so the key is an IP rather than a user id: low enough to make
  // a spam run pointless, high enough that a school behind one NAT can retry.
  '/api/contact':          5,
  '/api/tenant/logo':      60,
  // Opening the school tab, and test mails to the admin's own address.
  '/api/weekly-mail':      60,
  // Reads only; an admin opens Beheer a few times a day.
  '/api/user/sign-in-status': 120,
  // Each call mails someone; GoTrue also limits mails per address itself.
  '/api/user/send-login-link': 20,
  // Destructief en onomkeerbaar: het wist ook de indieningen, de punten en de
  // geuploade bestanden. Ruim genoeg om een lesjaar op te kuisen, laag genoeg
  // dat een gekaapte leerkrachtensessie niet een hele klas leegmaakt.
  '/api/assignment/delete': 20,
}

let redis: Redis | null = null
const limiters = new Map<string, Ratelimit>()

function getLimiter(route: string): Ratelimit | null {
  if (
    !process.env.UPSTASH_REDIS_REST_URL ||
    !process.env.UPSTASH_REDIS_REST_TOKEN ||
    !(route in LIMITS)
  ) return null

  if (!redis) {
    redis = new Redis({
      url:   process.env.UPSTASH_REDIS_REST_URL,
      token: process.env.UPSTASH_REDIS_REST_TOKEN,
    })
  }

  if (!limiters.has(route)) {
    limiters.set(route, new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(LIMITS[route], '1 h'),
      prefix:  'mc_rl',
    }))
  }

  return limiters.get(route)!
}

export async function checkRateLimit(
  route: string,
  callerId: string,
): Promise<{ limited: boolean; retryAfter?: number }> {
  const limiter = getLimiter(route)
  if (!limiter) return { limited: false }

  const { success, reset } = await limiter.limit(`${route}:${callerId}`)
  if (!success) {
    return { limited: true, retryAfter: Math.ceil((reset - Date.now()) / 1000) }
  }
  return { limited: false }
}
