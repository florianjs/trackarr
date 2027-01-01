import { createHash } from 'node:crypto';
import { cosmeticTypes, variants } from '../shared/utils/cosmetics';

export const GiB = 2 ** 30;

// Stable fixture keys, including valid UUIDs for the purchase and moderation APIs.
export function digest(key: string) {
  return createHash('sha256').update('trackarr-demo-v1/' + key).digest('hex');
}
export function id(key: string) {
  const h = digest(key);
  return [h.slice(0, 8), h.slice(8, 12), '8' + h.slice(13, 16), 'a' + h.slice(17, 20), h.slice(20, 32)].join('-');
}

export const shop = [
  { type: 'upload_credit', value: GiB, name: '1 GiB upload credit', price: 100 },
  { type: 'upload_credit', value: 10 * GiB, name: '10 GiB upload credit', price: 750 },
  { type: 'upload_credit', value: 50 * GiB, name: '50 GiB upload credit', price: 3000 },
  { type: 'gif_avatar', value: 0, name: 'Animated avatar', price: 250 },
  { type: 'username_change', value: 0, name: 'Change username', price: 500 },
  { type: 'invite', value: 1, name: 'One invitation', price: 500 },
  { type: 'invite', value: 3, name: 'Three invitations', price: 1200 },
  ...cosmeticTypes.flatMap(type => variants[type].map((name, i) => ({
    type, name, value: i + 1, price: 50 + 25 * Math.floor(i / 4),
  }))),
].map((item, sortOrder) => ({ ...item, sortOrder, id: id('shop/' + item.type + '/' + item.value) }));

export const members = [
  'Kestrel', 'Lyra', 'Indigo', 'Orion', 'Juniper', 'Atlas', 'Clover', 'Vega',
  'Sol', 'Marin', 'Rowan', 'Finch', 'Ember', 'Cobalt', 'Moss', 'Pearl',
  'Iris', 'Otto', 'Fern', 'Piper', 'Lark', 'Aspen', 'Sage', 'Echo',
].map(name => ({ id: id('member/' + name), username: name + '_Demo' }));

export const bios = [
  'I restore old films and keep rare releases alive.',
  'Collecting live recordings, field notes and unusual instruments.',
  'Ask me about subtitles, silent films and hand-painted title cards.',
  'I make tiny games and write guides for the ones I love.',
  'I scan old books and draw maps of imaginary worlds.',
  'Watching documentaries from the bottom of the ocean to low orbit.',
];

// Array order matches the numbered artwork pairs.
export const titles = [
  ['Solstice', 'movies', 'A cartographer follows the last rays of sunlight into a lost desert kingdom.'],
  ['Neon Tide', 'movies', 'A night ferry sails through a city that only appears at low tide.'],
  ['Halcyon', 'movies', 'Above a sea of clouds, a lone traveler crosses a floating kingdom in search of home.'],
  ['Drift', 'movies', 'An astronaut wakes up years off course with a message from her future self.'],
  ['Vespers', 'movies', 'A mysterious invitation brings a violinist back to the opera house where she grew up.'],
  ['Last Harbor', 'movies', 'Two sailors race the winter storms to find a lighthouse that went dark.'],
  ['Winter Road', 'tv', 'A rescue crew keeps the last mountain pass open through the polar night.'],
  ['Cinders', 'games', 'Build a village on the slopes of a restless volcano in this cooperative strategy game.'],
  ['Deep Blue', 'documentaries', 'Follow a research vessel through the twilight zone of the ocean.'],
  ['Ember City', 'books', 'An illustrated guide to a metropolis built on the ruins of a forge.'],
  ['Forest Echo', 'audio', 'A collection of field recordings and acoustic sessions from the northern forests.'],
  ['Nocturne', 'audio', 'A midnight piano recital recorded in an empty railway station.'],
] as const;

const video = [
  '2160p BluRay REMUX Dolby Vision MULTI HEVC TrueHD Atmos', '1080p WEB-DL VFF H.264 DDP 5.1',
  '720p WEBRip VOSTFR x264 AAC 2.0', '2160p HDR10 WEB-DL ENG AV1 Atmos',
  '1080p BluRay MULTI x265 DTS-HD MA 5.1', '1080p WEBRip VFQ AV1 OPUS',
  '576p DVD FR Xvid AC3', '2160p UHD HDR VOSTFR HEVC DTS 5.1',
];
export const editions = {
  movies: video, tv: video, documentaries: video,
  games: ['PC FR','Linux ENG','PC MULTI','Mac FR','Linux MULTI','Mac ENG','PC Deluxe ENG','PC Gold FR'],
  audio: ['24bit FLAC','16bit FLAC','MP3 320','MP3 V0','OPUS 192','AAC 256','Vinyl FLAC','Live FLAC'],
  books: ['FR EPUB','ENG PDF','ENG EPUB','FR PDF','ITA EPUB','ESP EPUB','GER EPUB','FR Audio MP3'],
};

export const conversations = [
  ['Film club', 'What should we watch next?', 'My vote goes to Halcyon. Who else is free on Friday?', 'Count me in. I can host the discussion afterwards.'],
  ['Film club', 'The last scene of Solstice', 'Did you spot the second shadow on the wall?', 'Yes! It matches the compass from the opening shot.'],
  ['Workshop', 'Restoring the Vespers score', 'Does anyone have the original cue sheet?', 'I found a copy in the concert programme. I will scan it.'],
  ['Workshop', 'Subtitle timing', 'The captions drift a little after the first reel. Any ideas?', 'Check the frame rate of the source before shifting each line.'],
  ['Sound room', 'Favourite headphones for field recordings?', 'I want to hear the quiet passages in Forest Echo more clearly.', 'A quiet room helped me more than changing headphones.'],
  ['Sound room', 'Piano sessions', 'I loved the sound of the station on Nocturne.', 'Listen closely at the end of track three for the last train.'],
] as const;
