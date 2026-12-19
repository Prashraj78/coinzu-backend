import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { getCzErrorByCode } from '../../../common/errors/error.constants';
import type { AdminAppErrorsQueryDto } from '../../wallet/dto/admin-economy-query.dto';
import { UsersService } from '../../users/users.service';
import { UserDevicesService } from '../../users/user-devices.service';
import { WalletService } from '../../wallet/wallet.service';
import { WithdrawalService } from '../../wallet/withdrawal.service';
import { KycService } from '../../kyc/kyc.service';
import { ReferralsService } from '../../referrals/referrals.service';
import { RedeemService } from '../../redeem/redeem.service';
import { AdminAchievementsService } from './admin-achievements.service';
import { AttributionService } from '../../attribution/attribution.service';

/** How many rows each activity list carries. The panel links out for the full history. */
const RECENT_LIMIT = 20;

/** Admin user detail page: composes every module's already-built per-user query into one payload. */
@Injectable()
export class AdminUsersService {
  constructor(
    private readonly usersService: UsersService,
    private readonly userDevicesService: UserDevicesService,
    private readonly walletService: WalletService,
    private readonly withdrawalService: WithdrawalService,
    private readonly kycService: KycService,
    private readonly referralsService: ReferralsService,
    private readonly redeemService: RedeemService,
    private readonly adminAchievementsService: AdminAchievementsService,
    private readonly dataSource: DataSource,
    private readonly attributionService: AttributionService,
  ) {}

  async getAdminDetail(cz_user_id: string) {
    const user = await this.usersService.getOrFail(cz_user_id);

    const [
      wallet,
      kyc,
      referral_summary,
      earning_summary,
      devices,
      fraud,
      recent_wallet_transactions,
      recent_withdrawals,
      recent_redeem_orders,
      referred_by,
      achievements,
      recent_errors,
      acquisition,
    ] = await Promise.all([
      this.walletService.getBalance(cz_user_id),
      this.kycService.getStatus(cz_user_id),
      this.referralsService.getSummary(cz_user_id),
      this.walletService.getEarningSummary(cz_user_id),
      this.userDevicesService.listForUserAdmin(cz_user_id),
      this.usersService.getFraudSummary(cz_user_id),
      this.walletService.listTransactions(cz_user_id, 1, RECENT_LIMIT),
      this.withdrawalService.listForUser(cz_user_id, 1, RECENT_LIMIT),
      this.redeemService.listOrders(cz_user_id, 1, RECENT_LIMIT),
      user.referred_by ? this.usersService.findById(user.referred_by) : null,
      this.adminAchievementsService.forUser(cz_user_id),
      this.dataSource.query(
        `SELECT cz_app_error_id, cz_error_code, status_code, method, path, description, platform, created_at
         FROM app_errors WHERE cz_user_id = $1 ORDER BY created_at DESC LIMIT ${RECENT_LIMIT}`,
        [cz_user_id],
      ) as Promise<AppErrorRow[]>,
      this.attributionService.forUser(cz_user_id),
    ]);

    return {
      user: { ...user, fraud_score: fraud.fraud_score, fraud_flags: fraud.fraud_flags },
      wallet: {
        coin_balance: wallet.coin_balance,
        gem_balance: wallet.gem_balance,
        updated_at: wallet.updated_at,
      },
      kyc,
      referral_summary,
      earning_summary,
      devices,
      referred_by: referred_by
        ? {
            cz_user_id: referred_by.cz_user_id,
            email: referred_by.email,
            name: referred_by.name,
          }
        : null,
      recent_wallet_transactions,
      recent_withdrawals,
      recent_redeem_orders,
      achievements,
      recent_errors: recent_errors.map(withMessage),
      acquisition,
    };
  }

  /**
   * Unexpected errors users' apps received in a date range: headline numbers, a
   * daily trend, totals per code and the newest 100. Every query is a range scan
   * on an app_errors (created_at) or (cz_error_code, created_at) index.
   */
  async appErrors(query: AdminAppErrorsQueryDto) {
    const date_end = query.date_end ?? new Date().toISOString().slice(0, 10);
    const date_from =
      query.date_from ?? new Date(Date.parse(date_end) - 6 * 86_400_000).toISOString().slice(0, 10);
    const params = [date_from, date_end, query.cz_error_code ?? null];
    const where = `e.created_at >= $1::date AND e.created_at < $2::date + 1
      AND ($3::varchar IS NULL OR e.cz_error_code = $3)`;

    const [[summary], daily, by_code, recent] = await Promise.all([
      this.dataSource.query(
        `SELECT count(*)::int AS total,
                count(DISTINCT e.cz_user_id)::int AS users,
                count(*) FILTER (WHERE e.status_code >= 500)::int AS server_errors,
                count(*) FILTER (WHERE e.cz_user_id IS NULL)::int AS signed_out
         FROM app_errors e WHERE ${where}`,
        params,
      ) as Promise<{ total: number; users: number; server_errors: number; signed_out: number }[]>,
      this.dataSource.query(
        `SELECT to_char(d, 'YYYY-MM-DD') AS day, coalesce(c.count, 0)::int AS count, coalesce(c.users, 0)::int AS users
         FROM generate_series($1::date, $2::date, interval '1 day') d
         LEFT JOIN (
           SELECT (e.created_at AT TIME ZONE 'UTC')::date AS day, count(*) AS count, count(DISTINCT e.cz_user_id) AS users
           FROM app_errors e WHERE ${where} GROUP BY 1
         ) c ON c.day = d::date
         ORDER BY d`,
        params,
      ) as Promise<{ day: string; count: number; users: number }[]>,
      this.dataSource.query(
        `SELECT e.cz_error_code, count(*)::int AS count, count(DISTINCT e.cz_user_id)::int AS users,
                max(e.status_code)::int AS status_code, max(e.created_at) AS last_at,
                (array_agg(e.path ORDER BY e.created_at DESC))[1] AS last_path
         FROM app_errors e WHERE ${where} GROUP BY e.cz_error_code ORDER BY count DESC`,
        params,
      ) as Promise<
        { cz_error_code: string; count: number; users: number; status_code: number; last_at: Date; last_path: string }[]
      >,
      this.dataSource.query(
        `SELECT e.cz_app_error_id, e.cz_error_code, e.status_code, e.method, e.path, e.description, e.platform,
                e.created_at, e.cz_user_id, u.email, u.name
         FROM app_errors e LEFT JOIN users u ON u.cz_user_id = e.cz_user_id
         WHERE ${where} ORDER BY e.created_at DESC LIMIT 100`,
        params,
      ) as Promise<(AppErrorRow & { cz_user_id: string | null; email: string | null; name: string | null })[]>,
    ]);

    return {
      range: { date_from, date_end },
      summary: { ...summary, codes: by_code.length },
      daily,
      by_code: by_code.map((row) => ({
        ...withMessage(row),
        meaning: getCzErrorByCode(row.cz_error_code).description,
      })),
      recent: recent.map(withMessage),
    };
  }
}

export interface AppErrorRow {
  cz_app_error_id: string;
  cz_error_code: string;
  status_code: number;
  method: string;
  path: string;
  description: string | null;
  platform: string | null;
  created_at: Date;
}

/** Adds the user-facing message the app showed for the code. */
function withMessage<T extends { cz_error_code: string }>(
  row: T,
): T & { message: string } {
  return { ...row, message: getCzErrorByCode(row.cz_error_code).message };
}

