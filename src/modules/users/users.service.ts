import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { Repository } from 'typeorm';
import { User, UserStatus } from '../../database/entities/user.entity';
import { blockedUsers } from '../../common/guards/jwt-auth.guard';
import { CzUserErrorCodes } from '../../common/errors/error.constants';
import { generateReferralCode } from '../../common/utils/random.util';
import { toSkipTake } from '../../common/utils/pagination.util';
import {
  extractRequestIp,
  resolveCountryFromRequestHeaders, isLoopbackIp, signupMethodOf, signupMethodSql } from '../../common/utils/device-platform.util';
import { GeoLookupExternal } from '../../external/geo-lookup.external';
import { RekognitionFaceExternal } from '../../external/rekognition-face.external';
import { TelegramExternal } from '../../external/telegram.external';
import { TelegramAuthExternal } from '../../external/telegram-auth.external';
import type { DevicePlatformType } from '../../database/entities/user-device.entity';
import { TelegramLinkDto } from './dto/telegram-link.dto';
import type { Request } from 'express';
import { WalletService } from '../wallet/wallet.service';
import { SettingsService } from '../settings/settings.service';
import { SettingKeys } from '../settings/setting.keys';
import { ReferralRulesService } from '../referrals/referral-rules.service';
import { AdminListUsersDto } from './dto/admin-list-users.dto';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { OnboardingInfoDto } from './dto/onboarding-info.dto';
import { OnboardingInterestsDto } from './dto/onboarding-interests.dto';
import { AchievementsService } from '../achievements/achievements.service';
import { UpdateNotificationPreferencesDto } from './dto/notification-preferences.dto';
import { OnboardingGoalDto } from './dto/onboarding-goal.dto';
import { OnboardingContactsDto } from './dto/onboarding-contacts.dto';
import { OnboardingPermissionsDto } from './dto/onboarding-permissions.dto';
import { SetAvatarDto } from './dto/set-avatar.dto';
import { AvatarsService } from '../avatars/avatars.service';
import { Env } from '../../common/config/env';

const BCRYPT_ROUNDS = 12;

/** Fields that count toward profile_completion_pct on the profile screen. */
const PROFILE_FIELDS: Array<keyof User> = [
  'name',
  'gender',
  'age_range',
  'country',
  'avatar_url',
  'email_verified_at',
  'primary_goal',
];

// A confirmed channel membership is re-checked with Telegram once it is this old.
const TELEGRAM_RECHECK_MS = 6 * 60 * 60 * 1000;

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly users: Repository<User>,
    private readonly walletService: WalletService,
    private readonly referralRulesService: ReferralRulesService,
    private readonly achievementsService: AchievementsService,
    private readonly geoLookup: GeoLookupExternal,
    private readonly settingsService: SettingsService,
    private readonly avatarsService: AvatarsService,
    private readonly face: RekognitionFaceExternal,
    private readonly telegram: TelegramExternal,
    private readonly telegramAuth: TelegramAuthExternal,
  ) {}

  /** Whether this request comes through a VPN / proxy / Tor / datacenter IP. Unknown or local IPs never block. */
  async networkCheck(req: Request): Promise<{ blocked: boolean }> {
    const ip = extractRequestIp(req);
    if (!Env.networkBlockEnabled || !ip || isLoopbackIp(ip)) return { blocked: false };
    const geo = await this.geoLookup.lookup(ip);
    return { blocked: geo.is_vpn };
  }

  /**
   * Web users must be in the Coinzu Telegram channel. A confirmed membership is trusted for
   * TELEGRAM_RECHECK_MS; otherwise Telegram is asked again. A failed check counts as joined so
   * a Telegram outage never locks anyone out.
   */
  async telegramStatus(cz_user_id: string, platform: DevicePlatformType) {
    const required = platform === 'web' && !!Env.telegram.channelId;
    const user = await this.users.findOne({
      where: { cz_user_id },
      select: { cz_user_id: true, telegram_id: true, telegram_member_id: true, telegram_joined_at: true, telegram_checked_at: true },
    });
    const memberId = user?.telegram_member_id ?? user?.telegram_id ?? null;
    const status = { required, linked: !!memberId, joined: false, channel_url: Env.telegram.channelUrl };
    if (!user || !memberId) return status;

    const fresh = user.telegram_checked_at && Date.now() - user.telegram_checked_at.getTime() < TELEGRAM_RECHECK_MS;
    if (user.telegram_joined_at && fresh) return { ...status, joined: true };
    if (!required) return { ...status, joined: !!user.telegram_joined_at };

    const member = await this.telegram.isChannelMember(memberId);
    if (member === null) return { ...status, joined: true };
    await this.users.update(cz_user_id, {
      telegram_checked_at: new Date(),
      telegram_joined_at: member ? (user.telegram_joined_at ?? new Date()) : null,
    });
    return { ...status, joined: member };
  }

  /** Links the Telegram a Google/email user signs into, so their channel membership can be checked. */
  async linkTelegram(cz_user_id: string, dto: TelegramLinkDto, platform: DevicePlatformType, req: Request) {
    const profile = await this.telegramAuth.profileFrom(dto);
    await this.users.update(cz_user_id, {
      telegram_member_id: profile.telegram_id,
      telegram_joined_at: null,
      telegram_checked_at: null,
    });
    const user = await this.getOrFail(cz_user_id);
    // Connecting Telegram also answers the web's "how can we reach you" step.
    if (!user.contact) {
      await this.saveOnboardingContacts(
        cz_user_id,
        { contact_platform: 'telegram', contact_value: profile.username ? `@${profile.username}` : profile.telegram_id },
        req,
      );
    }
    return this.telegramStatus(cz_user_id, platform);
  }

  async create(dto: CreateUserDto): Promise<User> {
    const email = dto.email.toLowerCase().trim();
    const existing = await this.users.findOne({ where: { email } });
    if (existing) {
      throw new ConflictException({
        cz_error_code: CzUserErrorCodes.EMAIL_ALREADY_REGISTERED,
      });
    }

    const user = this.users.create({
      email,
      password_hash: dto.password
        ? await bcrypt.hash(dto.password, BCRYPT_ROUNDS)
        : null,
      google_id: dto.google_id ?? null,
      name: dto.name ?? null,
      avatar_url: dto.avatar_url ?? null,
      referral_code: await this.nextReferralCode(),
      role: 'user',
      status: 'active',
      email_verified_at: dto.email_verified ? new Date() : null,
      signup_platform: dto.signup_platform ?? 'app',
      telegram_id: dto.telegram_id ?? null,
    });
    user.profile_completion_pct = this.completionPercent(user);

    const saved = await this.users.save(user);
    await this.walletService.createWallet(saved.cz_user_id);
    return saved;
  }

  findById(cz_user_id: string): Promise<User | null> {
    return this.users.findOne({ where: { cz_user_id } });
  }

  /**
   * The profile for GET /users/me — selects only the columns the UserDto exposes
   * instead of the whole row, so the payload stays small and the query is a lean
   * PK lookup. profile_completion_pct is computed, so it is set after load.
   */
  async getProfile(cz_user_id: string): Promise<User> {
    const user = await this.users.findOne({
      where: { cz_user_id },
      select: {
        cz_user_id: true,
        email: true,
        phone: true,
        google_id: true,
        signup_platform: true,
        contact: true,
        name: true,
        gender: true,
        age_range: true,
        country: true,
        avatar_url: true,
        avatar_id: true,
        google_avatar_url: true,
        interests: true,
        primary_goal: true,
        referral_code: true,
        referred_by: true,
        tier: true,
        kyc_status: true,
        role: true,
        status: true,
        onboarding_completed: true,
        notifications_enabled: true,
        email_verified_at: true,
        phone_verified_at: true,
        last_login_at: true,
        last_active_at: true,
        created_at: true,
        updated_at: true,
      },
    });
    if (!user) {
      throw new NotFoundException({
        cz_error_code: CzUserErrorCodes.USER_NOT_FOUND,
      });
    }
    user.profile_completion_pct = this.completionPercent(user);
    return user;
  }

  findByEmail(email: string): Promise<User | null> {
    return this.users.findOne({
      where: { email: email.toLowerCase().trim() },
    });
  }

  /** Includes password_hash, which is not selected by default. */
  findByEmailWithSecret(email: string): Promise<User | null> {
    return this.users.findOne({
      where: { email: email.toLowerCase().trim() },
      select: [
        'cz_user_id',
        'email',
        'password_hash',
        'phone',
        'name',
        'avatar_url',
        'referral_code',
        'tier',
        'kyc_status',
        'role',
        'status',
        'onboarding_completed',
        'profile_completion_pct',
        'email_verified_at',
      ],
    });
  }

  findByGoogleId(google_id: string): Promise<User | null> {
    return this.users.findOne({ where: { google_id } });
  }

  findByTelegramId(telegram_id: string): Promise<User | null> {
    return this.users.findOne({ where: { telegram_id } });
  }

  findByReferralCode(referral_code: string): Promise<User | null> {
    return this.users.findOne({
      where: { referral_code: referral_code.toUpperCase().trim() },
    });
  }

  async getOrFail(cz_user_id: string): Promise<User> {
    const user = await this.findById(cz_user_id);
    if (!user) {
      throw new NotFoundException({
        cz_error_code: CzUserErrorCodes.USER_NOT_FOUND,
      });
    }
    return user;
  }

  /**
   * The user-level fraud aggregate (MAX of device risk_score + union of flags).
   * Both columns are select:false so they never leak on GET /users/me — this
   * reads them explicitly for the admin detail page only.
   */
  async getFraudSummary(cz_user_id: string): Promise<{
    fraud_score: number;
    fraud_flags: string[];
    ip_history: string[];
    ip_events: { ip: string; ts: string }[];
    distinct_ip_count: number;
  }> {
    const row = await this.users
      .createQueryBuilder('u')
      .select(['u.fraud_score', 'u.fraud_flags', 'u.ip_history', 'u.ip_events', 'u.distinct_ip_count'])
      .where('u.cz_user_id = :cz_user_id', { cz_user_id })
      .getOne();
    return {
      fraud_score: row?.fraud_score ?? 0,
      fraud_flags: row?.fraud_flags ?? [],
      ip_history: row?.ip_history ?? [],
      ip_events: row?.ip_events ?? [],
      distinct_ip_count: row?.distinct_ip_count ?? 0,
    };
  }

  /**
   * Hard-deletes a user and every row that references them, by email, in one
   * transaction. There are no ON DELETE cascades on the user id, so each child
   * table is cleared explicitly and the users row goes last. Mirrors the
   * scripts/delete-user.ts maintenance utility; the admin delete endpoint calls
   * this. Irreversible — the caller is trusted (admin-only route).
   */
  async hardDelete(by: {
    email?: string;
    telegram_id?: string;
  }): Promise<{ cz_user_id: string; email: string; telegram_id: string | null }> {
    const found = by.telegram_id
      ? await this.findByTelegramId(by.telegram_id)
      : await this.findByEmail(by.email ?? '');
    if (!found) {
      throw new NotFoundException({
        cz_error_code: CzUserErrorCodes.USER_NOT_FOUND,
      });
    }
    const userId = found.cz_user_id;

    // Tables keyed by user_id; created_by tables are admin-authored content and
    // are detached (nulled) rather than deleted. Kept in sync with delete-user.ts.
    const userIdTables = [
      'daily_checkins',
      'daily_chest_claims',
      'gift_card_orders',
      'kyc_verifications',
      'lucky_draw_entries',
      'lucky_draw_winners',
      'notifications',
      'offer_clicks',
      'offerwall_postbacks',
      'push_campaign_events',
      'quiz_attempts',
      'reward_plays',
      'scratch_card_grants',
      'scratch_history',
      'spin_history',
      'support_tickets',
      'user_achievements',
      'user_challenge_progress',
      'wallet_transactions',
      'withdrawal_requests',
    ];
    const czUserIdTables = ['user_devices', 'user_streaks', 'wallets'];
    const createdByTables = ['push_campaigns', 'push_templates'];

    await this.users.manager.transaction(async (tx) => {
      for (const table of userIdTables) {
        await tx.query(`DELETE FROM "${table}" WHERE user_id = $1`, [userId]);
      }
      for (const table of czUserIdTables) {
        await tx.query(`DELETE FROM "${table}" WHERE cz_user_id = $1`, [userId]);
      }
      for (const table of createdByTables) {
        await tx.query(
          `UPDATE "${table}" SET created_by = NULL WHERE created_by = $1`,
          [userId],
        );
      }
      // Detach anyone this user referred so the users row can go.
      await tx.query('UPDATE users SET referred_by = NULL WHERE referred_by = $1', [
        userId,
      ]);
      await tx.query('DELETE FROM users WHERE cz_user_id = $1', [userId]);
    });

    // Faces live in the Rekognition collection, not the DB — remove them too so
    // a recreated account never collides with this user's own orphaned face.
    await this.face.deleteUserFaces(userId);

    return { cz_user_id: userId, email: found.email, telegram_id: found.telegram_id };
  }

  /**
   * The in-app "Delete account" action: a soft delete. The row and its data
   * are kept; the account is marked deleted so login is refused (auth only
   * lets `active` through). The irreversible wipe stays admin-only
   * (`hardDelete`).
   */
  async deactivateSelf(
    cz_user_id: string,
  ): Promise<{ cz_user_id: string; email: string; status: UserStatus }> {
    const user = await this.getOrFail(cz_user_id);
    if (user.status !== 'deleted') {
      await this.users.update(
        { cz_user_id },
        { status: 'deleted', deleted_at: new Date() },
      );
      // Free the device so its hardware_id no longer blocks a fresh registration.
      await this.releaseDevices(cz_user_id);
    }
    return { cz_user_id, email: user.email, status: 'deleted' };
  }

  /** Removes a user's device rows so their hardware_id stops blocking the
   * one-account-per-device check once the account is gone or banned. */
  private async releaseDevices(cz_user_id: string): Promise<void> {
    await this.users.manager.query(
      'DELETE FROM "user_devices" WHERE cz_user_id = $1',
      [cz_user_id],
    );
  }

  async updateProfile(
    cz_user_id: string,
    dto: UpdateProfileDto,
  ): Promise<User> {
    const user = await this.getOrFail(cz_user_id);
    if (dto.name !== undefined) user.name = dto.name;
    if (dto.gender !== undefined) user.gender = dto.gender;
    if (dto.age_range !== undefined) user.age_range = dto.age_range;
    if (dto.country !== undefined) user.country = dto.country;
    if (dto.avatar_url !== undefined) user.avatar_url = dto.avatar_url;
    if (dto.interests !== undefined) user.interests = dto.interests;
    if (dto.phone !== undefined) {
      const owner = await this.users.findOne({ where: { phone: dto.phone } });
      if (owner && owner.cz_user_id !== cz_user_id) {
        throw new ConflictException({
          cz_error_code: CzUserErrorCodes.PHONE_ALREADY_LINKED,
        });
      }
      user.phone = dto.phone;
    }
    user.profile_completion_pct = this.completionPercent(user);
    return this.saveWithoutSecret(user);
  }

  /** Profile picture from the avatar library, or back to the Google photo. */
  async setAvatar(cz_user_id: string, dto: SetAvatarDto): Promise<User> {
    if (!dto.cz_avatar_id === !dto.use_google) {
      throw new BadRequestException({ cz_error_code: CzUserErrorCodes.AVATAR_CHOICE_REQUIRED });
    }
    const user = await this.getOrFail(cz_user_id);
    if (dto.cz_avatar_id) {
      const avatar = await this.avatarsService.getActiveOrFail(dto.cz_avatar_id);
      user.avatar_id = avatar.cz_avatar_id;
      user.avatar_url = avatar.image_url;
    } else {
      if (!user.google_avatar_url) {
        throw new NotFoundException({ cz_error_code: CzUserErrorCodes.GOOGLE_PHOTO_UNAVAILABLE });
      }
      user.avatar_id = null;
      user.avatar_url = user.google_avatar_url;
    }
    user.profile_completion_pct = this.completionPercent(user);
    return this.saveWithoutSecret(user);
  }

  /** Keeps the latest Google photo on file; it becomes the picture only when the user has none yet. */
  async syncGooglePhoto(user: User, picture: string | null): Promise<void> {
    if (!picture || picture === user.google_avatar_url) return;
    const patch: Partial<User> = { google_avatar_url: picture };
    if (!user.avatar_url) patch.avatar_url = picture;
    await this.users.update({ cz_user_id: user.cz_user_id }, patch);
    Object.assign(user, patch);
  }

  async saveOnboardingInfo(
    cz_user_id: string,
    dto: OnboardingInfoDto,
    req: Request,
  ): Promise<User> {
    const user = await this.getOrFail(cz_user_id);
    user.name = dto.name;
    user.gender = dto.gender;
    user.age_range = dto.age_range;
    // Country is server-derived, never trusted from the client — same as the
    // device row and Rewardtym: edge header first, then IP geo, else leave it.
    const country = await this.resolveCountry(req);
    if (country) user.country = country;
    user.profile_completion_pct = this.completionPercent(user);
    return this.saveWithoutSecret(user);
  }

  /** ISO country from a request: CDN edge header first, then IP geo, else null. */
  private async resolveCountry(req: Request): Promise<string | null> {
    const fromHeader = resolveCountryFromRequestHeaders(req);
    if (fromHeader) return fromHeader;
    const ip = extractRequestIp(req);
    if (!ip) return null;
    // Local dev only: a loopback caller has no country, so look up this machine's own public IP instead.
    const local = !Env.isProduction && isLoopbackIp(ip);
    const geo = await this.geoLookup.lookup(local ? '' : ip);
    return geo.country_code;
  }

  async saveOnboardingPermissions(
    cz_user_id: string,
    dto: OnboardingPermissionsDto,
  ): Promise<User> {
    await this.users.update(
      { cz_user_id },
      { notifications_enabled: dto.notifications_enabled },
    );
    return this.getOrFail(cz_user_id);
  }

  /**
   * Merges the categories the user changed into what is already stored, so a
   * screen that only sends one toggle never wipes the others.
   */
  async updateNotificationPreferences(
    cz_user_id: string,
    dto: UpdateNotificationPreferencesDto,
  ): Promise<User> {
    const user = await this.getOrFail(cz_user_id);
    const { notifications_enabled, ...categories } = dto;
    user.notification_preferences = {
      ...user.notification_preferences,
      ...categories,
    };
    if (notifications_enabled !== undefined) {
      user.notifications_enabled = notifications_enabled;
    }
    return this.saveWithoutSecret(user);
  }

  async saveOnboardingInterests(
    cz_user_id: string,
    dto: OnboardingInterestsDto,
  ): Promise<User> {
    await this.users.update({ cz_user_id }, { interests: dto.interests });
    return this.getOrFail(cz_user_id);
  }

  /** Last onboarding step — picking a goal completes account setup. */
  async saveOnboardingGoal(
    cz_user_id: string,
    dto: OnboardingGoalDto,
  ): Promise<User> {
    const user = await this.getOrFail(cz_user_id);
    user.primary_goal = dto.primary_goal;
    return this.completeOnboarding(user);
  }

  /** The web's only setup step: where to reach the user, then setup is done. Also used to change it later. */
  async saveOnboardingContacts(
    cz_user_id: string,
    dto: OnboardingContactsDto,
    req: Request,
  ): Promise<User> {
    const value = dto.contact_value.trim();
    if (!value) {
      throw new BadRequestException({
        cz_error_code: CzUserErrorCodes.CONTACT_REQUIRED,
      });
    }
    const user = await this.getOrFail(cz_user_id);
    user.contact = { platform: dto.contact_platform, value };
    // The web skips the app's info step, which is where country is normally set; derive it here the same way.
    const country = await this.resolveCountry(req);
    if (country) user.country = country;
    return this.completeOnboarding(user);
  }

  private async completeOnboarding(user: User): Promise<User> {
    // Conditional flip so a double submit can't pay the welcome bonus twice.
    const { affected } = await this.users.update(
      { cz_user_id: user.cz_user_id, onboarding_completed: false },
      { onboarding_completed: true },
    );
    user.onboarding_completed = true;
    user.profile_completion_pct = this.completionPercent(user);
    const saved = await this.saveWithoutSecret(user);
    if (affected && user.signup_platform === 'app') {
      await this.creditWelcomeBonus(user.cz_user_id);
    }
    await this.referralRulesService.award(user.cz_user_id, 'onboarding_completed');
    await this.achievementsService.trackProgress(user.cz_user_id, 'onboarding_completed');
    return saved;
  }

  private async creditWelcomeBonus(cz_user_id: string): Promise<void> {
    const gems = await this.settingsService.getNumber(
      SettingKeys.WELCOME_BONUS_GEMS,
    );
    if (gems <= 0) return;
    await this.walletService.credit({
      user_id: cz_user_id,
      currency: 'gem',
      amount: Math.floor(gems),
      type: 'earn',
      source_type: 'welcome_bonus',
      note: 'Welcome bonus',
    });
  }

  async markEmailVerified(cz_user_id: string): Promise<User> {
    const user = await this.getOrFail(cz_user_id);
    const wasVerified = user.email_verified_at !== null;
    user.email_verified_at = new Date();
    user.profile_completion_pct = this.completionPercent(user);
    const saved = await this.saveWithoutSecret(user);
    if (!wasVerified) {
      await this.referralRulesService.award(cz_user_id, 'email_verified');
    }
    return saved;
  }

  async setReferredBy(cz_user_id: string, referrer_id: string): Promise<void> {
    await this.users.update({ cz_user_id }, { referred_by: referrer_id });
  }

  async setKycStatus(
    cz_user_id: string,
    kyc_status: User['kyc_status'],
  ): Promise<void> {
    await this.users.update({ cz_user_id }, { kyc_status });
  }

  /** Blocks an account. Login and token refresh are refused for any non-active status. */
  async ban(cz_user_id: string): Promise<void> {
    await this.users.update({ cz_user_id }, { status: 'banned' });
    blockedUsers.add(cz_user_id);
    // Free the device so a banned account's hardware_id doesn't block re-registration.
    await this.releaseDevices(cz_user_id);
  }

  /** Admin block / restore. The in-memory list makes it bite on the user's very next request. */
  async setStatusByAdmin(
    cz_user_id: string,
    status: 'active' | 'suspended' | 'banned',
  ): Promise<{ cz_user_id: string; status: string }> {
    const result = await this.users.update({ cz_user_id }, { status });
    if (!result.affected) {
      throw new NotFoundException({ cz_error_code: CzUserErrorCodes.USER_NOT_FOUND });
    }
    if (status === 'active') blockedUsers.delete(cz_user_id);
    else blockedUsers.add(cz_user_id);
    return { cz_user_id, status };
  }

  async touchLastLogin(cz_user_id: string): Promise<void> {
    await this.users.update({ cz_user_id }, { last_login_at: new Date() });
  }

  async setPassword(cz_user_id: string, password: string): Promise<void> {
    const password_hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    await this.users.update({ cz_user_id }, { password_hash });
  }

  /** Admin table: every user with their wallet balance, newest first. */
  async listAllAdmin(query: AdminListUsersDto) {
    const { skip, take } = toSkipTake(query.page, query.limit);

    const builder = this.users
      .createQueryBuilder('u')
      .select([
        'u.cz_user_id',
        'u.email',
        'u.name',
        'u.phone',
        'u.avatar_url',
        'u.tier',
        'u.kyc_status',
        'u.status',
        'u.role',
        'u.country',
        'u.referral_code',
        'u.signup_platform',
        // Telegram accounts: the admin list shows their t.me profile instead of the placeholder email.
        'u.telegram_id',
        'u.google_id',
        'u.contact',
        'u.created_at',
        'u.last_login_at',
        'u.last_active_at',
        // select:false columns — pulled in explicitly for the admin risk badge.
        'u.fraud_score',
        'u.fraud_flags',
      ])
      // Most recently active first; never-active accounts after them, newest first.
      .orderBy('u.last_active_at', 'DESC', 'NULLS LAST')
      .addOrderBy('u.created_at', 'DESC')
      .skip(skip)
      .take(take);

    if (query.search) {
      builder.andWhere(
        "(u.email ILIKE :search OR u.name ILIKE :search OR u.phone ILIKE :search OR u.telegram_id ILIKE :search OR u.contact->>'value' ILIKE :search)",
        { search: `%${query.search}%` },
      );
    }
    if (query.status === 'blocked') {
      builder.andWhere("u.status IN ('suspended', 'banned')");
    } else if (query.status) {
      builder.andWhere('u.status = :status', { status: query.status });
    }
    if (query.kyc_status) {
      builder.andWhere('u.kyc_status = :kyc_status', {
        kyc_status: query.kyc_status,
      });
    }
    if (query.tier) {
      builder.andWhere('u.tier = :tier', { tier: query.tier });
    }
    if (query.signup_platform) {
      builder.andWhere('u.signup_platform = :signup_platform', {
        signup_platform: query.signup_platform,
      });
    }
    if (query.signup_method) {
      builder.andWhere(signupMethodSql(query.signup_method, 'u'));
    }
    if (query.country) {
      builder.andWhere('u.country = :country', { country: query.country });
    }
    if (query.medal) {
      builder.andWhere(
        `u.cz_user_id IN (
           SELECT ua.user_id FROM user_achievements ua
           JOIN achievements a ON a.cz_achievement_id = ua.achievement_id
           WHERE a.slug = :medal AND ua.unlocked_at IS NOT NULL
         )`,
        { medal: query.medal },
      );
    }
    if (query.date_from) {
      builder.andWhere('u.created_at >= :date_from', {
        date_from: query.date_from,
      });
    }
    if (query.date_end) {
      builder.andWhere("u.created_at < (:date_end::date + interval '1 day')", {
        date_end: query.date_end,
      });
    }

    const [users, total] = await builder.getManyAndCount();

    const ids = users.map((u) => u.cz_user_id);
    const [balances, medals] = await Promise.all([
      this.walletService.getBalances(ids),
      this.achievementsService.currentMedals(ids),
    ]);

    const data = users.map((u) => {
      const { created_at, ...rest } = u;
      const wallet = balances.get(u.cz_user_id);
      return {
        ...rest,
        joined_at: created_at,
        signup_method: signupMethodOf(u),
        coin_balance: wallet?.coin_balance ?? 0,
        gem_balance: wallet?.gem_balance ?? 0,
        /** Rarest medal they hold, for the row's badge. Null when none. */
        medal: medals.get(u.cz_user_id) ?? null,
        /** User-level fraud aggregate for the row's risk badge. */
        fraud_score: u.fraud_score ?? 0,
        fraud_flags: u.fraud_flags ?? [],
      };
    });

    return { data, total };
  }

  /** save() re-attaches password_hash (as null) even though select:false keeps it off find(). */
  private async saveWithoutSecret(user: User): Promise<User> {
    const saved = await this.users.save(user);
    delete (saved as { password_hash?: string | null }).password_hash;
    return saved;
  }

  private completionPercent(user: User): number {
    const filled = PROFILE_FIELDS.filter((field) => Boolean(user[field]));
    return Math.round((filled.length / PROFILE_FIELDS.length) * 100);
  }

  /** Retries until the random code is free; collisions are very rare. */
  private async nextReferralCode(): Promise<string> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = generateReferralCode();
      const taken = await this.users.findOne({
        where: { referral_code: code },
      });
      if (!taken) return code;
    }
    return generateReferralCode(12);
  }
}
