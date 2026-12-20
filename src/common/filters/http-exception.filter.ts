import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { DataSource } from 'typeorm';
import type { AuthenticatedRequest } from '../auth/request-user.types';
import {
  CzExpectedErrorCodes,
  getCzErrorByCode,
  CzAuthErrorCodes,
  CzCommonErrorCodes,
  type CzApiErrorResponse,
} from '../errors/error.constants';

/** Logged errors are written in one INSERT this often, never on the request path. */
const ERROR_FLUSH_MS = 5_000;
/** A burst beyond this is dropped rather than held in memory. */
const ERROR_BUFFER_MAX = 2_000;
const ERROR_RETENTION_DAYS = 90;
const PRUNE_EVERY_MS = 6 * 60 * 60_000;

type AppErrorInsert = [string | null, string, number, string, string, string, string | null];

/** Admin screens and partner callbacks are not the user's app. */
const UNTRACKED_PATH =
  /^\/api\/(admin|health|offers\/postback|offerwall\/postback|redeem\/webhooks|rewardtym\/webhook)(\/|$)/;

@Catch()
@Injectable()
export class HttpExceptionFilter implements ExceptionFilter, OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(HttpExceptionFilter.name);
  private buffer: AppErrorInsert[] = [];
  private flushTimer?: NodeJS.Timeout;
  private pruneTimer?: NodeJS.Timeout;

  constructor(private readonly dataSource: DataSource) {}

  onModuleInit(): void {
    this.flushTimer = setInterval(() => void this.flush(), ERROR_FLUSH_MS);
    this.flushTimer.unref();
    this.pruneTimer = setInterval(() => void this.prune(), PRUNE_EVERY_MS);
    this.pruneTimer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.flushTimer);
    clearInterval(this.pruneTimer);
    await this.flush();
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();
    const { statusCode, body } = this.normalize(exception);

    if (statusCode >= 500) {
      this.logger.error(
        `${req.method} ${req.url} -> ${statusCode} ${body.cz_error_code}`,
        exception instanceof Error ? exception.stack : undefined,
      );
      res.setHeader('x-error-detail', encodeURIComponent(this.errorDetail(exception)));
    }

    this.track(req, statusCode, body);
    res.status(statusCode).json(body);
  }

  /** Error name, message and top stack frames, for the Worker to log; container stdout never reaches Workers Logs. */
  private errorDetail(exception: unknown): string {
    if (!(exception instanceof Error)) return String(exception).slice(0, 1200);
    const frames = (exception.stack ?? '').split('\n').slice(1, 7).map((line) => line.trim().replace(/^at /, ''));
    return `${exception.name}: ${exception.message} | ${frames.join(' < ')}`.slice(0, 1200);
  }

  /** Queues an unexpected error a user's app received; flush() writes it. */
  private track(req: Request, statusCode: number, body: CzApiErrorResponse): void {
    const user = (req as AuthenticatedRequest).user;
    const path = req.originalUrl.split('?')[0];
    if (user?.role === 'admin' || !path.startsWith('/api/') || UNTRACKED_PATH.test(path)) return;
    if (CzExpectedErrorCodes.has(body.cz_error_code) || this.buffer.length >= ERROR_BUFFER_MAX) return;
    this.buffer.push([
      user?.cz_user_id ?? null,
      body.cz_error_code,
      statusCode,
      req.method.slice(0, 8),
      path.slice(0, 300),
      body.cz_error_description.slice(0, 1000),
      req.header('x-device-type')?.slice(0, 10) ?? null,
    ]);
  }

  /** One multi-row INSERT per batch: unnest takes a column array each. */
  private async flush(): Promise<void> {
    if (!this.buffer.length) return;
    const rows = this.buffer;
    this.buffer = [];
    const column = (i: number) => rows.map((r) => r[i]);
    try {
      await this.dataSource.query(
        `INSERT INTO app_errors (cz_user_id, cz_error_code, status_code, method, path, description, platform)
         SELECT * FROM unnest($1::uuid[], $2::varchar[], $3::int[], $4::varchar[], $5::varchar[], $6::text[], $7::varchar[])`,
        [0, 1, 2, 3, 4, 5, 6].map(column),
      );
    } catch (err) {
      this.logger.warn(`app_errors flush failed (${rows.length} rows): ${String(err)}`);
    }
  }

  private async prune(): Promise<void> {
    try {
      await this.dataSource.query(
        `DELETE FROM app_errors WHERE created_at < now() - make_interval(days => $1)`,
        [ERROR_RETENTION_DAYS],
      );
    } catch (err) {
      this.logger.warn(`app_errors prune failed: ${String(err)}`);
    }
  }

  private normalize(exception: unknown): {
    statusCode: number;
    body: CzApiErrorResponse;
  } {
    const timestamp = new Date().toISOString();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const excResponse = exception.getResponse();
      const res =
        typeof excResponse === 'object' && excResponse !== null
          ? (excResponse as Record<string, unknown>)
          : {};

      const czCode =
        typeof res.cz_error_code === 'string' ? res.cz_error_code : null;
      if (czCode) {
        const { message, description, icon } = getCzErrorByCode(czCode);
        const override =
          typeof res.cz_error_description === 'string' &&
          res.cz_error_description.trim()
            ? res.cz_error_description
            : description;
        return {
          statusCode: status,
          body: {
            success: false,
            cz_error_code: czCode,
            cz_error_message: message,
            cz_error_description: override,
            cz_error_icon: icon,
            statusCode: status,
            timestamp,
            ...(typeof res.retry_after_seconds === 'number'
              ? { retry_after_seconds: res.retry_after_seconds }
              : {}),
          },
        };
      }

      // Nest-generated (ValidationPipe, throttler, 404 handler).
      const raw =
        'message' in res
          ? (res.message as string | string[] | undefined)
          : exception.message;
      const detail = Array.isArray(raw) ? raw.join(', ') : String(raw ?? '');
      const code = this.codeForStatus(status);
      const { message, description, icon } = getCzErrorByCode(code);
      return {
        statusCode: status,
        body: {
          success: false,
          cz_error_code: code,
          cz_error_message: message,
          cz_error_description: detail || description,
          cz_error_icon: icon,
          statusCode: status,
          timestamp,
        },
      };
    }

    const { message, description, icon } = getCzErrorByCode(
      CzCommonErrorCodes.INTERNAL_SERVER_ERROR,
    );
    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      body: {
        success: false,
        cz_error_code: CzCommonErrorCodes.INTERNAL_SERVER_ERROR,
        cz_error_message: message,
        cz_error_description: description,
        cz_error_icon: icon,
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        timestamp,
      },
    };
  }

  private codeForStatus(status: number): string {
    switch (status) {
      case HttpStatus.BAD_REQUEST:
        return CzCommonErrorCodes.VALIDATION_FAILED;
      case HttpStatus.UNAUTHORIZED:
        return CzAuthErrorCodes.TOKEN_INVALID;
      case HttpStatus.FORBIDDEN:
        return CzAuthErrorCodes.FORBIDDEN;
      case HttpStatus.NOT_FOUND:
        return CzCommonErrorCodes.RESOURCE_NOT_FOUND;
      case HttpStatus.TOO_MANY_REQUESTS:
        return CzCommonErrorCodes.TOO_MANY_REQUESTS;
      case HttpStatus.SERVICE_UNAVAILABLE:
        return CzCommonErrorCodes.SERVICE_UNAVAILABLE;
      default:
        return CzCommonErrorCodes.INTERNAL_SERVER_ERROR;
    }
  }
}
