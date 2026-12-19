import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import * as jwt from 'jsonwebtoken';
import type { Request } from 'express';
import { Env } from '../../common/config/env';
import {
  CzAuthErrorCodes,
  CzUserErrorCodes,
} from '../../common/errors/error.constants';
import type { RequestUser } from '../../common/auth/request-user.types';
import { User, UserSignupPlatform, UserStatus } from '../../database/entities/user.entity';
import { RegisterDeviceDto } from '../users/dto/register-device.dto';
import { TelegramLoginDto } from './dto/telegram-login.dto';
import { TELEGRAM_EMAIL_DOMAIN, TelegramAuthExternal } from '../../external/telegram-auth.external';
import { UsersService } from '../users/users.service';
import { UserDevicesService } from '../users/user-devices.service';
import { ReferralsService } from '../referrals/referrals.service';
import { EmailVerificationService } from './email-verification.service';
import { LinkTokenService } from './link-token.service';
import { PasswordResetService } from './password-reset.service';
import { GoogleAuthExternal } from '../../external/google-auth.external';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshDto } from './dto/refresh.dto';
import { GoogleLoginDto } from './dto/google-login.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { VerifyEmailLinkDto } from './dto/verify-email-link.dto';
import { AttributionService } from '../attribution/attribution.service';
import { resolveDevicePlatform } from '../../common/utils/device-platform.util';

interface TokenPair {
  access_token: string;
  refresh_token: string;
}

interface RefreshPayload {
  cz_user_id: string;
  token_type: string;
}

function signupPlatform(device?: RegisterDeviceDto): UserSignupPlatform {
  return device?.platform_type === 'web' ? 'web' : 'app';
}

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly userDevicesService: UserDevicesService,
    private readonly referralsService: ReferralsService,
    private readonly emailVerificationService: EmailVerificationService,
    private readonly linkTokens: LinkTokenService,
    private readonly passwordResetService: PasswordResetService,
    private readonly googleAuth: GoogleAuthExternal,
    private readonly telegramAuth: TelegramAuthExternal,
    private readonly attributionService: AttributionService,
  ) {}

  async register(dto: RegisterDto, req: Request) {
    // A registration collides with an existing email only once that account is
    // verified. An unverified row is a half-finished signup, so we let this
    // attempt take it over: refresh the password and resend the verify link.
    const existing = await this.usersService.findByEmail(dto.email);
    if (existing?.email_verified_at) {
      throw new ConflictException({
        cz_error_code: CzUserErrorCodes.EMAIL_ALREADY_REGISTERED,
      });
    }

    // One account per physical device: block before creating anything if this
    // device already belongs to someone else. `existing` (an unverified signup
    // being taken over) is allowed to keep its own device.
    if (dto.device) {
      await this.userDevicesService.assertDeviceNotTaken(
        dto.device.hardware_id,
        existing?.cz_user_id,
      );
    }

    let user: User;
    if (existing) {
      await this.usersService.setPassword(existing.cz_user_id, dto.password);
      user = existing;
    } else {
      user = await this.usersService.create({
        email: dto.email,
        password: dto.password,
        name: dto.name,
        signup_platform: signupPlatform(dto.device),
      });
      await this.attributionService.onSignup(user.cz_user_id, dto.device?.attribution, devicePlatform(dto.device, req));
    }

    if (dto.referral_code) {
      await this.referralsService.attachReferrer(
        user.cz_user_id,
        dto.referral_code,
      );
    }

    if (dto.device) {
      await this.userDevicesService.upsert(user.cz_user_id, dto.device, req);
    }

    await this.emailVerificationService.sendVerifyLink(
      user.email,
      user.cz_user_id,
    );

    return { user: this.publicUser(user), ...this.issueTokens(user) };
  }

  async login(dto: LoginDto) {
    const user = await this.usersService.findByEmailWithSecret(dto.email);
    if (!user) {
      throw new UnauthorizedException({
        cz_error_code: CzAuthErrorCodes.INVALID_CREDENTIALS,
      });
    }
    if (!user.password_hash) {
      throw new UnauthorizedException({
        cz_error_code: CzAuthErrorCodes.PASSWORD_NOT_SET,
      });
    }

    const matches = await bcrypt.compare(dto.password, user.password_hash);
    if (!matches) {
      throw new UnauthorizedException({
        cz_error_code: CzAuthErrorCodes.INVALID_CREDENTIALS,
      });
    }
    this.assertLoginable(user.status);

    // The select above already covers every publicUser field — no re-fetch.
    await this.usersService.touchLastLogin(user.cz_user_id);
    return { user: this.publicUser(user), ...this.issueTokens(user) };
  }

  /** Signs in with a Google ID token, creating the account on first use. */
  async googleLogin(dto: GoogleLoginDto, req: Request) {
    const profile = await this.googleAuth.verifyIdToken(dto.id_token);

    let user = await this.usersService.findByGoogleId(profile.google_id);
    if (!user) user = await this.usersService.findByEmail(profile.email);

    // One account per physical device: block before creating anything when
    // this is a brand-new account on a device another account already owns.
    // An existing user re-signing-in keeps their own device (checked in upsert).
    if (!user && dto.device) {
      await this.userDevicesService.assertDeviceNotTaken(dto.device.hardware_id);
    }

    if (!user) {
      user = await this.usersService.create({
        email: profile.email,
        name: profile.name ?? undefined,
        google_id: profile.google_id,
        avatar_url: profile.avatar_url ?? undefined,
        email_verified: profile.email_verified,
        signup_platform: signupPlatform(dto.device),
      });
      await this.attributionService.onSignup(user.cz_user_id, dto.device?.attribution, devicePlatform(dto.device, req));
      if (dto.referral_code) {
        await this.referralsService.attachReferrer(
          user.cz_user_id,
          dto.referral_code,
        );
      }
    }

    this.assertLoginable(user.status);
    await this.usersService.syncGooglePhoto(user, profile.avatar_url ?? null);

    if (dto.device) {
      await this.userDevicesService.upsert(user.cz_user_id, dto.device, req);
    }

    await this.usersService.touchLastLogin(user.cz_user_id);
    return { user: this.publicUser(user), ...this.issueTokens(user) };
  }

  /**
   * Telegram Login sign-in (web, OIDC id_token). Telegram shares no email, so a new account gets a
   * placeholder on the reserved .invalid domain (never mailed) and its Telegram handle as the
   * contact, which also finishes its setup: no contact sheet for these users.
   */
  async telegramLogin(dto: TelegramLoginDto, req: Request) {
    const { referral_code, device } = dto;
    const profile = await this.telegramAuth.profileFrom(dto);

    let user = await this.usersService.findByTelegramId(profile.telegram_id);
    if (!user && device) {
      await this.userDevicesService.assertDeviceNotTaken(device.hardware_id);
    }
    if (!user) {
      user = await this.usersService.create({
        email: `tg${profile.telegram_id}@${TELEGRAM_EMAIL_DOMAIN}`,
        name: profile.name ?? undefined,
        avatar_url: profile.avatar_url ?? undefined,
        telegram_id: profile.telegram_id,
        signup_platform: signupPlatform(device),
      });
      await this.attributionService.onSignup(user.cz_user_id, device?.attribution, devicePlatform(device, req));
      if (referral_code) {
        await this.referralsService.attachReferrer(user.cz_user_id, referral_code);
      }
      user = await this.usersService.saveOnboardingContacts(
        user.cz_user_id,
        {
          contact_platform: 'telegram',
          contact_value: profile.username ? `@${profile.username}` : profile.telegram_id,
        },
        req,
      );
    }

    this.assertLoginable(user.status);
    if (device) {
      await this.userDevicesService.upsert(user.cz_user_id, device, req);
    }
    await this.usersService.touchLastLogin(user.cz_user_id);
    return { user: this.publicUser(user), ...this.issueTokens(user) };
  }

  /**
   * Refuses login for any non-active account. A user-deleted account gets its
   * own "contact support to reopen" error; suspended/banned stay generic.
   */
  private assertLoginable(status: UserStatus): void {
    if (status === 'active') return;
    throw new UnauthorizedException({
      cz_error_code:
        status === 'deleted'
          ? CzAuthErrorCodes.ACCOUNT_DELETED
          : CzAuthErrorCodes.ACCOUNT_INACTIVE,
    });
  }

  refresh(dto: RefreshDto) {
    let payload: RefreshPayload;
    try {
      payload = jwt.verify(
        dto.refresh_token,
        Env.jwt.JWT_REFRESH_TOKEN,
      ) as RefreshPayload;
    } catch {
      throw new UnauthorizedException({
        cz_error_code: CzAuthErrorCodes.REFRESH_TOKEN_INVALID,
      });
    }

    if (payload.token_type !== 'refresh') {
      throw new UnauthorizedException({
        cz_error_code: CzAuthErrorCodes.REFRESH_TOKEN_INVALID,
      });
    }

    return this.refreshForUser(payload.cz_user_id);
  }

  private async refreshForUser(cz_user_id: string) {
    const user = await this.usersService.getOrFail(cz_user_id);
    // A banned or deleted account must not be able to mint a fresh token.
    this.assertLoginable(user.status);
    return { user: this.publicUser(user), ...this.issueTokens(user) };
  }



  /** The link-based counterpart to verifyEmailOtp, used by the browser confirm-email page. */
  async verifyEmailLink(dto: VerifyEmailLinkDto) {
    const payload = await this.linkTokens.consume('verify_email', dto.token);
    const verified = await this.usersService.markEmailVerified(payload.cz_user_id);
    await this.attributionService.track(verified.cz_user_id, 'email_verified');
    return { user: this.publicUser(verified), ...this.issueTokens(verified) };
  }

  /** Resends the confirm-email link to the signed-in user. A no-op once verified. */
  async resendVerification(cz_user_id: string): Promise<{ sent: boolean }> {
    const user = await this.usersService.getOrFail(cz_user_id);
    if (user.email_verified_at) return { sent: false };
    await this.emailVerificationService.resendVerifyLink(user.email, user.cz_user_id);
    return { sent: true };
  }

  async forgotPassword(dto: ForgotPasswordDto): Promise<{ sent: true }> {
    await this.passwordResetService.requestReset(dto.email);
    return { sent: true };
  }

  async resetPassword(dto: ResetPasswordDto): Promise<{ reset: true }> {
    await this.passwordResetService.confirmReset(dto.token, dto.password);
    return { reset: true };
  }

  private issueTokens(user: User): TokenPair {
    const claims: RequestUser = {
      cz_user_id: user.cz_user_id,
      email: user.email,
      role: user.role,
    };

    return {
      access_token: jwt.sign(claims, Env.jwt.JWT_AUTH_TOKEN, {
        expiresIn: Env.jwt.EXPIRES_IN as jwt.SignOptions['expiresIn'],
      }),
      // Distinct secret so a leaked access secret cannot mint refresh tokens.
      refresh_token: jwt.sign(
        { cz_user_id: user.cz_user_id, token_type: 'refresh' },
        Env.jwt.JWT_REFRESH_TOKEN,
        {
          expiresIn: Env.jwt
            .REFRESH_EXPIRES_IN as jwt.SignOptions['expiresIn'],
        },
      ),
    };
  }

  /** Client-safe user shape returned by every auth endpoint. */
  private publicUser(user: User) {
    return {
      cz_user_id: user.cz_user_id,
      email: user.email,
      phone: user.phone ?? null,
      name: user.name ?? null,
      avatar_url: user.avatar_url ?? null,
      referral_code: user.referral_code,
      tier: user.tier,
      kyc_status: user.kyc_status,
      role: user.role,
      status: user.status,
      onboarding_completed: user.onboarding_completed,
      profile_completion_pct: user.profile_completion_pct,
      email_verified: Boolean(user.email_verified_at),
    };
  }
}

function devicePlatform(device: { platform_type?: string } | undefined, req: Request): string {
  return resolveDevicePlatform(device?.platform_type, req);
}
