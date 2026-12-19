import { describe, it, expect } from 'vitest';
import {
  type AgentStatus,
  PICKUP_MS,
  RUNNING_MAX_MS,
  formatUpdateRequest,
  isUpdateInProgress,
  parseAgentStatus,
  parseUpdateRequest,
  webUpdateBlocker,
  webUpdateStatus,
} from '../shared/utils/webUpdate';

const ID = '0123456789abcdef';
const OTHER_ID = 'fedcba9876543210';
const NOW = Date.parse('2026-12-19T12:00:00Z');

const idle = {
  agent: 1,
  state: 'idle',
  requestId: null,
  from: null,
  target: null,
  step: null,
  failure: null,
  startedAt: null,
  finishedAt: null,
};
const running = {
  ...idle,
  state: 'running',
  requestId: ID,
  from: 'v1.7.1',
  target: 'v1.7.2',
  step: 'installing',
  startedAt: '2026-12-19T11:58:00Z',
};
const agentStatus = (data: object) => parseAgentStatus(JSON.stringify(data)) as AgentStatus;

describe('status file of the agent', () => {
  it('reads what the agent writes', () => {
    expect(parseAgentStatus(JSON.stringify(idle))).toMatchObject({ state: 'idle', requestId: null });
    expect(parseAgentStatus(JSON.stringify(running))).toEqual({
      state: 'running',
      requestId: ID,
      from: 'v1.7.1',
      target: 'v1.7.2',
      step: 'installing',
      failure: null,
      startedAt: '2026-12-19T11:58:00Z',
      finishedAt: null,
    });
  });

  it.each([
    ['not JSON', 'idle'],
    ['an array', '[]'],
    ['another protocol', JSON.stringify({ ...idle, agent: 2 })],
    ['an unknown state', JSON.stringify({ ...idle, state: 'rebooting' })],
    ['an unknown step', JSON.stringify({ ...running, step: 'rm -rf' })],
    ['an unknown failure', JSON.stringify({ ...idle, failure: '<script>' })],
    ['a version that is not a tag', JSON.stringify({ ...running, target: 'main' })],
    ['markup in a version', JSON.stringify({ ...running, from: 'v1.7.1<img>' })],
    ['a date in another format', JSON.stringify({ ...running, startedAt: 'yesterday' })],
    ['a missing field', JSON.stringify({ agent: 1, state: 'idle' })],
    ['a request id of the wrong shape', JSON.stringify({ ...running, requestId: 'abc' })],
    ['a huge file', JSON.stringify({ ...idle, padding: 'x'.repeat(5000) })],
  ])('ignores %s', (_label, text) => {
    expect(parseAgentStatus(text)).toBeNull();
  });
});

describe('request line', () => {
  it('is a release and a request id', () => {
    expect(formatUpdateRequest('v1.7.2', ID)).toBe(`v1.7.2 ${ID}\n`);
    expect(parseUpdateRequest(`v1.7.2 ${ID}\n`)).toEqual({ version: 'v1.7.2', id: ID });
  });

  it.each(['main', '1.7.2', 'v1.7', 'v1.7.2-beta', 'v1.7.2;id', '--force', 'v1.7.2 '])(
    'never writes "%s" for the agent',
    (version) => {
      expect(() => formatUpdateRequest(version, ID)).toThrow();
    }
  );

  it('refuses a request id of the wrong shape', () => {
    expect(() => formatUpdateRequest('v1.7.2', '$(reboot)')).toThrow();
  });

  it.each(['', 'v1.7.2', `v1.7.2  ${ID}`, `v1.7.2 ${ID} extra`, `v1.7.2 ${ID}\nv9.9.9 ${ID}\n`, `main ${ID}`])(
    'does not read "%s" back',
    (text) => {
      expect(parseUpdateRequest(text)).toBeNull();
    }
  );
});

describe('what the panel shows', () => {
  it('has no agent without a status file', () => {
    expect(webUpdateStatus(null, null, NOW).state).toBe('unavailable');
    // A request alone does not make an agent
    expect(webUpdateStatus(null, { version: 'v1.7.2', id: ID, at: NOW }, NOW).state).toBe('unavailable');
  });

  it('shows the agent state when nothing is waiting', () => {
    expect(webUpdateStatus(agentStatus(idle), null, NOW).state).toBe('idle');
    expect(webUpdateStatus(agentStatus(running), null, NOW)).toMatchObject({
      state: 'running',
      step: 'installing',
      target: 'v1.7.2',
    });
  });

  it('waits for the agent to take a new request', () => {
    const pending = { version: 'v1.7.3', id: OTHER_ID, at: NOW - 5000 };
    // The status still describes the update before
    const before = agentStatus({ ...running, state: 'done', finishedAt: '2026-12-19T11:59:00Z' });
    expect(webUpdateStatus(before, pending, NOW)).toMatchObject({
      state: 'requested',
      target: 'v1.7.3',
      finishedAt: null,
    });
  });

  it('says so when the agent does not answer', () => {
    const pending = { version: 'v1.7.2', id: ID, at: NOW - PICKUP_MS - 1 };
    expect(webUpdateStatus(agentStatus(idle), pending, NOW).state).toBe('unanswered');
  });

  it('shows the answer once the agent took the request', () => {
    const pending = { version: 'v1.7.2', id: ID, at: NOW - PICKUP_MS - 1 };
    expect(webUpdateStatus(agentStatus(running), pending, NOW).state).toBe('running');
  });

  it('does not show a dead agent as running for ever', () => {
    const started = new Date(NOW - RUNNING_MAX_MS - 60_000).toISOString().replace(/\.\d+Z$/, 'Z');
    expect(webUpdateStatus(agentStatus({ ...running, startedAt: started }), null, NOW)).toMatchObject({
      state: 'failed',
      failure: 'interrupted',
      step: null,
    });
    expect(webUpdateStatus(agentStatus({ ...running, startedAt: null }), null, NOW).state).toBe('failed');
  });

  it('never hands the request id to the browser', () => {
    expect(webUpdateStatus(agentStatus(running), null, NOW)).not.toHaveProperty('requestId');
  });

  it('knows when an update is on its way', () => {
    expect(isUpdateInProgress('requested')).toBe(true);
    expect(isUpdateInProgress('running')).toBe(true);
    expect(['unavailable', 'idle', 'unanswered', 'done', 'failed'].some((s) => isUpdateInProgress(s as never))).toBe(
      false
    );
  });
});

describe('what may be installed from the panel', () => {
  const latest = { version: 'v1.7.2', name: '', publishedAt: '', url: '', notes: '' };
  const release = { updateAvailable: true, latestRelease: latest, actionRequired: false };

  it('accepts the newest release', () => {
    expect(webUpdateBlocker(release, 'v1.7.2', 'idle')).toBeNull();
    expect(webUpdateBlocker(release, 'v1.7.2', 'done')).toBeNull();
    // A failed or unanswered attempt can be tried again
    expect(webUpdateBlocker(release, 'v1.7.2', 'failed')).toBeNull();
    expect(webUpdateBlocker(release, 'v1.7.2', 'unanswered')).toBeNull();
  });

  it('refuses without an agent', () => {
    expect(webUpdateBlocker(release, 'v1.7.2', 'unavailable')).toBe('no-agent');
  });

  it('refuses a second request while one runs', () => {
    expect(webUpdateBlocker(release, 'v1.7.2', 'running')).toBe('in-progress');
    expect(webUpdateBlocker(release, 'v1.7.2', 'requested')).toBe('in-progress');
  });

  it('refuses anything but the newest release', () => {
    expect(webUpdateBlocker(release, 'v1.7.1', 'idle')).toBe('not-latest');
    expect(webUpdateBlocker(release, 'main', 'idle')).toBe('not-latest');
    expect(webUpdateBlocker({ ...release, updateAvailable: false }, 'v1.7.2', 'idle')).toBe('not-latest');
    expect(webUpdateBlocker({ ...release, latestRelease: null }, 'v1.7.2', 'idle')).toBe('not-latest');
    // Even when GitHub names the newest release something else than a tag
    const odd = { ...release, latestRelease: { ...latest, version: 'nightly' } };
    expect(webUpdateBlocker(odd, 'nightly', 'idle')).toBe('not-latest');
  });

  it('leaves a release with a manual step to SSH', () => {
    expect(webUpdateBlocker({ ...release, actionRequired: true }, 'v1.7.2', 'idle')).toBe('action-required');
  });
});
