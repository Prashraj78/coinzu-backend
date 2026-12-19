import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

// s2s: click id rides the Play install referrer and we call the partner's URL.
// mmp: AppsFlyer attributes the install; we send it in-app events, it posts back to the partner.
export type TrafficSourceType = 's2s' | 'mmp';

/** Every lifecycle event a source can be paid for, in funnel order. Each fires once per user. */
export const ATTRIBUTION_EVENTS = [
  'install',
  'signup',
  'email_verified',
  'kyc_verified',
  'first_offer',
  'offers_5',
  'offers_10',
  'offers_25',
  'first_redeem',
  'first_withdrawal',
  'second_withdrawal',
  'referral_1',
  'referral_5',
  'streak_7',
  'streak_30',
] as const;
export type AttributionEvent = (typeof ATTRIBUTION_EVENTS)[number];

export interface SourceEventConfig {
  enabled: boolean;
  /** USD we pay the source for this event. 0 = sent but free. */
  payout_usd: number;
}
export type SourceEventMap = Partial<Record<AttributionEvent, SourceEventConfig>>;

/** A partner that sends Coinzu installs and gets paid per event. Outbound mirror of `offerwall_partners`. */
@Entity({ name: 'traffic_sources' })
export class TrafficSource {
  @PrimaryGeneratedColumn('uuid')
  cz_traffic_source_id: string;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  /** URL-safe, unique. Carried in the install referrer as `cz_src=<slug>`. */
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 60 })
  slug: string;

  @Column({ type: 'varchar', length: 10, default: 's2s' })
  type: TrafficSourceType;

  /** AppsFlyer `media_source` this row owns (`mmp` only). */
  @Index({ unique: true, where: '"media_source" IS NOT NULL' })
  @Column({ type: 'varchar', length: 120, nullable: true })
  media_source: string | null;

  /** Partner URL with `{click_id}` `{event}` `{payout}` `{user_id}` `{event_id}` `{status}` macros. */
  @Column({ type: 'text', nullable: true })
  postback_url_template: string | null;

  @Column({ type: 'varchar', length: 10, default: 'get' })
  postback_method: 'get' | 'post';

  /** Which events are sent and what they pay. Missing key = tracked, never sent. */
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  events: SourceEventMap;

  /** Stops paid postbacks once today's sent payouts reach this. Null = no cap. */
  @Column({ type: 'numeric', precision: 10, scale: 2, nullable: true })
  daily_cap_usd: string | null;

  @Column({ type: 'boolean', default: true })
  is_active: boolean;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}
