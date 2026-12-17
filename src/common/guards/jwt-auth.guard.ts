import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DataSource } from 'typeorm';
import type { Request } from 'express';
import * as jwt from 'jsonwebtoken';
import { Env } from '../config/env';
import { CzAuthErrorCodes } from '../errors/error.constants';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import type {
  AuthenticatedRequest,
  CoinzuUserClaims,
  RequestUser,
  RewardtymAdminClaims,
} from '../auth/request-user.types';

/**
 * Users who may not act: anyone whose status is not `active` (blocked by
 * RewardTym's fraud checks, banned, deleted). Held in memory so the per-request
 * check is a Set lookup, never a database read; the guard reloads it every
 * minute and the RewardTym webhook updates it the moment a block lands.
 */
export const blockedUsers = new Set<string>();

const BLOCKED_REFRESH_MS = 60_000;

/** users.last_active_at moves at most this often per user. */
const ACTIVE_WRITE_MS = 5 * 60_000;
/** Pending last-active stamps are written in one UPDATE this often, never on the request path. */
const ACTIVE_FLUSH_MS = 30_000;

/**
 * Verifies the bearer token and refuses blocked users. Identity comes from the
 * claims, so a request never costs a database read.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate, OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(JwtAuthGuard.name);
  private refreshTimer?: NodeJS.Timeout;
  private activeTimer?: NodeJS.Timeout;
  private readonly activeWrittenAt = new Map<string, number>();
  private pendingActive = new Set<string>();

  constructor(
    private readonly reflector: Reflector,
    private readonly dataSource: DataSource,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.loadBlockedUsers();
    this.refreshTimer = setInterval(() => void this.loadBlockedUsers(), BLOCKED_REFRESH_MS);
    this.refreshTimer.unref();
    this.activeTimer = setInterval(() => void this.flushActive(), ACTIVE_FLUSH_MS);
    this.activeTimer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.refreshTimer);
    clearInterval(this.activeTimer);
    await this.flushActive();
  }

  private async loadBlockedUsers(): Promise<void> {
    try {
      const rows: { cz_user_id: string }[] = await this.dataSource.query(
        `SELECT cz_user_id FROM users WHERE status <> 'active'`,
      );
      blockedUsers.clear();
      for (const row of rows) blockedUsers.add(row.cz_user_id);
    } catch (err) {
      // Keep the last known list; a failed reload must not unblock anyone.
      this.logger.warn(`Blocked-user reload failed: ${String(err)}`);
    }
  }

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = this.extractToken(req);
    if (!token) {
      throw new UnauthorizedException({
        cz_error_code: CzAuthErrorCodes.TOKEN_MISSING,
      });
    }

    const claims = this.verify(token);
    req.user = this.toRequestUser(claims);
    if (req.user.role === 'user' && blockedUsers.has(req.user.cz_user_id)) {
      throw new ForbiddenException({
        cz_error_code: CzAuthErrorCodes.ACCOUNT_BLOCKED,
      });
    }
    if (req.user.role === 'user') this.touchActive(req.user.cz_user_id);
    return true;
  }

  /** A Map lookup per request; the DB write happens later, batched. */
  private touchActive(cz_user_id: string): void {
    const now = Date.now();
    if (now - (this.activeWrittenAt.get(cz_user_id) ?? 0) < ACTIVE_WRITE_MS) return;
    this.activeWrittenAt.set(cz_user_id, now);
    this.pendingActive.add(cz_user_id);
  }

  private async flushActive(): Promise<void> {
    const cutoff = Date.now() - ACTIVE_WRITE_MS;
    for (const [id, at] of this.activeWrittenAt) if (at < cutoff) this.activeWrittenAt.delete(id);
    if (!this.pendingActive.size) return;
    const ids = [...this.pendingActive];
    this.pendingActive = new Set();
    try {
      await this.dataSource.query(
        `UPDATE users SET last_active_at = now() WHERE cz_user_id = ANY($1::uuid[])`,
        [ids],
      );
    } catch (err) {
      this.logger.warn(`last_active_at flush failed: ${String(err)}`);
    }
  }

  private verify(token: string): Record<string, unknown> {
    try {
      return jwt.verify(token, Env.jwt.JWT_AUTH_TOKEN) as Record<
        string,
        unknown
      >;
    } catch (error) {
      throw new UnauthorizedException({
        cz_error_code:
          error instanceof jwt.TokenExpiredError
            ? CzAuthErrorCodes.TOKEN_EXPIRED
            : CzAuthErrorCodes.TOKEN_INVALID,
      });
    }
  }

  /** Rewardtym admin tokens and Coinzu user tokens end up in the same shape. */
  private toRequestUser(claims: Record<string, unknown>): RequestUser {
    if (claims.type === 'admin') {
      const admin = claims as unknown as RewardtymAdminClaims;
      if (admin.is_active === false) {
        throw new UnauthorizedException({
          cz_error_code: CzAuthErrorCodes.TOKEN_INVALID,
        });
      }
      return {
        cz_user_id: admin.sub,
        email: admin.email,
        role: 'admin',
        admin_role: admin.role,
        product_access: admin.product_access,
      };
    }

    const user = claims as unknown as CoinzuUserClaims;
    if (!user.cz_user_id) {
      throw new UnauthorizedException({
        cz_error_code: CzAuthErrorCodes.TOKEN_INVALID,
      });
    }
    return { cz_user_id: user.cz_user_id, email: user.email, role: 'user' };
  }

  private extractToken(req: Request): string | null {
    const header = req.headers.authorization;
    if (!header) return null;
    const [scheme, value] = header.split(' ');
    return scheme?.toLowerCase() === 'bearer' && value ? value : null;
  }
}
