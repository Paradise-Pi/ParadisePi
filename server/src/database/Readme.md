# Database

The database is an SQLite3 database which is used to store all user settings and data.

It can be imported and exported using the admin panel

## Migrations

Migrations are run automatically on start (they can be run manually with `npm run typeorm migration:run`) and are used to update the database schema at each version.

The migrations are written with data-integrity in mind, such that a v1 database can be imported and used without any issues. Each database file stores what migrations have been run in the `migrations` table.

You can generate them with `npm run typeorm migration:generate MigrationName`

## Export

The export button on the admin interface downloads a snapshot of the live database.

## Automatic backups

On boot, before the database is opened (and so before any migrations are run), the database is checked with `PRAGMA quick_check`. If it has changed since the last backup a copy is taken into a `backups` folder alongside it, and the five most recent are kept.

If the database fails that check, or can't be opened, the most recent healthy backup is restored and the database that was replaced is kept as `backups/database-replaced-by-backup.sqlite`. See `backup.ts`.
