import osu from 'node-os-utils'
interface OperatingSystemUsage {
	cpuPercent: number
	cpuCount: number
	os: string
	uptime: number
	hostname: string
	type: string
	arch: string
	network: {
		[key: string]: { inputMb: number; outputMb: number }
	}
	memory: {
		totalMemMb: number
		freeMemMb: number
		freeMemPercentage: number
	}
}
const operatingSystemUsageFactory = (): OperatingSystemUsage => {
	return {
		cpuPercent: 0,
		cpuCount: 0,
		os: '',
		uptime: 0,
		hostname: '',
		type: '',
		arch: '',
		network: {},
		memory: {
			totalMemMb: 0,
			freeMemMb: 0,
			freeMemPercentage: 0,
		},
	}
}
/**
 * Get the resource usage of the OS being run.
 * @returns Details of the current resource usage of the operating system running
 * @remarks This is a wrapper around the node-os-utils library. Accuracy will likely be limited in containerized environments
 */
export const getOperatingSystemUsage = (): Promise<OperatingSystemUsage> => {
	// Measuring takes a couple of seconds and starts other processes, so share one measurement between everyone asking within a few seconds of each other
	if (cachedUsage !== null && Date.now() - cachedUsageTime < 4000) return cachedUsage
	cachedUsageTime = Date.now()
	cachedUsage = measureOperatingSystemUsage()
	cachedUsage.catch(() => {
		cachedUsage = null // Don't hold on to a failure
	})
	return cachedUsage
}
let cachedUsage: Promise<OperatingSystemUsage> | null = null
let cachedUsageTime = 0
const measureOperatingSystemUsage = (): Promise<OperatingSystemUsage> => {
	return new Promise((resolve, reject) => {
		const usage = operatingSystemUsageFactory()
		return osu.cpu
			.usage()
			.then(info => {
				usage.cpuPercent = info
				return osu.cpu.count()
			})
			.then(count => {
				usage.cpuCount = count
				return osu.os.platform()
			})
			.then(info => {
				usage.os = info
				return osu.os.uptime()
			})
			.then(info => {
				usage.uptime = info
				return osu.os.hostname()
			})
			.then(info => {
				usage.hostname = info
				return osu.os.type()
			})
			.then(info => {
				usage.type = info
				return osu.os.arch()
			})
			.then(info => {
				usage.arch = info
				return osu.netstat.inOut()
			})
			.then(info => {
				usage.network = info as {
					[key: string]: { inputMb: number; outputMb: number }
				}
				return osu.mem.info()
			})
			.then(info => {
				usage.memory = info
				resolve(usage)
			})
			.catch(reject)
	})
}
