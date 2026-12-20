import { Database } from '../../../../shared/database'
import { DatabaseFader } from '../../../../shared/sharedTypes'
import { FaderRepository } from '../../database/repository/fader'
import logger from '../../logger'
import { createDatabaseObject, sendDatabaseObject } from '../database'
import { httpMethods } from '../router'
/**
 * This is a REST router for the fader API.
 * @param path - The path requested by the original route requestor
 * @param method - The method requested by the original route requestor
 * @param payload - Any payload sent
 * @returns the retrieved response from the given route
 * @throws an error if the requested route is not found
 */
export const faderRouter = (path: Array<string>, method: httpMethods, payload: apiObject): Promise<apiObject> => {
	logger.silly('Fader router has a request', { path, method, payload })
	return new Promise((resolve, reject) => {
		if (path[0] === 'log' && path.length === 1 && method === 'POST') {
			logger.log('history', `${payload.name} fader changed`, {
				historyType: 'osc-fader',
				faderAddress: payload.address,
				faderValue: globalThis.osc ? Math.floor(globalThis.osc.getFaderValue(payload.address) * 100) : null,
				faderId: payload.id,
				faderName: payload.name,
			})
			resolve({})
		} else if (method === 'PUT') {
			return FaderRepository.setAllFromApp(payload as Array<DatabaseFader>)
				.then(() => {
					return createDatabaseObject('updating all faders in bulk')
				})
				.then((response: Database) => {
					sendDatabaseObject(response)
					resolve({})
				})
				.catch(reject)
		} else if (method === 'POST') {
			if (!globalThis.osc) reject(new Error('OSC is not enabled'))
			else if (payload && typeof payload.address === 'string' && typeof payload.value === 'number') {
				globalThis.osc.sendFaderValue(payload.address, payload.value)
				resolve({})
			} else reject(new Error('Payload not sent'))
		} else reject(new Error('Path not found'))
	})
}
