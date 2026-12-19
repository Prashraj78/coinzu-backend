import { MigrationInterface, QueryRunner } from 'typeorm';

// Install attribution: paid traffic sources, one attribution per user, one row per lifecycle event (funnel + outbound postback log).
export class Attribution1801800000000 implements MigrationInterface {
  name = 'Attribution1801800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "traffic_sources" (
        "cz_traffic_source_id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "name" character varying(120) NOT NULL,
        "slug" character varying(60) NOT NULL,
        "type" character varying(10) NOT NULL DEFAULT 's2s',
        "media_source" character varying(120),
        "postback_url_template" text,
        "postback_method" character varying(10) NOT NULL DEFAULT 'get',
        "events" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "daily_cap_usd" numeric(10,2),
        "is_active" boolean NOT NULL DEFAULT true,
        "notes" text,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
      )`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_traffic_sources_slug" ON "traffic_sources" ("slug")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_traffic_sources_media_source" ON "traffic_sources" ("media_source") WHERE "media_source" IS NOT NULL`,
    );

    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "user_attributions" (
        "cz_user_attribution_id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "cz_user_id" uuid NOT NULL,
        "source_id" uuid,
        "click_id" character varying(255),
        "appsflyer_id" character varying(64),
        "media_source" character varying(120),
        "campaign" character varying(255),
        "adset" character varying(255),
        "ad" character varying(255),
        "platform" character varying(10),
        "install_time" TIMESTAMP WITH TIME ZONE,
        "flags" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "raw" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "params" jsonb,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
      )`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_user_attributions_user" ON "user_attributions" ("cz_user_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_user_attributions_source" ON "user_attributions" ("source_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_user_attributions_click" ON "user_attributions" ("click_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_user_attributions_created" ON "user_attributions" ("created_at")`,
    );

    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "attribution_events" (
        "cz_attribution_event_id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "cz_user_id" uuid NOT NULL,
        "source_id" uuid,
        "event" character varying(30) NOT NULL,
        "payout_usd" numeric(10,2) NOT NULL DEFAULT 0,
        "destination" character varying(20) NOT NULL DEFAULT 'none',
        "status" character varying(10) NOT NULL DEFAULT 'skipped',
        "attempts" integer NOT NULL DEFAULT 0,
        "request_url" text,
        "response_code" integer,
        "response_body" text,
        "sent_at" TIMESTAMP WITH TIME ZONE,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
      )`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_attribution_events_user_event" ON "attribution_events" ("cz_user_id", "event")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_attribution_events_source_created" ON "attribution_events" ("source_id", "created_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_attribution_events_status_created" ON "attribution_events" ("status", "created_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "attribution_events"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "user_attributions"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "traffic_sources"`);
  }
}
