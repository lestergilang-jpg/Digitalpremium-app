import {
  maskBuyerName,
  parsePurchaseNotifConfig,
} from './recent-purchase.util';

describe('recent-purchase.util', () => {
  describe('maskBuyerName', () => {
    it('formats multi-word names in INITIAL mode safely', () => {
      expect(maskBuyerName('Gilang Pratama', 'INITIAL')).toBe('Gilang P.');
      expect(maskBuyerName('Siti Nurhaliza Putri', 'INITIAL')).toBe('Siti N.');
    });

    it('masks single-word usernames, emails, and empty inputs', () => {
      expect(maskBuyerName('budi_9981', 'INITIAL')).toBe('bud***');
      expect(maskBuyerName('mai.lgk@gmail.com', 'INITIAL')).toBe('mai***');
      expect(maskBuyerName('', 'INITIAL', 'shopee')).toBe('Pembeli Shopee');
      expect(maskBuyerName('', 'INITIAL', 'landing')).toBe('Pelanggan Baru');
    });

    it('supports ASTERISK and ANONYMOUS masking modes', () => {
      expect(maskBuyerName('Gilang Pratama', 'ASTERISK')).toBe('Gi**** Pr****');
      expect(maskBuyerName('Gilang Pratama', 'ANONYMOUS', 'shopee')).toBe('Pembeli Shopee');
      expect(maskBuyerName('Gilang Pratama', 'ANONYMOUS', 'landing')).toBe(
        'Pelanggan Terverifikasi',
      );
    });
  });

  describe('parsePurchaseNotifConfig', () => {
    it('provides safe defaults when settings are absent', () => {
      expect(parsePurchaseNotifConfig({})).toEqual({
        enabled: true,
        includeMarketplace: true,
        maskMode: 'INITIAL',
        intervalSec: 15,
      });
    });

    it('clamps interval and respects toggles', () => {
      expect(
        parsePurchaseNotifConfig({
          PURCHASE_NOTIF_ENABLED: 'false',
          PURCHASE_NOTIF_INCLUDE_MARKETPLACE: 'false',
          PURCHASE_NOTIF_MASK_MODE: 'ASTERISK',
          PURCHASE_NOTIF_INTERVAL_SEC: '3',
        }),
      ).toEqual({
        enabled: false,
        includeMarketplace: false,
        maskMode: 'ASTERISK',
        intervalSec: 8,
      });
    });
  });
});
