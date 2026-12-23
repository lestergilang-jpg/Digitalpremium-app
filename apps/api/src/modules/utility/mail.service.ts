import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';

export interface SendMailOptions {
  to: string;
  subject: string;
  html: string;
  text?: string;
  fromName?: string;
  toName?: string;
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private smtpTransporter: Transporter | null = null;
  private smtpCacheKey: string | null = null;

  constructor(private readonly configService: ConfigService) {}

  private extractEmailAddress(rawFrom?: string): string {
    const trimmed = (rawFrom || '').trim();
    const angleMatch = trimmed.match(/<([^>]+)>/);
    return (angleMatch?.[1] || trimmed).trim();
  }

  private getSmtpTransporter(): Transporter | null {
    const host = this.configService.get<string>('mail.host');
    const port = this.configService.get<number>('mail.port') || 2525;
    const user = this.configService.get<string>('mail.user');
    const pass = this.configService.get<string>('mail.pass');

    if (!host || !user || !pass) {
      return null;
    }

    const cacheKey = `${host}:${port}:${user}:${pass}`;
    if (!this.smtpTransporter || this.smtpCacheKey !== cacheKey) {
      this.smtpTransporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        pool: true,
        maxConnections: 3,
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 15_000,
        auth: { user, pass },
      });
      this.smtpCacheKey = cacheKey;
    }

    return this.smtpTransporter;
  }

  private async sendViaZeptoApi({
    apiKey,
    apiUrl,
    fromAddress,
    fromName,
    to,
    toName,
    subject,
    html,
    text,
  }: {
    apiKey: string;
    apiUrl: string;
    fromAddress: string;
    fromName: string;
    to: string;
    toName?: string;
    subject: string;
    html: string;
    text?: string;
  }): Promise<boolean> {
    const rawKey = apiKey.trim();
    const authHeader = rawKey.startsWith('Zoho-enczapikey ')
      ? rawKey
      : `Zoho-enczapikey ${rawKey}`;

    const recipientAddresses = to
      .split(',')
      .map((addr) => addr.trim())
      .filter(Boolean);

    if (recipientAddresses.length === 0) {
      this.logger.warn(`ZeptoMail API skipped: empty recipient for "${subject}"`);
      return false;
    }

    const recipients = recipientAddresses.map((address, idx) => ({
      email_address: {
        address,
        ...(idx === 0 && toName ? { name: toName } : {}),
      },
    }));

    const payload: Record<string, unknown> = {
      from: {
        address: fromAddress,
        name: fromName,
      },
      to: recipients,
      subject,
      htmlbody: html,
    };

    if (text) {
      payload.textbody = text;
    }

    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: authHeader,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      throw new Error(`ZeptoMail API HTTP ${response.status}: ${errorText}`);
    }

    this.logger.log(`Email sent via ZeptoMail API to ${to}: ${subject}`);
    return true;
  }

  async sendMail({
    to,
    subject,
    html,
    text,
    fromName = 'Digital Premium',
    toName,
  }: SendMailOptions): Promise<boolean> {
    const fromRaw = this.configService.get<string>('mail.from');
    const fromAddress = this.extractEmailAddress(fromRaw);
    const zeptoApiKey = this.configService.get<string>('mail.zeptoApiKey');
    const zeptoApiUrl =
      this.configService.get<string>('mail.zeptoApiUrl') ||
      'https://cpaas.zoho.com/v1.1/email';

    if (zeptoApiKey && zeptoApiKey.trim().length > 0) {
      if (!fromAddress) {
        this.logger.error('Mail configuration missing: MAIL_FROM is required for ZeptoMail API');
        return false;
      }

      try {
        return await this.sendViaZeptoApi({
          apiKey: zeptoApiKey,
          apiUrl: zeptoApiUrl,
          fromAddress,
          fromName,
          to,
          toName,
          subject,
          html,
          text,
        });
      } catch (error: any) {
        this.logger.error(`Failed to send email via ZeptoMail API to ${to}: ${error.message}`);
        return false;
      }
    }

    const transporter = this.getSmtpTransporter();
    if (!transporter) {
      this.logger.error('Mail configuration missing (set ZEPTOMAIL_API_KEY or MAIL_HOST/MAIL_USER/MAIL_PASS)');
      return false;
    }

    try {
      await transporter.sendMail({
        from: `"${fromName}" <${fromAddress || fromRaw}>`,
        to,
        subject,
        html,
        ...(text ? { text } : {}),
      });
      this.logger.log(`Email sent via SMTP to ${to}: ${subject}`);
      return true;
    } catch (error: any) {
      this.logger.error(`Failed to send email via SMTP to ${to}: ${error.message}`);
      return false;
    }
  }
}
