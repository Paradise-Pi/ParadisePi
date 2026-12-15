import Database from 'better-sqlite3'
import fs from 'fs'
import path from 'path'
import logger, { errorToLog } from '../logger'

/**
 * Automatic backups of the database.
 *
 * Paradise runs for years on SD cards, which do eventually corrupt files - and a database that won't open means Paradise won't start.
 * So each time Paradise starts (and before any migrations from a new version are run against it) a copy of the database is kept,
 * and if the database then can't be opened the most recent copy is put back automatically.
 */
export const databasePath = process.env.PARADISE_DATABASE_PATH || path.join(__dirname, '../../../../database.sqlite')
export const backupDirectory = path.join(path.dirname(databasePath), 'backups')
const BACKUPS_TO_KEEP = 5
const backupFilePattern = /^paradise-backup-.*\.sqlite$/

// Whole milliseconds, as that's the precision that survives copying a modified time from one file to another
const modifiedTime = (filePath: string): number => Math.floor(fs.statSync(filePath).mtimeMs)

/**
 * Check that a file is a readable, undamaged SQLite database
 * @param filePath - the file to check
 * @param readonly - open the file without being able to change it. The live database isn't opened this way, as SQLite needs to be able to write to it to recover from a power cut that happened part way through a save.
 * @returns null if the database is healthy, otherwise a description of the problem
 */
export const checkDatabaseFile = (filePath: string, readonly: boolean): string | null => {
	let database: Database.Database | null = null
	try {
		database = new Database(filePath, { fileMustExist: true, readonly })
		const result = database.pragma('quick_check') as Array<{ quick_check: string }>
		if (result.length !== 1 || result[0].quick_check !== 'ok')
			return 'Database is damaged: ' + result.map(row => row.quick_check).join(', ')
		return null
	} catch (err) {
		return errorToLog(err).errorMessage
	} finally {
		if (database !== null) database.close()
	}
}

/**
 * List the backups that exist
 * @returns paths of the backups, most recent first
 */
export const listBackups = (): Array<string> => {
	if (!fs.existsSync(backupDirectory)) return []
	return fs
		.readdirSync(backupDirectory)
		.filter(file => backupFilePattern.test(file))
		.sort() // The names contain a timestamp, so this puts them in date order
		.reverse()
		.map(file => path.join(backupDirectory, file))
}

/**
 * Take a backup of the database as it is right now, and remove the oldest backups
 * @param force - take a backup even if the database hasn't changed since the last one
 * @returns the path of the backup, or null if one wasn't taken
 */
export const backupDatabase = async (force = false): Promise<string | null> => {
	if (!fs.existsSync(databasePath)) return null // Brand new install, nothing to back up yet
	const databaseModified = modifiedTime(databasePath)
	const existingBackups = listBackups()
	if (!force && existingBackups.length > 0 && modifiedTime(existingBackups[0]) >= databaseModified) {
		return null // Nothing has changed since the last backup, so save the SD card a write
	}
	fs.mkdirSync(backupDirectory, { recursive: true })
	const backupPath = path.join(
		backupDirectory,
		`paradise-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`
	)
	const database = new Database(databasePath, { fileMustExist: true })
	try {
		await database.backup(backupPath)
	} finally {
		database.close()
	}
	// Give the backup the same modified time as the database, which is how we tell later on whether the database has changed since
	const databaseStat = fs.statSync(databasePath)
	fs.utimesSync(backupPath, databaseStat.atime, databaseStat.mtime)
	listBackups()
		.slice(BACKUPS_TO_KEEP)
		.forEach(oldBackup => fs.rmSync(oldBackup, { force: true }))
	return backupPath
}

/**
 * Called before the database is opened at startup. Checks the database, and takes a backup of it if it's healthy.
 * @returns whether the database is okay to open
 */
export const checkAndBackupDatabaseAtStartup = async (): Promise<boolean> => {
	try {
		if (!fs.existsSync(databasePath)) return true // Brand new install - a database will be created
		const problem = checkDatabaseFile(databasePath, false)
		if (problem !== null) {
			logger.error('Database failed its startup check', { problem })
			return false
		}
		const backupPath = await backupDatabase()
		if (backupPath !== null) logger.info('Database backed up', { backupPath })
		return true
	} catch (err) {
		// Backups are a safety net - failing to take one (e.g. a full disk) shouldn't stop Paradise from starting
		logger.error('Unable to check and backup the database', errorToLog(err))
		return true
	}
}

/**
 * Replace the database with the most recent healthy backup. The database being replaced is kept alongside the backups, in case it's needed.
 * @returns whether a backup was restored
 */
export const restoreLatestBackup = (): boolean => {
	try {
		const databaseModified = fs.existsSync(databasePath) ? modifiedTime(databasePath) : null
		for (const backupPath of listBackups()) {
			if (databaseModified !== null && modifiedTime(backupPath) === databaseModified) {
				// The database is already a copy of this backup - restoring it again won't help
				logger.error('The database has already been restored from the latest backup', { backupPath })
				return false
			}
			const problem = checkDatabaseFile(backupPath, true)
			if (problem !== null) {
				logger.warn('Skipping backup as it is damaged', { backupPath, problem })
				continue
			}
			if (fs.existsSync(databasePath)) {
				fs.mkdirSync(backupDirectory, { recursive: true })
				fs.copyFileSync(databasePath, path.join(backupDirectory, 'database-replaced-by-backup.sqlite'))
			}
			// Copy then rename, so a power cut part way through can't leave half a database behind
			const temporaryPath = databasePath + '.restoring'
			fs.copyFileSync(backupPath, temporaryPath)
			const backupStat = fs.statSync(backupPath)
			fs.utimesSync(temporaryPath, backupStat.atime, backupStat.mtime)
			fs.rmSync(databasePath + '-journal', { force: true }) // A journal left behind by the old database must not be applied to the new one
			fs.renameSync(temporaryPath, databasePath)
			logger.warn('Database restored from backup', { backupPath })
			return true
		}
		logger.error('No usable database backup found')
		return false
	} catch (err) {
		logger.error('Unable to restore database from backup', errorToLog(err))
		return false
	}
}
