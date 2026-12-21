import type { Request } from 'express';
import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { QueryTypes } from 'sequelize';
import { TENANT_REPOSITORY } from 'src/constants/database.const';
import { Tenant } from 'src/database/models/tenant.model';
import { PostgresProvider } from 'src/database/postgres.provider';
import { TokenProvider } from '../utility/token.provider';

export interface CustomerTokenPayload {
  sub: string;
  email: string;
  full_name: string;
  tenant_id: string;
  token_type: 'CUSTOMER';
}

export interface CustomerRequest extends Request {
  customerUser?: CustomerTokenPayload;
  customerTenantId?: string;
}

@Injectable()
export class CustomerTenantResolver {
  private domainCache = new Map<string, { tenantId: string | null; expiresAt: number }>();
  private tenantCache = new Map<string, { exists: boolean; expiresAt: number }>();
  private static readonly CACHE_TTL_MS = 60_000;

  constructor(
    private readonly postgresProvider: PostgresProvider,
    @Inject(TENANT_REPOSITORY) private readonly tenantRepository: typeof Tenant,
  ) {}

  async verifyTenantExists(tenantId: string): Promise<boolean> {
    if (!tenantId || !/^[\w-]+$/.test(tenantId)) return false;
    const now = Date.now();
    const cached = this.tenantCache.get(tenantId);
    if (cached && cached.expiresAt > now) return cached.exists;

    const rows = (await this.postgresProvider.rawQuery(
      `SELECT schema_name FROM information_schema.schemata WHERE schema_name = :tenantId LIMIT 1`,
      { replacements: { tenantId }, type: QueryTypes.SELECT },
    )) as unknown as any[];
    const exists = Array.isArray(rows) && rows.length > 0;
    this.tenantCache.set(tenantId, { exists, expiresAt: now + CustomerTenantResolver.CACHE_TTL_MS });
    return exists;
  }

  private async resolveHostToTenantId(rawHost: string): Promise<string | null> {
    const cleanHost = String(rawHost || '').split(':')[0].trim().toLowerCase();
    if (!cleanHost) return null;

    const now = Date.now();
    const cached = this.domainCache.get(cleanHost);
    if (cached && cached.expiresAt > now) {
      return cached.tenantId;
    }

    const hostWithoutWww = cleanHost.startsWith('www.') ? cleanHost.slice(4) : cleanHost;
    const candidateHosts = Array.from(new Set([cleanHost, hostWithoutWww].filter(Boolean)));

    const tx = await this.postgresProvider.transaction();
    let matchedTenantId: string | null = null;
    try {
      await this.postgresProvider.setSchema('master', tx);
      const tenant = await this.tenantRepository.findOne({
        where: { custom_domain: candidateHosts as any },
        transaction: tx,
      });
      await tx.commit();
      if (tenant?.id) matchedTenantId = String(tenant.id).toLowerCase();
    } catch {
      await tx.rollback();
    }

    this.domainCache.set(cleanHost, {
      tenantId: matchedTenantId,
      expiresAt: now + CustomerTenantResolver.CACHE_TTL_MS,
    });
    if (matchedTenantId && (await this.verifyTenantExists(matchedTenantId))) {
      return matchedTenantId;
    }

    const parts = hostWithoutWww.split('.');
    if (parts.length >= 2 && parts[0] !== 'localhost' && parts[0] !== 'api') {
      const sub = parts[0];
      if (await this.verifyTenantExists(sub)) return sub;
    }

    return null;
  }

  async resolveTenantId(headers: Record<string, any>): Promise<string> {
    const xTenantId = headers?.['x-tenant-id'];
    if (xTenantId && typeof xTenantId === 'string') {
      const clean = xTenantId.trim().toLowerCase();
      if (clean && clean !== 'www' && (await this.verifyTenantExists(clean))) return clean;
    }

    // Check origin/referer first so cross-origin browser requests to api.domain.com resolve the storefront domain accurately
    const originHeader = String(headers?.origin || headers?.referer || '').trim();
    if (originHeader) {
      try {
        const originHost = new URL(originHeader).hostname;
        const fromOrigin = await this.resolveHostToTenantId(originHost);
        if (fromOrigin) return fromOrigin;
      } catch {
        // ignore invalid origin URL
      }
    }

    const host = String(headers?.['x-forwarded-host'] || headers?.host || '').trim();
    if (host) {
      const fromHost = await this.resolveHostToTenantId(host);
      if (fromHost) return fromHost;
    }

    throw new BadRequestException('Tenant tidak ditemukan');
  }
}

export function getCustomerJwtSecret(configService: ConfigService): string {
  const dedicated = process.env.CUSTOMER_JWT_SECRET?.trim();
  if (dedicated) return dedicated;
  const fallback = configService.get<string>('token.secret') || process.env.SECRET || 'customer_fallback_secret';
  return `${fallback}:customer`;
}

async function extractValidCustomerUser(
  req: CustomerRequest,
  tenantId: string,
  configService: ConfigService,
  tokenProvider: TokenProvider,
): Promise<CustomerTokenPayload | null> {
  const authHeader = String(req.headers.authorization || '');
  const [scheme, token] = authHeader.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) {
    return null;
  }

  try {
    const payload = await tokenProvider.verifyJwt<CustomerTokenPayload>(
      getCustomerJwtSecret(configService),
      token,
    );
    if (payload.token_type !== 'CUSTOMER' || payload.tenant_id !== tenantId || !payload.sub) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

@Injectable()
export class CustomerAuthGuard implements CanActivate {
  constructor(
    private readonly tenantResolver: CustomerTenantResolver,
    private readonly configService: ConfigService,
    private readonly tokenProvider: TokenProvider,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<CustomerRequest>();
    const tenantId = await this.tenantResolver.resolveTenantId(req.headers as Record<string, any>);
    req.customerTenantId = tenantId;

    const user = await extractValidCustomerUser(req, tenantId, this.configService, this.tokenProvider);
    if (!user) {
      throw new UnauthorizedException('Silakan login dengan akun Google terlebih dahulu');
    }

    req.customerUser = user;
    return true;
  }
}

@Injectable()
export class OptionalCustomerAuthGuard implements CanActivate {
  constructor(
    private readonly tenantResolver: CustomerTenantResolver,
    private readonly configService: ConfigService,
    private readonly tokenProvider: TokenProvider,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<CustomerRequest>();
    const tenantId = await this.tenantResolver.resolveTenantId(req.headers as Record<string, any>);
    req.customerTenantId = tenantId;
    req.customerUser =
      (await extractValidCustomerUser(req, tenantId, this.configService, this.tokenProvider)) || undefined;
    return true;
  }
}
