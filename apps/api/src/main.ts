import type { ValidationError } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { json, urlencoded } from 'express';
import { AppModule } from './app.module';
import { PostgresProvider } from './database/postgres.provider';
import { InvalidDataException } from './exceptions/invalid-data.exception';
import { ApiExceptionFilter } from './filters/exception.filter';
import { AppLoggerService } from './modules/logger/logger.service';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    rawBody: true,
  });

  app.disable('x-powered-by');
  app.use((_req: any, res: any, next: () => void) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
    next();
  });

  const configService = app.get(ConfigService);
  const postgresProvider = app.get(PostgresProvider);
  const baseFrontendHost = (configService.get<string>('FRONTEND_URL') || 'digitalpremium.id')
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    .split(':')[0]
    .toLowerCase();

  let customDomainsCache: { domains: Set<string>; expiresAt: number } = {
    domains: new Set(),
    expiresAt: 0,
  };

  const isAllowedOrigin = async (origin?: string): Promise<boolean> => {
    if (!origin) return true;
    try {
      const hostname = new URL(origin).hostname.toLowerCase();
      if (
        hostname === 'localhost' ||
        hostname === '127.0.0.1' ||
        hostname.endsWith('.localhost')
      ) {
        return true;
      }
      if (
        baseFrontendHost &&
        (hostname === baseFrontendHost || hostname.endsWith(`.${baseFrontendHost}`))
      ) {
        return true;
      }

      const extraOrigins = (process.env.CORS_ALLOWED_ORIGINS || '')
        .split(',')
        .map(s => s.trim().toLowerCase())
        .filter(Boolean);
      if (extraOrigins.some(allowed => origin.toLowerCase() === allowed || hostname === allowed)) {
        return true;
      }

      const now = Date.now();
      if (customDomainsCache.expiresAt <= now) {
        const tx = await postgresProvider.transaction();
        try {
          await postgresProvider.setSchema('master', tx);
          const [rows] = await postgresProvider.rawQuery(
            `SELECT custom_domain FROM tenant WHERE custom_domain IS NOT NULL`,
            { transaction: tx },
          );
          await tx.commit();
          const domains = new Set<string>(
            ((rows as any[]) || [])
              .map(r => String(r.custom_domain || '').trim().toLowerCase())
              .filter(Boolean),
          );
          customDomainsCache = { domains, expiresAt: now + 60_000 };
        }
        catch {
          await tx.rollback();
          customDomainsCache = { ...customDomainsCache, expiresAt: now + 10_000 };
        }
      }

      return customDomainsCache.domains.has(hostname);
    }
    catch {
      return false;
    }
  };

  app.enableCors({
    origin: (origin, callback) => {
      isAllowedOrigin(origin)
        .then(allowed => callback(null, allowed))
        .catch(() => callback(null, false));
    },
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    credentials: true,
  });

  app.use(
    json({
      limit: '10mb',
      verify: (req: any, _res, buf) => {
        if (buf && buf.length > 0) {
          req.rawBody = buf;
        }
      },
    }),
  );
  app.use(urlencoded({ extended: true, limit: '10mb' }));

  app.set('trust proxy', 1);

  const httpAdapterHost = app.get(HttpAdapterHost);
  const appLogger = app.get(AppLoggerService);

  console.error = (...args) => {
    let message = '';
    let stack = '';
    for (const arg of args) {
      if (arg instanceof Error) {
        message += `${arg.message} `;
        stack += arg.stack;
      }
      else {
        message += `${arg} `;
      }
    }

    appLogger.error(message, stack);
  };

  app.useLogger(appLogger);
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      exceptionFactory: (errors: ValidationError[]) =>
        new InvalidDataException(errors),
    }),
  );
  app.useGlobalFilters(new ApiExceptionFilter(httpAdapterHost, appLogger));

  await app.listen(configService.get<number>('app.port')!);
}
bootstrap();
