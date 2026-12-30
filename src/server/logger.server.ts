type LogLevel = 'info' | 'warn' | 'error'

function serializeError(error: unknown) {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      stack: error.stack,
    }
  }
  return { message: String(error) }
}

function write(
  level: LogLevel,
  event: string,
  meta?: Record<string, unknown>,
  error?: unknown,
) {
  const entry: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level,
    event,
    ...meta,
  }
  if (error !== undefined) entry.error = serializeError(error)
  const line = JSON.stringify(entry)
  if (level === 'error') console.error(line)
  else if (level === 'warn') console.warn(line)
  else console.log(line)
}

export const logInfo = (event: string, meta?: Record<string, unknown>) =>
  write('info', event, meta)

export const logWarn = (
  event: string,
  meta?: Record<string, unknown>,
  error?: unknown,
) => write('warn', event, meta, error)

export const logError = (
  event: string,
  error: unknown,
  meta?: Record<string, unknown>,
) => write('error', event, meta, error)
