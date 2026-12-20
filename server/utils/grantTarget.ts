export type GrantTarget = { by: 'id'; id: string } | { by: 'username'; username: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Who an admin means in the "grant points" form: a username, as shown
 * everywhere on the site (a leading @ is accepted), or a user ID. A username
 * holds 20 characters at most, so it is never mistaken for an ID.
 */
export function parseGrantTarget(input: string): GrantTarget | null {
  const value = input.trim().replace(/^@/, '');
  if (!value || value.length > 100) return null;
  if (UUID.test(value)) return { by: 'id', id: value.toLowerCase() };
  return { by: 'username', username: value };
}
