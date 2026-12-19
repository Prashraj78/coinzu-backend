import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { ATTRIBUTION_EVENTS } from '../../../database/entities/traffic-source.entity';
import { AttributionEventRecord } from '../../../database/entities/attribution-event.entity';
import { toSkipTake } from '../../../common/utils/pagination.util';
import { AttributionService } from '../../attribution/attribution.service';
import {
  AcquisitionOverviewQueryDto,
  ListAttributionEventsDto,
} from '../../attribution/dto/attribution-query.dto';

const DEFAULT_RANGE_DAYS = 30;
const ORGANIC = 'organic';

interface FunnelRow {
  source_id: string | null;
  installs: string;
  signups: string;
  email_verified: string;
  kyc_verified: string;
  kyc_rejected: string;
  first_offer: string;
  first_redeem: string;
  streak_7: string;
  d1_retained: string;
  d7_retained: string;
  blocked: string;
  flagged: string;
  median_install_to_kyc_s: string | null;
  coins_paid: string;
  payout_sent_usd: string;
  postbacks_sent: string;
  postbacks_failed: string;
}

interface QualityRow {
  source_id: string | null;
  emulator: string;
  rooted: string;
  vpn: string;
  high_risk: string;
}

interface TrendRow {
  day: string;
  source_id: string | null;
  installs: string;
  kyc_verified: string;
}

/** Acquisition dashboard reads. Every query is scoped to user_attributions.created_at in the range. */
@Injectable()
export class AdminAttributionService {
  constructor(
    @InjectRepository(AttributionEventRecord)
    private readonly events: Repository<AttributionEventRecord>,
    private readonly dataSource: DataSource,
    private readonly attributionService: AttributionService,
  ) {}

  async sources() {
    const [rows, today] = await Promise.all([
      this.attributionService.listSources(),
      this.dataSource.query(
        `SELECT a.source_id,
                COUNT(*)::int AS installs,
                COUNT(*) FILTER (WHERE u.kyc_status = 'verified')::int AS kyc_verified,
                COALESCE((SELECT SUM(e.payout_usd) FROM attribution_events e
                          WHERE e.source_id = a.source_id AND e.status = 'sent' AND e.sent_at >= date_trunc('day', now())), 0)::float AS payout_today_usd
         FROM user_attributions a
         JOIN users u ON u.cz_user_id = a.cz_user_id
         WHERE a.created_at >= date_trunc('day', now()) AND a.source_id IS NOT NULL
         GROUP BY a.source_id`,
      ) as Promise<{ source_id: string; installs: number; kyc_verified: number; payout_today_usd: number }[]>,
    ]);
    const byId = new Map(today.map((t) => [t.source_id, t]));
    return {
      data: rows.map((s) => ({
        ...s,
        daily_cap_usd: s.daily_cap_usd == null ? null : Number(s.daily_cap_usd),
        today: byId.get(s.cz_traffic_source_id) ?? { installs: 0, kyc_verified: 0, payout_today_usd: 0 },
      })),
      total: rows.length,
      active_count: rows.filter((s) => s.is_active).length,
      events: ATTRIBUTION_EVENTS,
    };
  }

  async overview(query: AcquisitionOverviewQueryDto) {
    const to = utcDay(query.date_end, new Date());
    const from = query.date_from
      ? utcDay(query.date_from, to)
      : new Date(to.getTime() - (DEFAULT_RANGE_DAYS - 1) * 86_400_000);
    const end = new Date(to.getTime() + 86_400_000);
    const sourceFilter = this.sourceClause(query.source_id, 'a');
    const params: unknown[] = [from, end, ...sourceFilter.params];

    const [funnel, quality, trend, sources] = await Promise.all([
      this.dataSource.query(
        `SELECT a.source_id,
                COUNT(*) AS installs,
                COUNT(*) FILTER (WHERE ev.signup) AS signups,
                COUNT(*) FILTER (WHERE u.email_verified_at IS NOT NULL) AS email_verified,
                COUNT(*) FILTER (WHERE u.kyc_status = 'verified') AS kyc_verified,
                COUNT(*) FILTER (WHERE u.kyc_status = 'rejected') AS kyc_rejected,
                COUNT(*) FILTER (WHERE ev.first_offer) AS first_offer,
                COUNT(*) FILTER (WHERE ev.first_redeem) AS first_redeem,
                COUNT(*) FILTER (WHERE ev.streak_7) AS streak_7,
                COUNT(*) FILTER (WHERE u.last_active_at >= a.created_at + interval '1 day') AS d1_retained,
                COUNT(*) FILTER (WHERE u.last_active_at >= a.created_at + interval '7 day') AS d7_retained,
                COUNT(*) FILTER (WHERE u.status <> 'active') AS blocked,
                COUNT(*) FILTER (WHERE jsonb_array_length(a.flags) > 0) AS flagged,
                percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (ev.kyc_at - a.created_at)))
                  FILTER (WHERE ev.kyc_at IS NOT NULL) AS median_install_to_kyc_s,
                COALESCE(SUM(w.coins), 0) AS coins_paid,
                COALESCE(SUM(ev.payout_sent_usd), 0) AS payout_sent_usd,
                COALESCE(SUM(ev.postbacks_sent), 0) AS postbacks_sent,
                COALESCE(SUM(ev.postbacks_failed), 0) AS postbacks_failed
         FROM user_attributions a
         JOIN users u ON u.cz_user_id = a.cz_user_id
         LEFT JOIN LATERAL (
           SELECT bool_or(event = 'signup') AS signup,
                  bool_or(event = 'first_offer') AS first_offer,
                  bool_or(event = 'first_redeem') AS first_redeem,
                  bool_or(event = 'streak_7') AS streak_7,
                  MIN(created_at) FILTER (WHERE event = 'kyc_verified') AS kyc_at,
                  COALESCE(SUM(payout_usd) FILTER (WHERE status = 'sent'), 0) AS payout_sent_usd,
                  COUNT(*) FILTER (WHERE status = 'sent') AS postbacks_sent,
                  COUNT(*) FILTER (WHERE status = 'failed') AS postbacks_failed
           FROM attribution_events WHERE cz_user_id = a.cz_user_id
         ) ev ON true
         LEFT JOIN LATERAL (
           SELECT SUM(amount) AS coins FROM wallet_transactions
           WHERE user_id = a.cz_user_id AND currency = 'coin' AND type = 'earn'
         ) w ON true
         WHERE a.created_at >= $1 AND a.created_at < $2 ${sourceFilter.sql}
         GROUP BY a.source_id
         ORDER BY installs DESC`,
        params,
      ) as Promise<FunnelRow[]>,
      this.dataSource.query(
        `SELECT a.source_id,
                COUNT(DISTINCT a.cz_user_id) FILTER (WHERE d.is_emulator) AS emulator,
                COUNT(DISTINCT a.cz_user_id) FILTER (WHERE d.is_rooted) AS rooted,
                COUNT(DISTINCT a.cz_user_id) FILTER (WHERE d.is_vpn) AS vpn,
                COUNT(DISTINCT a.cz_user_id) FILTER (WHERE d.risk_score >= 70) AS high_risk
         FROM user_attributions a
         LEFT JOIN user_devices d ON d.cz_user_id = a.cz_user_id
         WHERE a.created_at >= $1 AND a.created_at < $2 ${sourceFilter.sql}
         GROUP BY a.source_id`,
        params,
      ) as Promise<QualityRow[]>,
      this.dataSource.query(
        `SELECT to_char(date_trunc('day', a.created_at), 'YYYY-MM-DD') AS day,
                a.source_id,
                COUNT(*) AS installs,
                COUNT(*) FILTER (WHERE u.kyc_status = 'verified') AS kyc_verified
         FROM user_attributions a
         JOIN users u ON u.cz_user_id = a.cz_user_id
         WHERE a.created_at >= $1 AND a.created_at < $2 ${sourceFilter.sql}
         GROUP BY 1, 2
         ORDER BY 1`,
        params,
      ) as Promise<TrendRow[]>,
      this.attributionService.listSources(),
    ]);

    const nameOf = new Map(sources.map((s) => [s.cz_traffic_source_id, s]));
    const label = (id: string | null) => (id ? nameOf.get(id)?.name ?? 'Deleted source' : 'Organic');
    const qualityBy = new Map(quality.map((q) => [q.source_id ?? ORGANIC, q]));

    const rows = funnel.map((f) => {
      const q = qualityBy.get(f.source_id ?? ORGANIC);
      const source = f.source_id ? nameOf.get(f.source_id) : null;
      return {
        source_id: f.source_id ?? ORGANIC,
        name: label(f.source_id),
        slug: source?.slug ?? ORGANIC,
        type: source?.type ?? null,
        is_active: source?.is_active ?? true,
        installs: Number(f.installs),
        signups: Number(f.signups),
        email_verified: Number(f.email_verified),
        kyc_verified: Number(f.kyc_verified),
        kyc_rejected: Number(f.kyc_rejected),
        first_offer: Number(f.first_offer),
        first_redeem: Number(f.first_redeem),
        streak_7: Number(f.streak_7),
        d1_retained: Number(f.d1_retained),
        d7_retained: Number(f.d7_retained),
        blocked: Number(f.blocked),
        flagged: Number(f.flagged),
        emulator: Number(q?.emulator ?? 0),
        rooted: Number(q?.rooted ?? 0),
        vpn: Number(q?.vpn ?? 0),
        high_risk: Number(q?.high_risk ?? 0),
        median_install_to_kyc_s: f.median_install_to_kyc_s == null ? null : Math.round(Number(f.median_install_to_kyc_s)),
        coins_paid: Number(f.coins_paid),
        payout_sent_usd: round2(Number(f.payout_sent_usd)),
        postbacks_sent: Number(f.postbacks_sent),
        postbacks_failed: Number(f.postbacks_failed),
        cost_per_kyc_usd:
          Number(f.kyc_verified) > 0 ? round2(Number(f.payout_sent_usd) / Number(f.kyc_verified)) : null,
      };
    });

    const totals = rows.reduce(
      (acc, r) => {
        for (const key of SUM_KEYS) acc[key] += r[key];
        acc.payout_sent_usd = round2(acc.payout_sent_usd + r.payout_sent_usd);
        return acc;
      },
      Object.fromEntries([...SUM_KEYS, 'payout_sent_usd'].map((k) => [k, 0])) as Record<(typeof SUM_KEYS)[number] | 'payout_sent_usd', number>,
    );

    const days: string[] = [];
    for (let d = new Date(from); d < end; d = new Date(d.getTime() + 86_400_000)) days.push(d.toISOString().slice(0, 10));
    const seriesIds = [...new Set(trend.map((t) => t.source_id ?? ORGANIC))];
    const trendRows = days.map((day) => {
      const point: Record<string, number | string> = { day };
      for (const id of seriesIds) {
        const hit = trend.find((t) => t.day === day && (t.source_id ?? ORGANIC) === id);
        point[id] = Number(hit?.installs ?? 0);
        point[`${id}:kyc`] = Number(hit?.kyc_verified ?? 0);
      }
      return point;
    });

    return {
      range: { date_from: from.toISOString().slice(0, 10), date_end: to.toISOString().slice(0, 10), days: days.length },
      totals,
      sources: rows,
      trend: { series: seriesIds.map((id) => ({ id, name: label(id === ORGANIC ? null : id) })), rows: trendRows },
      events: ATTRIBUTION_EVENTS,
    };
  }

  async listEvents(query: ListAttributionEventsDto) {
    const { skip, take } = toSkipTake(query.page, query.limit);
    const builder = this.events
      .createQueryBuilder('e')
      .leftJoinAndSelect('e.source', 's')
      .leftJoin('users', 'u', 'u.cz_user_id = e.cz_user_id')
      .addSelect(['u.email AS user_email', 'u.name AS user_name'])
      .orderBy('e.created_at', 'DESC')
      .skip(skip)
      .take(take);

    if (query.source_id === ORGANIC) builder.andWhere('e.source_id IS NULL');
    else if (query.source_id) builder.andWhere('e.source_id = :source_id', { source_id: query.source_id });
    if (query.event) builder.andWhere('e.event = :event', { event: query.event });
    if (query.status) builder.andWhere('e.status = :status', { status: query.status });
    if (query.cz_user_id) builder.andWhere('e.cz_user_id = :cz_user_id', { cz_user_id: query.cz_user_id });
    if (query.date_from) builder.andWhere('e.created_at >= :date_from', { date_from: query.date_from });
    if (query.date_end) {
      builder.andWhere("e.created_at < (:date_end::date + interval '1 day')", { date_end: query.date_end });
    }

    const [{ entities, raw }, total, counts] = await Promise.all([
      builder.getRawAndEntities(),
      builder.getCount(),
      this.events
        .createQueryBuilder('e')
        .select('e.status', 'status')
        .addSelect('COUNT(*)', 'n')
        .where("e.created_at >= date_trunc('day', now()) - interval '6 day'")
        .groupBy('e.status')
        .getRawMany<{ status: string; n: string }>(),
    ]);

    const data = entities.map((e, i) => ({
      ...e,
      payout_usd: Number(e.payout_usd),
      source: e.source ? { cz_traffic_source_id: e.source.cz_traffic_source_id, name: e.source.name, slug: e.source.slug, type: e.source.type } : null,
      user: { cz_user_id: e.cz_user_id, email: (raw[i] as { user_email?: string }).user_email ?? null, name: (raw[i] as { user_name?: string }).user_name ?? null },
    }));
    return {
      data,
      total,
      last_7_days: Object.fromEntries(counts.map((c) => [c.status, Number(c.n)])),
    };
  }

  private sourceClause(source_id: string | undefined, alias: string): { sql: string; params: unknown[] } {
    if (!source_id) return { sql: '', params: [] };
    if (source_id === ORGANIC) return { sql: `AND ${alias}.source_id IS NULL`, params: [] };
    return { sql: `AND ${alias}.source_id = $3`, params: [source_id] };
  }
}

const SUM_KEYS = [
  'installs',
  'signups',
  'email_verified',
  'kyc_verified',
  'kyc_rejected',
  'first_offer',
  'first_redeem',
  'streak_7',
  'd1_retained',
  'd7_retained',
  'blocked',
  'flagged',
  'emulator',
  'rooted',
  'vpn',
  'high_risk',
  'coins_paid',
  'postbacks_sent',
  'postbacks_failed',
] as const;

function utcDay(value: string | undefined, fallback: Date): Date {
  const d = value ? new Date(`${value}T00:00:00Z`) : fallback;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
