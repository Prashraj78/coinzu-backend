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
import { extractRequestIp } from '../utils/device-platform.util';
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
 * Stamps last_active_at and, when the IP is one this user has not been seen from, prepends it to
 * ip_history (last 10) and ip_events (first sighting, last 50) and bumps distinct_ip_count.
 * One statement for every pair; every SET reads the row as it was before the update.
 */
export async function recordUserActivity(
  db: { query(sql: string, params?: unknown[]): Promise<unknown> },
  pairs: { cz_user_id: string; ip: string | null }[],
): Promise<void> {
  if (!pairs.length) return;
  await db.query(
    `UPDATE users u SET
       last_active_at = now(),
       ip_history = CASE
         WHEN p.ip IS NULL OR u.ip_history ? p.ip THEN u.ip_history
         WHEN jsonb_array_length(u.ip_history) < 10 THEN jsonb_build_array(p.ip) || u.ip_history
         ELSE (SELECT jsonb_agg(x ORDER BY i) FROM jsonb_array_elements(jsonb_build_array(p.ip) || u.ip_history) WITH ORDINALITY t(x, i) WHERE i <= 10) END,
       ip_events = CASE
         WHEN p.ip IS NULL OR u.ip_events @> jsonb_build_array(jsonb_build_object('ip', p.ip)) THEN u.ip_events
         WHEN jsonb_array_length(u.ip_events) < 50 THEN jsonb_build_array(jsonb_build_object('ip', p.ip, 'ts', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))) || u.ip_events
         ELSE (SELECT jsonb_agg(x ORDER BY i) FROM jsonb_array_elements(jsonb_build_array(jsonb_build_object('ip', p.ip, 'ts', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))) || u.ip_events) WITH ORDINALITY t(x, i) WHERE i <= 50) END,
       distinct_ip_count = CASE WHEN p.ip IS NULL OR u.ip_history ? p.ip THEN u.distinct_ip_count ELSE u.distinct_ip_count + 1 END
     FROM unnest($1::uuid[], $2::text[]) AS p(id, ip)
     WHERE u.cz_user_id = p.id`,
    [pairs.map((p) => p.cz_user_id), pairs.map((p) => p.ip)],
  );
}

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
  private pendingActive = new Map<string, string | null>();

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
    if (req.user.role === 'user') this.touchActive(req.user.cz_user_id, req);
    return true;
  }

  /** A Map lookup per request; the IP is read only when a write is due, and the DB write happens later, batched. */
  private touchActive(cz_user_id: string, req: Request): void {
    const now = Date.now();
    if (now - (this.activeWrittenAt.get(cz_user_id) ?? 0) < ACTIVE_WRITE_MS) return;
    this.activeWrittenAt.set(cz_user_id, now);
    this.pendingActive.set(cz_user_id, extractRequestIp(req));
  }

  private async flushActive(): Promise<void> {
    const cutoff = Date.now() - ACTIVE_WRITE_MS;
    for (const [id, at] of this.activeWrittenAt) if (at < cutoff) this.activeWrittenAt.delete(id);
    if (!this.pendingActive.size) return;
    const pairs = [...this.pendingActive].map(([cz_user_id, ip]) => ({ cz_user_id, ip }));
    this.pendingActive = new Map();
    try {
      await recordUserActivity(this.dataSource, pairs);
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
