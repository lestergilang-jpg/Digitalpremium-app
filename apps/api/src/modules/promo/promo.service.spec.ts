jest.mock(
  'src/constants/database.const',
  () => ({
    PROMO_CODE_REPOSITORY: 'PROMO_CODE_REPOSITORY',
    VOUCHER_REPOSITORY: 'VOUCHER_REPOSITORY',
  }),
  { virtual: true },
);
jest.mock('src/database/models/promo-code.model', () => ({ PromoCode: class {} }), {
  virtual: true,
});
jest.mock('src/database/models/voucher.model', () => ({ Voucher: class {} }), {
  virtual: true,
});
jest.mock('src/database/postgres.provider', () => ({ PostgresProvider: class {} }), {
  virtual: true,
});
jest.mock('../utility/pagination.provider', () => ({ PaginationProvider: class {} }));

import { PromoService } from './promo.service';

describe('PromoService', () => {
  function createService(promoRow: Record<string, any>) {
    const transaction = {
      commit: jest.fn().mockResolvedValue(undefined),
      rollback: jest.fn().mockResolvedValue(undefined),
    };
    const postgresProvider = {
      transaction: jest.fn().mockResolvedValue(transaction),
      setSchema: jest.fn().mockResolvedValue(undefined),
    } as any;
    const paginationProvider = {} as any;
    const promoCodeRepository = {
      findOne: jest.fn().mockResolvedValue(promoRow),
    } as any;
    const voucherRepository = {} as any;

    return {
      service: new PromoService(
        postgresProvider,
        paginationProvider,
        promoCodeRepository,
        voucherRepository,
      ),
      transaction,
    };
  }

  it('rounds percentage promo discount to an integer Rupiah amount', async () => {
    const { service, transaction } = createService({
      id: 'promo-1',
      code: 'HEMAT',
      type: 'PERCENTAGE',
      value: 90.2,
      min_purchase: 0,
      max_usage: 0,
      current_usage: 0,
      is_active: true,
      is_balance_mode: false,
      start_date: null,
      end_date: null,
      product_variant_id: null,
    });

    const result = await service.validate('paytronik', 'HEMAT', 4998);

    expect(Number.isInteger(result.discount_amount)).toBe(true);
    expect(result.discount_amount).toBe(4508);
    expect(transaction.commit).toHaveBeenCalledTimes(1);
  });

  it('rounds balance-mode promo discount and remaining balance to integers', async () => {
    const { service } = createService({
      id: 'promo-2',
      code: 'RF-TEST',
      type: 'FIXED',
      value: 4559.15,
      initial_balance: 4559.15,
      remaining_balance: 4559.15,
      min_purchase: 0,
      max_usage: 0,
      current_usage: 0,
      is_active: true,
      is_balance_mode: true,
      start_date: null,
      end_date: null,
      product_variant_id: null,
    });

    const result = await service.validate('paytronik', 'RF-TEST', 5049);

    expect(Number.isInteger(result.discount_amount)).toBe(true);
    expect(result.discount_amount).toBe(4559);
    expect(result.remaining_after_purchase).toBe(0);
  });
});
