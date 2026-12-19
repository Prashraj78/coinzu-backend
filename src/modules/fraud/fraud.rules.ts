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

/** Set on users.fraud_flags when ipChurnBreach fires. Terminal: the user scores 100. */
export const IP_CHURN_FLAG = 'IP_CHURN';

/** More distinct IPs than this inside the window is a rotating proxy, not a phone on cell data. Same limits as RewardTym. */
export const IP_WINDOW = { max24h: 5, max7d: 7 } as const;

export interface IpEvent {
  ip: string;
  ts: string;
}

function distinctIpsWithin(events: IpEvent[], hours: number, now: number): number {
  const cutoff = now - hours * 3_600_000;
  const seen = new Set<string>();
  for (const e of events) {
    const t = e?.ts ? Date.parse(e.ts) : NaN;
    if (!Number.isNaN(t) && t >= cutoff && e.ip) seen.add(e.ip);
  }
  return seen.size;
}

/** The breached window, or null when the user is within limits. Missing events never fire. */
export function ipChurnBreach(
  events: IpEvent[] | null | undefined,
  now: number = Date.now(),
): { window: '24h' | '7d'; count: number; limit: number } | null {
  if (!Array.isArray(events) || events.length === 0) return null;
  const in24 = distinctIpsWithin(events, 24, now);
  if (in24 > IP_WINDOW.max24h) return { window: '24h', count: in24, limit: IP_WINDOW.max24h };
  const in7 = distinctIpsWithin(events, 24 * 7, now);
  if (in7 > IP_WINDOW.max7d) return { window: '7d', count: in7, limit: IP_WINDOW.max7d };
  return null;
}
