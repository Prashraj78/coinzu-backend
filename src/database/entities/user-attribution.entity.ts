/** Extra values a partner may append to the tracking link and get back in every postback. */
export const PASSTHROUGH_PARAMS = ['c1', 'c2', 'c3', 'c4', 'c5'] as const;
export type PassthroughParam = (typeof PASSTHROUGH_PARAMS)[number];

import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { TrafficSource } from './traffic-source.entity';

/** Where one user came from. One row per user; `source_id` null means organic. */
@Entity({ name: 'user_attributions' })
export class UserAttribution {
  @PrimaryGeneratedColumn('uuid')
  cz_user_attribution_id: string;

  @Index({ unique: true })
  @Column({ type: 'uuid' })
  cz_user_id: string;

  @Index()
  @Column({ type: 'uuid', nullable: true })
  source_id: string | null;

  @ManyToOne(() => TrafficSource, { createForeignKeyConstraints: false, nullable: true })
  @JoinColumn({ name: 'source_id', referencedColumnName: 'cz_traffic_source_id' })
  source?: TrafficSource | null;

  /** Partner's click id (`cz_click` referrer param or AppsFlyer `af_sub1`). */
  @Index()
  @Column({ type: 'varchar', length: 255, nullable: true })
  click_id: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  appsflyer_id: string | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  media_source: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  campaign: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  adset: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  ad: string | null;

  @Column({ type: 'varchar', length: 10, nullable: true })
  platform: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  install_time: Date | null;

  /** e.g. CLICK_ID_REUSED, SOURCE_INACTIVE, SOURCE_UNKNOWN. */
  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  flags: string[];

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  raw: Record<string, unknown>;

  /** Partner pass-through values c1..c5 from the tracking link; echoed as {c1}..{c5} in postbacks. */
  @Column({ type: 'jsonb', nullable: true })
  params: Partial<Record<PassthroughParam, string>> | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}
