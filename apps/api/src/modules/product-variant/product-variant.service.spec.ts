jest.mock(
  'src/constants/database.const',
  () => ({
    PRODUCT_VARIANT_REPOSITORY: 'PRODUCT_VARIANT_REPOSITORY',
    VOUCHER_REPOSITORY: 'VOUCHER_REPOSITORY',
  }),
  { virtual: true },
);
jest.mock('src/database/models/product-variant.model', () => ({ ProductVariant: class {} }), {
  virtual: true,
});
jest.mock('src/database/models/product.model', () => ({ Product: class {} }), { virtual: true });
jest.mock('src/database/models/voucher.model', () => ({ Voucher: class {} }), { virtual: true });
jest.mock('src/database/postgres.provider', () => ({ PostgresProvider: class {} }), {
  virtual: true,
});
jest.mock('../utility/pagination.provider', () => ({ PaginationProvider: class {} }));

import { NotFoundException } from '@nestjs/common';
import { ProductVariantService } from './product-variant.service';

describe('ProductVariantService.remove', () => {
  it('deletes dependent vouchers before destroying the product variant inside a transaction', async () => {
    const callOrder: string[] = [];
    const mockTx = {
      commit: jest.fn(async () => {
        callOrder.push('commit');
      }),
      rollback: jest.fn(async () => {
        callOrder.push('rollback');
      }),
    };

    const mockPostgresProvider = {
      transaction: jest.fn(async () => mockTx),
      setSchema: jest.fn(async () => {
        callOrder.push('setSchema');
      }),
    };

    const mockVariantInstance = {
      destroy: jest.fn(async () => {
        callOrder.push('variant.destroy');
      }),
    };

    const mockProductVariantRepo = {
      findOne: jest.fn(async () => mockVariantInstance),
    };

    const mockVoucherRepo = {
      destroy: jest.fn(async () => {
        callOrder.push('voucher.destroy');
        return 2;
      }),
    };

    const service = new ProductVariantService(
      {} as any,
      mockPostgresProvider as any,
      mockProductVariantRepo as any,
      mockVoucherRepo as any,
    );

    await service.remove('paytronik', '123');

    expect(mockVoucherRepo.destroy).toHaveBeenCalledWith({
      where: { product_variant_id: '123' },
      transaction: mockTx,
    });
    expect(mockVariantInstance.destroy).toHaveBeenCalledWith({
      transaction: mockTx,
    });
    expect(callOrder).toEqual([
      'setSchema',
      'voucher.destroy',
      'variant.destroy',
      'commit',
    ]);
    expect(mockTx.rollback).not.toHaveBeenCalled();
  });

  it('throws NotFoundException and rolls back when variant does not exist', async () => {
    const mockTx = {
      commit: jest.fn(),
      rollback: jest.fn(),
    };

    const service = new ProductVariantService(
      {} as any,
      {
        transaction: jest.fn(async () => mockTx),
        setSchema: jest.fn(),
      } as any,
      {
        findOne: jest.fn(async () => null),
      } as any,
      {
        destroy: jest.fn(),
      } as any,
    );

    await expect(service.remove('paytronik', '999')).rejects.toThrow(
      NotFoundException,
    );
    expect(mockTx.rollback).toHaveBeenCalledTimes(1);
    expect(mockTx.commit).not.toHaveBeenCalled();
  });
});
