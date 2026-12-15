import { io, Socket } from 'socket.io-client'
import { Images } from '../../shared/sharedTypes'
import { ClientToServerEvents, ServerToClientEvents } from '../../shared/socketIo'
import { getDatabaseFromAPI, setFromNode } from './redux/databaseSlice'
import { resetSampling, setFromAPI } from './redux/e131SamplingModeSlice'
import { getImageDatastoreFromAPI, refreshImagesDatastore } from './redux/imagesSlice'
import { appendLogline } from './redux/logsSlice'
import store from './redux/mainStore'
import { getOSCFromAPI, updateOSCDatastore } from './redux/oscDataSlice'
import { setSocketClients, setSocketPasswordRequired, setSocketStatusConnection } from './redux/statusSlice'
import { checkServerBootId } from './serverBootId'
import { getOS } from './utilities/os'

const API_CALL_TIMEOUT = 70000 // The longest a request can take is a preset waiting 60 seconds for a device to respond

export class SocketConnection {
	private static socket: Socket<ServerToClientEvents, ClientToServerEvents> | false = false
	static send(
		path: string,
		method: 'GET' | 'POST' | 'PUT' | 'DELETE',
		payload: apiObject,
		callback: (success: boolean, response: apiObject, errorMessage: string | null) => void
	) {
		if (!SocketConnection.socket) {
			const serverAddress = sessionStorage.getItem('paradiseServerAddress') || window.location.host
			SocketConnection.socket = io(serverAddress, {
				autoConnect: true,
				query: {
					os: getOS(),
				},
				auth: cb => {
					if (
						sessionStorage.getItem('paradiseRemotePassword') &&
						sessionStorage.getItem('paradiseRemotePassword') != null
					) {
						cb({
							password: sessionStorage.getItem('paradiseRemotePassword'),
						})
					} else cb({ password: null })
				},
			})

			SocketConnection.socket.on('connect', () => {
				store.dispatch(setSocketStatusConnection(true))
				store.dispatch(setSocketPasswordRequired(false))
				// Whenever we (re)connect anything could have changed, or been missed, whilst we were disconnected - so get everything again
				store.dispatch(resetSampling())
				store.dispatch(getDatabaseFromAPI())
				store.dispatch(getOSCFromAPI())
				store.dispatch(getImageDatastoreFromAPI())
			})
			SocketConnection.socket.on('connect_error', error => {
				if (error.message === 'Password incorrect') {
					store.dispatch(setSocketPasswordRequired(true))
				} else {
					store.dispatch(setSocketStatusConnection(false))
				}
			})
			SocketConnection.socket.on('disconnect', () => {
				store.dispatch(setSocketStatusConnection(false))
			})
			SocketConnection.socket.io.on('reconnect', () => {
				store.dispatch(setSocketStatusConnection(true))
			})

			SocketConnection.socket.on('refreshDatabase', database => {
				checkServerBootId(database)
				store.dispatch(setFromNode(database))
			})
			SocketConnection.socket.on('refreshImagesDatastore', (data: Images) => {
				store.dispatch(refreshImagesDatastore(data))
			})
			SocketConnection.socket.on('logging', message => {
				store.dispatch(appendLogline(JSON.stringify(message)))
			})
			SocketConnection.socket.on('socketClients', clients => {
				store.dispatch(setSocketClients(clients))
			})
			SocketConnection.socket.on('e131SamplingMode', message => {
				store.dispatch(setFromAPI(message))
			})
			SocketConnection.socket.on('oscDatastoreUpdate', database => {
				store.dispatch(updateOSCDatastore(database))
			})
		}

		// If the server never replies (e.g. it restarted part way through) then give up, rather than leaving a button spinning forever
		SocketConnection.socket
			.timeout(API_CALL_TIMEOUT)
			.emit('apiCall', path, method, payload, (timeoutError, success, response, errorMessage) => {
				if (timeoutError)
					callback(
						false,
						{},
						// Only worth telling the user if we're connected - if we're not then they're already being shown that
						SocketConnection.socket && SocketConnection.socket.connected ? 'No response from Paradise' : null
					)
				else callback(success, response, errorMessage)
			})
	}
	static disconnect() {
		if (SocketConnection.socket) {
			SocketConnection.socket.disconnect()
			SocketConnection.socket = false
		}
	}
}
