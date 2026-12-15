import {
	Alert,
	Box,
	Button,
	Checkbox,
	Divider,
	Loader,
	LoadingOverlay,
	Modal,
	PasswordInput,
	Select,
	Text,
	Title,
} from '@mantine/core'
import { useForm } from '@mantine/form'
import { RichTextEditor } from '@mantine/rte'
import { FaExclamationTriangle } from '@react-icons/all-files/fa/FaExclamationTriangle'
import { FaSave } from '@react-icons/all-files/fa/FaSave'
import React, { useEffect, useState } from 'react'
import { useAppSelector } from '../../../apis/redux/mainStore'
import { ApiCall } from '../../../apis/wrapper'
const Database = () => {
	const [showModal, setShowModal] = useState(false)
	return (
		<>
			<a
				href={`http://${sessionStorage.getItem('paradiseServerAddress') || window.location.host}/database/download`}
				
			>
				<Button variant="default" color="dark" size="md" mt="xs">
					Download Database Backup
				</Button>
			</a>
			<Button variant="default" color="dark" size="md" my="xs" onClick={() => setShowModal(true)}>
				Upload new Database
			</Button>
			<Modal onClose={() => setShowModal(false)} opened={showModal} title="Upload new Database">
				<Alert icon={<FaExclamationTriangle />} title="Danger" color="gray" my="sm">
					Ensure you are uploading a valid backup file from Paradise. The file is checked to make sure it is
					a database, and a copy of the current database is kept on this device, but everything currently
					set up will be replaced. Please also ensure no other users are currently using the system, as
					all lighting and sound will be lost whilst it restarts.
				</Alert>
				<form
					action={`http://${sessionStorage.getItem('paradiseServerAddress') || window.location.host}/database/upload`}
					method="post"
					encType="multipart/form-data"
				>
					<input type="file" name="fileupload" accept=".sqlite,.sqlite3" />
					<Button type="submit" color="red">
						Upload
					</Button>
				</form>
			</Modal>
		</>
	)
}

// The list of timezones comes from the browser, so it's as up to date as the browser is
const intlWithSupportedValues = Intl as unknown as { supportedValuesOf?: (key: string) => Array<string> }
const timezones: Array<string> = Array.from(
	new Set([
		'UTC',
		...(typeof intlWithSupportedValues.supportedValuesOf === 'function'
			? intlWithSupportedValues.supportedValuesOf('timeZone')
			: []),
	])
)

export const GeneralConfigurationPage = () => {
	const [loadingOverlayVisible, setLoadingOverlayVisible] = useState(false)
	const generalConfig = useAppSelector(state => (state.database ? state.database.config.general : false))
	const form = useForm({
		initialValues: {
			deviceLock: false,
			helpText: '', // This will never be shown - see below
			adminLinkFromControlPanel: false,
			adminPin: '',
			remotePassword: '',
			fullscreen: false,
			timezone: '',
			blockUpdatesWhenLocked: true,
		},
		validate: {
			adminPin: value =>
				value == '' ? null : /^\d+$/.test(value) ? null : 'Invalid pin - must only contain numbers',
		},
	})
	useEffect(() => {
		if (generalConfig !== false) {
			form.setValues({
				deviceLock: generalConfig.deviceLock,
				helpText: generalConfig.helpText, // This is ignored - see below
				adminLinkFromControlPanel: generalConfig.adminLinkFromControlPanel,
				adminPin: generalConfig.adminPin,
				remotePassword: generalConfig.remotePassword,
				fullscreen: generalConfig.fullscreen,
				timezone: generalConfig.timezone ?? '',
				blockUpdatesWhenLocked: generalConfig.blockUpdatesWhenLocked !== false,
			})
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [generalConfig])
	const handleSubmit = (values: typeof form.values) => {
		setLoadingOverlayVisible(true)
		const payload = values as unknown as { [key: string]: string }
		Object.entries(payload).map(([key, value]) => {
			if (key === 'deviceLock') {
				if (value) payload['deviceLock'] = 'LOCKED'
				else payload['deviceLock'] = 'UNLOCKED'
			} else if (key === 'fullscreen' || key === 'adminLinkFromControlPanel' || key === 'blockUpdatesWhenLocked') {
				if (value) payload[key] = 'true'
				else payload[key] = 'false'
			}
		})
		ApiCall.post('/config', payload).then(() => {
			setLoadingOverlayVisible(false)
		})
	}
	if (!generalConfig) return <Loader variant="bars" />
	return (
		<Box sx={{ maxWidth: 380 }} mx="auto">
			<LoadingOverlay visible={loadingOverlayVisible} transitionDuration={0} />
			<Database />
			<form onSubmit={form.onSubmit(handleSubmit)}>
				<Button type="submit" leftIcon={<FaSave />}>
					Save
				</Button>
				<Checkbox
					mt="md"
					my="md"
					size="lg"
					label="Fullscreen mode (requires restart)"
					style={{ display: 'none' }}
					{...form.getInputProps('fullscreen', { type: 'checkbox' })}
				/>
				<PasswordInput
					mt="md"
					size="lg"
					label="Password"
					description="Leave the box empty to not require a password when accessing Paradise. The screen connected to this device is never asked for it."
					autoComplete="off"
					{...form.getInputProps('remotePassword')}
				/>
				<PasswordInput
					mt="md"
					size="lg"
					label="Setup & Administration Menu Pin"
					description="Leave the box empty to not require a pin when accessing the Administration Menu."
					autoComplete="off"
					{...form.getInputProps('adminPin')}
				/>
				<Checkbox
					mt="md"
					my="md"
					size="lg"
					label="Allow access from Control Panel to Admin"
					{...form.getInputProps('adminLinkFromControlPanel', { type: 'checkbox' })}
				/>
				<Checkbox
					mt="md"
					size="lg"
					label="Lock the control panel"
					{...form.getInputProps('deviceLock', { type: 'checkbox' })}
				/>
				<Checkbox
					mt="md"
					size="lg"
					label="Hold off software updates whilst the control panel is locked"
					description="Updates restart Paradise, which interrupts lighting and sound control. With this on they wait until the control panel is unlocked."
					{...form.getInputProps('blockUpdatesWhenLocked', { type: 'checkbox' })}
				/>
				<Select
					mt="md"
					size="lg"
					label="Timezone"
					description="Used for time clock triggers and logs. Leave empty to use the timezone of the system, which is normally UTC."
					placeholder="System default"
					searchable
					clearable
					nothingFound="No timezones found"
					// Always offer the timezone that's currently set, even if this browser doesn't know about it, so that saving doesn't clear it
					data={
						form.values.timezone && !timezones.includes(form.values.timezone)
							? [form.values.timezone, ...timezones]
							: timezones
					}
					{...form.getInputProps('timezone')}
					onChange={value => form.setFieldValue('timezone', value ?? '')}
				/>
				{/* TODO - develop functionality so you can't set the lock or hide the admin button whilst in electron as it would cause a condition where you can lock yourself out but never get in again */}
				<Divider my="sm" />
				<Title order={5}>Help Page</Title>
				<Text my="md">Text to display on the help page</Text>
				<RichTextEditor
					value={form.values.helpText}
					id="rte"
					onChange={(value: string) => form.setFieldValue('helpText', value)}
					controls={[
						['bold', 'italic', 'underline', 'strike'],
						['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
						['unorderedList', 'orderedList'],
						['sup', 'sub', 'blockquote', 'clean'],
						['alignLeft', 'alignCenter', 'alignRight'],
					]}
					sticky={true}
				/>
			</form>
		</Box>
	)
}
