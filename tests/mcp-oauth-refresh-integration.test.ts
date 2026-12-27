import { createHash, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';

const databaseUrl = process.env.ARTWORK_TEST_DATABASE_URL;

it.skipIf(!databaseUrl)('revokes a connection after refresh-token replay and fences replacement tokens', async () => {
  expect(['localhost', '127.0.0.1']).toContain(new URL(databaseUrl!).hostname);
  const suffix = randomUUID().replaceAll('-', '');
  const schemaName = 'mcp_refresh_test_' + suffix;
  const scopedDatabase = new URL(databaseUrl!);
  scopedDatabase.searchParams.set('options', '-c search_path=' + schemaName);
  const control = postgres(databaseUrl!, { max: 1, onnotice: () => {} });
  let closeDatabase: (() => Promise<void>) | undefined;
  const grantId = 'grant-' + suffix;
  const tokenId = 'refresh-' + suffix;
  const recordKey = createHash('sha256').update('RefreshToken:' + tokenId).digest('hex');

  vi.stubEnv('DATABASE_URL', scopedDatabase.toString());
  try {
    await control.begin(async tx => {
      await tx`create schema ${tx(schemaName)}`;
      await tx`select set_config('search_path', ${schemaName}, true)`;
      await tx`create table mcp_oauth_records (
        key text primary key, model text not null, payload jsonb not null,
        grant_id text, session_uid text, expires_at timestamptz not null, consumed_at timestamptz
      )`;
      await tx`create table panic_state (id text primary key, is_encrypted boolean not null)`;
      await tx`insert into panic_state values ('singleton', false)`;
      await tx`create table settings (key text primary key, value text not null, updated_at timestamptz not null default now())`;
      await tx`create table mcp_connections (
        id text primary key, user_id text not null, client_id text not null,
        surface text not null, scopes jsonb not null, session_version integer not null,
        created_at timestamptz not null default now(), expires_at timestamptz not null, last_used_at timestamptz
      )`;
      await tx`insert into mcp_connections (id, user_id, client_id, surface, scopes, session_version, expires_at)
        values (${grantId}, 'member', 'client', 'rest', '[]', 0, now() + interval '1 hour')`;
      await tx`insert into mcp_oauth_records (key, model, payload, grant_id, expires_at)
        values (${recordKey}, 'RefreshToken', '{}', ${grantId}, now() + interval '1 hour')`;
    });

    vi.resetModules();
    closeDatabase = (await import('../server/db')).closeDatabase;
    const { McpOAuthAdapter, runMcpOAuthRequest } = await import('../server/mcp/adapter');
    const refresh = new McpOAuthAdapter('RefreshToken');
    const access = new McpOAuthAdapter('AccessToken');

    const attempts = await Promise.allSettled([refresh.consume(tokenId), refresh.consume(tokenId)]);
    expect(attempts.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.filter(result => result.status === 'rejected')).toHaveLength(1);

    await expect(access.upsert('replacement-' + suffix, { grantId } as never, 600))
      .rejects.toMatchObject({ name: 'InvalidGrant' });
    const [remainingConnections] = await control`select count(*)::int as count from ${control(schemaName)}.mcp_connections`;
    const [remainingRecords] = await control`select count(*)::int as count from ${control(schemaName)}.mcp_oauth_records`;
    expect(remainingConnections.count).toBe(0);
    expect(remainingRecords.count).toBe(0);

    const providerReplayGrant = 'provider-replay-' + suffix;
    const providerReplayToken = 'provider-refresh-' + suffix;
    const providerReplayKey = createHash('sha256').update('RefreshToken:' + providerReplayToken).digest('hex');
    await control`insert into ${control(schemaName)}.mcp_connections (id, user_id, client_id, surface, scopes, session_version, expires_at)
      values (${providerReplayGrant}, 'member', 'client', 'rest', '[]', 0, now() + interval '1 hour')`;
    await control`insert into ${control(schemaName)}.mcp_oauth_records (key, model, payload, grant_id, expires_at)
      values (${providerReplayKey}, 'RefreshToken', '{}', ${providerReplayGrant}, now() + interval '1 hour')`;
    await refresh.consume(providerReplayToken);
    await expect(refresh.find(providerReplayToken)).resolves.toMatchObject({ consumed: expect.any(Number) });
    const [beforeValidatedReplay] = await control`select count(*)::int as count from ${control(schemaName)}.mcp_connections where id = ${providerReplayGrant}`;
    expect(beforeValidatedReplay.count).toBe(1);
    await refresh.revokeByGrantId(providerReplayGrant);
    const [providerReplayConnection] = await control`select count(*)::int as count from ${control(schemaName)}.mcp_connections where id = ${providerReplayGrant}`;
    expect(providerReplayConnection.count).toBe(0);

    await control`insert into ${control(schemaName)}.settings values ('mcp_panic_generation', 'before')`;
    const interaction = new McpOAuthAdapter('Interaction');
    await runMcpOAuthRequest('before', () => interaction.upsert('interaction-before-' + suffix, {} as never));
    await control`update ${control(schemaName)}.settings set value = 'after' where key = 'mcp_panic_generation'`;
    await expect(runMcpOAuthRequest('before', () => interaction.upsert('interaction-after-' + suffix, {} as never)))
      .rejects.toMatchObject({ name: 'InvalidGrant' });
    const [staleInteraction] = await control`select count(*)::int as count from ${control(schemaName)}.mcp_oauth_records where model = 'Interaction'`;
    expect(staleInteraction.count).toBe(1);

    await control`update ${control(schemaName)}.panic_state set is_encrypted = true`;
    await expect(runMcpOAuthRequest('after', () => interaction.upsert('interaction-locked-' + suffix, {} as never)))
      .rejects.toMatchObject({ name: 'InvalidGrant' });
    const [lockedInteraction] = await control`select count(*)::int as count from ${control(schemaName)}.mcp_oauth_records where model = 'Interaction'`;
    expect(lockedInteraction.count).toBe(1);
  } finally {
    await closeDatabase?.();
    await control`drop schema if exists ${control(schemaName)} cascade`;
    await control.end();
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});
