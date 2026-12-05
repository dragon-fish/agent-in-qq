export type StreamSettings = {
  rotateAfterMs: number
  separateFinal: boolean
  c2cPassiveMaxUses: number
}

export function readStreamSettings(env: Record<string, string | undefined>): StreamSettings {
  const integer = (name: string, fallback: number, max = Number.MAX_SAFE_INTEGER) => {
    const raw = env[name]
    if (raw === undefined) return fallback
    const value = Number(raw)
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value > max) {
      throw new Error(`${name} must be a non-negative integer`)
    }
    return value
  }
  const final = env.QQ_STREAM_SEPARATE_FINAL
  if (final !== undefined && final !== 'true' && final !== 'false') {
    throw new Error('QQ_STREAM_SEPARATE_FINAL must be true or false')
  }
  return {
    rotateAfterMs: integer('QQ_STREAM_ROTATE_AFTER_SECONDS', 120, Math.floor(Number.MAX_SAFE_INTEGER / 1000)) * 1000,
    separateFinal: final !== 'false',
    c2cPassiveMaxUses: integer('QQ_C2C_PASSIVE_MAX_USES', 4),
  }
}

export function rotationDue(openedAt: number | null, afterMs: number, now = Date.now()): boolean {
  return openedAt !== null && afterMs > 0 && now - openedAt >= afterMs
}
