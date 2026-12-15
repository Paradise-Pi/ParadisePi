import axios from 'axios'
import { Database, DatabasePreset } from '../../../../shared/database'
import { Preset } from '../../database/model/Preset'
import { ConfigRepository } from '../../database/repository/config'
import { PresetRepository } from '../../database/repository/preset'
import { VariableRepository } from '../../database/repository/variable'
import logger, { errorToLog } from '../../logger'
import { syncUpdateLock } from '../../updateLock'
import { createDatabaseObject, sendDatabaseObject } from '../database'
import { parseJSON } from '../parseUserJson'
import { httpMethods } from '../router'
import { tcpRequest } from './tcpRequest'
import { VariableLogic, variablesLogicParser } from './variablesLogicParser'
const MAX_MACRO_DEPTH = 5 // How many macros can be nested inside each other before we assume they're in a loop
/**
 * Limits applied to every HTTP request made by a preset, so a misconfigured URL (e.g. one that streams forever) can't hang or exhaust memory
 */
const httpRequestLimits = () => ({
	timeout: 60000, // 60 seconds without any activity
	signal: AbortSignal.timeout(60000), // 60 seconds total, even if data is still trickling in
	maxContentLength: 5 * 1024 * 1024, // 5MB response limit
	maxRedirects: 5,
	transformResponse: (x: unknown) => x, // Prevent axios from trying to parse the response into an object
})
/**
 * This is a REST router for the preset API.
 * @param path - The path requested by the original route requestor
 * @param method - The method requested by the original route requestor
 * @param payload - Any payload sent
 * @returns the retrieved response from the given route
 * @throws an error if the requested route is not found
 */
export const presetRouter = (
	path: Array<string>,
	method: httpMethods,
	payload: apiObject,
	macroDepth = 0
): Promise<apiObject> => {
	logger.silly('Preset router has a request', { path, method, payload })
	return new Promise((resolve, reject) => {
		if (method === 'GET' && (path[0] === 'recall' || path[0] === 'recall-user')) {
			return PresetRepository.findOneOrFail({ where: { id: parseInt(path[1]) } })
				.then((value: Preset) => {
					logger.log(
						'history',
						`${value.name} preset recalled ${path[0] === 'recall-user' ? 'by user' : 'internally'}`,
						{
							historyType: path[0] === 'recall-user' ? 'preset' : 'preset-internal',
							presetId: value.id,
							presetName: value.name,
							presetType: value.type,
						}
					)
					if (value.type === 'e131' && value.data !== null && typeof e131 !== 'undefined') {
						e131.update(
							parseInt(value.universe ? value.universe : '1'),
							e131.convertObjectToChannelData(value.data),
							value.fadeTime * 1000
						)
						resolve({})
					} else if (value.type === 'osc' && value.data !== null && typeof osc !== 'undefined') {
						Object.entries(value.data).forEach(presetData => {
							osc.sendPreset(presetData[1]) //we want the object part of each entry
						})
						resolve({})
					} else if (value.type === 'http' && value.data !== null && value.data.url !== null) {
						let deviceHost = ''
						// Evaluate if there's a device involved that we need to prefix
						if (value.device !== null && value.device.id !== null) {
							if (value.device.ip !== null && value.device.ip !== '')
								deviceHost = `http://${value.device.ip}:${value.device.port}`
							else if (value.device.endpoint !== null && value.device.endpoint !== '')
								deviceHost = value.device.endpoint
						}
						// Make the HTTP request - DON'T FORGET THIS IS ALSO DUPLICATED BELOW
						return axios({
							method: value.data.method ?? 'GET',
							url: `${deviceHost}${value.data.url ?? ''}`,
							data: value.data.data ? parseJSON(value.data.data) : null,
							headers: value.data.headers ? parseJSON(value.data.headers) : null,
							...httpRequestLimits(),
						})
							.then(
								response => {
									logger.debug('Preset HTTP request succeeded', { response: response.data })
									return variablesLogicParser(
										value.variableLogic as VariableLogic,
										response.data,
										false
									)
								},
								err => {
									logger.warn('Preset HTTP request failed', errorToLog(err))
									return variablesLogicParser(value.variableLogic as VariableLogic, null, true)
								}
							)
							.then(() => resolve({}))
					} else if (value.type === 'macro' && value.data !== null) {
						let linkStep: string = null
						const configUpdate: Array<{ key: string; value: string }> = []
						return Promise.all(
							value.data.map((step: { type: string; value: string; valueTwo: string; key: string }) => {
								if (
									step.type === 'preset' &&
									parseInt(step.value) !== value.id &&
									step.value !== null
								) {
									if (macroDepth >= MAX_MACRO_DEPTH) {
										// Macros that (directly or indirectly) recall each other would otherwise loop forever
										logger.warn(
											'Macro nesting too deep - is there a loop of macros? Step skipped',
											{
												presetId: value.id,
												presetName: value.name,
												step: step.value,
											}
										)
										return Promise.resolve()
									}
									return presetRouter(['recall', step.value], 'GET', {}, macroDepth + 1) // Trigger the preset in the macro
								} else if (step.type === 'link' && step.value !== null) {
									linkStep = step.value
									return Promise.resolve()
								} else if (step.type === 'folder' && step.value !== null) {
									linkStep = `/controlPanel/folder/${step.value}`
									return Promise.resolve()
								} else if (step.type === 'configuration' && step.value !== null) {
									if (step.value === 'CONTROLPANEL-LOCKED') {
										configUpdate.push({ key: 'deviceLock', value: 'LOCKED' })
										return Promise.resolve()
									} else if (step.value === 'CONTROLPANEL-UNLOCKED') {
										configUpdate.push({ key: 'deviceLock', value: 'UNLOCKED' })
										return Promise.resolve()
									}
								} else if (step.type === 'variable' && step.value !== null && step.valueTwo !== null) {
									logger.debug('Setting variable from macro preset', {
										key: step.value,
										value: step.valueTwo,
									})
									return VariableRepository.setOne(parseInt(step.value), step.valueTwo)
								}
							})
						)
							.then(() => ConfigRepository.save(configUpdate))
							.then(() => (configUpdate.length > 0 ? syncUpdateLock() : Promise.resolve()))
							.then(() => {
								logger.debug('Macro preset completed')
								return createDatabaseObject('change of config from macro, or change of variables')
							})
							.then((response: Database) => {
								sendDatabaseObject(response)
								resolve(linkStep !== null ? { redirect: linkStep } : {})
							})
					} else if (
						value.type === 'tcp' &&
						value.data !== null &&
						value.device !== null &&
						value.device.id !== null &&
						value.device.ip !== null &&
						value.device.ip !== ''
					) {
						return tcpRequest(
							value.device.ip,
							value.device.port,
							value.data.message,
							value.data.timeout ?? 60
						)
							.then(
								response => {
									logger.debug('Preset TCP request succeeded', { response: response.data })
									return variablesLogicParser(
										value.variableLogic as VariableLogic,
										response.data,
										false
									)
								},
								err => {
									logger.warn('Preset TCP request failed', errorToLog(err))
									return variablesLogicParser(value.variableLogic as VariableLogic, null, true)
								}
							)
							.then(() => resolve({}))
					} else resolve({})
				})
				.catch(err => {
					logger.warn('Preset recall failed', { presetId: path[1], ...errorToLog(err) })
					resolve({})
				})
		}
		if (method === 'GET' && path[0] === 'test') {
			if (path[1] === 'http' && payload.data !== null && payload.data.url !== null) {
				// Make the test HTTP request - DONT FORGET DUPLICATED ABOVE
				logger.debug('Testing HTTP request', { payload })
				return axios({
					method: payload.data.method ?? 'GET',
					url: `${payload.deviceHost}${payload.data.url ?? ''}`,
					data: payload.data.data ? parseJSON(payload.data.data) : null,
					headers: payload.data.headers ? parseJSON(payload.data.headers) : null,
					...httpRequestLimits(),
				}).then(
					response => {
						logger.debug('Preset HTTP request succeeded', { response: response.data })
						resolve({ response: response.data })
					},
					err => {
						logger.warn('Preset HTTP request failed', errorToLog(err))
						resolve({ error: err.message })
					}
				)
			} else if (path[1] === 'tcp' && payload.ip !== null && payload.deviceHost !== null) {
				// Make the TCP request
				if (typeof payload.message !== 'string' || payload.message === '') return resolve({ error: 'Blank' })
				logger.debug('Testing TCP request', { payload })
				return tcpRequest(payload.ip, payload.port, payload.message, payload.timeout ?? 60).then(
					response => {
						logger.debug('Preset TCP request succeeded', { response: response.data })
						resolve({ data: response.data, speed: response.speed })
					},
					err => {
						logger.warn('Preset TCP request failed', errorToLog(err))
						resolve({ error: err })
					}
				)
			} else reject(new Error('Path not found'))
		} else if (method === 'PUT') {
			return PresetRepository.setAllFromApp(payload as Array<DatabasePreset>)
				.then(() => {
					return createDatabaseObject('updating all presets in bulk')
				})
				.then((response: Database) => {
					sendDatabaseObject(response)
					resolve({})
				})
				.catch(reject)
		} else reject(new Error('Path not found'))
	})
}
