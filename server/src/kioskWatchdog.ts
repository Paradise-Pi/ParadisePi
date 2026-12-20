import axios from 'axios'
import logger, { errorToLog } from './logger'

/**
 * Paradise is normally shown on a screen attached to the device by a separate browser (the balena browser block).
 *
 * That browser opens the control panel as soon as it starts, without waiting for Paradise to be ready - and if it gets there first
 * it shows a "can't be reached" page and stays on it, as there's nobody there to press reload. The same goes if the page ever crashes.
 *
 * Once the control panel has loaded it reconnects by itself within a few seconds, forever. So if the screen hasn't been connected for a while,
 * the page isn't loaded - and the browser is asked to load it again.
 *
 * Only runs if PARADISE_KIOSK_BROWSER_API is set to the address of the browser block's API.
 */
const browserApi = process.env.PARADISE_KIOSK_BROWSER_API
const CHECK_INTERVAL = 30 * 1000
const DISCONNECTED_BEFORE_REFRESH = 60 * 1000 // How long the screen has to have been disconnected for - plenty of time for a loaded page to reconnect
const MAX_REFRESHES = 3 // Stop after this many refreshes without the screen connecting - there may be no screen, or it may be showing something else on purpose

let lastConnected = Date.now()
let refreshesSinceConnected = 0
let interval: NodeJS.Timeout | null = null

/**
 * Start watching for the local screen
 * @param isLocalScreenConnected - returns whether a control panel on this device is currently connected
 */
export const startKioskWatchdog = (isLocalScreenConnected: () => boolean): void => {
	if (!browserApi || interval !== null) return
	lastConnected = Date.now()
	interval = setInterval(() => {
		if (isLocalScreenConnected()) {
			lastConnected = Date.now()
			refreshesSinceConnected = 0
			return
		}
		if (Date.now() - lastConnected < DISCONNECTED_BEFORE_REFRESH || refreshesSinceConnected >= MAX_REFRESHES) return
		refreshesSinceConnected++
		lastConnected = Date.now() // Give the browser time to restart before checking again
		logger.warn('The screen on this device is not showing the control panel, so the browser is being restarted', {
			attempt: refreshesSinceConnected,
		})
		axios({ method: 'POST', url: `${browserApi}/refresh`, timeout: 10000 }).catch(err => {
			logger.warn('Unable to restart the browser', errorToLog(err))
		})
	}, CHECK_INTERVAL)
	interval.unref()
}

export const stopKioskWatchdog = (): void => {
	if (interval !== null) clearInterval(interval)
	interval = null
}
