export function newIdempotencyKey(): string {
  const cryptoApi = typeof crypto === 'undefined' ? null : crypto
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID()
  return `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}
