import axios from 'axios'
import fs from 'fs'
import path from 'path'
import dataSource from './database/dataSource'
import logger from './logger'
const destroyDatabaseIfExists = (): Promise<void> => {
	if (dataSource.isInitialized) return dataSource.destroy()
	else return Promise.resolve()
}
/**
 * Restart Paradise. On balena this reboots the whole device, otherwise the process exits (and is expected to be restarted by whatever is supervising it)
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export const reboot = (_reboot?: boolean, _force?: boolean) => {
	destroyDatabaseIfExists()
		.catch(err => {
			// eslint-disable-next-line no-console
			console.error('Unable to close database before reboot', err)
		})
		.then(() => {
			logger.close() // Otherwise corrupts logfile
			sendRebootCommand()
		})
}

export const factoryReset = () => {
	dataSource.destroy().then(() => {
		fs.unlink(process.env.PARADISE_DATABASE_PATH || path.join(__dirname, '../../../../database.sqlite'), err => {
			if (err) throw err
			reboot(true, false)
		})
	})
}

const sendRebootCommand = () => {
	if (process.env.BALENA_SUPERVISOR_ADDRESS && process.env.BALENA_SUPERVISOR_API_KEY) {
		balenaSupervisorApiReboot()
	} else process.exit(0)
}
const balenaSupervisorApiReboot = () => {
	// Cannot use logger here because it will be closed
	// eslint-disable-next-line no-console
	console.log('Rebooting device via balena supervisor API')
	return axios({
		method: 'POST',
		url: `${process.env.BALENA_SUPERVISOR_ADDRESS}/v1/reboot?apikey=${process.env.BALENA_SUPERVISOR_API_KEY}`,
		data: { force: true }, // Force, so that a reboot the user has asked for still happens whilst software updates are being held off
		timeout: 10000, // 10 seconds
	})
		.then(() => {
			// eslint-disable-next-line no-console
			console.log('Reboot request sent to balena')
		})
		.catch(err => {
			// The database and logger are already closed, so the only way to recover is to exit and let the container be restarted
			// eslint-disable-next-line no-console
			console.error('Reboot request to balena failed, so restarting Paradise instead', err?.message)
			process.exit(1)
		})
}
