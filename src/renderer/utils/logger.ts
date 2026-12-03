import { LogLevel, LogSeverity } from '/@/shared/logger/types';

export type { LogLevel, LogSeverity };

type ElectronLogApi = {
    debug: (...params: any[]) => void;
    error: (...params: any[]) => void;
    info: (...params: any[]) => void;
    sendToMain?: (message: {
        data: any[];
        level: LogSeverity;
        variables?: { processType: string };
    }) => void;
    warn: (...params: any[]) => void;
};

interface LogFn {
    (message?: string, meta?: any): void;
}

interface Logger {
    debug: LogFn;
    error: LogFn;
    info: LogFn;
    isDebugEnabled: () => boolean;
    updateLogLevel: (level: LogLevel) => void;
    warn: LogFn;
}

const DEFAULT_LOG_LEVEL: LogLevel = 'info';
const LOG_LEVEL_MIGRATED_KEY = 'log_level_default_migrated_v1';
const PROCESS_LABEL = '[renderer]';
const PROCESS_WIDTH = 10;
const LEVEL_WIDTH = 5;
const RESET = '\x1B[0m';

const levelColors: Record<LogSeverity, string> = {
    debug: '\x1B[38;2;100;149;237m', // #6495ED
    error: '\x1B[38;2;255;100;100m', // #ff6464
    info: '\x1B[38;2;76;175;80m', // #4caf50
    warn: '\x1B[38;2;225;125;50m', // #e17d32
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const NO_OP: LogFn = (_message?: string, ..._optionalParams: any[]) => {};

const getElectronLog = (): ElectronLogApi | null => {
    if (typeof window === 'undefined') {
        return null;
    }

    const electronLog = (window as Window & { __electronLog?: ElectronLogApi }).__electronLog;
    return electronLog ?? null;
};

const formatLogLine = (level: LogSeverity, message: string, count = 1): string => {
    const countStr = count > 1 ? ` (x${count})` : '';
    const levelLabel = `${levelColors[level]}${level.toUpperCase().padEnd(LEVEL_WIDTH, ' ')}${RESET}`;
    const processLabel = PROCESS_LABEL.padEnd(PROCESS_WIDTH, ' ');
    return `${new Date().toISOString()} ${levelLabel} ${processLabel} ${message}${countStr}`;
};

const forwardToElectronLog = (level: LogSeverity, message: string, meta?: any, count = 1) => {
    const electronLog = getElectronLog();
    if (!electronLog) {
        return;
    }

    const countStr = count > 1 ? ` (x${count})` : '';
    const forwardMessage = `${message}${countStr}`;
    const data = meta !== undefined ? [forwardMessage, meta] : [forwardMessage];

    if (typeof electronLog.sendToMain === 'function') {
        electronLog.sendToMain({
            data,
            level,
            variables: { processType: 'renderer' },
        });
        return;
    }

    if (meta !== undefined) {
        electronLog[level](forwardMessage, meta);
    } else {
        electronLog[level](forwardMessage);
    }
};

const syncLogLevelToMain = (level: LogLevel) => {
    if (typeof window === 'undefined' || !window.api?.ipc) {
        return;
    }

    window.api.ipc.send('logger-set-level', level);
};

export const normalizeLogLevel = (value: null | string | undefined): LogLevel => {
    if (value === 'debug' || value === 'info') {
        return value;
    }

    // Legacy warn/error/trace thresholds map to nearby levels.
    if (value === 'warn' || value === 'error') {
        return 'info';
    }

    if (value === 'trace') {
        return 'debug';
    }

    return DEFAULT_LOG_LEVEL;
};

// Debounce configuration
const DEBOUNCE_INTERVAL = 200; // milliseconds
const DEBOUNCE_MAP = new Map<
    string,
    { count: number; lastLog: number; level: LogSeverity; message: string; meta: any }
>();
let flushTimer: null | ReturnType<typeof setTimeout> = null;

const scheduleFlush = () => {
    if (flushTimer !== null || DEBOUNCE_MAP.size === 0) {
        return;
    }

    flushTimer = setTimeout(() => {
        flushTimer = null;
        const now = Date.now();

        for (const [key, entry] of DEBOUNCE_MAP.entries()) {
            if (now - entry.lastLog >= DEBOUNCE_INTERVAL) {
                const logStr = formatLogLine(entry.level, entry.message, entry.count);

                if (entry.meta !== undefined && entry.meta !== null) {
                    console.log(logStr, entry.meta);
                } else {
                    console.log(logStr);
                }

                forwardToElectronLog(entry.level, entry.message, entry.meta, entry.count);
                DEBOUNCE_MAP.delete(key);
            }
        }

        if (DEBOUNCE_MAP.size > 0) {
            scheduleFlush();
        }
    }, DEBOUNCE_INTERVAL);
};

class ConsoleLogger implements Logger {
    debug: LogFn = NO_OP;
    error: LogFn = NO_OP;
    info: LogFn = NO_OP;
    updateLogLevel: (level: LogLevel) => void;
    warn: LogFn = NO_OP;

    constructor() {
        let stored = typeof localStorage !== 'undefined' ? localStorage.getItem('log_level') : null;
        if (typeof localStorage !== 'undefined' && !localStorage.getItem(LOG_LEVEL_MIGRATED_KEY)) {
            if (stored === 'debug') {
                localStorage.removeItem('log_level');
                stored = null;
            }
            localStorage.setItem(LOG_LEVEL_MIGRATED_KEY, '1');
        }
        const level = normalizeLogLevel(stored);

        this.initializeLoggers(level);
        syncLogLevelToMain(level);

        this.updateLogLevel = (newLevel: LogLevel) => {
            this.initializeLoggers(newLevel);
            syncLogLevelToMain(newLevel);
        };
    }

    isDebugEnabled: () => boolean = () => this.debug !== NO_OP;

    private initializeLoggers(level: LogLevel) {
        const withDebounce = (logLevel: LogSeverity): LogFn => {
            return (message?: any, meta?: any) => {
                const messageStr = message !== undefined && message !== null ? String(message) : '';
                const key = `${logLevel}\0${messageStr}`;
                const now = Date.now();
                const existing = DEBOUNCE_MAP.get(key);

                if (existing) {
                    existing.count++;
                    existing.lastLog = now;
                    existing.meta = meta;
                } else {
                    DEBOUNCE_MAP.set(key, {
                        count: 1,
                        lastLog: now,
                        level: logLevel,
                        message: messageStr,
                        meta,
                    });
                }

                scheduleFlush();
            };
        };

        this.error = withDebounce('error');
        this.warn = withDebounce('warn');
        this.info = withDebounce('info');
        this.debug = level === 'debug' ? withDebounce('debug') : NO_OP;
    }
}

export const logger = new ConsoleLogger();
