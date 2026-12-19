import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { UserRole } from '../../common/auth/request-user.types';

export type UserStatus = 'active' | 'suspended' | 'banned' | 'deleted';
export type UserKycStatus =
  | 'none'
  | 'pending'
  | 'verified'
  | 'rejected'
  | 'manual_review';

export type UserAgeRange = '18-24' | '25-34' | '35-44' | '45-54+';
export type UserTier = 'silver' | 'gold' | 'platinum' | 'diamond';
export type UserSignupPlatform = 'app' | 'web';
export type ContactPlatform = 'telegram' | 'whatsapp' | 'skype' | 'discord';
export interface UserContact {
  platform: ContactPlatform;
  value: string;
}

/**
 * Push opt-outs the user controls. `false` mutes that category; anything
 * missing counts as opted in, so an untouched account receives everything.
 * `transaction` and `system` are always delivered and ignore this.
 */
export interface NotificationPreferences {
  announcement?: boolean;
  promotion?: boolean;
  reward?: boolean;
  /** Hold marketing back between the platform's quiet hours. Default on. */
  quiet_hours?: boolean;
}

@Entity({ name: 'users' })
export class User {
  @PrimaryGeneratedColumn('uuid')
  cz_user_id: string;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 255 })
  email: string;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 20, nullable: true })
  phone: string | null;

  // Not selected by default so a stray find() cannot leak the hash.
  @Column({ type: 'varchar', length: 255, nullable: true, select: false })
  password_hash: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  google_id: string | null;

  /** Telegram user id for Telegram sign-in (web). Such accounts carry a placeholder email. */
  @Column({ type: 'varchar', length: 32, nullable: true })
  telegram_id: string | null;

  /** Telegram linked by a non-Telegram account to prove channel membership; shareable across accounts. */
  @Column({ type: 'varchar', length: 32, nullable: true })
  telegram_member_id: string | null;

  /** Set while the last channel check found the user in it; cleared when they leave. */
  @Column({ type: 'timestamptz', nullable: true })
  telegram_joined_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  telegram_checked_at: Date | null;

  /** Web sign-ups get no welcome bonus and skip the face-duplicate check. */
  @Column({ type: 'varchar', length: 10, default: 'app' })
  signup_platform: UserSignupPlatform;

  /** Where to reach the user, picked on the web: one app plus the handle or number on it. */
  @Column({ type: 'jsonb', nullable: true })
  contact: UserContact | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  name: string | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  gender: string | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  age_range: UserAgeRange | null;

  @Column({ type: 'varchar', length: 2, nullable: true })
  country: string | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  avatar_url: string | null;

  /** Set when the picture is one from the avatar library; null for an uploaded or Google photo. */
  @Column({ type: 'uuid', nullable: true })
  avatar_id: string | null;

  /** The latest Google profile photo, kept so the user can switch back to it after picking an avatar. */
  @Column({ type: 'varchar', length: 500, nullable: true })
  google_avatar_url: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  interests: string[];

  @Column({ type: 'varchar', length: 60, nullable: true })
  primary_goal: string | null;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 12 })
  referral_code: string;

  @Column({ type: 'uuid', nullable: true })
  referred_by: string | null;

  @Column({ type: 'varchar', length: 20, default: 'silver' })
  tier: UserTier;

  @Column({ type: 'varchar', length: 20, default: 'none' })
  kyc_status: UserKycStatus;

  @Column({ type: 'int', default: 0 })
  profile_completion_pct: number;

  @Column({ type: 'varchar', length: 20, default: 'user' })
  role: UserRole;

  @Column({ type: 'varchar', length: 20, default: 'active' })
  status: UserStatus;

  @Column({ type: 'boolean', default: false })
  onboarding_completed: boolean;

  @Column({ type: 'boolean', default: false })
  notifications_enabled: boolean;

  /** Per-category push opt-outs. A missing key means opted in. */
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  notification_preferences: NotificationPreferences;

  @Column({ type: 'timestamptz', nullable: true })
  email_verified_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  phone_verified_at: Date | null;

  // Server-computed fraud aggregate across the user's devices (MAX of device
  // risk_score). select:false so it never leaks into GET /users/me.
  @Column({ type: 'int', default: 0, select: false })
  fraud_score: number;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb", select: false })
  fraud_flags: string[];

  // Distinct IPs this account was seen from, newest first, last 10. Admin only, like the fraud fields.
  @Column({ type: 'jsonb', default: () => "'[]'::jsonb", select: false })
  ip_history: string[];

  // When each distinct IP was first seen (ISO string), newest first, last 50. The IP-churn rule reads this.
  @Column({ type: 'jsonb', default: () => "'[]'::jsonb", select: false })
  ip_events: { ip: string; ts: string }[];

  @Column({ type: 'int', default: 0, select: false })
  distinct_ip_count: number;

  @Column({ type: 'timestamptz', nullable: true })
  last_login_at: Date | null;

  // Last signed-in request, written at most every few minutes by JwtAuthGuard.
  @Column({ type: 'timestamptz', nullable: true })
  last_active_at: Date | null;

  // Set when the user soft-deletes their own account (status -> 'deleted').
  // The row and its data stay; the admin hard delete is what wipes everything.
  @Column({ type: 'timestamptz', nullable: true })
  deleted_at: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}
