import { describe, it, expect, vi } from 'vitest';

vi.mock('../../server/redis/client', () => ({ redis: {} }));
vi.mock('../../server/utils/logger', () => ({ securityLogger: { warn() {}, error() {} } }));

const { alertForLog, SecurityAlertType } = await import('../../server/utils/alerts');

describe('alertForLog', () => {
  const alert = {
    type: SecurityAlertType.PANIC_PASSWORD_FAILURE,
    severity: 'high' as const,
    title: 'Wrong panic password',
    description: 'Someone tried to restore the encrypted database with a wrong panic password',
    ip: '203.0.113.7',
    endpoint: '/api/admin/panic/restore',
    details: { by: 'alice' },
    timestamp: '2026-12-01T10:00:00.000Z',
  };

  it('drops the address from what goes to the process log', () => {
    const logged = alertForLog(alert);
    expect('ip' in logged).toBe(false);
    expect(JSON.stringify(logged)).not.toContain('203.0.113.7');
  });

  it('keeps everything else, and leaves the alert itself untouched', () => {
    const { ip: _ip, ...rest } = alert;
    expect(alertForLog(alert)).toEqual(rest);
    expect(alert.ip).toBe('203.0.113.7');
  });
});

describe('staff alert types', () => {
  it('exist for new admins, payment details and panic mode', () => {
    expect(SecurityAlertType.ADMIN_GRANTED).toBe('admin_granted');
    expect(SecurityAlertType.PAYMENT_SETTINGS_CHANGED).toBe('payment_settings_changed');
    expect(SecurityAlertType.PANIC_MODE).toBe('panic_mode');
    expect(SecurityAlertType.PANIC_PASSWORD_FAILURE).toBe('panic_password_failure');
  });
});
