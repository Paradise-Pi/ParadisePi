import { MigrationInterface, QueryRunner } from 'typeorm'

export class ReliabilityConfig1797321600000 implements MigrationInterface {
	name = 'ReliabilityConfig1797321600000'

	public async up(queryRunner: QueryRunner): Promise<void> {
		// Timezone used for time clock triggers and logs - blank means use the timezone of the system (normally UTC)
		await queryRunner.query(`INSERT OR IGNORE INTO config (key, value) VALUES ('timezone', '');`)
		// Whether software updates are held off whilst the control panel is locked
		await queryRunner.query(`INSERT OR IGNORE INTO config (key, value) VALUES ('blockUpdatesWhenLocked', 'true');`)
		// Unique ID this device identifies itself with when sending sACN - blank means one is generated when first needed
		await queryRunner.query(`INSERT OR IGNORE INTO config (key, value) VALUES ('e131CID', '');`)
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(``)
	}
}
