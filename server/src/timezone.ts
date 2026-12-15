import { ConfigRepository } from './database/repository/config'
import logger from './logger'

const environmentTimezone = process.env.TZ // Whatever was set outside of Paradise (e.g. a balena device variable), used if nothing is configured

/**
 * Check a timezone name is one that this system knows about
 * @param timezone - an IANA timezone name such as Europe/London
 * @returns whether it can be used
 */
export const isValidTimezone = (timezone: string): boolean => {
	try {
		new Intl.DateTimeFormat('en-GB', { timeZone: timezone })
		return true
	} catch {
		return false
	}
}

/**
 * Apply the configured timezone to this process, so time clock triggers and log timestamps are in local time.
 * Without this a container runs in UTC, so triggers are an hour out whenever daylight saving applies.
 */
export const applyTimezone = async (): Promise<void> => {
	const timezone = await ConfigRepository.getItem('timezone')
	if (timezone && isValidTimezone(timezone)) {
		process.env.TZ = timezone
	} else {
		if (timezone) logger.warn('Configured timezone is not recognised, so it has been ignored', { timezone })
		if (environmentTimezone) process.env.TZ = environmentTimezone
		else delete process.env.TZ
	}
}
