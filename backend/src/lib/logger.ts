import pino from 'pino';

/**
 * Logger with personal-data redaction: authorization headers, passwords, tokens,
 * emails, phones and addresses never reach the logs.
 */
export const loggerOptions: pino.LoggerOptions = {
  level: process.env.LOG_LEVEL ?? 'info',
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      '*.password',
      '*.newPassword',
      '*.currentPassword',
      '*.refreshToken',
      '*.token',
      '*.email',
      '*.phone',
      '*.line1',
      '*.line2',
    ],
    censor: '[redacted]',
  },
  // Request logs keep only method and path: no IP address, no query string (search terms may contain personal data).
  serializers: {
    req: (req: { method?: string; url?: string; id?: string }) => ({ id: req.id, method: req.method, path: (req.url ?? '').split('?')[0] }),
    res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
  },
};

export const logger = pino(loggerOptions);
