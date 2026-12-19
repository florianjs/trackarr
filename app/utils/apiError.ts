// What a failed $fetch call carries, read without assuming its shape

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined;
}

/** Message sent by the server with the error, if any */
export function apiErrorMessage(err: unknown): string | undefined {
  const message = field(field(err, 'data'), 'message');
  return typeof message === 'string' && message ? message : undefined;
}

/** HTTP status of the failed call, if any */
export function apiErrorStatus(err: unknown): number | undefined {
  const status = field(err, 'statusCode') ?? field(field(err, 'response'), 'status');
  return typeof status === 'number' ? status : undefined;
}
