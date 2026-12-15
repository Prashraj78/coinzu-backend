import { MigrationInterface, QueryRunner } from 'typeorm';

// One earn row per RewardTym conversion and currency, so racing webhook retries can't pay twice.
export class RewardtymCreditUnique1801600000000 implements MigrationInterface {
  name = 'RewardtymCreditUnique1801600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_wallet_tx_rewardtym_earn_once" ON "wallet_transactions" ("source_id", "currency") WHERE "source_type" = 'rewardtym' AND "type" = 'earn'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_wallet_tx_rewardtym_earn_once"`);
  }
}
