import { describe, expect, it } from 'vitest';
import { isAudioFile, mediaClock, mediaFileLabel, mediaTrackLabel } from '../app/utils/mediaLabels';

describe('media labels', () => {
  it.each([[0, '0:00'], [65.9, '1:05'], [6720, '1:52:00'], [Number.NaN, '0:00'], [-3, '0:00']])('formats %s', (value, text) => {
    expect(mediaClock(value)).toBe(text);
  });

  it('cleans file names and finds the episode', () => {
    expect(mediaFileLabel('Show/Show.S01E03.1080p.WEB.mkv')).toEqual({ episode: 'S01E03', title: 'Show', details: '1080p WEB', name: 'Show S01E03 1080p WEB' });
    expect(mediaFileLabel('Show.S01E03.The.Lighthouse.720p.mkv')).toMatchObject({ episode: 'S01E03', title: 'The Lighthouse', details: '720p' });
    expect(mediaFileLabel('Solstice.2026.1080p.WEB-DL.VFF.H.264.DDP.5.1.mkv')).toMatchObject({ title: 'Solstice 2026', details: '1080p WEB-DL VFF H.264 DDP 5.1' });
    expect(mediaFileLabel('My film v1.5 (2026).mp4')).toEqual({ episode: undefined, title: 'My film v1.5 (2026)', details: '', name: 'My film v1.5 (2026)' });
    expect(mediaFileLabel('1080p.mkv').title).toBe('1080p');
  });

  it('names tracks in the language of the member', () => {
    const track = (label: string) => ({ index: 1, label });
    expect(mediaTrackLabel(track('#1  fre · eac3'), 'fr')).toEqual({ name: 'Français', detail: 'Dolby Digital Plus' });
    expect(mediaTrackLabel(track('#2  ger · Commentary · aac'), 'en')).toEqual({ name: 'German (Commentary)', detail: 'AAC' });
    expect(mediaTrackLabel(track('#3  und · dts'), 'en')).toEqual({ name: '', detail: 'DTS' });
    expect(mediaTrackLabel(track('#4  xyzcodec'), 'en')).toEqual({ name: '', detail: 'XYZCODEC' });
    expect(mediaTrackLabel({ index: -1, label: 'Film.fr.srt' }, 'en')).toEqual({ name: 'Film fr', detail: '' });
  });

  it('recognizes audio files', () => {
    expect(isAudioFile('a/song.FLAC')).toBe(true);
    expect(isAudioFile('film.mkv')).toBe(false);
  });
});
