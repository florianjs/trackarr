// Service allocations from the two mixed VPS runs in server-sizing.md.
// Prices in cents are separate French VPS examples recorded 21 Dec 2026.
export const tiers = [
  { price: 457, cores: 2, ram: 4, tabs: 225, rate: 100 },
  { price: 865, cores: 4, ram: 8, tabs: 1000, rate: 134 },
]

export const defaults = {
  budget: 10, extras: 0, peers: 20, browsing: 5, seedInterval: 600, reserve: 25,
}
type Settings = typeof defaults
export type Tier = typeof tiers[number]

function cents(value: number) {
  return Math.round(value * 100)
}

export function estimate(tier: Tier, settings: Settings) {
  const { peers, browsing, seedInterval, reserve } = settings
  const percent = 100 - reserve
  // 90% seeders, 10% leechers. Downloads always renew every ten minutes.
  const renewals = 9 * 600 + seedInterval
  const seconds = 10 * 600 * seedInterval
  const limits = [
    { label: 'Browsing tabs', members: Math.floor(Math.floor(tier.tabs * percent / 100) * 100 / browsing) },
    { label: 'Announces', members: Math.floor(tier.rate * percent * seconds / (100 * renewals * peers)) },
    { label: 'Resident peers', members: Math.floor(200000 * percent / (100 * peers)) },
  ]
  const members = Math.min(...limits.map(limit => limit.members))
  const tabs = Math.ceil(members * browsing / 100)
  const active = members * peers
  const rate = active * renewals / seconds
  return {
    members, tabs, active, rate,
    limiting: limits.filter(limit => limit.members === members).map(limit => limit.label).join(' & '),
    cost: tier.price + cents(settings.extras),
    tier,
  }
}

export function plan(settings: Settings) {
  const { budget, extras, peers, browsing, seedInterval, reserve } = settings
  const money = (value: number) => Number.isFinite(value) && value >= 0 &&
    value <= 1000000 && cents(value) / 100 === value
  if (!money(budget) || !money(extras)) return { error: 'Enter costs from €0 to €1,000,000 with up to two decimals.' }
  if (!Number.isInteger(peers) || peers < 1 || peers > 10000 ||
      !Number.isInteger(browsing) || browsing < 1 || browsing > 100 ||
      !Number.isInteger(reserve) || reserve < 0 || reserve > 90 ||
      ![600, 1200, 1800].includes(seedInterval)) {
    return { error: 'Use whole numbers for peers (1–10,000), browsing (1–100%) and reserve (0–90%).' }
  }
  const options = tiers.map(tier => estimate(tier, settings))
  const available = cents(budget) - cents(extras)
  const selected = [...options].reverse().find(option => option.tier.price <= available)
  return { options, selected, available }
}
