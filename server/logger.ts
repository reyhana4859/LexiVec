import type { LogEntry, LogLevel } from './models.ts';

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const MAX_LOG_ENTRIES = 250;
const buffer: LogEntry[] = [];
let activeLevel: LogLevel = 'info';
let counter = 0;

export function setLogLevel(level: LogLevel): void {
  if (level in LEVEL_RANK) {
    activeLevel = level;
  }
}

export function getLogLevel(): LogLevel {
  return activeLevel;
}

function writeLog(
  level: LogLevel,
  moduleName: string,
  message: string,
  meta?: Record<string, unknown>,
): void {
  if (LEVEL_RANK[level] < LEVEL_RANK[activeLevel]) {
    return;
  }
  counter += 1;
  const entry: LogEntry = {
    id: `log-${Date.now()}-${counter}`,
    timestamp: new Date().toISOString(),
    level,
    module: moduleName,
    message,
    meta,
  };
  buffer.unshift(entry);
  if (buffer.length > MAX_LOG_ENTRIES) {
    buffer.pop();
  }

  const metaSuffix = meta ? ` ${JSON.stringify(meta)}` : '';
  const line = `[${entry.timestamp}] [${level.toUpperCase()}] [${moduleName}] ${message}${metaSuffix}`;
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export function createLogger(moduleName: string) {
  return {
    debug: (message: string, meta?: Record<string, unknown>) =>
      writeLog('debug', moduleName, message, meta),
    info: (message: string, meta?: Record<string, unknown>) =>
      writeLog('info', moduleName, message, meta),
    warn: (message: string, meta?: Record<string, unknown>) =>
      writeLog('warn', moduleName, message, meta),
    error: (message: string, meta?: Record<string, unknown>) =>
      writeLog('error', moduleName, message, meta),
  };
}

export function getRecentLogs(limit = 100, level?: LogLevel): LogEntry[] {
  const safeLimit = Math.max(1, Math.min(limit, MAX_LOG_ENTRIES));
  const filtered = level ? buffer.filter((entry) => entry.level === level) : buffer;
  return filtered.slice(0, safeLimit);
}
