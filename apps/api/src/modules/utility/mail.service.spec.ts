import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { MailService } from './mail.service';

jest.mock('nodemailer', () => ({
  createTransport: jest.fn(),
}));

describe('MailService', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.clearAllMocks();
  });

  function createService(values: Record<string, unknown>) {
    const configService = {
      get: jest.fn((key: string) => values[key]),
    } as unknown as ConfigService;
    return new MailService(configService);
  }

  it('sends via ZeptoMail HTTPS API when ZEPTOMAIL_API_KEY is configured without prefix', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 201,
      text: jest.fn().mockResolvedValue('{"message":"OK"}'),
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const service = createService({
      'mail.from': '"Digital Premium" <noreply@digitalpremium.id>',
      'mail.zeptoApiKey': 'secret-token-123',
      'mail.zeptoApiUrl': 'https://cpaas.zoho.com/v1.1/email',
    });

    const ok = await service.sendMail({
      to: 'buyer@example.com',
      toName: 'Buyer Satu',
      fromName: 'Paytronik',
      subject: 'Kode Voucher',
      html: '<b>VC-123</b>',
      text: 'VC-123',
    });

    expect(ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://cpaas.zoho.com/v1.1/email');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Zoho-enczapikey secret-token-123');
    const body = JSON.parse(init.body);
    expect(body).toEqual({
      from: { address: 'noreply@digitalpremium.id', name: 'Paytronik' },
      to: [{ email_address: { address: 'buyer@example.com', name: 'Buyer Satu' } }],
      subject: 'Kode Voucher',
      htmlbody: '<b>VC-123</b>',
      textbody: 'VC-123',
    });
    expect(nodemailer.createTransport).not.toHaveBeenCalled();
  });

  it('keeps existing Zoho-enczapikey prefix when already present and returns false on HTTP error', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: false,
      status: 401,
      text: jest.fn().mockResolvedValue('Unauthorized'),
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const service = createService({
      'mail.from': 'noreply@digitalpremium.id',
      'mail.zeptoApiKey': 'Zoho-enczapikey prefixed-token',
    });

    const ok = await service.sendMail({
      to: 'buyer@example.com',
      subject: 'Test',
      html: '<p>Test</p>',
    });

    expect(ok).toBe(false);
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(
      'Zoho-enczapikey prefixed-token',
    );
  });

  it('returns false without calling fetch if MAIL_FROM is missing for ZeptoMail API', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;

    const service = createService({
      'mail.zeptoApiKey': 'secret-token-123',
    });

    const ok = await service.sendMail({
      to: 'buyer@example.com',
      subject: 'Test',
      html: '<p>Test</p>',
    });

    expect(ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('falls back to pooled SMTP when ZEPTOMAIL_API_KEY is not set', async () => {
    const sendMailMock = jest.fn().mockResolvedValue({ messageId: 'smtp-1' });
    (nodemailer.createTransport as jest.Mock).mockReturnValue({
      sendMail: sendMailMock,
    });

    const service = createService({
      'mail.host': 'sandbox.smtp.mailtrap.io',
      'mail.port': 2525,
      'mail.user': 'user1',
      'mail.pass': 'pass1',
      'mail.from': 'noreply@digitalpremium.id',
    });

    const ok = await service.sendMail({
      to: 'buyer@example.com',
      subject: 'SMTP Test',
      html: '<p>Hi</p>',
      fromName: 'Store',
    });

    expect(ok).toBe(true);
    expect(nodemailer.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'sandbox.smtp.mailtrap.io',
        port: 2525,
        secure: false,
        pool: true,
      }),
    );
    expect(sendMailMock).toHaveBeenCalledWith({
      from: '"Store" <noreply@digitalpremium.id>',
      to: 'buyer@example.com',
      subject: 'SMTP Test',
      html: '<p>Hi</p>',
    });
  });
});
