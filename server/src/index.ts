import ip from 'ip'
import process from 'process'
import 'reflect-metadata'
import { Equal, Or } from 'typeorm'
import { checkAndBackupDatabaseAtStartup, databasePath, restoreLatestBackup } from './database/backup'
import dataSource from './database/dataSource'
import { stopKioskWatchdog } from './kioskWatchdog'
import { ConfigRepository } from './database/repository/config'
import { broadcastTransport, historyTransport } from './logger/additionalTransports'
import logger, { errorToLog, winstonTransports } from './logger/index'
import { createE131, destroyE131 } from './output/e131/constructor'
import { createOSC, destroyOSC } from './output/osc/constructor'
import { timeClockTriggerRunner } from './timeClockTriggerRunner'
import { applyTimezone } from './timezone'
import { syncUpdateLock } from './updateLock'
import { WebServer } from './webServer'

let timeClockTriggerInterval: NodeJS.Timeout | null = null

/**
 * Open the database (which also runs any migrations needed by a new version).
 * If the database is damaged, or can't be opened, the most recent automatic backup is restored and it's tried once more.
 */
const openDatabase = async (): Promise<void> => {
	const databaseHealthy = await checkAndBackupDatabaseAtStartup()
	if (!databaseHealthy && !restoreLatestBackup())
		throw new Error('Database is damaged and no backup could be restored')
	try {
		await dataSource.initialize()
	} catch (err) {
		logger.error('Unable to open database', errorToLog(err))
		if (!databaseHealthy || !restoreLatestBackup()) throw err // Either we've already restored a backup, or there isn't one to restore
		await dataSource.initialize()
	}
}

export const startParadise = async (): Promise<{ port: number; ip: string }> => {
	try {
		if (process.env.NODE_ENV === 'development' || process.env.PARADISE_LOG_LEVEL_CONSOLE) {
			logger.add(winstonTransports.developerConsole) // Turn on console logging if not in production
		}
		await openDatabase()
		logger.profile('boot')
		logger.info('Booted with database', { database: databasePath })
		await applyTimezone()

		const historyConfig = await ConfigRepository.find({
			select: { key: true, value: true },
			where: {
				key: Or(Equal('historyEnabled'), Equal('historyLogParameters')),
			},
		})
		if (historyConfig.length !== 2) throw new Error('History configuration not found')
		let historyEnabled = false
		let historyLogParameters: string[] = []
		historyConfig.forEach(config => {
			if (config.key === 'historyEnabled') historyEnabled = config.value === 'true'
			if (config.key === 'historyLogParameters') historyLogParameters = config.value.split(',')
		})
		if (historyEnabled) {
			logger.debug('History logging enabled')
			logger.add(historyTransport(historyLogParameters)) // Turn on history logging
		}

		// Neither of these throw - if an output can't be started then Paradise carries on without it so that it can still be configured
		await createE131()
		await createOSC()
		await syncUpdateLock().catch(err => logger.warn('Unable to set software update lock', errorToLog(err)))
		timeClockTriggerInterval = setInterval(() => timeClockTriggerRunner(), 20000) // Run every 20 seconds
		await new WebServer().ready
		logger.add(broadcastTransport) // Turn on broadcast logging (for the frontend)
		logger.profile('boot', { level: 'debug', message: 'Boot Timer' })
		return { port: WebServer.port, ip: ip.address() }
	} catch (err) {
		// Depending on when the error occurs, it might not be possible to log if at the point it occured the logger wasn't started. So throw the error to the console as well.
		// eslint-disable-next-line no-console
		console.error('Error starting Paradise', err)
		logger.error('Error starting Paradise', errorToLog(err))
		throw err
	}
}

let stopping = false
/**
 * Stop Paradise cleanly - tell sACN receivers that we're going, and close the database and logs so nothing is lost.
 * This is what happens when the device is shut down, or the software is updated.
 * @param reason - why Paradise is stopping, for the logs
 * @param exitCode - the exit code for the process
 */
export const stopParadise = async (reason: string, exitCode = 0): Promise<void> => {
	if (stopping) return
	stopping = true
	// If anything below hangs, exit anyway before we'd be forcibly killed
	setTimeout(() => process.exit(exitCode), 5000).unref()
	logger.info('Paradise stopping', { reason })
	try {
		if (timeClockTriggerInterval !== null) clearInterval(timeClockTriggerInterval)
		stopKioskWatchdog()
		await destroyE131()
		destroyOSC()
		if (WebServer.socketIo) WebServer.socketIo.close() // Also closes the web server
		if (dataSource.isInitialized) await dataSource.destroy()
	} catch (err) {
		// eslint-disable-next-line no-console
		console.error('Error whilst stopping Paradise', err)
	}
	// Give the logs a moment to be written to disk
	logger.on('finish', () => process.exit(exitCode))
	logger.end()
	setTimeout(() => process.exit(exitCode), 1000).unref()
}

if (require.main === module) {
	// eslint-disable-next-line no-console
	console.log('[CLI] Starting Paradise')
	startParadise()
		.then(data => {
			// eslint-disable-next-line no-console
			console.log(`[CLI] Paradise Running on ${data.ip}:${data.port}`)
		})
		.catch(() => {
			// Already logged. Exit so that whatever is supervising us (e.g. Docker) restarts us, but give the logs a moment to be written first
			setTimeout(() => process.exit(1), 1000)
		})
	process.stdin.resume() // Keep the process alive
	process.on('SIGINT', () => {
		// eslint-disable-next-line no-console
		console.log('[CLI] Paradise Stopping because of user CLI input')
		stopParadise('SIGINT')
	})
	// Sent by Docker/balena when the container is being stopped, e.g. for a software update or a reboot
	process.on('SIGTERM', () => stopParadise('SIGTERM'))
	process.on('exit', () => {
		// eslint-disable-next-line no-console
		console.log('[CLI] Paradise Stopped')
	})
}
