/** Keep the same tab and home-screen icons on public auth and signed-in pages. */
export function siteIcons(custom?: string | null) {
  if (custom) {
    return [{ rel: 'icon', href: custom }];
  }
  return [
    { rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' },
    { rel: 'alternate icon', href: '/favicon.ico', sizes: 'any' },
    { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
  ];
}
