import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { AppLoggerService } from 'src/modules/logger/logger.service';

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private poolTimeoutTimestamps: number[] = [];

  constructor(
    private readonly httpAdapterHost: HttpAdapterHost,
    private readonly logger: AppLoggerService,
  ) {}

  catch(exception: any, host: ArgumentsHost) {
    const { httpAdapter } = this.httpAdapterHost;
    const ctx = host.switchToHttp();

    let statusCode: HttpStatus;
    let errorMessage: string;
    let additionalInfo: any;

    if (exception instanceof HttpException) {
      statusCode = exception.getStatus();
      const exceptionResponse = exception.getResponse();
      const { message, ...info } = exceptionResponse as any;
      errorMessage = message;
      additionalInfo = info;
    }
    else {
      const rawMessage = (exception as Error)?.message || 'Internal Server Error';
      const isPoolTimeout =
        exception?.name === 'SequelizeConnectionAcquireTimeoutError' ||
        rawMessage.includes('SequelizeConnectionAcquireTimeoutError');

      statusCode = isPoolTimeout
        ? HttpStatus.SERVICE_UNAVAILABLE
        : HttpStatus.INTERNAL_SERVER_ERROR;

      errorMessage =
        process.env.NODE_ENV === 'production'
          ? isPoolTimeout
            ? 'Server sedang sibuk, silakan coba beberapa saat lagi.'
            : 'Internal Server Error'
          : rawMessage;

      // Detailed logging for Sequelize Validation Errors
      const details = (exception as any).errors
        ? JSON.stringify((exception as any).errors.map((e: any) => ({ field: e.path, message: e.message })))
        : '';

      this.logger.error(
        `${rawMessage} ${details}`,
        (exception as Error).stack,
        'AppException',
      );

      // Circuit-breaker exit only on sustained pool exhaustion (>= 5 timeouts in 15s)
      if (isPoolTimeout) {
        const now = Date.now();
        this.poolTimeoutTimestamps = this.poolTimeoutTimestamps
          .filter(ts => now - ts < 15_000);
        this.poolTimeoutTimestamps.push(now);
        if (this.poolTimeoutTimestamps.length >= 5) {
          this.logger.error(
            'CRITICAL: Sustained database connection timeout detected! Exiting process for PM2 restart...',
            '',
            'AppException',
          );
          setTimeout(() => process.exit(1), 1000);
        }
      }
    }
    const response: Response = ctx.getResponse();
    httpAdapter.reply(
      response,
      { message: errorMessage, ...additionalInfo },
      statusCode,
    );
  }
}
