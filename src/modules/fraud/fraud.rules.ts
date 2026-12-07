import { SettingKeys } from '../settings/setting.keys';

/** One offer completion reported by a partner (RewardTym today), as the rules see it. */
export interface ConversionSignal {
  user_id: string;
  conversion_id: string;
  offer_name: string | null;
  /** Country the partner saw the completion from (the click IP). */
  country: string | null;
  ip: string | null;
}

/** What we know about the user when a rule runs. Add fields here as new rules need them. */
export interface FraudSubject {
  cz_user_id: string;
  /** Country of the first device the account signed in from; the user can't edit it. */
  home_country: string | null;
}

export interface ConversionRule {
  /** Saved on users.fraud_flags and shown in the admin alert. */
  flag: string;
  /** Boolean admin setting that switches the rule on or off. */
  setting: string;
  /** True when the completion looks fraudulent. */
  test: (signal: ConversionSignal, subject: FraudSubject) => boolean;
}

/** To add a rule: add an entry here plus its on/off setting in setting.keys.ts. */
export const conversionRules: ConversionRule[] = [
  {
    flag: 'CONVERSION_COUNTRY_MISMATCH',
    setting: SettingKeys.FRAUD_BLOCK_COUNTRY_MISMATCH,
    test: (signal, subject) =>
      !!signal.country &&
      !!subject.home_country &&
      signal.country.toUpperCase() !== subject.home_country.toUpperCase(),
  },
];

/** Flags set by these rules; device recomputes keep them instead of wiping them. */
export const conversionFraudFlags = new Set(conversionRules.map((r) => r.flag));
