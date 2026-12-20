import fs from 'fs'
import path from 'path'
import { ConfigRepository } from './database/repository/config'
import logger, { errorToLog } from './logger'

/**
 * Balena applies updates (and restarts the app to do so) as soon as they have downloaded, which could be in the middle of a show.
 * Whilst this lockfile exists the balena supervisor will hold off applying updates and restarting containers.
 * The supervisor clears it on reboot, and a reboot requested with "force" ignores it.
 *
 * https://docs.balena.io/learn/deploy/release-strategy/update-locking/
 */
const lockFilePath = process.env.PARADISE_UPDATE_LOCK_PATH || '/tmp/balena/updates.lock'

/**
 * Take or release the update lock
 * @param locked - whether updates should be held off
 */
export const setUpdateLock = (locked: boolean): void => {
	try {
		// The directory is provided by the balena supervisor, so if it's missing we're not running on balena and there's nothing to lock
		if (!fs.existsSync(path.dirname(lockFilePath))) return
		if (locked) {
			// Must be created exclusively - the supervisor relies on this to avoid racing with us
			fs.closeSync(fs.openSync(lockFilePath, 'wx'))
			logger.info('Software updates are now being held off whilst the control panel is locked')
		} else {
			fs.unlinkSync(lockFilePath)
			logger.info('Software updates are no longer being held off')
		}
	} catch (err) {
		const code = (err as NodeJS.ErrnoException).code
		if (code === 'EEXIST' || code === 'ENOENT') return // Already in the state we wanted
		logger.warn('Unable to change the software update lock', errorToLog(err))
	}
}

/**
 * Match the update lock to the current configuration - updates are held off whilst the control panel is locked (unless that's been turned off)
 */
export const syncUpdateLock = async (): Promise<void> => {
	const deviceLock = await ConfigRepository.getItem('deviceLock')
	const blockUpdatesWhenLocked = await ConfigRepository.getItem('blockUpdatesWhenLocked')
	setUpdateLock(deviceLock === 'LOCKED' && blockUpdatesWhenLocked !== 'false')
}
