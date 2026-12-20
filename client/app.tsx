import { MantineProvider } from '@mantine/core'
import { ModalsProvider } from '@mantine/modals'
import { NotificationsProvider } from '@mantine/notifications'
import React, { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'
import { ConnectionLost } from './Components/ConnectionLost'
import { E131SamplingModeStatusScreen } from './Components/E131SamplingModeStatusScreen'
import ErrorBoundary from './Components/ErrorBoundary'
import { ScreenSaver } from './Components/ScreenSaver'
import { getDatabaseFromAPI } from './apis/redux/databaseSlice'
import { getImageDatastoreFromAPI } from './apis/redux/imagesSlice'
import store, { useAppDispatch } from './apis/redux/mainStore'
import { getOSCFromAPI } from './apis/redux/oscDataSlice'
import { getServeraddressInParams } from './apis/utilities/getServerAddressInParams'
import './app.css'
import Router from './router'

// On the screen attached to the device itself there's no use for the browser's own menu (back, reload, inspect etc.),
// which otherwise pops up on a right click or a long press on a touchscreen. Other devices keep it, as it's useful when setting things up.
if (['127.0.0.1', 'localhost', '[::1]'].includes(window.location.hostname)) {
	window.addEventListener('contextmenu', event => event.preventDefault())
}

const container = document.getElementById('app')
const root = createRoot(container)
const App = () => {
	/**
	 * Initialize the database from node
	 */
	const dispatch = useAppDispatch()
	useEffect(() => {
		dispatch(getDatabaseFromAPI())
		dispatch(getOSCFromAPI())
		dispatch(getImageDatastoreFromAPI())
	}, [dispatch])

	// Allow the session server address to be set in the URL (e.g. http://localhost:80?serverAddress=example.com:8080)
	const serverAddressInParams = getServeraddressInParams()
	if (serverAddressInParams !== false) {
		sessionStorage.setItem('paradiseServerAddress', serverAddressInParams)
		window.location.href = '/'
	}

	return (
		<MantineProvider
			theme={{
				// Override any other properties from default theme
				colorScheme: 'dark',
				primaryColor: 'pink',
			}}
			withGlobalStyles
		>
			<ErrorBoundary>
				<NotificationsProvider position="top-right" limit={10}>
					<ModalsProvider>
						<ScreenSaver>
							<ConnectionLost>
								<E131SamplingModeStatusScreen>
									<Router />
								</E131SamplingModeStatusScreen>
							</ConnectionLost>
						</ScreenSaver>
					</ModalsProvider>
				</NotificationsProvider>
			</ErrorBoundary>
		</MantineProvider>
	)
}
// Strict mode disabled - see https://github.com/atlassian/react-beautiful-dnd/issues/2399
root.render(
	<Provider store={store}>
		<App />
	</Provider>
)
