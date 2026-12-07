import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../../database/entities/user.entity';
import { UserDevice } from '../../database/entities/user-device.entity';
import { blockedUsers } from '../../common/guards/jwt-auth.guard';
import { COINZU_ADMIN_URL, TelegramExternal } from '../../external/telegram.external';
import { SettingsService } from '../settings/settings.service';
import { ConversionSignal, FraudSubject, conversionRules } from './fraud.rules';

/** Runs the fraud rules on a completion and suspends the account when any rule hits. */
@Injectable()
export class FraudService {
  private readonly logger = new Logger(FraudService.name);

  constructor(
    @InjectRepository(User)
    private readonly users: Repository<User>,
    @InjectRepository(UserDevice)
    private readonly devices: Repository<UserDevice>,
    private readonly settings: SettingsService,
    private readonly telegram: TelegramExternal,
  ) {}

  /** Returns the flags that hit; empty means the completion may be credited. */
  async screenConversion(signal: ConversionSignal): Promise<string[]> {
    const subject = await this.loadSubject(signal.user_id);
    const hits: string[] = [];
    for (const rule of conversionRules) {
      if (!(await this.settings.getBoolean(rule.setting))) continue;
      if (rule.test(signal, subject)) hits.push(rule.flag);
    }
    if (hits.length > 0) await this.block(signal, subject, hits);
    return hits;
  }

  private async loadSubject(cz_user_id: string): Promise<FraudSubject> {
    const [user, firstDevice] = await Promise.all([
      this.users.findOne({ where: { cz_user_id }, select: { country: true } }),
      this.devices.findOne({
        where: { cz_user_id },
        select: { country_code: true },
        order: { first_seen_at: 'ASC' },
      }),
    ]);
    return {
      cz_user_id,
      home_country: firstDevice?.country_code ?? user?.country ?? null,
    };
  }

  private async block(
    signal: ConversionSignal,
    subject: FraudSubject,
    hits: string[],
  ): Promise<void> {
    const cz_user_id = subject.cz_user_id;
    const user = await this.users.findOne({
      where: { cz_user_id },
      select: { name: true, email: true, status: true, fraud_flags: true },
    });
    if (!user) return;
    // Only an active account is suspended; a banned or deleted one stays as it is.
    await this.users.update(
      { cz_user_id },
      {
        status: user.status === 'active' ? 'suspended' : user.status,
        fraud_flags: [...new Set([...(user.fraud_flags ?? []), ...hits])],
      },
    );
    blockedUsers.add(cz_user_id);
    this.logger.warn(
      `Fraud block user=${cz_user_id} conversion=${signal.conversion_id} flags=${hits.join(',')}`,
    );
    void this.alert(signal, subject, hits, user);
  }

  private async alert(
    signal: ConversionSignal,
    subject: FraudSubject,
    hits: string[],
    user: Pick<User, 'name' | 'email'>,
  ): Promise<void> {
    const html =
      this.telegram.title('🚫 User blocked for fraud') +
      this.telegram.table([
        ['User', user.name],
        ['Email', user.email],
        ['Rules', hits.join(', ')],
        ['Offer', signal.offer_name],
        ['Done from', signal.country],
        ['Home', subject.home_country],
        ['IP', signal.ip],
        ['Conversion', signal.conversion_id],
      ]) +
      `Coins were not credited.\n<a href="${COINZU_ADMIN_URL}/users/${subject.cz_user_id}">Open in admin</a>`;
    await this.telegram.sendAlert(html);
  }
}
