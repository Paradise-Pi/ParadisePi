import logger from '../../logger'
import { httpMethods } from '../router'
/**
 * This is a REST router for the output modules API.
 * @param path - The path requested by the original route requestor
 * @param method - The method requested by the original route requestor
 * @param payload - Any payload sent
 * @returns the retrieved response from the given route
 * @throws an error if the requested route is not found
 */
export const outputModulesRouter = (
	path: Array<string>,
	method: httpMethods,
	payload: apiObject
): Promise<apiObject> => {
	logger.silly('e131 router has a request', { path, method, payload })
	return new Promise((resolve, reject) => {
		if (path[0] === 'e131') {
			if (!globalThis.e131) return reject(new Error('sACN (E1.31) is not enabled'))
			if (path[1] === 'startSampling') {
				return globalThis.e131
					.sampleE131()
					.then(() => resolve({}))
					.catch(reject)
			} else if (path[1] === 'output' && method === 'PUT') {
				globalThis.e131.update(payload.universe, payload.channelData, payload.fadeTime)
				logger.log('history', `sACN Value manually changed`, {
					historyType: 'e131-value',
					...payload,
				})
				return resolve({})
			}
		} else if (path[0] === 'osc') {
			if (path[1] === 'getDatastore') {
				// The OSC module may be disabled, in which case report it as a disconnected console
				return resolve(
					globalThis.osc
						? globalThis.osc.getDatastore()
						: { status: false, mixerName: false, metering: false, faderValues: {}, faderMutes: {} }
				)
			}
		}
		reject(new Error('Path not found'))
	})
}
