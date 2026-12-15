import { Accordion, Box, Button, Code, Container, Divider, Text, Title } from '@mantine/core'
import { QRCodeSVG } from 'qrcode.react'
import React, { Component, ErrorInfo, ReactNode, useEffect, useState } from 'react'
import { useRouteError } from 'react-router-dom'

const RELOAD_COUNT_KEY = 'paradiseErrorReloadCount'
const RELOAD_DELAYS = [30, 120, 600] // Seconds to wait before reloading - longer each time, so a persistent error doesn't have the screen reloading constantly

// The address of the server can be set by the user, so only use it in a link if it looks like a hostname (and optionally a port)
const serverHost = (): string => {
	const serverAddress = sessionStorage.getItem('paradiseServerAddress')
	return serverAddress && /^[A-Za-z0-9.-]+(:[0-9]+)?$/.test(serverAddress) ? serverAddress : window.location.host
}

/**
 * What's shown when something has gone wrong.
 *
 * Paradise mostly runs on unattended screens, where there's nobody to press reload - so the page reloads itself after a short wait.
 */
export const ErrorScreen = (props: { error: unknown; componentStack?: string }) => {
	const [reloadInSeconds, setReloadInSeconds] = useState<number | null>(null)
	useEffect(() => {
		const previousReloads = parseInt(sessionStorage.getItem(RELOAD_COUNT_KEY) ?? '0', 10) || 0
		sessionStorage.setItem(RELOAD_COUNT_KEY, (previousReloads + 1).toString())
		const reloadAt = Date.now() + RELOAD_DELAYS[Math.min(previousReloads, RELOAD_DELAYS.length - 1)] * 1000
		const tick = () => {
			const remaining = Math.ceil((reloadAt - Date.now()) / 1000)
			if (remaining <= 0) window.location.reload()
			else setReloadInSeconds(remaining)
		}
		tick()
		const interval = setInterval(tick, 1000)
		return () => clearInterval(interval)
	}, [])
	const errorText =
		props.error instanceof Error ? props.error.toString() : props.error ? String(props.error) : 'Unknown error'
	const stack = props.componentStack ?? (props.error instanceof Error ? props.error.stack : '') ?? ''
	return (
		<Container size="sm" px="md">
			<Title my="md">Something went wrong</Title>
			{reloadInSeconds !== null ? <Text my="md">Reloading automatically in {reloadInSeconds} seconds</Text> : null}

			<Button size="lg" my="md" onClick={() => window.location.reload()}>
				Reload
			</Button>

			<a
				href={`http://${serverHost()}/error-logs`}
				target="_blank"
				rel="noreferrer"
			>
				<Button variant="default" color="dark" size="lg" mx="xs">
					Download Logs
				</Button>
			</a>
			<Accordion defaultValue="How to report this problem">
				<Accordion.Item value="How to report this problem">
					<Accordion.Control>How to report this problem</Accordion.Control>
					<Accordion.Panel>
						<Box
							sx={{
								height: 150,
								float: 'right',
								marginLeft: '1em',
							}}
						>
							<QRCodeSVG
								value={
									'https://github.com/Paradise-Pi/ParadisePi/issues/new?title=[BUG]+React+crash+on+frontend+in+production&body=' +
									encodeURIComponent(errorText)
								}
								bgColor="#000000"
								fgColor="#FFFFFF"
								level={'M'}
								size={150}
								includeMargin={false}
							/>
						</Box>
						<Text sx={{ minHeight: 150 }}>
							If you manage this device please submit the information below to the ParadisePi Github
							Repository at https://github.com/paradise-pi/paradisepi. Alternatively please contact your
							IT help desk.
						</Text>
					</Accordion.Panel>
				</Accordion.Item>
				<Accordion.Item value="Error Details">
					<Accordion.Control>Error Details</Accordion.Control>
					<Accordion.Panel>
						<Text>{errorText}</Text>
						<Divider my="sm" label="Error Stack Trace" labelPosition="center" />
						<Code block>{stack}</Code>
					</Accordion.Panel>
				</Accordion.Item>
			</Accordion>
		</Container>
	)
}

/**
 * Errors on any of the pages are caught by the router before they'd reach the error boundary below, so this shows the same screen for those
 */
export const RouteErrorScreen = () => {
	const error = useRouteError()
	// eslint-disable-next-line no-console
	console.error('Uncaught error on page:', error)
	return <ErrorScreen error={error} />
}

interface Props {
	children: ReactNode
}

interface State {
	hasError: boolean
	error: Error
	errorInfo: ErrorInfo
}

/**
 * This is a catch-all error boundary wrapped around everything within the MantineProvider.
 * N.B. it's within the MantineProvider for a nicer interface!
 *
 * It's been included as a final catch for the app, as most errors should be caught in their relevant component.
 * Fingers crossed the end user will never see it!
 */
class ErrorBoundary extends Component<Props, State> {
	public state: State = { hasError: false, error: null, errorInfo: null }
	private stableTimer: ReturnType<typeof setTimeout> | null = null

	static getDerivedStateFromError(error: Error): Partial<State> {
		return { hasError: true, error }
	}

	componentDidMount() {
		// Once things have run for ten minutes, forget about any previous reloads so the next error is reloaded quickly again
		this.stableTimer = setTimeout(
			() => {
				sessionStorage.removeItem(RELOAD_COUNT_KEY)
			},
			10 * 60 * 1000
		)
	}

	componentDidCatch(error: Error, errorInfo: ErrorInfo) {
		this.setState({ errorInfo })
		//log the error
		// eslint-disable-next-line no-console
		console.error('Uncaught error:', error, errorInfo)
	}

	componentWillUnmount() {
		if (this.stableTimer !== null) clearTimeout(this.stableTimer)
	}

	render() {
		if (this.state.hasError) {
			return (
				<ErrorScreen
					error={this.state.error}
					componentStack={this.state.errorInfo ? this.state.errorInfo.componentStack : undefined}
				/>
			)
		}

		return this.props.children
	}
}

export default ErrorBoundary
