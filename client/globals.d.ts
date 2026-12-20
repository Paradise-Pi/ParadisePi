/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Types that are available everywhere without importing them (this matches the server, as the shared folder relies on it)
 */
declare global {
	interface apiObject {
		[key: string]: any
	}
}
export {}
