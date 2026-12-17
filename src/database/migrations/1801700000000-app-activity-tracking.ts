import { MigrationInterface, QueryRunner } from 'typeorm';

// When each user was last in the app, and the unexpected errors the app showed them.
export class AppActivityTracking1801700000000 implements MigrationInterface {
  name = 'AppActivityTracking1801700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "last_active_at" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `UPDATE "users" u SET "last_active_at" = GREATEST(u."last_login_at", (SELECT max(d."last_seen_at") FROM "user_devices" d WHERE d."cz_user_id" = u."cz_user_id")) WHERE u."last_active_at" IS NULL`,
    );
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "app_errors" (
        "cz_app_error_id" BIGSERIAL PRIMARY KEY,
        "cz_user_id" uuid,
        "cz_error_code" character varying(20) NOT NULL,
        "status_code" integer NOT NULL,
        "method" character varying(8) NOT NULL,
        "path" character varying(300) NOT NULL,
        "description" text,
        "platform" character varying(10),
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
      )`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_app_errors_created" ON "app_errors" ("created_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_app_errors_user" ON "app_errors" ("cz_user_id", "created_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_app_errors_code" ON "app_errors" ("cz_error_code", "created_at")`,
    );
    // Admin users list sorts by last activity; App Withdrawals lists every order newest first.
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_users_last_active" ON "users" ("last_active_at" DESC NULLS LAST)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_gift_card_orders_created" ON "gift_card_orders" ("created_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_gift_card_orders_created"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_users_last_active"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "app_errors"`);
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN IF EXISTS "last_active_at"`,
    );
  }
}
