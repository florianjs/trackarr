// netcup G12.5 example prices in cents, 12-month term, 21 December 2026.
// Only the two smallest CPU allocations have mixed v2 benchmark references.
export const tiers = [
  { price: 826, cores: 2, ram: 4, tabs: 225, rate: 100 },
  { price: 1450, cores: 4, ram: 8, tabs: 1000, rate: 134 },
]
const blocks = [
  { price: 2692, cores: 8, ram: 16 },
  { price: 4536, cores: 12, ram: 32 },
  { price: 6711, cores: 16, ram: 64 },
]
const largest = blocks[2]
export const seedIntervals = [600, 1200, 1800, 3600]
export const maxMembers = 500000
export const defaults = {
  budget: 15, extras: 0, peers: 20, browsing: 5, seedInterval: 600, reserve: 25,
}
type Settings = typeof defaults

function cents(value: number) {
  return Math.round(value * 100)
}

function traffic(members: number, settings: Settings) {
  const tabs = Math.ceil(members * settings.browsing / 100)
  const active = members * settings.peers
  // 90% seeders, 10% leechers. Downloads always renew every ten minutes.
  const rate = active * (9 * 600 + settings.seedInterval) / (10 * 600 * settings.seedInterval)
  return { members, tabs, active, rate }
}

// Hold four service vCPUs for the tested mixed workload. Charge only excess
// traffic at v2 CPU rates. This extrapolates compute cost, not deployment size.
function projectedCores(load: ReturnType<typeof traffic>, settings: Settings) {
  const usable = (100 - settings.reserve) / 100
  const extraTabs = Math.max(0, load.tabs / usable - tiers[1].tabs)
  const extraRate = Math.max(0, load.rate / usable - tiers[1].rate)
  return 4 + 0.00205 * extraTabs + 0.0045 * extraRate
}

function quote(members: number, settings: Settings) {
  const load = traffic(members, settings)
  const usable = (100 - settings.reserve) / 100
  const reference = tiers.find(tier =>
    load.tabs <= tier.tabs * usable && load.rate <= tier.rate * usable && load.active <= 200000 * usable)
  if (reference) return { ...reference, units: 1, projected: false as const }

  const cores = projectedCores(load, settings)
  const block = blocks.find(item => cores <= item.cores) ?? largest
  const units = Math.ceil(cores / block.cores)
  return {
    ...block, cores: units * block.cores, price: units * block.price,
    units, projected: true as const,
  }
}

export function targetCost(members: number, settings: Settings) {
  return quote(members, settings).price + cents(settings.extras)
}

export function plan(settings: Settings, target?: number) {
  const { budget, extras, peers, browsing, seedInterval, reserve } = settings
  const money = (value: number) => Number.isFinite(value) && value >= 0 &&
    value <= 1000000 && cents(value) / 100 === value
  if ((target === undefined && !money(budget)) || !money(extras)) return { error: 'Enter costs from €0 to €1,000,000 with up to two decimals.' }
  if (target !== undefined && (!Number.isInteger(target) || target < 1 || target > maxMembers)) {
    return { error: 'Enter 1 to 500,000 registered members.' }
  }
  if (!Number.isInteger(peers) || peers < 1 || peers > 10000 ||
      !Number.isInteger(browsing) || browsing < 1 || browsing > 100 ||
      !Number.isInteger(reserve) || reserve < 0 || reserve > 90 ||
      !seedIntervals.includes(seedInterval)) {
    return { error: 'Use whole numbers for peers (1–10,000), browsing (1–100%) and reserve (0–90%).' }
  }
  // Invert the same increasing price steps used by the community table.
  let low = target ?? 0
  let high = target ?? maxMembers
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (targetCost(mid, settings) <= cents(budget)) low = mid
    else high = mid - 1
  }
  if (!low) return { minimum: targetCost(1, settings) }
  const load = traffic(low, settings)
  const tier = quote(low, settings)
  const next = traffic(low + 1, settings)
  const meters = tier.projected ? [] : [
    { label: 'Browsing at peak', value: load.tabs, next: next.tabs, max: tier.tabs },
    { label: 'Active peers', value: load.active, next: next.active, max: 200000 },
    { label: 'Announces / second', value: load.rate, next: next.rate, max: tier.rate },
  ]
  const limiting = meters.filter(row => row.next > row.max * ((100 - reserve) / 100))
    .map(row => row.label).join(' & ')
  return { selected: { ...load, tier, meters, limiting, cost: tier.price + cents(extras) } }
}

// Rounded k6 results with Caddy and the Rust tracker. Replace with server-side bytes per renewal
// from the deployment being sized. Hosting tiers and CPU reserve stay separate.
export const exampleBytes = { inbound: 2011, outbound: 3004 }

export function bandwidth(rate: number, bytes: typeof exampleBytes) {
  const valid = (value: number) => Number.isFinite(value) && value >= 0 && value <= 1e9
  if (!valid(bytes.inbound) || !valid(bytes.outbound)) return null
  const direction = (size: number) => ({
    mbps: rate * size * 8 / 1e6,
    gb: rate * size * 30 * 86400 / 1e9,
  })
  return { inbound: direction(bytes.inbound), outbound: direction(bytes.outbound) }
}
