import { DatabaseDevice, DatabaseFader, DatabaseVariable } from './sharedTypes'

export interface DatabaseTimeClockTrigger {
	id: number
	presetId: string // An unfortunate feature of the mantine select is that it requires a string instead of a number :(
	time: string
	notes: string
	enabled: boolean
	enabledWhenLocked: boolean
	timeout: number
	countdownWarning: number // TODO implement
	countdownWarningText: string // TODO implement

	lastTriggeredString: string

	mon: boolean
	tues: boolean
	weds: boolean
	thurs: boolean
	fri: boolean
	sat: boolean
	sun: boolean
}

export type PresetTypes = 'e131' | 'osc' | 'http' | 'macro' | 'tcp'
export interface DatabasePreset {
	id: number
	name: string
	icon?: string | null
	type?: PresetTypes
	universe?: string | null
	fadeTime?: number
	data?: string | null
	variableLogic?: string | null
	displayVariableLogic: string
	httpTriggerEnabled: boolean
	folderId?: string // An unfortunate feature of the mantine select is that it requires a string instead of a number :(
	deviceId?: string // An unfortunate feature of the mantine select is that it requires a string instead of a number :(
	color?: string
}

export interface DatabaseFolder {
	name: string
	id: number
	sort?: number
	icon?: string
	infoText?: string
	children?: Array<DatabaseFolder>
	parent?: DatabaseFolder
	parentFolderId?: string
	presets?: Array<DatabasePreset>
	faders?: Array<DatabaseFader>
	displayVariableLogic: string
}

export interface Database {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	[key: string]: any
	about: {
		operatingSystem: {
			name: string
		}
		version: string
		bootId?: string
		ipAddress: string
		port: number | false
	}
	config: {
		general: {
			deviceLock: boolean
			timeoutTime: number
			helpText: string
			adminLinkFromControlPanel: boolean
			adminPin: string
			remotePassword: string
			fullscreen: boolean
			timezone: string
			blockUpdatesWhenLocked: boolean
		}
		osc: {
			OSCTargetIP: string
			OSCMixerType: string
			OSCEnabled: boolean
		}
		history: {
			historyEnabled: boolean
			historyLogParameters: string[]
		}
		e131: {
			e131Enabled: boolean
			e131FirstUniverse: number
			e131Universes: number
			e131SourceName: string
			e131Priority: number
			e131Frequency: number
			e131FadeTime: number
			e131Sampler_time: number
		}
	}
	presets: Array<DatabasePreset>
	timeClockTriggers: Array<DatabaseTimeClockTrigger>
	devices: Array<DatabaseDevice>
	folders: {
		[key: number]: DatabaseFolder
	}
	faders: Array<DatabaseFader>
	variables: Array<DatabaseVariable>
}
