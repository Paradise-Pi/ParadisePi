import { randomUUID } from 'crypto'
import ip from 'ip'
import { Database } from '../../../shared/database'
import { version } from '../../package.json'
import { ConfigRepository } from '../database/repository/config'
import { DeviceRepository } from '../database/repository/device'
import { FaderRepository } from '../database/repository/fader'
import { FolderRepository } from '../database/repository/folder'
import { PresetRepository } from '../database/repository/preset'
import { TimeClockTriggersRepository } from '../database/repository/timeClockTrigger'
import { VariableRepository } from '../database/repository/variable'
import { WebServer } from '../webServer'
import { getOperatingSystemName } from './about/operatingSystem/info'
import { broadcast } from './broadcast'

/**
 * Changes every time Paradise starts. Screens use it to spot that the server has restarted (e.g. after a software update) so they can reload themselves and pick up the new version.
 */
export const bootId = randomUUID()

/**
 * Create a new database object for monitoring by redux
 * @param message - The message to log alongside the database request - this is useful for debugging
 * @returns A promise that resolves to the database
 */
export const createDatabaseObject = async (message: string): Promise<Database> => {
	// Get all of the config in one go, rather than a query for every item
	const config: { [key: string]: string | null } = {}
	const configItems = await ConfigRepository.find({ select: { key: true, value: true } })
	configItems.forEach(item => {
		config[item.key] = item.value
	})
	const getItem = (key: string): string | null => (key in config ? config[key] : null)
	return {
		message,
		about: {
			operatingSystem: {
				name: getOperatingSystemName(),
			},
			version: version,
			bootId,
			ipAddress: ip.address(),
			port: WebServer.port,
		},
		config: {
			general: {
				deviceLock: getItem('deviceLock') === 'LOCKED',
				timeoutTime: parseInt(getItem('timeoutTime')) * 1000,
				helpText: getItem('helpText'),
				adminLinkFromControlPanel: getItem('adminLinkFromControlPanel') === 'true',
				adminPin: getItem('adminPin'),
				remotePassword: getItem('remotePassword'),
				fullscreen: getItem('fullscreen') === 'true',
				timezone: getItem('timezone') ?? '',
				blockUpdatesWhenLocked: getItem('blockUpdatesWhenLocked') !== 'false',
			},
			osc: {
				OSCTargetIP: getItem('OSCTargetIP'),
				OSCMixerType: getItem('OSCMixerType'),
				OSCEnabled: getItem('OSCEnabled') === 'true',
			},
			history: {
				historyEnabled: getItem('historyEnabled') === 'true',
				historyLogParameters: getItem('historyLogParameters') ? getItem('historyLogParameters').split(',') : [],
			},
			e131: {
				e131Enabled: getItem('e131Enabled') === 'true',
				e131FirstUniverse: parseInt(getItem('e131FirstUniverse')),
				e131Universes: parseInt(getItem('e131Universes')),
				e131SourceName: getItem('e131SourceName'),
				e131Priority: parseInt(getItem('e131Priority')),
				e131Frequency: parseInt(getItem('e131Frequency')),
				e131FadeTime: parseInt(getItem('e131FadeTime')),
				e131Sampler_time: parseInt(getItem('e131Sampler_time')),
			},
		},
		presets: await PresetRepository.getAll(),
		timeClockTriggers: await TimeClockTriggersRepository.getAll(),
		folders: await FolderRepository.getAll(),
		faders: await FaderRepository.getAll(),
		devices: await DeviceRepository.getAll(),
		variables: await VariableRepository.getAll(),
	}
}
/**
 * Sends the database object over both channels to notify all clients of an update
 * @param database - The database object to send
 */
export const sendDatabaseObject = (database: Database): void => {
	broadcast('refreshDatabase', database)
}
