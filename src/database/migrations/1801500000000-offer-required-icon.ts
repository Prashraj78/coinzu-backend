import { MigrationInterface, QueryRunner } from 'typeorm';

// Softer sheet for CZDRDM008; borrows the Challenge incomplete artwork until an admin uploads its own.
export class OfferRequiredIcon1801500000000 implements MigrationInterface {
  name = 'OfferRequiredIcon1801500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `INSERT INTO "dropdown_options" ("type", "value", "label", "icon_url", "display_order")
       SELECT 'error_icon', 'OfferRequiredIcon', 'One step left',
              (SELECT "icon_url" FROM "dropdown_options" WHERE "type" = 'error_icon' AND "value" = 'ChallengeIncompleteIcon'),
              COALESCE(MAX("display_order"), 0) + 1
       FROM "dropdown_options" WHERE "type" = 'error_icon'
       ON CONFLICT DO NOTHING`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DELETE FROM "dropdown_options" WHERE "type" = 'error_icon' AND "value" = 'OfferRequiredIcon'`);
  }
}
