import { Database } from '../../shared/database'

let serverBootId: string | null = null
/**
 * Every time the server starts it has a new ID. If it changes then the server has been restarted - most likely for a software update -
 * so reload the page to make sure the screen is running the version that matches the server, rather than the old one forever.
 * @param database - a database object just received from the server
 */
export const checkServerBootId = (database: Database) => {
	const bootId = database && database.about ? database.about.bootId : undefined
	if (!bootId) return
	if (serverBootId === null) serverBootId = bootId
	else if (serverBootId !== bootId) window.location.reload()
}
