/* eslint-disable @typescript-eslint/no-this-alias */
import { Client, Server } from '@paradise-pi/e131'
import ip from 'ip'
import { performance } from 'perf_hooks'
import { Database } from '../../../../shared/database'
import { ChannelData } from '../../../../shared/sharedTypes'
import { broadcast } from '../../api/broadcast'
import { createDatabaseObject, sendDatabaseObject } from '../../api/database'
import { PresetRepository } from '../../database/repository/preset'
import logger, { errorToLog } from '../../logger'

interface channelFade {
	channel: number
	universe: number
	fadeFrom: number
	fadeTo: number
	fadeFromTimestamp: number
	fadeToTimestamp: number
}

interface WorkingUniverseData {
	// Whilst the universe is being sampled a count is kept of how often each level (0-255) was seen on each channel, which is then converted to final values.
	// Each universe is a single array of 512 channels x 256 levels, which keeps memory use fixed no matter how long sampling runs for.
	[sourceName: string]: {
		[universe: number]: Uint32Array
	}
}

/**
 * sACN = E1.31
 */
export class E131 {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	private e131Clients: Array<any>
	private fades: Array<channelFade>
	private firstUniverse: number
	private universes: number
	private sourceName: string
	private priority: number
	private frequency: number
	private running: boolean
	private sampleTime: number
	private cid: Buffer
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	private samplingServer: any = null
	private sampling = false // Sampling mode is in progress, so output is stopped
	private destroyed = false // This instance has been replaced (e.g. by a config change) so must never start sending again
	private loopId = 0 // Incremented each time sending is (re)started, so that loops from before a restart stop themselves

	constructor(
		firstUniverse: number,
		universes: number,
		sourceName: string,
		priority: number,
		frequency: number,
		sampleTime: number,
		cid: Buffer
	) {
		this.firstUniverse = firstUniverse
		this.universes = universes
		this.sourceName = sourceName
		this.priority = priority
		this.frequency = frequency
		this.sampleTime = sampleTime
		this.cid = cid
		logger.debug('Opening E1.31 Connection')
		this.init()
	}

	private init() {
		this.running = true
		this.setupUniverses()
		this.initSending()
	}

	/**
	 * Setup instances of the E1.31 class for each universe needed
	 */
	private setupUniverses() {
		this.e131Clients = []
		this.fades = []
		for (let i = this.firstUniverse; i <= this.firstUniverse + this.universes - 1; i++) {
			this.e131Clients[i] = { client: new Client(i) }
			this.e131Clients[i]['client']._socket.on('error', (err: unknown) => {
				// Without a listener an error on the socket would crash the whole app
				logger.warn('sACN (E1.31) socket error', { universe: i, ...errorToLog(err) })
			})
			this.e131Clients[i]['packet'] = this.e131Clients[i]['client'].createPacket(512)
			this.e131Clients[i]['addressData'] = this.e131Clients[i]['packet'].getSlotsData()
			this.e131Clients[i]['packet'].setSourceName(this.sourceName)
			this.e131Clients[i]['packet'].setUniverse(i)
			this.e131Clients[i]['packet'].setPriority(this.priority)
			this.e131Clients[i]['packet'].setCID(this.cid)
			this.e131Clients[i]['packet'].setOption(this.e131Clients[i]['packet'].Options.TERMINATED, false)
		}
	}
	/**
	 * Start sending E1.31 packets
	 */
	private initSending() {
		//Start sending out data to the universes specified
		this.loopId++
		if (this.universes > 0) {
			for (let universe = this.firstUniverse; universe <= this.firstUniverse + this.universes - 1; universe++) {
				this.send(universe, this.loopId)
			}
		}
	}
	/**
	 * Send a universe of data, and set it up to send it again soon
	 * @param universe - number of the universe to send
	 * @param loopId - which run of the sending loop this is part of
	 */
	private send(universe: number, loopId: number) {
		if (this.running && loopId === this.loopId && this.e131Clients[universe]) {
			const self = this
			this.checkForFades() //every cycle, check whether anything is fading
			this.e131Clients[universe]['client'].send(this.e131Clients[universe]['packet'], () => {
				setTimeout(() => {
					self.send(universe, loopId)
				}, 1000 / self.frequency)
			})
		}
	}
	/**
	 * Stop sending for good - used when this instance is being replaced
	 * @returns promise that resolves when the termination is done
	 */
	public destroy(): Promise<void> {
		this.destroyed = true
		return this.terminate()
	}
	/**
	 * Stop sending and close all connections
	 * @returns promise that resolves when the termination is done
	 */
	public terminate(): Promise<void> {
		logger.debug('Terminating E1.31 Client')
		this.running = false // Stop the normal loop to avoid client confusion
		return [...Array(Math.max(this.universes, 0))].reduce((previous, _current, i) => {
			return previous.then(() => {
				// Set the packet to be a terminator packet (warns the clients that this is the last time they'll hear from it)
				if (
					this.e131Clients &&
					this.e131Clients[i + this.firstUniverse] &&
					this.e131Clients[i + this.firstUniverse]['packet']
				) {
					this.e131Clients[i + this.firstUniverse]['packet'].setOption(
						this.e131Clients[i + this.firstUniverse]['packet'].Options.TERMINATED,
						true
					)
					return new Promise<void>(resolve => {
						// Send out the final packet
						this.e131Clients[i + this.firstUniverse]['client'].send(
							this.e131Clients[i + this.firstUniverse]['packet'],
							() => {
								// Close the connection
								try {
									this.e131Clients[i + this.firstUniverse]['client']._socket.close()
								} catch (err) {
									logger.debug('E1.31 socket was already closed', errorToLog(err))
								}
								this.e131Clients[i + this.firstUniverse] = undefined
								resolve()
							}
						)
					})
				} else {
					return Promise.resolve()
				}
			})
		}, Promise.resolve())
	}
	/**
	 * Check if any fades are in progress, and if they are update the progress through the array appropriately
	 */
	private checkForFades() {
		const timeNow = performance.now() // Not the wall clock, which jumps when the time is synced after boot
		let i = this.fades.length
		while (i--) {
			if (!this.e131Clients[this.fades[i].universe]) {
				// Universe is no longer being output
				this.fades.splice(i, 1)
			} else if (
				this.e131Clients[this.fades[i].universe]['addressData'][this.fades[i].channel - 1] ===
				this.fades[i].fadeTo
			) {
				// If it's already at the value, don't bother with further logic and setting it again
				this.fades.splice(i, 1)
			} else if (
				this.fades[i].fadeFromTimestamp !== this.fades[i].fadeToTimestamp &&
				this.fades[i].fadeToTimestamp > timeNow
			) {
				//how far through time period are we
				const fadePercent =
					(timeNow - this.fades[i].fadeFromTimestamp) /
					(this.fades[i].fadeToTimestamp - this.fades[i].fadeFromTimestamp)
				//update channel to that level
				this.e131Clients[this.fades[i].universe]['addressData'][this.fades[i].channel - 1] = Math.round(
					this.fades[i].fadeFrom + (this.fades[i].fadeTo - this.fades[i].fadeFrom) * fadePercent
				)
			} else {
				// Time is up, so set to final value and remove from array
				this.e131Clients[this.fades[i].universe]['addressData'][this.fades[i].channel - 1] =
					this.fades[i].fadeTo
				this.fades.splice(i, 1)
			}
		}
	}
	/**
	 * Update a given universe's channel levels - this is the function called right across the project to update values
	 *
	 * @param thisUniverse - the universe number to update
	 * @param channelData  - [channel:number, level:number]
	 * @param fadeTime - (optional) Fade time in ms
	 */
	public update(thisUniverse: number, channelData: Array<ChannelData>, fadeTime = 0) {
		//Check universe is valid, and that we're currently outputting (we're not whilst sampling)
		if (
			this.running &&
			Array.isArray(channelData) &&
			this.universes + this.firstUniverse - 1 >= thisUniverse &&
			this.firstUniverse <= thisUniverse &&
			this.e131Clients[thisUniverse]
		) {
			const dateNow = performance.now()
			if (typeof fadeTime !== 'number' || isNaN(fadeTime) || fadeTime < 0) fadeTime = 0
			for (const thisChannel of channelData) {
				const channel = Number(thisChannel.channel)
				const level = Math.round(Number(thisChannel.level))
				if (!Number.isInteger(channel) || channel < 1 || channel > 512 || isNaN(level)) continue // Not a valid DMX address or level
				const thisFade = {
					channel,
					universe: thisUniverse,
					fadeFrom: this.e131Clients[thisUniverse]['addressData'][channel - 1],
					fadeTo: Math.min(255, Math.max(0, level)),
					fadeFromTimestamp: dateNow,
					fadeToTimestamp: dateNow + fadeTime,
				}
				//remove existing fade from array
				const currentIndex = this.fades.findIndex(
					item => item.channel == channel && item.universe == thisUniverse
				)
				//if >-1, channel already exists in array
				if (currentIndex > -1) {
					//remove the old fade
					this.fades.splice(currentIndex, 1)
				}
				//always add new fade
				this.fades.push(thisFade)
			}
		}
	}
	/**
	 * Convert from the object format used in the database to the array format used by the E131 class
	 * @param object - object to be converted to an array
	 * @returns array in the correct format
	 */
	public convertObjectToChannelData(object: { [key: string]: string }): Array<ChannelData> {
		const returnArray: Array<ChannelData> = []
		Object.entries(object).forEach(([key, value]) => {
			returnArray.push({ channel: parseInt(key), level: parseInt(value) })
		})
		return returnArray
	}
	/**
	 * Sample the sACN being sent by other devices on the network, storing what's found as presets. Output is stopped whilst this runs.
	 */
	public async sampleE131() {
		if (this.sampling || this.destroyed) {
			logger.warn('Sampling mode requested, but it is already running')
			return
		}
		//get our current ip so we know which network interface is usable
		const ipAddress = ip.address()
		if (!ipAddress || ipAddress === '127.0.0.1') {
			// Joining the multicast groups would fail (and take the app with it) if there's no network to listen on
			logger.warn('Sampling mode not started as there is no network connection')
			broadcast('e131SamplingMode', {
				status: false,
				messageType: 'STOP',
				message: 'No network connection found, so unable to sample',
			})
			return
		}
		this.sampling = true
		try {
			await this.runSampling(ipAddress)
		} catch (err) {
			logger.error('Sampling mode failed', errorToLog(err))
		} finally {
			// Whatever happened, make sure the receiver is closed and that output resumes
			if (this.samplingServer) {
				try {
					this.samplingServer.close()
				} catch (err) {
					logger.debug('Sampling receiver was already closed', errorToLog(err))
				}
				this.samplingServer = null
			}
			this.sampling = false
			if (!this.destroyed) this.init()
			broadcast('e131SamplingMode', {
				status: false,
				messageType: 'STOP',
				message: 'Sampling completed',
			})
		}
		createDatabaseObject('Added sampled universes')
			.then((response: Database) => {
				sendDatabaseObject(response)
			})
			.catch(err => logger.error('Unable to send database after sampling', errorToLog(err)))
	}

	/**
	 * The body of sampling mode
	 * @param ipAddress - the address of the network interface to listen on
	 */
	private async runSampling(ipAddress: string) {
		logger.debug('Starting Sampling Mode - storing most common value for each parameter where effects are in use')

		const numUniverses = this.universes > 20 ? 20 : this.universes // 20 universe limit is enforced due to memory limitations
		const universes = Array.from({ length: numUniverses }, (_, i) => i + this.firstUniverse) // Generates an array like [1,2,3,4,5] because that's what the lib likes
		const sampleModeDuration =
			this.sampleTime === undefined || this.sampleTime > 300 || this.sampleTime < 5
				? 15000
				: this.sampleTime * 1000

		broadcast('e131SamplingMode', {
			messageType: 'START',
			status: true,
			duration: sampleModeDuration + 3000,
			message: `Launching sampling mode`,
		})
		await this.terminate() // Stop light output entirely and clear all universes
		await new Promise(resolve => setTimeout(resolve, 2000)) // Wait for other sACN clients to detect that we've stopped sending
		//Create our actual server object now port is free as we need to wait for the E131 lib to terminate
		const server = new Server(universes, 5568, ipAddress)
		this.samplingServer = server
		logger.debug('E1.31 Server (receiver) started')
		broadcast('e131SamplingMode', {
			messageType: 'LOGLINE',
			message: `Started sampling mode for ${sampleModeDuration / 1000} seconds`,
		})

		server.on('listening', () => {
			broadcast('e131SamplingMode', {
				messageType: 'LOGLINE',
				message: 'Listening on port ' + server.getPort() + ' - ' + server.getUniverses() + ' universes',
			})
			logger.debug(
				'Sampling mode Listening on port ' + server.getPort() + ' - ' + server.getUniverses() + ' universes'
			)
		})

		server.on('error', (error: unknown) => {
			broadcast('e131SamplingMode', {
				messageType: 'LOGLINE',
				message: 'Encountered error trying to sample data: ' + error,
			})
			logger.warn('Encountered error whilst sampling', errorToLog(error))
		})

		const universeData: WorkingUniverseData = {}
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		server.on('packet', (packet: any) => {
			const sourceName: string = packet.getSourceName().replace(/\0/g, '')
			const universe: number = packet.getUniverse()
			const slotsData = packet.getSlotsData()
			const priority: number = packet.getPriority()

			if (priority != 0) {
				// For some reason, known only to the developers of this library/sACN (I'm not even sure)........you get some bizarre packets that are just priorities and nothing else from time to time. The only feature of these I can find is that they have no priority, so if you find one without priority just ignore it and hope for the best.
				if (universeData[sourceName] === undefined) {
					universeData[sourceName] = {}
					broadcast('e131SamplingMode', {
						messageType: 'LOGLINE',
						message: 'Found new device ' + sourceName,
					})
					logger.info('Sampling mode found new device ' + sourceName)
				}
				if (universeData[sourceName][universe] === undefined) {
					universeData[sourceName][universe] = new Uint32Array(512 * 256)
					broadcast('e131SamplingMode', {
						messageType: 'LOGLINE',
						message: 'Found universe ' + universe + ' for device ' + sourceName,
					})
					logger.info('Sampling mode found universe ' + universe + ' for device ' + sourceName)
				}
				const counts = universeData[sourceName][universe]
				for (let i = 0; i < slotsData.length && i < 512; i++) {
					counts[i * 256 + slotsData[i]]++
				}
			}
		})

		await new Promise(resolve => setTimeout(resolve, sampleModeDuration)) // Wait the specified amount of time before stopping the server
		broadcast('e131SamplingMode', {
			messageType: 'LOGLINE',
			message: 'Sampling complete, collating data',
		})
		for (const [deviceName, device] of Object.entries(universeData)) {
			for (const [universeID, universeData] of Object.entries(device)) {
				const finishedUniverseData: {
					[channel: number]: number
				} = {}
				for (let channel = 0; channel < 512; channel++) {
					// Find the level that was seen most often for this channel (the last one seen wins a tie)
					let mode: number = null
					let modeCount = 0
					for (let level = 0; level < 256; level++) {
						const count = universeData[channel * 256 + level]
						if (count > 0 && count >= modeCount) {
							mode = level
							modeCount = count
						}
					}
					if (mode !== null) finishedUniverseData[channel + 1] = mode
				}
				await PresetRepository.insert({
					name: 'Universe ' + universeID + ' sampled from ' + deviceName,
					universe: universeID,
					type: 'e131',
					data: JSON.parse(JSON.stringify(finishedUniverseData)),
					id: null,
					fadeTime: 0,
					variableLogic: JSON.parse(JSON.stringify({ rules: [] })),
					displayVariableLogic: JSON.parse(JSON.stringify({ showHide: 'show', rules: [] })),
					timeClockTriggers: null,
					device: null,
					httpTriggerEnabled: false,
					folder: null,
					icon: null,
					color: '#2C2E33',
				})
					.then(() => logger.info('Sampling mode created a new preset'))
					.catch(err => logger.error(err))
			}
		}

		logger.info('Finished sampling - Resuming E1.31 Connection & Uploading Presets')
	}
}
