import { describe, expect, it } from 'vitest';
import { defaultTrophies, withTrophyLabel } from '../server/db/defaultTrophies';
import { memberCatalogue, progressFor, ratioProgress, trophyArt, trophySchema, type Progress } from '../shared/utils/trophies';

describe('trophies', () => {
  it('localizes defaults and preserves names chosen by the administrator', () => {
    for (const item of defaultTrophies) {
      expect(trophySchema.safeParse(item).success).toBe(true);
      expect(withTrophyLabel(item).nameKey).toBe('rewards.names.' + item.id);
      expect(withTrophyLabel({ ...item, name: 'Custom' }).nameKey).toBeUndefined();
    }
  });

  it('requires attainable thresholds and keeps purchases out of secret rewards', () => {
    const item = defaultTrophies[0];
    for (const patch of [{ metric: 'price', secret: true }, { metric: 'price', target: 0.1 }, { metric: 'quest', secret: true }, { metric: 'quest', target: 2 },
      { metric: 'bio', target: 301 }, { metric: 'avatar', target: 2 }, { target: 0 }, { icon: 0 }]) {
      expect(trophySchema.safeParse({ ...item, ...patch }).success).toBe(false);
    }
    expect(ratioProgress(5, 0)).toBe(0);
    expect(progressFor({ ...item!, metric: 'posts', target: 3 }, { posts: 3 } as Progress).ready).toBe(true);
    expect(progressFor({ ...item!, metric: 'price' }, {} as Progress).ready).toBe(false);
    // Given by a quest or streak: never claimable, whatever the progress
    expect(progressFor({ ...item!, metric: 'quest', target: 1 }, {} as Progress).ready).toBe(false);
  });

  it('reveals the exact condition of a secret only after acquisition, even if progress later drops', () => {
    const secrets = defaultTrophies.filter(item => item.secret);
    const cat = secrets.find(item => item.metric === 'avatar')!;
    const pending = memberCatalogue(secrets, [], { avatar:1 } as Progress);
    expect(pending).toEqual({ hidden:secrets.length, discoverable:true, items:[] });
    const unlocked = memberCatalogue(secrets, [cat], { avatar:0 } as Progress);
    expect(unlocked.items).toEqual([{ ...cat, owned:true, value:0, ready:false }]);
    expect(unlocked.hidden).toBe(secrets.length-1);
    expect(unlocked.discoverable).toBe(false);
  });

  it('does not use arbitrary external locations as uploaded art', () => {
    for (const image of ['../test.webp', 'https://remote/image.webp', 'trophy-1.svg']) {
      expect(trophyArt(4, image)).toBe('/images/trophies/4.webp');
    }
  });
});
