import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import { Env } from '../common/config/env';

const TIMEOUT_MS = 8000;
const BODY_LIMIT = 500;

/** click_id, event, payout, user_id, event_id, status and the partner pass-through c1..c5. */
export type PostbackMacros = Record<string, string>;

export interface PostbackResult {
  ok: boolean;
  url: string;
  code: number | null;
  body: string | null;
}

export interface AppsflyerEventInput {
  appsflyer_id: string;
  customer_user_id: string;
  platform: string | null;
  event_name: string;
  payout_usd: number;
  click_id: string | null;
  event_time: Date;
}

/** Outbound hits that pay a traffic source: the partner's own URL, or AppsFlyer's S2S in-app event API. */
@Injectable()
export class AttributionPostbackExternal {
  private readonly logger = new Logger(AttributionPostbackExternal.name);

  static fillTemplate(template: string, macros: PostbackMacros): string {
    return template.replace(/\{(click_id|event|payout|user_id|event_id|status|c[1-5])\}/g, (_, key: string) =>
      encodeURIComponent(macros[key] ?? ''),
    );
  }

  async sendToPartner(
    template: string,
    method: 'get' | 'post',
    macros: PostbackMacros,
  ): Promise<PostbackResult> {
    const url = AttributionPostbackExternal.fillTemplate(template, macros);
    try {
      const res =
        method === 'post'
          ? await axios.post(url, macros, { timeout: TIMEOUT_MS, validateStatus: () => true })
          : await axios.get(url, { timeout: TIMEOUT_MS, validateStatus: () => true });
      return {
        ok: res.status >= 200 && res.status < 300,
        url,
        code: res.status,
        body: this.clip(res.data),
      };
    } catch (err) {
      const message = axios.isAxiosError(err) ? err.message : String(err);
      this.logger.warn(`Partner postback failed (${url}): ${message}`);
      return { ok: false, url, code: null, body: message.slice(0, BODY_LIMIT) };
    }
  }

  get appsflyerConfigured(): boolean {
    return Env.appsflyer.devKey !== '';
  }

  async sendToAppsflyer(input: AppsflyerEventInput): Promise<PostbackResult> {
    const appId = input.platform === 'ios' ? Env.appsflyer.iosAppId : Env.appsflyer.androidAppId;
    const url = `https://api2.appsflyer.com/inappevent/${appId}`;
    if (!this.appsflyerConfigured || !appId) {
      return { ok: false, url, code: null, body: 'AppsFlyer not configured' };
    }
    const eventValue: Record<string, string | number> = {
      af_revenue: input.payout_usd,
      af_currency: 'USD',
    };
    if (input.click_id) eventValue.click_id = input.click_id;
    try {
      const res = await axios.post(
        url,
        {
          appsflyer_id: input.appsflyer_id,
          customer_user_id: input.customer_user_id,
          eventName: input.event_name,
          eventValue: JSON.stringify(eventValue),
          eventCurrency: 'USD',
          eventTime: input.event_time.toISOString().replace('T', ' ').slice(0, 23),
        },
        {
          headers: { authentication: Env.appsflyer.devKey, 'Content-Type': 'application/json' },
          timeout: TIMEOUT_MS,
          validateStatus: () => true,
        },
      );
      return {
        ok: res.status >= 200 && res.status < 300,
        url,
        code: res.status,
        body: this.clip(res.data),
      };
    } catch (err) {
      const message = axios.isAxiosError(err) ? err.message : String(err);
      this.logger.warn(`AppsFlyer event ${input.event_name} failed: ${message}`);
      return { ok: false, url, code: null, body: message.slice(0, BODY_LIMIT) };
    }
  }

  private clip(data: unknown): string | null {
    if (data === undefined || data === null || data === '') return null;
    const text = typeof data === 'string' ? data : JSON.stringify(data);
    return text.slice(0, BODY_LIMIT);
  }
}
