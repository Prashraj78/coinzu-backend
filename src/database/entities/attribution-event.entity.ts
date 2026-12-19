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
import { AttributionEvent, TrafficSource } from './traffic-source.entity';

// sent: partner acknowledged. failed: will retry. skipped: tracked only (organic, disabled, capped). pending: queued.
export type AttributionEventStatus = 'pending' | 'sent' | 'failed' | 'skipped';
export type AttributionDestination = 'partner_url' | 'appsflyer' | 'none';

/** One row per user per lifecycle event: the funnel and the outbound postback log in one table. */
@Entity({ name: 'attribution_events' })
@Index(['cz_user_id', 'event'], { unique: true })
@Index(['source_id', 'created_at'])
@Index(['status', 'created_at'])
export class AttributionEventRecord {
  @PrimaryGeneratedColumn('uuid')
  cz_attribution_event_id: string;

  @Column({ type: 'uuid' })
  cz_user_id: string;

  @Column({ type: 'uuid', nullable: true })
  source_id: string | null;

  @ManyToOne(() => TrafficSource, { createForeignKeyConstraints: false, nullable: true })
  @JoinColumn({ name: 'source_id', referencedColumnName: 'cz_traffic_source_id' })
  source?: TrafficSource | null;

  @Column({ type: 'varchar', length: 30 })
  event: AttributionEvent;

  @Column({ type: 'numeric', precision: 10, scale: 2, default: 0 })
  payout_usd: string;

  @Column({ type: 'varchar', length: 20, default: 'none' })
  destination: AttributionDestination;

  @Column({ type: 'varchar', length: 10, default: 'skipped' })
  status: AttributionEventStatus;

  @Column({ type: 'int', default: 0 })
  attempts: number;

  @Column({ type: 'text', nullable: true })
  request_url: string | null;

  @Column({ type: 'int', nullable: true })
  response_code: number | null;

  /** Partner response body (truncated) or the skip reason. */
  @Column({ type: 'text', nullable: true })
  response_body: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  sent_at: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}
