import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'node:crypto';
import * as https from 'https';

export async function requestDokuCheckoutUrl(
  configService: ConfigService,
  payload: Record<string, any>,
  paymentDueMinutes = 60,
): Promise<{ payment_url: string }> {
  const clientId = configService.get<string>('doku.clientId');
  const secretKey = configService.get<string>('doku.secretKey') || '';
  const isProd = configService.get<boolean>('doku.isProduction');

  if (!clientId || !secretKey) {
    throw new ServiceUnavailableException(
      'Konfigurasi pembayaran DOKU belum lengkap (DOKU_CLIENT_ID / DOKU_SECRET_KEY belum diisi di .env)',
    );
  }

  const baseUrl = isProd ? 'api.doku.com' : 'api-sandbox.doku.com';
  const targetPath = '/checkout/v1/payment';
  const requestId = `REQ-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  const timestamp = `${new Date().toISOString().split('.')[0]}Z`;

  const fullPayload = {
    ...payload,
    payment: {
      payment_due_date: paymentDueMinutes,
      payment_method_types: ['QRIS'],
    },
  };

  const body = JSON.stringify(fullPayload);
  const digest = crypto.createHash('sha256').update(body).digest('base64');
  const signatureComponent =
    `Client-Id:${clientId}\n` +
    `Request-Id:${requestId}\n` +
    `Request-Timestamp:${timestamp}\n` +
    `Request-Target:${targetPath}\n` +
    `Digest:${digest}`;

  const signature = crypto
    .createHmac('sha256', secretKey)
    .update(signatureComponent)
    .digest('base64');

  const options = {
    hostname: baseUrl,
    path: targetPath,
    method: 'POST',
    headers: {
      'Client-Id': clientId,
      'Request-Id': requestId,
      'Request-Timestamp': timestamp,
      Signature: `HMACSHA256=${signature}`,
      'Content-Type': 'application/json',
    },
  };

  return new Promise((resolve, reject) => {
    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (parsed.response?.payment?.url) {
            resolve({ payment_url: parsed.response.payment.url });
          } else {
            reject(new Error(`DOKU Checkout error: ${JSON.stringify(parsed)}`));
          }
        } catch {
          reject(new Error('Failed to parse DOKU Checkout response'));
        }
      });
    });

    req.on('error', reject);
    req.write(body);
    req.end();
  });
}
