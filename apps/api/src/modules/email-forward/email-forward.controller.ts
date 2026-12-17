import * as crypto from 'node:crypto';
import { CacheInterceptor } from '@nestjs/cache-manager';
import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Post, UnauthorizedException, UseInterceptors } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PublicRoute } from 'src/guards/public-route.decorator';
import { RateLimit } from 'src/guards/rate-limit.guard';
import { RecieveEmailDto } from './dto/recieve-email.dto';
import { EmailForwardService } from './email-forward.service';

@Controller('email-forward')
export class EmailForwardController {
  constructor(
    private readonly emailForwardService: EmailForwardService,
    private readonly configService: ConfigService,
  ) {}

  private assertEmailSecret(secretHeader?: string): void {
    const expected = this.configService.get<string>('EMAIL_FORWARD_SECRET');
    if (!expected) return;

    if (!secretHeader) {
      throw new UnauthorizedException('Missing email forward secret');
    }

    const expectedBuf = Buffer.from(expected, 'utf8');
    const actualBuf = Buffer.from(secretHeader, 'utf8');
    if (
      expectedBuf.length !== actualBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, actualBuf)
    ) {
      throw new UnauthorizedException('Invalid email forward secret');
    }
  }

  @PublicRoute()
  @Post()
  @HttpCode(HttpStatus.NO_CONTENT)
  @RateLimit({ limit: 120, windowSeconds: 60 })
  recieveEmail(
    @Headers('x-email-secret') secretHeader: string | undefined,
    @Body() recieveEmailDto: RecieveEmailDto,
  ) {
    this.assertEmailSecret(secretHeader);
    this.emailForwardService.recieveEmail(recieveEmailDto);
  }

  @PublicRoute()
  @UseInterceptors(CacheInterceptor)
  @Get('/subject')
  @RateLimit({ limit: 20, windowSeconds: 60 })
  async getEmailSubject(@Headers('x-email-secret') secretHeader: string | undefined) {
    this.assertEmailSecret(secretHeader);
    return await this.emailForwardService.getEmailSubject();
  }
}
