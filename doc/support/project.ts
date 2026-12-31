import { TRACKARR_REPOSITORY } from '../../shared/utils/integrationDocs'

export const artwork = [
  { id: 'trackarr', title: 'banner' },
  { id: 'installer-intro', title: 'installer' },
  { id: 'player-intro', title: 'player' },
] as const

export function shareLinks(message: string) {
  const title = encodeURIComponent(message)
  const url = encodeURIComponent(TRACKARR_REPOSITORY)
  return [
    { name: 'Reddit', href: `https://www.reddit.com/submit?url=${url}&title=${title}` },
    { name: 'Bluesky', href: `https://bsky.app/intent/compose?text=${title}%20${url}` },
    { name: 'X', href: `https://twitter.com/intent/tweet?text=${title}&url=${url}` },
  ]
}

// Public project addresses, checked against the README in tests/project-support.test.ts.
export const donations = [
  { icon: 'bitcoin', network: 'Bitcoin', address: 'bc1qaka8u90wdvwnzqkk6nn5taxc7f9fv3cdhdyad5' },
  { icon: 'lightning', network: 'Lightning', address: 'trackarr@cake.cash' },
  { icon: 'monero', network: 'Monero', address: '45WLthgtZFQZVqDuWspyb9BksbKYND18tRWiHyfkWhkNPXjsyxMMyaNSKEzmb1fosP9fpsev2H2KfDPmTEHsvTQ89ixGodv' },
  { icon: 'solana', network: 'Solana', address: '864bH1F54cHfDYQ72RLUdxTrivXizd26yLaz7Z8pBAFu' },
  { icon: 'tron', network: 'Tron (TRX)', address: 'TF4LhiyE4QcSS2c5fD1PTRGR6NP49TK31o' },
] as const
