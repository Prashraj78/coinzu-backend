import { MigrationInterface, QueryRunner } from 'typeorm';

// IP history per user (last 10 IPs, first-seen time of the last 50), seeded from the devices we already have.
export class UserIpHistory1801900000000 implements MigrationInterface {
  name = 'UserIpHistory1801900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users"
        ADD COLUMN IF NOT EXISTS "ip_history" jsonb NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS "ip_events" jsonb NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS "distinct_ip_count" integer NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(
      `UPDATE "users" u SET
         "ip_history" = COALESCE(s.hist, '[]'::jsonb),
         "ip_events" = COALESCE(s.events, '[]'::jsonb),
         "distinct_ip_count" = COALESCE(s.cnt, 0)
       FROM (
         SELECT cz_user_id,
           jsonb_agg(ip_address ORDER BY first_seen DESC) FILTER (WHERE rn <= 10) AS hist,
           jsonb_agg(jsonb_build_object('ip', ip_address, 'ts', to_char(first_seen AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ORDER BY first_seen DESC) FILTER (WHERE rn <= 50) AS events,
           count(*) AS cnt
         FROM (
           SELECT cz_user_id, ip_address, first_seen,
             row_number() OVER (PARTITION BY cz_user_id ORDER BY first_seen DESC) AS rn
           FROM (
             SELECT cz_user_id, ip_address, min(COALESCE(first_seen_at, created_at)) AS first_seen
             FROM "user_devices" WHERE ip_address IS NOT NULL
             GROUP BY cz_user_id, ip_address
           ) d
         ) r
         GROUP BY cz_user_id
       ) s
       WHERE u.cz_user_id = s.cz_user_id`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users"
        DROP COLUMN IF EXISTS "distinct_ip_count",
        DROP COLUMN IF EXISTS "ip_events",
        DROP COLUMN IF EXISTS "ip_history"`,
    );
  }
}
