import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  OnModuleDestroy,
  Optional,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from 'src/constants/provider.const';

export const RATE_LIMIT_KEY = 'RATE_LIMIT_CONFIG';

export interface RateLimitOptions {
  limit: number;
  windowSeconds: number;
  keyPrefix?: string;
  skipGlobal?: boolean;
}

/**
 * Configures per-route rate limiting enforced by RateLimitGuard.
 */
export const RateLimit = (options: RateLimitOptions) =>
  SetMetadata(RATE_LIMIT_KEY, options);

interface MemoryBucket {
  count: number;
  resetAt: number;
}

/**
 * Distributed rate limiter backed by dedicated Redis connection with bounded in-memory fallback.
 */
@Injectable()
export class RateLimitGuard implements CanActivate, OnModuleDestroy {
  private readonly fallbackBuckets = new Map<string, MemoryBucket>();
  private readonly rateLimitRedis?: Redis;
  private static readonly MAX_MEMORY_BUCKETS = 10000;
  private static readonly DEFAULT_GLOBAL_LIMIT = 180;
  private static readonly LOOPBACK_GLOBAL_LIMIT = 2000;
  private static readonly DEFAULT_GLOBAL_WINDOW_SEC = 60;
  private static readonly REDIS_TIMEOUT_MS = 150;

  constructor(
    private readonly reflector: Reflector,
    @Optional() @Inject(REDIS_CLIENT) redis?: Redis,
  ) {
    if (redis && typeof redis.duplicate === 'function') {
      this.rateLimitRedis = redis.duplicate();
      this.rateLimitRedis.on('error', () => {
        // Fallback handles temporary Redis unavailability
      });
    }
    else {
      this.rateLimitRedis = redis;
    }
  }

  onModuleDestroy(): void {
    if (this.rateLimitRedis && typeof this.rateLimitRedis.disconnect === 'function') {
      try {
        this.rateLimitRedis.disconnect();
      }
      catch {
        // ignore disconnect error on shutdown
      }
    }
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const req = context.switchToHttp().getRequest<any>();
    const res = context.switchToHttp().getResponse<any>();
    const ip = this.extractClientIp(req);
    const isDirectLoopback = this.isDirectLoopback(req, ip);

    const routeConfig = this.reflector.getAllAndOverride<RateLimitOptions | undefined>(
      RATE_LIMIT_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (routeConfig) {
      const prefix =
        routeConfig.keyPrefix ||
        `${req.method}:${req.route?.path || req.path || 'unknown'}`;
      await this.enforceBucket(
        `rl:route:${prefix}:${ip}`,
        isDirectLoopback ? Math.max(routeConfig.limit, 600) : routeConfig.limit,
        routeConfig.windowSeconds,
        res,
      );
      if (routeConfig.skipGlobal) {
        return true;
      }
    }

    await this.enforceBucket(
      `rl:global:${ip}`,
      isDirectLoopback
        ? RateLimitGuard.LOOPBACK_GLOBAL_LIMIT
        : RateLimitGuard.DEFAULT_GLOBAL_LIMIT,
      RateLimitGuard.DEFAULT_GLOBAL_WINDOW_SEC,
      res,
    );

    return true;
  }

  private isDirectLoopback(req: any, resolvedIp: string): boolean {
    const hasProxyHeader = Boolean(
      req.headers?.['cf-connecting-ip'] ||
        req.headers?.['x-real-ip'] ||
        req.headers?.['x-forwarded-for'],
    );
    if (hasProxyHeader) return false;
    return (
      resolvedIp === '127.0.0.1' ||
      resolvedIp === '::1' ||
      resolvedIp === '::ffff:127.0.0.1'
    );
  }

  private extractClientIp(req: any): string {
    const cfIp = req.headers?.['cf-connecting-ip'];
    if (typeof cfIp === 'string' && cfIp.trim()) {
      return cfIp.trim();
    }
    const realIp = req.headers?.['x-real-ip'];
    if (typeof realIp === 'string' && realIp.trim()) {
      return realIp.trim();
    }
    const forwarded = req.headers?.['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
      return forwarded.split(',')[0].trim();
    }
    return String(req.ip || req.socket?.remoteAddress || 'unknown');
  }

  private async enforceBucket(
    key: string,
    limit: number,
    windowSeconds: number,
    res: any,
  ): Promise<void> {
    const { count, ttlSeconds } = await this.incrementCounter(key, windowSeconds);
    const remaining = Math.max(0, limit - count);

    if (res && typeof res.setHeader === 'function') {
      res.setHeader('X-RateLimit-Limit', String(limit));
      res.setHeader('X-RateLimit-Remaining', String(remaining));
    }

    if (count > limit) {
      if (res && typeof res.setHeader === 'function') {
        res.setHeader('Retry-After', String(Math.max(1, ttlSeconds)));
      }
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: 'Terlalu banyak permintaan. Silakan coba beberapa saat lagi.',
          error: 'Too Many Requests',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async incrementCounter(
    key: string,
    windowSeconds: number,
  ): Promise<{ count: number; ttlSeconds: number }> {
    const client = this.rateLimitRedis;
    if (client && client.status === 'ready') {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const results = await Promise.race([
          client.pipeline().incr(key).ttl(key).exec(),
          new Promise<null>(resolve => {
            timer = setTimeout(() => resolve(null), RateLimitGuard.REDIS_TIMEOUT_MS);
          }),
        ]);
        if (timer) clearTimeout(timer);

        if (results && results.length >= 2) {
          const count = Number(results[0]?.[1] ?? 1);
          const ttl = Number(results[1]?.[1] ?? -1);
          if (count === 1 || ttl < 0) {
            void client.expire(key, windowSeconds).catch(() => {});
            return { count, ttlSeconds: windowSeconds };
          }
          return { count, ttlSeconds: ttl };
        }
      }
      catch {
        if (timer) clearTimeout(timer);
        // Fall through to in-memory limiter if Redis hiccups
      }
    }

    const now = Date.now();
    if (this.fallbackBuckets.size > RateLimitGuard.MAX_MEMORY_BUCKETS) {
      for (const [bucketKey, bucket] of this.fallbackBuckets.entries()) {
        if (bucket.resetAt <= now) {
          this.fallbackBuckets.delete(bucketKey);
        }
      }
      if (this.fallbackBuckets.size > RateLimitGuard.MAX_MEMORY_BUCKETS) {
        this.fallbackBuckets.clear();
      }
    }

    const existing = this.fallbackBuckets.get(key);
    if (!existing || existing.resetAt <= now) {
      this.fallbackBuckets.set(key, {
        count: 1,
        resetAt: now + windowSeconds * 1000,
      });
      return { count: 1, ttlSeconds: windowSeconds };
    }

    existing.count += 1;
    const ttlSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    return { count: existing.count, ttlSeconds };
  }
}
