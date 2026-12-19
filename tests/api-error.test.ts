import { describe, it, expect } from 'vitest';
import { apiErrorMessage, apiErrorStatus } from '../app/utils/apiError';

describe('apiErrorMessage', () => {
  it('reads the message the server sent', () => {
    expect(apiErrorMessage({ data: { message: 'Invalid panic password' } })).toBe('Invalid panic password');
  });

  it('is undefined when there is none', () => {
    expect(apiErrorMessage(new Error('network'))).toBeUndefined();
    expect(apiErrorMessage({ data: { message: '' } })).toBeUndefined();
    expect(apiErrorMessage({ data: { message: 42 } })).toBeUndefined();
    expect(apiErrorMessage(null)).toBeUndefined();
    expect(apiErrorMessage('text')).toBeUndefined();
  });
});

describe('apiErrorStatus', () => {
  it('reads the status of the failed call', () => {
    expect(apiErrorStatus({ statusCode: 401 })).toBe(401);
    expect(apiErrorStatus({ response: { status: 429 } })).toBe(429);
  });

  it('is undefined when there is none', () => {
    expect(apiErrorStatus(new Error('network'))).toBeUndefined();
    expect(apiErrorStatus({ statusCode: '401' })).toBeUndefined();
    expect(apiErrorStatus(undefined)).toBeUndefined();
  });
});
