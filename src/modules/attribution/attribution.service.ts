import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, LessThan, Repository } from 'typeorm';
import {
  ATTRIBUTION_EVENTS,
  type AttributionEvent,
  type SourceEventMap,
  TrafficSource,
} from '../../database/entities/traffic-source.entity';
import {
  PASSTHROUGH_PARAMS,
  type PassthroughParam,
  UserAttribution,
} from '../../database/entities/user-attribution.entity';
import {
  AttributionEventRecord,
  type AttributionDestination,
} from '../../database/entities/attribution-event.entity';
import { User } from '../../database/entities/user.entity';
import {
  CzAttributionErrorCodes,
  CzCommonErrorCodes,
} from '../../common/errors/error.constants';
import { Env } from '../../common/config/env';
import { isUniqueViolation } from '../../common/utils/db.util';
import { AttributionPostbackExternal } from '../../external/attribution-postback.external';
import { ReportAttributionDto } from './dto/report-attribution.dto';
import { CreateTrafficSourceDto, UpdateTrafficSourceDto } from './dto/traffic-source.dto';

const MAX_ATTEMPTS = 5;
const RETRY_BACKOFF_MINUTES = [0, 10, 30, 120, 720];
const SOURCE_CACHE_TTL_MS = 60_000;
const ORGANIC_MEDIA_SOURCES = new Set(['', 'organic', 'none']);

/** Records where each user came from and pays the source per lifecycle event. */
@Injectable()
export class AttributionService {
  private readonly logger = new Logger(AttributionService.name);
  private sourcesCache: { rows: TrafficSource[]; expires_at: number } | null = null;

  constructor(
    @InjectRepository(TrafficSource)
    private readonly sources: Repository<TrafficSource>,
    @InjectRepository(UserAttribution)
    private readonly attributions: Repository<UserAttribution>,
    @InjectRepository(AttributionEventRecord)
    private readonly events: Repository<AttributionEventRecord>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
    private readonly postback: AttributionPostbackExternal,
  ) {}

  // ---------- sources (admin) ----------

  async listSources(): Promise<TrafficSource[]> {
    return this.sources.find({ order: { is_active: 'DESC', name: 'ASC' } });
  }

  async getSourceOrFail(id: string): Promise<TrafficSource> {
    const row = await this.sources.findOne({ where: { cz_traffic_source_id: id } });
    if (!row) throw new NotFoundException({ cz_error_code: CzAttributionErrorCodes.SOURCE_NOT_FOUND });
    return row;
  }

  async createSource(dto: CreateTrafficSourceDto): Promise<TrafficSource> {
    const row = this.sources.create({
      name: dto.name,
      slug: dto.slug,
      type: dto.type ?? 's2s',
      media_source: dto.media_source?.trim() || null,
      postback_url_template: dto.postback_url_template?.trim() || null,
      postback_method: dto.postback_method ?? 'get',
      events: this.normalizeEvents(dto.events),
      daily_cap_usd: dto.daily_cap_usd == null ? null : dto.daily_cap_usd.toFixed(2),
      is_active: dto.is_active ?? true,
      notes: dto.notes ?? null,
    });
    this.assertSourceComplete(row);
    return this.saveSource(row);
  }

  async updateSource(id: string, dto: UpdateTrafficSourceDto): Promise<TrafficSource> {
    const row = await this.getSourceOrFail(id);
    if (dto.name !== undefined) row.name = dto.name;
    if (dto.type !== undefined) row.type = dto.type;
    if (dto.media_source !== undefined) row.media_source = dto.media_source?.trim() || null;
    if (dto.postback_url_template !== undefined) {
      row.postback_url_template = dto.postback_url_template?.trim() || null;
    }
    if (dto.postback_method !== undefined) row.postback_method = dto.postback_method;
    if (dto.events !== undefined) row.events = this.normalizeEvents(dto.events);
    if (dto.daily_cap_usd !== undefined) {
      row.daily_cap_usd = dto.daily_cap_usd == null ? null : dto.daily_cap_usd.toFixed(2);
    }
    if (dto.is_active !== undefined) row.is_active = dto.is_active;
    if (dto.notes !== undefined) row.notes = dto.notes;
    this.assertSourceComplete(row);
    return this.saveSource(row);
  }

  /** Everything the admin hands a partner: tracking link, referrer shape, macro list. */
  linksFor(source: TrafficSource) {
    const extra = PASSTHROUGH_PARAMS.map((k) => `&${k}={${k.toUpperCase()}}`).join('');
    const landing = `${Env.urls.install}?src=${encodeURIComponent(source.slug)}&click={CLICK_ID}${extra}`;
    const referrer = `cz_src=${source.slug}&cz_click={CLICK_ID}`;
    const sep = Env.urls.playStore.includes('?') ? '&' : '?';
    return {
      tracking_url: landing,
      play_store_url: `${Env.urls.playStore}${sep}referrer=${encodeURIComponent(referrer)}`,
      referrer_template: referrer,
      postback_macros: ['{click_id}', '{event}', '{payout}', '{user_id}', '{event_id}', '{status}', ...PASSTHROUGH_PARAMS.map((k) => `{${k}}`)],
      appsflyer: {
        configured: this.postback.appsflyerConfigured,
        media_source: source.media_source,
        onelink_params: source.media_source
          ? `pid=${source.media_source}&c={CAMPAIGN}&af_sub1={CLICK_ID}`
          : null,
      },
      events: ATTRIBUTION_EVENTS.map((event) => ({
        event,
        enabled: source.events[event]?.enabled ?? false,
        payout_usd: source.events[event]?.payout_usd ?? 0,
      })),
    };
  }

  private async saveSource(row: TrafficSource): Promise<TrafficSource> {
    try {
      const saved = await this.sources.save(row);
      this.sourcesCache = null;
      return saved;
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      const detail = String((err as { detail?: string }).detail ?? '');
      throw new ConflictException({
        cz_error_code: detail.includes('media_source')
          ? CzAttributionErrorCodes.MEDIA_SOURCE_ALREADY_EXISTS
          : CzAttributionErrorCodes.SLUG_ALREADY_EXISTS,
      });
    }
  }

  private assertSourceComplete(row: TrafficSource): void {
    if (row.type === 's2s' && !row.postback_url_template) {
      throw new BadRequestException({ cz_error_code: CzAttributionErrorCodes.POSTBACK_URL_REQUIRED });
    }
  }

  private normalizeEvents(input: SourceEventMap | undefined): SourceEventMap {
    const out: SourceEventMap = {};
    if (!input) return out;
    for (const [key, value] of Object.entries(input)) {
      if (!(ATTRIBUTION_EVENTS as readonly string[]).includes(key) || !value || typeof value !== 'object') {
        throw new BadRequestException({
          cz_error_code: CzCommonErrorCodes.VALIDATION_FAILED,
          cz_error_description: `events.${key} is not a known event or is malformed.`,
        });
      }
      const payout = Number((value as { payout_usd?: unknown }).payout_usd ?? 0);
      if (!Number.isFinite(payout) || payout < 0 || payout > 1000) {
        throw new BadRequestException({
          cz_error_code: CzCommonErrorCodes.VALIDATION_FAILED,
          cz_error_description: `events.${key}.payout_usd must be between 0 and 1000.`,
        });
      }
      out[key as AttributionEvent] = {
        enabled: Boolean((value as { enabled?: unknown }).enabled),
        payout_usd: Math.round(payout * 100) / 100,
      };
    }
    return out;
  }

  private async activeSources(): Promise<TrafficSource[]> {
    if (this.sourcesCache && this.sourcesCache.expires_at > Date.now()) return this.sourcesCache.rows;
    const rows = await this.sources.find();
    this.sourcesCache = { rows, expires_at: Date.now() + SOURCE_CACHE_TTL_MS };
    return rows;
  }

  // ---------- attribution (app) ----------

  /**
   * Upserts the user's attribution. A first report with a source wins; later
   * reports only fill blanks, so a late AppsFlyer callback can't flip a RewardTym install.
   */
  async report(
    cz_user_id: string,
    dto: ReportAttributionDto | undefined,
    platform: string | null,
  ): Promise<UserAttribution> {
    const existing = await this.attributions.findOne({ where: { cz_user_id } });
    const row = existing ?? this.attributions.create({ cz_user_id, flags: [], raw: {} });
    if (!row.platform && platform) row.platform = platform;

    if (dto) {
      const resolved = await this.resolveSource(dto);
      if (!row.source_id && resolved.source) {
        row.source_id = resolved.source.cz_traffic_source_id;
        if (!resolved.source.is_active) this.flag(row, 'SOURCE_INACTIVE');
      }
      if (resolved.unknown) this.flag(row, 'SOURCE_UNKNOWN');
      row.click_id = row.click_id ?? dto.click_id ?? null;
      row.appsflyer_id = row.appsflyer_id ?? dto.appsflyer_id ?? null;
      row.media_source = row.media_source ?? dto.media_source ?? null;
      row.campaign = row.campaign ?? dto.campaign ?? null;
      row.adset = row.adset ?? dto.adset ?? null;
      row.ad = row.ad ?? dto.ad ?? null;
      row.install_time = row.install_time ?? (dto.install_time ? new Date(dto.install_time) : null);
      if (dto.raw && Object.keys(dto.raw).length) row.raw = { ...row.raw, ...dto.raw };
      if (!row.params && dto.params) row.params = this.cleanParams(dto.params);
      if (row.source_id && row.click_id) await this.flagClickReuse(row);
    }

    const saved = await this.attributions.save(row);
    if (!existing) await this.track(cz_user_id, 'install', saved);
    else if (saved.source_id && !existing.source_id) await this.adoptSource(saved);
    return saved;
  }

  /** Called on account creation. Always leaves an attribution row so organic users count in the funnel. */
  async onSignup(cz_user_id: string, dto: ReportAttributionDto | undefined, platform: string | null): Promise<void> {
    try {
      const row = await this.report(cz_user_id, dto, platform);
      await this.track(cz_user_id, 'signup', row);
    } catch (err) {
      this.logger.warn(`Attribution on signup failed for ${cz_user_id}: ${String(err)}`);
    }
  }

  /**
   * Records a lifecycle event once per user and sends it to the source when
   * enabled. Never throws: a postback must not break the user's own flow.
   */
  async track(cz_user_id: string, event: AttributionEvent, known?: UserAttribution): Promise<void> {
    try {
      const attribution = known ?? (await this.attributions.findOne({ where: { cz_user_id } }));
      const source = attribution?.source_id
        ? (await this.activeSources()).find((s) => s.cz_traffic_source_id === attribution.source_id) ?? null
        : null;

      const insert = await this.events
        .createQueryBuilder()
        .insert()
        .values({
          cz_user_id,
          source_id: attribution?.source_id ?? null,
          event,
          payout_usd: (source?.events[event]?.payout_usd ?? 0).toFixed(2),
          destination: this.destinationFor(source, attribution),
          status: 'pending',
        })
        .orIgnore()
        .returning('cz_attribution_event_id')
        .execute();
      const id = (insert.raw as { cz_attribution_event_id: string }[])[0]?.cz_attribution_event_id;
      if (!id) return;

      await this.deliver(id, source, attribution);
    } catch (err) {
      this.logger.warn(`Attribution track ${event} failed for ${cz_user_id}: ${String(err)}`);
    }
  }

  /** Re-sends one failed event by hand. */
  async retry(cz_attribution_event_id: string): Promise<AttributionEventRecord> {
    const row = await this.events.findOne({ where: { cz_attribution_event_id } });
    if (!row) throw new NotFoundException({ cz_error_code: CzAttributionErrorCodes.EVENT_NOT_FOUND });
    if (row.status !== 'failed') {
      throw new ConflictException({ cz_error_code: CzAttributionErrorCodes.EVENT_NOT_RETRYABLE });
    }
    const [attribution, sources] = await Promise.all([
      this.attributions.findOne({ where: { cz_user_id: row.cz_user_id } }),
      this.activeSources(),
    ]);
    const source = sources.find((s) => s.cz_traffic_source_id === row.source_id) ?? null;
    await this.deliver(row.cz_attribution_event_id, source, attribution, true);
    return this.events.findOneOrFail({ where: { cz_attribution_event_id } });
  }

  /** Cron: retries failed sends with backoff until MAX_ATTEMPTS. Returns how many were retried. */
  async retryFailed(): Promise<number> {
    const due = await this.events.find({
      where: { status: 'failed', attempts: LessThan(MAX_ATTEMPTS), updated_at: LessThan(new Date(Date.now() - 60_000)) },
      order: { updated_at: 'ASC' },
      take: 100,
    });
    if (!due.length) return 0;
    const sources = await this.activeSources();
    const attributions = await this.attributions.find({
      where: { cz_user_id: In([...new Set(due.map((e) => e.cz_user_id))]) },
    });
    const byUser = new Map(attributions.map((a) => [a.cz_user_id, a]));
    let retried = 0;
    for (const row of due) {
      const waitMinutes = RETRY_BACKOFF_MINUTES[Math.min(row.attempts, RETRY_BACKOFF_MINUTES.length - 1)];
      if (row.updated_at.getTime() + waitMinutes * 60_000 > Date.now()) continue;
      const source = sources.find((s) => s.cz_traffic_source_id === row.source_id) ?? null;
      await this.deliver(row.cz_attribution_event_id, source, byUser.get(row.cz_user_id) ?? null);
      retried += 1;
    }
    return retried;
  }

  async forUser(cz_user_id: string) {
    const [attribution, events] = await Promise.all([
      this.attributions.findOne({ where: { cz_user_id }, relations: { source: true } }),
      this.events.find({ where: { cz_user_id }, order: { created_at: 'ASC' } }),
    ]);
    return {
      attribution: attribution
        ? {
            ...attribution,
            source: attribution.source
              ? { cz_traffic_source_id: attribution.source.cz_traffic_source_id, name: attribution.source.name, slug: attribution.source.slug, type: attribution.source.type }
              : null,
          }
        : null,
      events,
    };
  }

  // ---------- internals ----------

  private async deliver(
    id: string,
    source: TrafficSource | null,
    attribution: UserAttribution | null,
    manual = false,
  ): Promise<void> {
    const row = await this.events.findOne({ where: { cz_attribution_event_id: id } });
    if (!row) return;
    const config = source?.events[row.event];

    if (!source || !config?.enabled) {
      await this.events.update({ cz_attribution_event_id: id }, { status: 'skipped', response_body: source ? 'Event not enabled for this source' : 'No source (organic)' });
      return;
    }
    if (!source.is_active) {
      await this.events.update({ cz_attribution_event_id: id }, { status: 'skipped', response_body: 'Source inactive' });
      return;
    }
    if (!manual && attribution?.flags.length) {
      await this.events.update({ cz_attribution_event_id: id }, { status: 'skipped', response_body: `Attribution flagged: ${attribution.flags.join(', ')}` });
      return;
    }
    const user = await this.users.findOne({ where: { cz_user_id: row.cz_user_id }, select: { cz_user_id: true, status: true } });
    if (!user || user.status !== 'active') {
      await this.events.update({ cz_attribution_event_id: id }, { status: 'skipped', response_body: 'User not active' });
      return;
    }
    if (!manual && (await this.capReached(source, Number(row.payout_usd)))) {
      await this.events.update({ cz_attribution_event_id: id }, { status: 'skipped', response_body: 'Daily cap reached' });
      return;
    }

    const macros: Record<string, string> = {
      click_id: attribution?.click_id ?? '',
      event: row.event,
      payout: Number(row.payout_usd).toFixed(2),
      user_id: row.cz_user_id,
      event_id: row.cz_attribution_event_id,
      status: 'approved',
    };
    for (const k of PASSTHROUGH_PARAMS) macros[k] = attribution?.params?.[k] ?? '';

    let result;
    if (row.destination === 'appsflyer') {
      result = await this.postback.sendToAppsflyer({
        appsflyer_id: attribution?.appsflyer_id ?? '',
        customer_user_id: row.cz_user_id,
        platform: attribution?.platform ?? null,
        event_name: row.event,
        payout_usd: Number(row.payout_usd),
        click_id: attribution?.click_id ?? null,
        event_time: row.created_at,
      });
    } else if (source.postback_url_template) {
      result = await this.postback.sendToPartner(source.postback_url_template, source.postback_method, macros);
    } else {
      await this.events.update({ cz_attribution_event_id: id }, { status: 'skipped', response_body: 'No postback URL' });
      return;
    }

    await this.events.update(
      { cz_attribution_event_id: id },
      {
        status: result.ok ? 'sent' : 'failed',
        attempts: row.attempts + 1,
        request_url: result.url,
        response_code: result.code,
        response_body: result.body,
        sent_at: result.ok ? new Date() : null,
      },
    );
  }

  private destinationFor(source: TrafficSource | null, attribution: UserAttribution | null | undefined): AttributionDestination {
    if (!source) return 'none';
    if (source.type === 'mmp' && attribution?.appsflyer_id) return 'appsflyer';
    return source.postback_url_template ? 'partner_url' : 'none';
  }

  private async capReached(source: TrafficSource, nextPayout: number): Promise<boolean> {
    if (source.daily_cap_usd == null) return false;
    const start = new Date();
    start.setUTCHours(0, 0, 0, 0);
    const row = await this.events
      .createQueryBuilder('e')
      .select('COALESCE(SUM(e.payout_usd), 0)', 'sum')
      .where('e.source_id = :id', { id: source.cz_traffic_source_id })
      .andWhere("e.status = 'sent'")
      .andWhere('e.sent_at >= :start', { start })
      .getRawOne<{ sum: string }>();
    return Number(row?.sum ?? 0) + nextPayout > Number(source.daily_cap_usd);
  }

  private async resolveSource(dto: ReportAttributionDto): Promise<{ source: TrafficSource | null; unknown: boolean }> {
    const sources = await this.activeSources();
    if (dto.source_slug) {
      const bySlug = sources.find((s) => s.slug === dto.source_slug);
      return { source: bySlug ?? null, unknown: !bySlug };
    }
    const media = (dto.media_source ?? '').trim().toLowerCase();
    if (ORGANIC_MEDIA_SOURCES.has(media)) return { source: null, unknown: false };
    const byMedia = sources.find((s) => s.media_source?.toLowerCase() === media);
    return { source: byMedia ?? null, unknown: !byMedia };
  }

  private async flagClickReuse(row: UserAttribution): Promise<void> {
    const reused = await this.attributions
      .createQueryBuilder('a')
      .where('a.source_id = :source_id AND a.click_id = :click_id AND a.cz_user_id <> :cz_user_id', {
        source_id: row.source_id,
        click_id: row.click_id,
        cz_user_id: row.cz_user_id,
      })
      .getExists();
    if (reused) this.flag(row, 'CLICK_ID_REUSED');
  }

  /** A late source report: re-point the user's already-recorded events and send what is now enabled. */
  private async adoptSource(row: UserAttribution): Promise<void> {
    const source = (await this.activeSources()).find((s) => s.cz_traffic_source_id === row.source_id) ?? null;
    const pending = await this.events.find({ where: { cz_user_id: row.cz_user_id, status: In(['skipped', 'pending']) } });
    for (const event of pending) {
      await this.events.update(
        { cz_attribution_event_id: event.cz_attribution_event_id },
        {
          source_id: row.source_id,
          payout_usd: (source?.events[event.event]?.payout_usd ?? 0).toFixed(2),
          destination: this.destinationFor(source, row),
          status: 'pending',
        },
      );
      await this.deliver(event.cz_attribution_event_id, source, row);
    }
  }

  /** Keeps only c1..c5, as strings, 100 chars each; null when nothing is left. */
  private cleanParams(input: Record<string, unknown>): UserAttribution['params'] {
    const out: Partial<Record<PassthroughParam, string>> = {};
    for (const k of PASSTHROUGH_PARAMS) {
      const v = input[k];
      if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, 100);
    }
    return Object.keys(out).length ? out : null;
  }

  private flag(row: UserAttribution, flag: string): void {
    if (!row.flags.includes(flag)) row.flags = [...row.flags, flag];
  }
}
