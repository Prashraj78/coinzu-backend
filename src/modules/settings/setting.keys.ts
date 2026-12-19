/** Every tunable value lives in app_settings under one of these keys. */
export const SettingKeys = {
  COINS_PER_USD: 'coins_per_usd',
  COINS_PER_GEM: 'coins_per_gem',
  MIN_WITHDRAWAL_COINS: 'min_withdrawal_coins',
  MIN_WITHDRAWAL_COINS_WEB: 'min_withdrawal_coins_web',
  WITHDRAWAL_REQUIRES_KYC: 'withdrawal_requires_kyc',
  WITHDRAWAL_REQUIRES_KYC_WEB: 'withdrawal_requires_kyc_web',
  USDT_WITHDRAWAL_FEE_PERCENT: 'usdt_withdrawal_fee_percent',
  KYC_CONFIDENCE_THRESHOLD: 'kyc_confidence_threshold',
  KYC_FACE_MATCH_THRESHOLD: 'kyc_face_match_threshold',
  REFERRAL_MAX_COINS_PER_FRIEND: 'referral_max_coins_per_friend',
  REFERRAL_MAX_GEMS_PER_FRIEND: 'referral_max_gems_per_friend',
  DAILY_CHEST_COINS: 'daily_chest_coins',
  DAILY_CHEST_GEMS: 'daily_chest_gems',
  WELCOME_BONUS_GEMS: 'welcome_bonus_gems',
  PUSH_QUIET_HOURS_START: 'push_quiet_hours_start',
  PUSH_QUIET_HOURS_END: 'push_quiet_hours_end',
  GIFT_CARD_ENABLED: 'gift_card_enabled',
  GIFT_CARD_ACTIVE_VENDOR: 'gift_card_active_vendor',
  GIFT_CARD_MARKUP_PERCENT: 'gift_card_markup_percent',
  GIFT_CARD_SECONDARY_VENDOR: 'gift_card_secondary_vendor',
  GIFT_CARD_FAILOVER_ENABLED: 'gift_card_failover_enabled',
  GIFT_CARD_AUTO_PUBLISH: 'gift_card_auto_publish',
  GIFT_CARD_FIRST_ORDER_MIN_OFFERS: 'gift_card_first_order_min_offers',
  FRAUD_BLOCK_COUNTRY_MISMATCH: 'fraud_block_country_mismatch',
  APP_LATEST_VERSION_CODE: 'app_latest_version_code',
} as const;

export type SettingValueType = 'integer' | 'decimal' | 'boolean' | 'enum';

export type SettingGroup =
  | 'currency'
  | 'withdrawals'
  | 'referrals'
  | 'notifications'
  | 'giftcard'
  | 'fraud'
  | 'app';

export interface SettingMeta {
  group: SettingGroup;
  label: string;
  description: string;
  value_type: SettingValueType;
  /** Shown after the input, e.g. "coins". Omitted for booleans. */
  unit?: string;
  min?: number;
  max?: number;
  /** For `enum`: the allowed values the admin may pick from. */
  options?: string[];
}

const QUIET_HOURS_NOTE =
  'Marketing pushes are held back for anyone whose local time falls inside this window. Transaction and system messages ignore it. Set both to the same hour to switch quiet hours off.';

/** The Configuration Settings tab is generated from this — label, help text, type and bounds. */
export const SettingCatalogue: Record<string, SettingMeta> = {
  [SettingKeys.COINS_PER_USD]: {
    group: 'currency',
    label: 'Coins per USD',
    description:
      'How many coins make one US dollar. Drives the cash value shown on the Wallet screen and the payout amount on every withdrawal.',
    value_type: 'integer',
    unit: 'coins',
    min: 1,
    max: 1_000_000,
  },
  [SettingKeys.COINS_PER_GEM]: {
    group: 'currency',
    label: 'Coins per gem',
    description:
      'What one gem is worth in coins. May be fractional — 0.025 means 40 gems buy 1 coin. Drives both directions of Convert.',
    value_type: 'decimal',
    unit: 'coins',
    min: 0.000001,
    max: 1_000_000,
  },
  [SettingKeys.MIN_WITHDRAWAL_COINS]: {
    group: 'withdrawals',
    label: 'Minimum withdrawal — app',
    description:
      'Android/iOS app. Smallest payout an app user may request. Anything below is rejected with CZDWLT004.',
    value_type: 'integer',
    unit: 'coins',
    min: 1,
    max: 10_000_000,
  },
  [SettingKeys.MIN_WITHDRAWAL_COINS_WEB]: {
    group: 'withdrawals',
    label: 'Minimum withdrawal — web',
    description:
      'Web app (app.coinzu.online). Smallest USDT payout a web user may request. Anything below is rejected with CZDWLT004.',
    value_type: 'integer',
    unit: 'coins',
    min: 1,
    max: 10_000_000,
  },
  [SettingKeys.WITHDRAWAL_REQUIRES_KYC]: {
    group: 'withdrawals',
    label: 'Require face verification to withdraw — app',
    description:
      'Android/iOS app. When on, a user must pass face verification before a payout or gift card is accepted, and the app shows Face Verification. Off lets app users cash out without it and hides it.',
    value_type: 'boolean',
  },
  [SettingKeys.WITHDRAWAL_REQUIRES_KYC_WEB]: {
    group: 'withdrawals',
    label: 'Require face verification to withdraw — web',
    description:
      'Web app (app.coinzu.online). When on, a web user must pass face verification before a payout or gift card is accepted, and the web shows Face Verification. Off lets web users cash out without it and hides it.',
    value_type: 'boolean',
  },
  [SettingKeys.USDT_WITHDRAWAL_FEE_PERCENT]: {
    group: 'withdrawals',
    label: 'USDT network fee',
    description:
      'Percentage of each USDT withdrawal kept to cover the network fee. It is deducted from the payout: the user is sent the USD value minus this fee. Applies to new requests only.',
    value_type: 'decimal',
    unit: '%',
    min: 0,
    max: 50,
  },
  [SettingKeys.KYC_CONFIDENCE_THRESHOLD]: {
    group: 'withdrawals',
    label: 'KYC confidence threshold',
    description:
      'Face-match score a selfie must reach to auto-verify. Below this the attempt goes to manual review.',
    value_type: 'integer',
    unit: '%',
    min: 0,
    max: 100,
  },
  [SettingKeys.KYC_FACE_MATCH_THRESHOLD]: {
    group: 'withdrawals',
    label: 'Duplicate-face block threshold',
    description:
      'How closely a new selfie must match an already-verified face on another account to be treated as the same person. At or above this, the new attempt is rejected and its account blocked.',
    value_type: 'integer',
    unit: '%',
    min: 0,
    max: 100,
  },
  [SettingKeys.REFERRAL_MAX_COINS_PER_FRIEND]: {
    group: 'referrals',
    label: 'Max coins per friend',
    description:
      'Hard ceiling on the coins one invited friend can ever earn a referrer, across every step. A step that would cross it pays only the remainder. Set 0 for no cap.',
    value_type: 'integer',
    unit: 'coins',
    min: 0,
    max: 10_000_000,
  },
  [SettingKeys.REFERRAL_MAX_GEMS_PER_FRIEND]: {
    group: 'referrals',
    label: 'Max gems per friend',
    description:
      'Hard ceiling on the gems one invited friend can ever earn a referrer, across every step. Set 0 for no cap.',
    value_type: 'integer',
    unit: 'gems',
    min: 0,
    max: 10_000_000,
  },
  [SettingKeys.WELCOME_BONUS_GEMS]: {
    group: 'currency',
    label: 'Welcome bonus',
    description:
      'Gems credited once, when a new user finishes account setup. The app shows this as the welcome bonus. Set 0 to switch it off.',
    value_type: 'integer',
    unit: 'gems',
    min: 0,
    max: 10_000_000,
  },
  [SettingKeys.PUSH_QUIET_HOURS_START]: {
    group: 'notifications',
    label: 'Quiet hours start',
    description: `Hour of the user's own day when quiet hours begin, 0-23. ${QUIET_HOURS_NOTE}`,
    value_type: 'integer',
    unit: 'hour',
    min: 0,
    max: 23,
  },
  [SettingKeys.PUSH_QUIET_HOURS_END]: {
    group: 'notifications',
    label: 'Quiet hours end',
    description: `Hour of the user's own day when quiet hours lift, 0-23. A window that wraps midnight is fine. ${QUIET_HOURS_NOTE}`,
    value_type: 'integer',
    unit: 'hour',
    min: 0,
    max: 23,
  },
  [SettingKeys.GIFT_CARD_ENABLED]: {
    group: 'giftcard',
    label: 'Gift cards enabled',
    description:
      'Master switch for the gift-card store. Off hides it from users and stops the catalogue sync.',
    value_type: 'boolean',
  },
  [SettingKeys.GIFT_CARD_ACTIVE_VENDOR]: {
    group: 'giftcard',
    label: 'Primary vendor',
    description:
      'The vendor whose cards are shown first and who fulfils orders by default. Switching takes effect on the next order and next catalogue sync.',
    value_type: 'enum',
    options: ['phaze', 'reloadly'],
  },
  [SettingKeys.GIFT_CARD_SECONDARY_VENDOR]: {
    group: 'giftcard',
    label: 'Secondary vendor',
    description:
      'Backup vendor. Its cards fill in brands and amounts the primary does not carry, and it takes over orders the primary rejects when failover is on. "none" turns it off.',
    value_type: 'enum',
    options: ['none', 'phaze', 'reloadly'],
  },
  [SettingKeys.GIFT_CARD_FAILOVER_ENABLED]: {
    group: 'giftcard',
    label: 'Automatic failover',
    description:
      'When the vendor rejects an order (out of balance, outage, card unavailable), buy the same brand and amount from the other vendor instead of refunding. Pending orders are never retried elsewhere.',
    value_type: 'boolean',
  },
  [SettingKeys.GIFT_CARD_AUTO_PUBLISH]: {
    group: 'giftcard',
    label: 'Publish new cards automatically',
    description:
      'When a sync finds a card that is not in the catalogue yet, put it in the store straight away. Off keeps the store curated: new cards arrive hidden until you switch them on.',
    value_type: 'boolean',
  },
  [SettingKeys.GIFT_CARD_FIRST_ORDER_MIN_OFFERS]: {
    group: 'giftcard',
    label: 'Offers before the first gift card',
    description:
      'Approved offers a user must complete before their first gift card. Reversed offers do not count. 0 turns the rule off; later orders are never gated.',
    value_type: 'integer',
    unit: 'offers',
    min: 0,
    max: 20,
  },
  [SettingKeys.GIFT_CARD_MARKUP_PERCENT]: {
    group: 'giftcard',
    label: 'Price markup',
    description:
      'Extra percentage added to each card’s coin price on top of the base USD value. 0 means sell at cost.',
    value_type: 'decimal',
    unit: '%',
    min: 0,
    max: 100,
  },
  [SettingKeys.FRAUD_BLOCK_COUNTRY_MISMATCH]: {
    group: 'fraud',
    label: 'Block offer completions from another country',
    description:
      'When on, an offer completed from a country other than the one the account signed up from is not credited, and the account is suspended and flagged CONVERSION_COUNTRY_MISMATCH. Off credits it as normal.',
    value_type: 'boolean',
  },
  [SettingKeys.APP_LATEST_VERSION_CODE]: {
    group: 'app',
    label: 'Latest app build',
    description:
      'The Android versionCode of the newest build live on Play. Anyone on an older build sees an "Update available" prompt once per build; 0 turns it off.',
    value_type: 'integer',
    min: 0,
    max: 100_000,
  },
};

export const SettingGroupMeta: Record<
  SettingGroup,
  { label: string; description: string }
> = {
  currency: {
    label: 'Currency & rates',
    description:
      'What a coin and a gem are worth. These drive the Wallet screen, Convert, and every payout.',
  },
  withdrawals: {
    label: 'Withdrawals & KYC',
    description:
      'The bar a user has to clear before money leaves the platform.',
  },
  referrals: {
    label: 'Referral rewards',
    description:
      'The ceiling on what one invited friend can earn a referrer. The steps themselves live in the ladder below.',
  },
  notifications: {
    label: 'Notifications',
    description:
      'When it is acceptable to interrupt someone. Applies to every push campaign that opts into quiet hours.',
  },
  giftcard: {
    label: 'Gift cards',
    description:
      'The gift-card store: which vendor fulfils orders, whether it is live, and the price markup.',
  },
  fraud: {
    label: 'Fraud rules',
    description:
      'Checks run on every offer completion before coins are credited. A hit suspends the account and alerts the ops chat.',
  },
  app: {
    label: 'App updates',
    description:
      'Which Android build is current. Anyone on an older build sees a one-time update prompt they can dismiss.',
  },
};

export const SettingDefaults: Record<string, string> = {
  [SettingKeys.COINS_PER_USD]: '1000',
  // 12,000 gems = 300 coins, i.e. 40 gems buy 1 coin.
  [SettingKeys.COINS_PER_GEM]: '0.025',
  [SettingKeys.MIN_WITHDRAWAL_COINS]: '5000',
  [SettingKeys.MIN_WITHDRAWAL_COINS_WEB]: '10000',
  [SettingKeys.WITHDRAWAL_REQUIRES_KYC]: 'true',
  [SettingKeys.WITHDRAWAL_REQUIRES_KYC_WEB]: 'false',
  [SettingKeys.USDT_WITHDRAWAL_FEE_PERCENT]: '7',
  [SettingKeys.KYC_CONFIDENCE_THRESHOLD]: '90',
  [SettingKeys.KYC_FACE_MATCH_THRESHOLD]: '90',
  [SettingKeys.REFERRAL_MAX_COINS_PER_FRIEND]: '0',
  [SettingKeys.REFERRAL_MAX_GEMS_PER_FRIEND]: '0',
  [SettingKeys.DAILY_CHEST_COINS]: '1000',
  [SettingKeys.DAILY_CHEST_GEMS]: '1000',
  [SettingKeys.WELCOME_BONUS_GEMS]: '2000',
  [SettingKeys.PUSH_QUIET_HOURS_START]: '22',
  [SettingKeys.PUSH_QUIET_HOURS_END]: '8',
  [SettingKeys.GIFT_CARD_ENABLED]: 'true',
  [SettingKeys.GIFT_CARD_FIRST_ORDER_MIN_OFFERS]: '1',
  [SettingKeys.GIFT_CARD_ACTIVE_VENDOR]: 'phaze',
  [SettingKeys.GIFT_CARD_SECONDARY_VENDOR]: 'reloadly',
  [SettingKeys.GIFT_CARD_FAILOVER_ENABLED]: 'true',
  [SettingKeys.GIFT_CARD_AUTO_PUBLISH]: 'false',
  [SettingKeys.GIFT_CARD_MARKUP_PERCENT]: '0',
  [SettingKeys.FRAUD_BLOCK_COUNTRY_MISMATCH]: 'true',
  [SettingKeys.APP_LATEST_VERSION_CODE]: '0',
};
