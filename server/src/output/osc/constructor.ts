import { ConfigRepository } from '../../database/repository/config'
import logger, { errorToLog } from '../../logger'
import behringerX32 from './devices/behringer/X32'
import behringerXAir from './devices/behringer/XAir'

export const createOSC = async (): Promise<void> => {
	try {
		const enabled = await ConfigRepository.getItem('OSCEnabled')
		if (enabled === 'true') {
			const OSCTargetIP = await ConfigRepository.getItem('OSCTargetIP')
			const OSCMixerType = await ConfigRepository.getItem('OSCMixerType')
			if (!OSCTargetIP || !OSCMixerType) return
			destroyOSC() // Never leave an old connection running alongside the new one
			if (OSCMixerType === 'xair' || OSCMixerType === 'midas-xair')
				globalThis.osc = new behringerXAir(OSCTargetIP)
			else if (OSCMixerType === 'x32' || OSCMixerType === 'midas-m32')
				globalThis.osc = new behringerX32(OSCTargetIP)
			// If no mixer selected then see that as the same as it being disabled
		}
	} catch (err) {
		// Carry on without sound control rather than taking the whole app (and the admin pages needed to fix it) down
		logger.error('Unable to start OSC', errorToLog(err))
	}
}

export const destroyOSC = () => {
	if (globalThis.osc) {
		const instance = globalThis.osc
		delete globalThis.osc
		try {
			instance.terminate()
		} catch (err) {
			logger.error('Unable to cleanly stop OSC', errorToLog(err))
		}
	}
}
