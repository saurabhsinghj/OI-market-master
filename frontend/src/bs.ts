/** Black-Scholes prices and Greeks for European index options (NIFTY / SENSEX are European, cash-settled). */

export const RATE = 0.065 // a typical Indian risk-free rate; the result barely depends on it
const SQ2PI = Math.sqrt(2 * Math.PI)
export const pdf = (x: number) => Math.exp((-x * x) / 2) / SQ2PI

/** standard normal CDF (Hart / West approximation, accurate to ~1e-7) */
export function cdf(x: number) {
  const z = Math.abs(x)
  let p: number
  if (z > 37) p = 0
  else {
    const e = Math.exp((-z * z) / 2)
    if (z < 7.07106781186547) {
      const n = ((((((0.0352624965998911 * z + 0.700383064443688) * z + 6.37396220353165) * z + 33.912866078383) * z + 112.079291497871) * z + 221.213596169931) * z + 220.206867912376)
      const d = (((((((0.0883883476483184 * z + 1.75566716318264) * z + 16.064177579207) * z + 86.7807322029461) * z + 296.564248779674) * z + 637.333633378831) * z + 793.826512519948) * z + 440.413735824752)
      p = (e * n) / d
    } else {
      const f = z + 1 / (z + 2 / (z + 3 / (z + 4 / (z + 0.65))))
      p = e / f / 2.506628274631
    }
  }
  return x > 0 ? 1 - p : p
}

export interface Greeks { price: number; delta: number; gamma: number; theta: number; vega: number }

/** price and Greeks; T in years, sigma as a decimal (0.14 = 14%). theta per calendar day, vega per 1 vol point */
export function bs(type: 'CE' | 'PE', S: number, K: number, T: number, sigma: number, r = RATE): Greeks {
  const call = type === 'CE'
  if (T <= 1e-9 || sigma <= 1e-9) {
    const intr = Math.max(0, call ? S - K : K - S)
    return { price: intr, delta: call ? (S > K ? 1 : 0) : S < K ? -1 : 0, gamma: 0, theta: 0, vega: 0 }
  }
  const st = sigma * Math.sqrt(T)
  const d1 = (Math.log(S / K) + (r + (sigma * sigma) / 2) * T) / st
  const d2 = d1 - st
  const disc = Math.exp(-r * T)
  const price = call ? S * cdf(d1) - K * disc * cdf(d2) : K * disc * cdf(-d2) - S * cdf(-d1)
  const delta = call ? cdf(d1) : cdf(d1) - 1
  const gamma = pdf(d1) / (S * st)
  const th = (-S * pdf(d1) * sigma) / (2 * Math.sqrt(T)) + (call ? -r * K * disc * cdf(d2) : r * K * disc * cdf(-d2))
  return { price, delta, gamma, theta: th / 365, vega: (S * pdf(d1) * Math.sqrt(T)) / 100 }
}

/** implied volatility (decimal) from a premium by bisection; null when the premium is below intrinsic value */
export function impliedVol(type: 'CE' | 'PE', price: number, S: number, K: number, T: number, r = RATE): number | null {
  if (!(price > 0) || T <= 0) return null
  const intr = Math.max(0, type === 'CE' ? S - K * Math.exp(-r * T) : K * Math.exp(-r * T) - S)
  if (price < intr - 1e-6) return null
  let lo = 0.005
  let hi = 4
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2
    if (bs(type, S, K, T, mid, r).price > price) hi = mid
    else lo = mid
  }
  return (lo + hi) / 2
}

/** years from now to 15:30 IST on the expiry day (never below half an hour) */
export function yearsTo(expiryIso: string | null | undefined, now = Date.now()) {
  if (!expiryIso) return 1 / 365
  const end = Date.parse(`${expiryIso}T15:30:00+05:30`)
  return Math.max((end - now) / (365 * 86400_000), 0.5 / (365 * 24))
}

/** probability that the price at expiry lands where payoff(x) > 0, for a lognormal price with volatility sigma */
export function probProfit(payoff: (x: number) => number, S: number, T: number, sigma: number, r = RATE) {
  const st = sigma * Math.sqrt(T)
  if (st <= 0) return payoff(S) > 0 ? 1 : 0
  const mu = Math.log(S) + (r - (sigma * sigma) / 2) * T
  const N = 800
  const zlo = -5
  const zhi = 5
  let p = 0
  for (let j = 0; j < N; j++) {
    const za = zlo + ((zhi - zlo) * j) / N
    const zb = zlo + ((zhi - zlo) * (j + 1)) / N
    const x = Math.exp(mu + st * ((za + zb) / 2))
    if (payoff(x) > 0) p += cdf(zb) - cdf(za)
  }
  if (payoff(Math.exp(mu + st * zlo)) > 0) p += cdf(zlo)
  if (payoff(Math.exp(mu + st * zhi)) > 0) p += 1 - cdf(zhi)
  return p
}
