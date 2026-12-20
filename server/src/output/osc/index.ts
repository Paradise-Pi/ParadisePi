/* eslint-disable @typescript-eslint/no-explicit-any */
import oscHandler from 'osc'
import { performance } from 'perf_hooks'
import { clearInterval } from 'timers'
import { faderArrayToString, faderStringBackToString } from '../../../../shared/faderFunctions'
import { meter1PacketParser } from '../../../../shared/meterFunctions'
import { DatabaseFader, OSCDatastore, OSCFormValue } from '../../../../shared/sharedTypes'
import { broadcast } from '../../api/broadcast'
import { FaderRepository } from '../../database/repository/fader'
import logger, { errorToLog } from '../../logger'

/**
 * Verify if object is an OSCFormValue
 * @param data - an object
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function instanceofOSCFormValue(data: any): data is OSCFormValue {
	return (
		data.command1 !== undefined &&
		data.value1 !== undefined &&
		data.command2 !== undefined &&
		data.value2 !== undefined &&
		data.key !== undefined
	)
}

interface simpleOSCMessage {
	address: string
	args: Array<string | number>
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function instanceofSimpleOSCMessage(data: any): data is simpleOSCMessage {
	return (
		typeof data === 'object' &&
		typeof data.address === 'string' &&
		typeof data.args === 'object' &&
		data.args.every((arg: any) => typeof arg === 'string' || typeof arg === 'number')
	)
}

/**
 * OSC Controller class
 * Cannot be called directly - create a child class for each device type (see devices subdirectory)
 */
export default abstract class OSC {
	private udpPort: any
	private lastOSCMessage: number
	private consoleAddress: string
	private oscPort: number //osc port of device
	private deviceType: string
	private statusCheckerTimer: NodeJS.Timer
	private subscriberTimer: NodeJS.Timer
	private datastore: OSCDatastore
	private statusCheckInterval = 0
	private terminated = false // Once terminated the socket is closed, so nothing more can be sent
	private broadcastTimer: NodeJS.Timeout | null = null
	private lastErrorLogged = 0
	private errorsSuppressed = 0

	/**
	 * Create a new osc object, and setup connection
	 * @param address - ip address of console
	 * @param port - osc port of console
	 * @param master - string address of master fader of the console (eg "/lr" for xair)
	 */
	constructor(address: string, port: number, deviceType: string) {
		this.consoleAddress = address
		this.oscPort = port
		this.deviceType = deviceType
		this.lastOSCMessage = -Infinity
		this.datastore = {
			status: false,
			mixerName: false,
			metering: false,
			faderValues: {},
			faderMutes: {},
		}
		this.setupOSC()
	}

	/**
	 * Setup a subscription to updates from the console, or renew those subscriptions. These subscriptions expire every 10 seconds, so must be renewed before then (see set interval below)
	 */
	private subscribeOSC() {
		if (this.deviceType === 'xair' || this.deviceType === 'x32') {
			this.send({ address: '/xremote' }) // Subscribe to all changes on the device except metering
			this.send({ address: '/meters', args: [{ type: 's', value: '/meters/1' }] }) // Subscribe to metering
		}
	}

	/**
	 * Send a message to the console. Everything goes through here so that nothing is sent once the socket has been closed (which would throw)
	 * @param message - the osc message to send
	 */
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	private send(message: { address: string; args?: any }) {
		if (this.terminated) return
		try {
			this.udpPort.send(message)
		} catch (err) {
			this.logError(err)
		}
	}

	/**
	 * Log an error from the connection - but not too often.
	 * When the console or network is unreachable every single send fails, which would otherwise write to the log (on the SD card) several times a second.
	 * @param err - the error
	 */
	private logError(err: unknown) {
		const now = performance.now()
		if (now - this.lastErrorLogged > 60000) {
			logger.warn('[OSC] Connection error', { ...errorToLog(err), similarErrorsNotLogged: this.errorsSuppressed })
			this.lastErrorLogged = now
			this.errorsSuppressed = 0
		} else this.errorsSuppressed++
	}

	/**
	 * Iterate through all faders to get initial levels for them - subscribing only gets changes not the values they're currently at!
	 * We also call this when firing a preset, as that might have impacted faders, and when we make a change we're not notified by the device
	 */
	private manuallyGetFaderPositions() {
		if (this.terminated) return
		FaderRepository.getAll()
			.then((faders: DatabaseFader[]) => {
				faders.forEach(entry => {
					// Fader
					this.send({
						address: '/' + faderArrayToString(entry.type, entry.channel, this.deviceType) + '/mix/fader',
						args: [],
					})
					// Mute status
					this.send({
						address: '/' + faderArrayToString(entry.type, entry.channel, this.deviceType) + '/mix/on',
						args: [],
					})
				})
			})
			.catch(err => logger.warn('[OSC] Unable to get fader positions', errorToLog(err)))
	}

	/**
	 * Check we're actually connected, and try to reconnect if not
	 */
	private checkStatusOSC(): void {
		const currentMillis = performance.now() // Not the wall clock, which jumps when the time is synced after boot
		if (
			currentMillis - this.lastOSCMessage > 500 &&
			currentMillis - this.lastOSCMessage < 3000 &&
			this.datastore.status
		) {
			// Not heard for over 500ms, so assume we might have lost connection and try and get something back
			this.send({ address: '/status', args: [] })
		} else if (currentMillis - this.lastOSCMessage >= 3000) {
			// Been over 3 seconds since last message, so assume we're not connected and try to reconnect once more
			this.send({ address: '/status', args: [] }) // Keep trying to connect - in case it comes back
			if (this.datastore.status) {
				this.datastore.status = false
				this.datastore.metering = false // Otherwise the meters are left frozen at their last values
				this.datastoreUpdated()
			}
			if (this.statusCheckInterval !== 2000) this.setCheckStatusCycle(2000) // Turn the frequency right down, we don't need to spam it constantly
		} else if (currentMillis - this.lastOSCMessage < 500 && !this.datastore.status) {
			// We're not connected but we have heard recently, so we need to setup the connection again
			this.send({ address: '/info', args: [] })
			this.datastore.status = true
			this.setCheckStatusCycle(250) // Turn the frequency back up to maintain a connection
			this.subscribeOSC()
			this.manuallyGetFaderPositions()
			this.datastoreUpdated()
		}
	}
	/**
	 * Set the check status cycle timings to a new value
	 * @param interval - time in ms to wait before checking status
	 */
	private setCheckStatusCycle(interval: number) {
		if (typeof this.statusCheckerTimer === 'object') {
			clearInterval(this.statusCheckerTimer as unknown as number)
		}
		if (this.terminated) return
		this.statusCheckInterval = interval
		this.statusCheckerTimer = setInterval(() => {
			this.checkStatusOSC()
		}, interval)
	}

	/**
	 * Send the frontend a new database of stuff from OSC, such as faders + metering + status
	 * @param data - data to send to frontend
	 */
	private datastoreUpdated() {
		// The console sends metering around 20 times a second, and sending every one of those on to every screen is a lot of work for a Pi.
		// So updates are gathered up and sent at most 10 times a second.
		if (this.broadcastTimer !== null || this.terminated) return
		this.broadcastTimer = setTimeout(() => {
			this.broadcastTimer = null
			broadcast('oscDatastoreUpdate', this.datastore)
		}, 100)
	}

	/**
	 * Get a copy of the database of stuff from OSC
	 * @returns database
	 */
	public getDatastore() {
		return this.datastore
	}

	/**
	 * Setup actual osc handling
	 */
	private setupOSC() {
		this.udpPort = new oscHandler.UDPPort({
			localAddress: '0.0.0.0',
			localPort: 0,
			remotePort: this.oscPort,
			remoteAddress: this.consoleAddress,
		})

		this.udpPort.on('ready', () => {
			logger.log('info', '[OSC] UDP Socket open and listening')
			this.setCheckStatusCycle(250)
			this.subscriberTimer = setInterval(() => {
				this.subscribeOSC()
			}, 9000)
		})

		this.udpPort.on('message', (oscMessage: { address: string; parsed: any; args: any[] }) => {
			this.lastOSCMessage = performance.now()
			if (!this.datastore.status) this.checkStatusOSC() // We've heard from the console, so reconnect straight away rather than waiting for the next check
			if (oscMessage.address === '/meters/1') {
				this.datastore.metering = meter1PacketParser(oscMessage.args[0], this.deviceType)
			} else if (oscMessage.address === '/status' && oscMessage.args.length === 3) {
				this.datastore.mixerName = oscMessage.args[2]
			} else if (oscMessage.address === '/info' && oscMessage.args.length === 4) {
				// Example ["V2.07","X32 Emulator","X32","4.06"]
				this.datastore.mixerName = oscMessage.args[1]
			} else if (oscMessage.address.endsWith('/mix/fader') && oscMessage.args.length === 1) {
				this.datastore.faderValues[faderStringBackToString(oscMessage.address, this.deviceType)] =
					oscMessage.args[0]
			} else if (oscMessage.address.endsWith('/mix/on') && oscMessage.args.length === 1) {
				this.datastore.faderMutes[faderStringBackToString(oscMessage.address, this.deviceType)] =
					oscMessage.args[0] === 1
			} else {
				logger.debug('[OSC] Received unrecognised message', { oscMessage })
			}
			this.datastoreUpdated()
		})
		this.udpPort.on('error', (err: any) => {
			this.logError(err)
		})

		//actually open the content
		this.udpPort.open()
	}

	/**
	 * Close the connection and the port
	 */
	public terminate() {
		this.terminated = true
		try {
			this.udpPort.close()
		} catch (err) {
			logger.debug('[OSC] Port was already closed', errorToLog(err))
		}
		this.lastOSCMessage = -Infinity
		this.datastore.status = false
		clearInterval(this.statusCheckerTimer as unknown as number)
		clearInterval(this.subscriberTimer as unknown as number)
		if (this.broadcastTimer !== null) clearTimeout(this.broadcastTimer)
		this.broadcastTimer = null
		logger.debug('Terminating UPD Port for OSC')
	}

	/**
	 * Send the value of a fader, to be set on the device
	 * @param faderString	- string of the fader to set the value of (e.g. /ch/1/mix/fader)
	 * @param value - a value between 0 and 1
	 */
	public sendFaderValue(faderString: string, value: number) {
		this.send({ address: faderString, args: [{ type: 'f', value: [value] }] })
		this.datastore.faderValues[faderStringBackToString(faderString, this.deviceType)] = value
		this.datastoreUpdated()
	}

	/**
	 * Retrieve the value of a fader
	 * @param faderString - string of the fader to get the value of (e.g. /ch/1/mix/fader)
	 * @returns - a value between 0 and 1
	 */
	public getFaderValue(faderString: string) {
		return this.datastore.faderValues[faderStringBackToString(faderString, this.deviceType)]
	}

	/**
	 * Preset sending handler
	 * @param presetData - a SINGLE OSCFormValue Preset command, single simpleOSCMessage or an address string to send
	 * A simple OSC message consists of an address and an array of arguments
	 */
	public sendPreset(presetData: OSCFormValue | simpleOSCMessage | string) {
		if (typeof presetData === 'string') {
			this.send({ address: presetData, args: [] })
		} else if (instanceofSimpleOSCMessage(presetData)) {
			this.send(presetData)
		} else if (instanceofOSCFormValue(presetData)) {
			const address =
				presetData.command1 +
				(presetData.value1 ? String(presetData.value1).padStart(2, '0') : '') +
				presetData.command2
			let args = {}
			if (Number.isInteger(Number(presetData.value2))) {
				//assuming we have an integer so need an integer type
				args = { type: 'i', value: presetData.value2 }
			} else {
				//we have a decimal number so need a floating point type
				args = { type: 'f', value: presetData.value2 }
			}

			//Actual sending
			logger.debug('Sending OSC Packet to address from Preset ' + address, { args })
			this.send({ address: address, args: [args] })
			setTimeout(() => {
				this.manuallyGetFaderPositions() //get the fader positions after a preset is sent, as they might have moved - but delay for 500ms to allow the preset to be applied
			}, 500)
		} else {
			logger.error('sendPreset called with invalid data type', { presetData })
		}
	}
}
