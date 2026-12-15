import { randomUUID } from 'crypto'
import { ConfigRepository } from '../../database/repository/config'
import logger, { errorToLog } from '../../logger'
import { E131 } from './index'

/**
 * Keep a number from the configuration within sensible limits, so that a bad value can't stop the app from starting
 */
const clamp = (value: string, min: number, max: number, fallback: number): number => {
	const parsed = parseInt(value, 10)
	if (isNaN(parsed)) return fallback
	return Math.min(max, Math.max(min, parsed))
}

/**
 * Every sACN source needs an ID (the "CID") that's unique to it, so that receivers can tell sources apart.
 * One is generated the first time it's needed, and then kept so that this device is always seen as the same source.
 * @returns the 16 byte CID
 */
const getCID = async (): Promise<Buffer> => {
	let cid = await ConfigRepository.getItem('e131CID')
	if (!cid || !/^[0-9a-f]{32}$/.test(cid)) {
		cid = randomUUID().replace(/-/g, '')
		await ConfigRepository.save({ key: 'e131CID', value: cid })
	}
	return Buffer.from(cid, 'hex')
}

export const createE131 = async (): Promise<void> => {
	try {
		const enabled = await ConfigRepository.getItem('e131Enabled')
		if (enabled !== 'true') return
		const sourceName = (await ConfigRepository.getItem('e131SourceName')) || 'Paradise Pi'
		// Limits match those of the configuration page, apart from the first universe where the limit is that of sACN itself
		const universes = clamp(await ConfigRepository.getItem('e131Universes'), 1, 20, 1)
		const firstUniverse = clamp(await ConfigRepository.getItem('e131FirstUniverse'), 1, 63999 - (universes - 1), 1)
		const priority = clamp(await ConfigRepository.getItem('e131Priority'), 1, 200, 25)
		const frequency = clamp(await ConfigRepository.getItem('e131Frequency'), 1, 44, 5)
		const sampleTime = clamp(await ConfigRepository.getItem('e131Sampler_time'), 5, 300, 15)
		if (globalThis.e131) await destroyE131() // Never leave an old instance sending alongside the new one
		globalThis.e131 = new E131(
			firstUniverse,
			universes,
			sourceName,
			priority,
			frequency,
			sampleTime,
			await getCID()
		)
	} catch (err) {
		// Carry on without lighting output rather than taking the whole app (and the admin pages needed to fix it) down
		logger.error('Unable to start sACN (E1.31) output', errorToLog(err))
	}
}
export const destroyE131 = (): Promise<void> => {
	const instance = globalThis.e131
	if (!instance) return Promise.resolve()
	delete globalThis.e131
	return instance.destroy().catch(err => {
		logger.error('Unable to cleanly stop sACN (E1.31) output', errorToLog(err))
	})
}
