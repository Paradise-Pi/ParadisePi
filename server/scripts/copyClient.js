/* eslint-disable */
// Copies the built client (../client/dist) into the server's static folder so the web server can serve it.
const fs = require('fs')
const path = require('path')

const source = path.join(__dirname, '../../client/dist')
const destination = path.join(__dirname, '../dist/server/src/webServer/static')

if (!fs.existsSync(path.join(source, 'index.html'))) {
	console.error(`Client build not found at ${source} - run "npm run build" in the client folder first`)
	process.exit(1)
}
fs.rmSync(destination, { recursive: true, force: true })
fs.cpSync(source, destination, { recursive: true })
console.log(`Copied client build to ${destination}`)
