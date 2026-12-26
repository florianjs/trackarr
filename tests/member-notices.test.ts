import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  presence: vi.fn(async (_id: string) => {}),
  preferences: vi.fn(),
  messages: vi.fn(),
  unread: vi.fn(),
  freeleech: vi.fn(),
  enabled: vi.fn(),
}));

vi.mock('../server/utils/onlineMembers', () => ({ recordPresence: mocks.presence }));
vi.mock('../server/db', () => ({
  db: { query: { memberPreferences: { findFirst: mocks.preferences } } },
  schema: { memberPreferences: { userId: 'user_id' } },
}));
vi.mock('../server/utils/shoutbox', () => ({ homeAnnouncements: mocks.messages }));
vi.mock('../server/utils/mentions', () => ({ listMentions: async () => [{}, {}] }));
vi.mock('../server/utils/unreadCount', () => ({ unreadCount: mocks.unread }));
vi.mock('../server/utils/settings', () => ({
  isShoutboxEnabled: async () => true,
  getFreeleechState: mocks.freeleech,
  isAnnouncementEnabled: mocks.enabled,
  getAnnouncementMessage: () => 'Maintenance',
  getAnnouncementType: () => 'info',
  getSetting: () => 'site-v1',
  SETTINGS_KEYS: { ANNOUNCEMENT_VERSION: 'announcement_version' },
}));

async function notices(id: string) {
  vi.stubGlobal('defineEventHandler', handler => handler);
  vi.stubGlobal('requireAuthSession', () => ({ user: { id, isModerator: false } }));
  const { default: handler } = await import('../server/api/notices.get');
  return handler({ context: { authUser: { roleId: 'member' } } } as never);
}

describe('member bar', () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('uses the current member and skips preferences when no notice is visible', async () => {
    mocks.unread.mockResolvedValueOnce(3).mockResolvedValueOnce(0);
    mocks.messages.mockResolvedValue([]);
    mocks.enabled.mockResolvedValue(false);
    mocks.freeleech.mockResolvedValue({ active: false, until: 'expired' });
    expect(await notices('alice')).toEqual({
      mentions: 2,
      site: null, channel: null, unread: 3, freeleech: { active: false, until: null },
    });
    expect((await notices('bob')).unread).toBe(0);
    expect(mocks.presence.mock.calls).toEqual([['alice'], ['bob']]);
    expect(mocks.unread.mock.calls).toEqual([['alice'], ['bob']]);
    expect(mocks.messages).toHaveBeenLastCalledWith({ id: 'bob', isModerator: false, roleId: 'member' }, expect.any(Promise));
    expect(mocks.preferences).not.toHaveBeenCalled();
  });

  it('does not wait for the presence record', async () => {
    mocks.presence.mockReturnValueOnce(new Promise(() => {}));
    mocks.messages.mockResolvedValue([]);
    mocks.enabled.mockResolvedValue(false);
    mocks.freeleech.mockResolvedValue({ active: false, until: null });
    mocks.unread.mockResolvedValue(2);
    expect((await notices('alice')).unread).toBe(2);
  });

  it('still applies site and channel dismissals per account', async () => {
    const createdAt = new Date();
    mocks.messages.mockResolvedValue([{ id: 'latest', createdAt }]);
    mocks.enabled.mockResolvedValue(true);
    mocks.freeleech.mockResolvedValue({ active: true, until: null });
    mocks.unread.mockResolvedValue(0);
    mocks.preferences.mockResolvedValueOnce({ dismissedAt: createdAt, dismissedSite: 'site-v1' })
      .mockResolvedValueOnce(undefined);
    expect(await notices('alice')).toMatchObject({ site: null, channel: null });
    expect(await notices('bob')).toMatchObject({
      site: { message: 'Maintenance' }, channel: { id: 'latest' }, freeleech: { active: true },
    });
  });

  it('keeps badge and policy independent when a member bar read fails', async () => {
    mocks.enabled.mockResolvedValue(false);
    mocks.messages.mockRejectedValueOnce(new Error('channel unavailable')).mockResolvedValue([]);
    mocks.freeleech.mockResolvedValue({ active: false, until: null });
    mocks.presence.mockRejectedValueOnce(new Error('presence unavailable'));
    mocks.unread.mockResolvedValue(7);
    expect(await notices('alice')).toMatchObject({
      site: null, channel: null, unread: 7, freeleech: { active: false },
    });
    mocks.unread.mockRejectedValueOnce(new Error('inbox unavailable'));
    expect(await notices('alice')).toMatchObject({ unread: null, freeleech: { active: false } });
    mocks.freeleech.mockRejectedValueOnce(new Error('policy unavailable'));
    expect(await notices('alice')).toMatchObject({ unread: 7, freeleech: null });
  });
});
