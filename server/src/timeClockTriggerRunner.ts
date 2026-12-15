import { presetRouter } from './api/preset/presetRouter'
import { ConfigRepository } from './database/repository/config'
import { TimeClockTriggersRepository } from './database/repository/timeClockTrigger'
import logger, { errorToLog } from './logger/index'

/**
 * Work out when a trigger is due today, in the local timezone
 * @param now - the current time
 * @param time - the time of day the trigger is set for, as HH:MM
 * @returns the timestamp it's due at, or null if the time can't be understood
 */
export const triggerTimestampToday = (now: Date, time: string): number | null => {
	const parts = typeof time === 'string' ? time.split(':') : []
	const hours = parseInt(parts[0], 10)
	const minutes = parseInt(parts[1], 10)
	if (isNaN(hours) || isNaN(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null
	return new Date(now.getFullYear(), now.getMonth(), now.getDate(), hours, minutes, 0, 0).valueOf()
}

export const timeClockTriggerRunner = (): Promise<void> => {
	const date = new Date()
	let locked = false
	const dayOfWeek = ['sun', 'mon', 'tues', 'weds', 'thurs', 'fri', 'sat'][date.getDay()]
	const currentTimeStamp = date.valueOf()
	return ConfigRepository.getItem('deviceLock')
		.then(deviceLock => {
			if (deviceLock === 'LOCKED') {
				locked = true
			}
			return TimeClockTriggersRepository.getToRun(dayOfWeek)
		})
		.then(timeClockTriggers =>
			Promise.all(
				timeClockTriggers.map(timeClockTrigger => {
					const timeClockTriggerTimeStamp = triggerTimestampToday(date, timeClockTrigger.time)
					if (
						timeClockTriggerTimeStamp !== null &&
						currentTimeStamp >= timeClockTriggerTimeStamp && // Time is now after the trigger time
						currentTimeStamp <= timeClockTriggerTimeStamp + timeClockTrigger.timeout * 60 * 1000 && //Time is before the timeout
						timeClockTrigger.lastTriggered < timeClockTriggerTimeStamp // Last triggered is before the trigger time
					) {
						return TimeClockTriggersRepository.update(timeClockTrigger.id, {
							lastTriggered: currentTimeStamp,
						})
							.then(() => {
								if (timeClockTrigger.presetId === null || timeClockTrigger.presetId === undefined) {
									// The preset has been deleted, or was never set
									logger.warn('Time clock trigger has no preset to recall', {
										timeClockTriggerId: timeClockTrigger.id,
									})
								} else if (!locked || timeClockTrigger.enabledWhenLocked) {
									logger.debug('Triggering time clock trigger', { timeClockTrigger })
									logger.log('history', 'Preset recalled by time clock trigger', {
										historyType: 'preset-timeclocktrigger',
										presetId: timeClockTrigger.presetId,
									})
									return presetRouter(['recall', timeClockTrigger.presetId.toString()], 'GET', {})
								}
							})
							.catch(err => {
								logger.error('Time clock trigger failed', {
									timeClockTriggerId: timeClockTrigger.id,
									...errorToLog(err),
								})
							})
					}
				})
			)
		)
		.then(() => undefined)
		.catch(err => {
			// One failed run must not stop the clock - it will try again in 20 seconds
			logger.error('Time clock trigger runner failed', errorToLog(err))
		})
}
