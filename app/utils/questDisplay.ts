function formatUnit(value: number, unit: string, locale: string) {
  return value.toLocaleString(locale, { style: 'unit', unit, unitDisplay: 'short' });
}

export function timeLeft(ms: number, locale: string) {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  if (minutes < 1440) return duration(minutes * 60, locale);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes % 1440 / 60);
  return [formatUnit(days, 'day', locale), hours && formatUnit(hours, 'hour', locale)].filter(Boolean).join(' ');
}

// Quest durations are cumulative seed time, so a weekly total can exceed 24 hours.
export function duration(seconds: number, locale: string) {
  const part = (value: number, unit: string) => formatUnit(value, unit, locale);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  if (!hours && !minutes) return part(seconds, 'second');
  return [hours && part(hours, 'hour'), minutes && part(minutes, 'minute')].filter(Boolean).join(' ');
}

/** What one claim really gave: not a reward already collected in another tab */
export function grantedQuests(
  result: { quests: { id: string; name: string }[]; autoClaimed: string[]; claimed?: boolean },
  questId: string
) {
  return result.quests.filter(quest => result.autoClaimed.includes(quest.id) || (result.claimed && quest.id === questId));
}
