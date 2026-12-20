import { IncomingForm } from 'formidable'
import fs from 'fs'
import http from 'http'
import staticServer from 'node-static'
import path from 'path'
import { Server } from 'socket.io'
import { Database } from '../../../shared/database'
import { ClientToServerEvents, InterServerEvents, ServerToClientEvents, SocketData } from '../../../shared/socketIo'
import { broadcast } from '../api/broadcast'
import { createDatabaseObject, sendDatabaseObject } from '../api/database'
import { createAndSendImagesObject } from '../api/images'
import { httpMethods, routeRequest } from '../api/router'
import dataSource from '../database/dataSource'
import { Preset } from '../database/model/Preset'
import { Variable } from '../database/model/Variable'
import { ConfigRepository } from '../database/repository/config'
import { PresetRepository } from '../database/repository/preset'
import { backupDatabase, checkDatabaseFile, databasePath } from '../database/backup'
import logger, { errorToLog, logDir } from '../logger'
import { reboot } from '../utilities'
import { startKioskWatchdog } from '../kioskWatchdog'
import { getAvailablePort } from './availablePorts'
import { monitoringRouter } from './monitoring/router'
const LOGO_UPLOAD_FILENAME = 'logo-upload.tmp'

/**
 * Where to send someone back to after an upload. This ends up in the page, so only the address of the page they came from is used, never the raw header
 * @param req - the request
 * @returns link to the administration menu
 */
const adminUrl = (req: http.IncomingMessage): string => {
	try {
		const referer = new URL(req.headers.referer)
		if (referer.protocol === 'http:' || referer.protocol === 'https:')
			return `${referer.protocol}//${encodeURI(referer.host).replace(/["'<>]/g, '')}/#/admin/configuration`
	} catch {
		// No referer, or not a URL
	}
	return '/#/admin/configuration'
}

const isLoopbackAddress = (address: string): boolean =>
	address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'

/**
 * Send a file to the browser as a download, without reading it all into memory first (these can be 20MB log files)
 * @param res - the response to send it to
 * @param filePath - the file to send
 * @param downloadName - the name the browser should save it as
 * @param notFoundMessage - what to say if the file doesn't exist
 */
const sendFileAsDownload = (
	res: http.ServerResponse,
	filePath: string,
	downloadName: string,
	notFoundMessage = 'Error - file not found'
) => {
	fs.stat(filePath, (err, fileStat) => {
		if (err || !fileStat.isFile()) {
			res.writeHead(404, { 'Content-Type': 'text/html' })
			return res.end(notFoundMessage)
		}
		res.writeHead(200, {
			'Content-Type': 'application/octet-stream',
			'Content-Disposition': `attachment;filename="${downloadName}"`,
		})
		const stream = fs.createReadStream(filePath)
		stream.on('error', streamError => {
			logger.warn('Unable to send file', errorToLog(streamError))
			res.destroy()
		})
		stream.pipe(res)
	})
}

/**
 * The webserver is responsible for serving requests from other devices on the network that might want to connect.
 * This includes devices such as iPads who want to use the remote interface, a web browser which wants to
 */
export class WebServer {
	static staticFileServer: staticServer.Server
	static server: http.Server
	static socketIo: Server
	static socketIoClients: {
		[key: string]: {
			os: string
			ip: string
		}
	}
	static port: number
	ready: Promise<void> // Resolves once the server is listening
	constructor() {
		WebServer.staticFileServer = new staticServer.Server(__dirname + '/static/', {
			cache: false,
			indexFile: 'index.html',
			headers: { 'Cache-Control': 'no-cache, no-store, must-revalidate' },
		})
		WebServer.server = http.createServer((req, res) => {
			if (!req.url || !req.method) return
			if (req.url == '/database/upload' && req.method.toLowerCase() === 'post') {
				res.writeHead(200, { 'Content-Type': 'text/html' })
				// Allow uploading of the database. It's uploaded alongside the real database so that it can be swapped into place in one go once it's been checked.
				const uploadPath = databasePath + '.upload'
				const returnLink = `<a href="${adminUrl(req)}">Return to administration</a>`
				fs.rmSync(uploadPath, { force: true }) // Clear up anything left behind by a previous upload that failed
				const form = new IncomingForm({
					filename: () => path.basename(uploadPath),
					uploadDir: path.dirname(databasePath),
					maxFiles: 1,
					allowEmptyFiles: false,
				})
				form.parse(req, err => {
					if (err || !fs.existsSync(uploadPath)) {
						if (err) {
							logger.error('Database upload failed', errorToLog(err))
						}
						fs.rmSync(uploadPath, { force: true })
						res.write(
							`<br/>Error encountered - not continuing with upload, so system is still running. ${returnLink}`
						)
						return res.end()
					}
					const problem = checkDatabaseFile(uploadPath, true)
					if (problem !== null) {
						logger.warn('Uploaded database rejected', { problem })
						fs.rmSync(uploadPath, { force: true })
						res.write(
							`The file uploaded is not a valid database backup, so nothing has been changed and the system is still running. ${returnLink}`
						)
						return res.end()
					}
					backupDatabase(true) // Keep a copy of the database that's about to be replaced
						.then(() => dataSource.destroy())
						.then(() => {
							fs.rmSync(databasePath + '-journal', { force: true })
							fs.renameSync(uploadPath, databasePath) // Swap the new database into place in one go, so a power cut can't leave half a database behind
							logger.info('New database uploaded to ' + databasePath)
							res.write(
								`<br/>Successfully uploaded new database - system will now reboot. Please wait 30 seconds, then <a href="${adminUrl(
									req
								)}">click to return to administration</a>`
							)
						})
						.catch(err => {
							logger.error('Unable to put the uploaded database in place', errorToLog(err))
							fs.rmSync(uploadPath, { force: true })
							res.write(
								'<br/>Error encountered - the upload failed, so the database has not been changed. The system will now reboot.'
							)
						})
						.then(() => {
							res.end()
							reboot(true)
						})
				})
			} else if (req.url == '/database/download') {
				// Allow backup of database. A snapshot is taken of the live database, so there's no need to close it (which would interrupt anything else using it)
				try {
					// eslint-disable-next-line @typescript-eslint/no-explicit-any
					const snapshot: Buffer = (dataSource.driver as any).databaseConnection.serialize()
					res.writeHead(200, {
						'Content-Type': 'application/octet-stream',
						'Content-Disposition': `attachment;filename="ParadisePi-${Date.now()}.sqlite"`,
						'Content-Length': snapshot.length,
					})
					res.end(snapshot)
				} catch (err) {
					logger.error('Unable to download database', errorToLog(err))
					res.writeHead(500, { 'Content-Type': 'text/html' })
					res.end('Error - unable to download database')
				}
			} else if (req.url == '/error-logs') {
				// Allow  downloading of logs
				sendFileAsDownload(res, path.join(logDir, 'error-log.log'), `paradise-error-logs-${Date.now()}.txt`)
			} else if (req.url.startsWith('/history-logs')) {
				// Allow  downloading of history logging feature
				let historyFileRequested = 'history.log'
				const parts = req.url.split('/') // In 3 parts like [ '', 'history-logs', '5' ]
				if (parts.length == 3) {
					const maybeNumber = parseInt(parts[2], 10)
					if (!isNaN(maybeNumber)) {
						historyFileRequested = `history${maybeNumber}.log.gz`
						if (maybeNumber > 11) historyFileRequested = `history${11}.log.gz` // Only 11 files are stored
					}
				}
				sendFileAsDownload(
					res,
					path.join(logDir, historyFileRequested),
					`paradise-history-logs-export-${Date.now()}.${historyFileRequested.endsWith('.gz') ? 'gz' : 'txt'}`,
					'Error - history mode not enabled or requested history log file not found'
				)
			} else if (req.url == '/logo/upload' && req.method.toLowerCase() === 'post') {
				// Allow uploading of logo
				logger.debug('Incoming logo upload')
				new IncomingForm({
					filename: () => LOGO_UPLOAD_FILENAME, // Never use a name from the upload itself as part of a path
					uploadDir: path.join(__dirname, '../../../../'),
					maxFiles: 1,
					maxFileSize: 2 * 1024 * 1024, // 2MB
					allowEmptyFiles: false,
					filter: ({ mimetype }) => {
						return mimetype && mimetype.includes('image') // Only allow images
					},
				}).parse(req, (err, fields, files) => {
					if (
						err ||
						!files.logo ||
						!Array.isArray(files.logo) ||
						files.logo.length !== 1 ||
						!files.logo[0].newFilename ||
						!fs.existsSync(path.join(__dirname, '../../../../', LOGO_UPLOAD_FILENAME))
					) {
						res.writeHead(500, { 'Content-Type': 'text/html' })
						if (err) {
							logger.error('Logo upload failed', errorToLog(err))
						}
						res.write(
							`<br/>Error encountered - not continuing with upload. <a href="${adminUrl(
								req
							)}">Return to administration</a>`
						)
						res.end()
					} else {
						// The image is only ever shown as a PNG or a JPEG, so that's all that needs to be told apart
						const extension = files.logo[0].mimetype === 'image/png' ? '.png' : '.jpg'
						const uploadedPath = path.join(__dirname, '../../../../', LOGO_UPLOAD_FILENAME)
						const imageDirectory = process.env.PARADISE_IMAGE_PATH || path.join(__dirname, '../../../../')
						const filePath = path.join(imageDirectory, 'logo' + extension)
						new Promise<void>(resolve => {
							if (!fs.existsSync(imageDirectory)) fs.mkdirSync(imageDirectory, { recursive: true })
							fs.copyFileSync(uploadedPath, filePath)
							fs.rmSync(uploadedPath, { force: true })
							resolve()
						})
							.then(() =>
								ConfigRepository.save({
									key: 'logoPath',
									value: filePath,
								})
							)
							.then(() => {
								logger.info('Incoming logo upload saved to ' + filePath)
								return createAndSendImagesObject()
							})
							.then(() => {
								res.writeHead(302, { Location: adminUrl(req) })
								res.end()
							})
							.catch(err => {
								logger.error('Unable to save uploaded logo', errorToLog(err))
								res.writeHead(500, { 'Content-Type': 'text/html' })
								res.end(
									`Error encountered - logo not saved. <a href="${adminUrl(
										req
									)}">Return to administration</a>`
								)
							})
					}
				})
			} else if (req.url.startsWith('/trigger')) {
				if (req.url.startsWith('/trigger/preset/')) {
					// This allows external clients to make HTTP requests to trigger presets
					const presetId = parseInt(req.url.split('/').pop())
					if (isNaN(presetId)) {
						res.writeHead(400, { 'Content-Type': 'text/html' })
						res.write('Preset ID not found')
						res.end()
					} else {
						PresetRepository.findOneOrFail({ where: { id: presetId } })
							.then((value: Preset) => {
								// Check if they have provided a get parameter to request a variable in response, and if so, return the value
								let returnVariable: string = null
								let returnResponse = false
								try {
									const url = new URL(req.url, `http://${req.headers.host}`)
									if (
										url.searchParams.has('returnVariable') &&
										url.searchParams.get('returnVariable') != null &&
										url.searchParams.get('returnVariable') != ''
									) {
										returnVariable = url.searchParams.get('returnVariable')
									} else if (
										url.searchParams.has('returnResponse') &&
										url.searchParams.get('returnResponse') != null
									) {
										// This isn't actually supported below, but it's here for future use
										returnResponse = url.searchParams.get('returnResponse') === 'true'
									}
								} catch (e) {
									logger.debug('Error parsing URL for response', e)
								}

								if (value.httpTriggerEnabled) {
									routeRequest('/presets/recall/' + presetId, 'GET', {})
										.then(() => {
											if (returnVariable !== null) {
												return dataSource
													.getRepository(Variable)
													.findOne({
														where: {
															name: returnVariable,
														},
													})
													.then(variable => {
														if (!variable) return Promise.resolve('Variable not found')
														else return Promise.resolve(variable.value)
													})
											} else return Promise.resolve('Preset triggered')
										})
										.then(response => {
											res.writeHead(200, { 'Content-Type': 'text/html' })
											res.write(response)
											logger.log('history', 'External HTTP client triggered preset', {
												presetId: value.id,
												presetName: value.name,
												presetType: value.type,
												historyType: 'http-trigger-preset',
											})
											res.end()
										})
										.catch(() => {
											res.writeHead(500, { 'Content-Type': 'text/html' })
											res.write('Error - preset could not be recalled')
											logger.log(
												'history',
												'External HTTP client attempted to trigger present, but an error was encountered',
												{
													presetId: value.id,
													presetName: value.name,
													presetType: value.type,
													historyType: 'http-trigger-preset-fail',
												}
											)
											res.end()
										})
								} else {
									logger.log(
										'history',
										'External HTTP client attempted to trigger present, which was disabled from HTTP triggers',
										{
											presetId: value.id,
											presetName: value.name,
											presetType: value.type,
											historyType: 'http-trigger-preset-fail',
										}
									)
									res.writeHead(403, { 'Content-Type': 'text/html' })
									res.write('Preset not enabled for trigger via HTTP')
									res.end()
								}
							})
							.catch(() => {
								res.writeHead(404, { 'Content-Type': 'text/html' })
								res.write('Error - preset not found')
								res.end()
							})
					}
				} else {
					res.writeHead(404, { 'Content-Type': 'text/html' })
					res.write('Not found')
					res.end()
				}
			} else if (req.url.startsWith('/monitoring')) {
				monitoringRouter(req.url, req.method as httpMethods)
					.then(response => {
						res.writeHead(response.statusCode, { 'Content-Type': response.contentType })
						res.write(response.body)
						res.end()
					})
					.catch(() => {
						res.writeHead(500, { 'Content-Type': 'text/html' })
						res.write('Server error')
						res.end()
					})
			} else {
				// Serve the react app
				WebServer.staticFileServer.serve(req, res, (e: Error) => {
					if (e) {
						if (e.message == 'Not Found') {
							WebServer.staticFileServer.serveFile(
								// 404 Page
								'/index.html',
								200,
								{},
								req,
								res
							)
						} else {
							// 500 Page
							res.writeHead(500, { 'Content-Type': 'text/html' })
							res.write(e.message)
							res.end()
						}
					}
				})
			}
		})
		// Setup CORS for Webserver
		WebServer.socketIo = new Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>(
			WebServer.server,
			{
				cors: {
					origin: '*',
				},
				maxHttpBufferSize: 1e7, // 10MB - saving all of the presets in one go can be bigger than the 1MB default, which would otherwise silently drop the connection
			}
		)
		// Start the webserver and handle requests
		this.ready = getAvailablePort().then(port => {
			WebServer.server.listen(port)
			WebServer.port = port
			WebServer.socketIoClients = {}
			WebServer.socketIo.use((socket, next) => {
				// The screen attached to this device connects from this device itself, so is never asked for the remote password.
				// Otherwise it'd be stuck at a password prompt (with no keyboard) every time it restarts.
				if (isLoopbackAddress(socket.handshake.address)) return next()
				const userPassword = socket.handshake.auth.password
				ConfigRepository.getItem('remotePassword')
					.then(password => {
						if (password === null || password === '' || userPassword === password) {
							next()
						} else {
							next(new Error('Password incorrect'))
						}
					})
					.catch(err => {
						logger.error('Unable to check remote password', errorToLog(err))
						next(new Error('Unable to check password'))
					})
			})
			WebServer.socketIo.on('connection', socket => {
				const os = socket.handshake.query ? (socket.handshake.query.os as string) : 'unknown'
				WebServer.socketIoClients[socket.id] = {
					os,
					ip: socket.conn.remoteAddress,
				}
				broadcast('socketClients', WebServer.socketIoClients)
				logger.debug('New Socket client connected', WebServer.socketIoClients[socket.id])
				// This allows the frontend to make requests to the api via socket.io
				socket.on('apiCall', (path, method, payload, callback) => {
					if (typeof callback !== 'function' || typeof path !== 'string') return // Not a request we can reply to
					routeRequest(path, method, payload ?? {})
						.then(
							response => {
								callback(true, response, null)
							},
							error => {
								callback(false, {}, error instanceof Error ? error.message : String(error))
							}
						)
						.catch(err => logger.warn('Unable to reply to API call', errorToLog(err)))
				})
				socket.on('disconnect', () => {
					delete WebServer.socketIoClients[socket.id]
					broadcast('socketClients', WebServer.socketIoClients)
				})
			})
			logger.info('Web & Socket server running port ' + port)
			startKioskWatchdog(() =>
				Object.values(WebServer.socketIoClients).some(client => isLoopbackAddress(client.ip))
			)
			createDatabaseObject('Webserver running')
				.then((response: Database) => {
					sendDatabaseObject(response)
				})
				.catch(err => logger.error('Unable to send database to clients', errorToLog(err)))
		})
	}
}
