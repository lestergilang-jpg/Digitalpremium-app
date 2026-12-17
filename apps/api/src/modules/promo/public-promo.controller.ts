import { BadRequestException, Body, Controller, Headers, Post } from '@nestjs/common';
import { PostgresProvider } from 'src/database/postgres.provider';
import { PublicRoute } from 'src/guards/public-route.decorator';
import { RateLimit } from 'src/guards/rate-limit.guard';
import { ValidatePromoCodeDto } from './dto/validate-promo-code.dto';
import { PromoService } from './promo.service';

@Controller('public/promo')
@PublicRoute()
export class PublicPromoController {
  private readonly tenantExistsCache = new Map<string, { exists: boolean; expiresAt: number }>();
  private static readonly CACHE_TTL_MS = 60_000;

  constructor(
    private readonly promoService: PromoService,
    private readonly postgresProvider: PostgresProvider,
  ) {}

  private async ensureTenant(rawTenantId?: string): Promise<string> {
    const tenantId = (rawTenantId || '').trim().toLowerCase();
    if (!tenantId || !/^[\w-]+$/.test(tenantId)) {
      throw new BadRequestException('Tenant ID tidak valid');
    }

    const now = Date.now();
    const cached = this.tenantExistsCache.get(tenantId);
    if (cached && cached.expiresAt > now) {
      if (!cached.exists) throw new BadRequestException('Tenant ID tidak ditemukan');
      return tenantId;
    }

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema('master', tx);
      const [rows] = await this.postgresProvider.rawQuery(
        `SELECT id FROM tenant WHERE id = :tenantId LIMIT 1`,
        { replacements: { tenantId }, transaction: tx },
      );
      await tx.commit();
      const exists = Boolean(rows && (rows as any[]).length > 0);
      if (this.tenantExistsCache.size > 2000) this.tenantExistsCache.clear();
      this.tenantExistsCache.set(tenantId, {
        exists,
        expiresAt: now + PublicPromoController.CACHE_TTL_MS,
      });
      if (!exists) {
        throw new BadRequestException('Tenant ID tidak ditemukan');
      }
      return tenantId;
    }
    catch (err) {
      try {
        await tx.rollback();
      }
      catch {
        // ignore rollback error
      }
      if (err instanceof BadRequestException) throw err;
      throw new BadRequestException('Gagal memvalidasi tenant');
    }
  }

  @Post('validate')
  @RateLimit({ limit: 20, windowSeconds: 60 })
  async validate(
    @Headers('x-tenant-id') rawTenantId: string,
    @Body() dto: ValidatePromoCodeDto,
  ) {
    const tenantId = await this.ensureTenant(rawTenantId);
    return await this.promoService.validate(tenantId, dto.code, dto.total_purchase, dto.product_variant_id);
  }
}
