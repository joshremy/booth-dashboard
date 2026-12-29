// Talks to the Booth Dashboard app: a live event stream for its state (pages, screens, automations,
// checklists) and a command endpoint. Plain Node, no Companion dependencies, so it can be tested alone.
import http from 'node:http'

// This module's version, sent with every request so Booth Dashboard (Settings → Companion) can tell
// whether Companion has the latest module. Keep it the same as package.json and companion/manifest.json
// (mac/package.sh stops if they differ).
export const MODULE_VERSION = '1.3.1'

export class DashboardClient {
	/**
	 * @param {{ host: string, port: number, pin?: string, onState: (state: any) => void, onStatus: (status: 'connecting'|'ok'|'error', message?: string) => void }} opts
	 */
	constructor(opts) {
		this.opts = opts
		this.stopped = true
		this.req = null
		this.retryTimer = null
		this.watchdog = null
		this.backoff = 1000
	}

	start() {
		this.stopped = false
		this.open()
	}

	close() {
		this.stopped = true
		clearTimeout(this.retryTimer)
		clearTimeout(this.watchdog)
		this.req?.destroy()
		this.req = null
	}

	headers(extra = {}) {
		return { 'X-Edit-Pin': this.opts.pin || '', 'X-Booth-Module-Version': MODULE_VERSION, ...extra }
	}

	open() {
		if (this.stopped) return
		this.opts.onStatus('connecting')
		const req = http.get(
			{ host: this.opts.host, port: this.opts.port, path: '/api/remote/events', headers: this.headers({ Accept: 'text/event-stream' }) },
			(res) => {
				if (res.statusCode !== 200) {
					let body = ''
					res.setEncoding('utf8')
					res.on('data', (c) => (body += c))
					res.on('end', () => {
						let msg = `Booth Dashboard said ${res.statusCode}`
						try { msg = JSON.parse(body).error || msg } catch { /* not JSON */ }
						this.fail(msg)
					})
					return
				}
				this.backoff = 1000
				this.opts.onStatus('ok')
				res.setEncoding('utf8')
				let buf = ''
				this.kick()
				res.on('data', (chunk) => {
					this.kick()
					buf += chunk
					let i
					while ((i = buf.indexOf('\n\n')) >= 0) {
						const block = buf.slice(0, i)
						buf = buf.slice(i + 2)
						const data = block
							.split('\n')
							.filter((l) => l.startsWith('data:'))
							.map((l) => l.slice(5).trimStart())
							.join('\n')
						if (!data) continue
						try {
							const msg = JSON.parse(data)
							if (msg.type === 'state') this.opts.onState(msg.state)
						} catch {
							/* ignore a bad message */
						}
					}
				})
				res.on('end', () => this.fail('Booth Dashboard closed the connection'))
				res.on('error', (e) => this.fail(e.message))
			},
		)
		req.on('error', (e) => this.fail(e.code === 'ECONNREFUSED' ? `Booth Dashboard isn't running at ${this.opts.host}:${this.opts.port}` : e.message))
		this.req = req
	}

	/** The dashboard pings every 15 s; if nothing arrives for 40 s, reconnect. */
	kick() {
		clearTimeout(this.watchdog)
		this.watchdog = setTimeout(() => this.fail('No response from Booth Dashboard'), 40000)
	}

	fail(message) {
		if (this.stopped) return
		clearTimeout(this.watchdog)
		this.req?.destroy()
		this.req = null
		this.opts.onStatus('error', message)
		clearTimeout(this.retryTimer)
		this.retryTimer = setTimeout(() => this.open(), this.backoff)
		this.backoff = Math.min(10000, this.backoff * 2)
	}

	/** Send a command; resolves with the dashboard's reply or throws with its error message. */
	command(body) {
		return new Promise((resolve, reject) => {
			const payload = JSON.stringify(body)
			const req = http.request(
				{
					host: this.opts.host,
					port: this.opts.port,
					path: '/api/remote/command',
					method: 'POST',
					timeout: 5000,
					headers: this.headers({ 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }),
				},
				(res) => {
					let data = ''
					res.setEncoding('utf8')
					res.on('data', (c) => (data += c))
					res.on('end', () => {
						let json = null
						try { json = JSON.parse(data) } catch { /* not JSON */ }
						if (res.statusCode === 200) resolve(json)
						else reject(new Error(json?.error || `Booth Dashboard said ${res.statusCode}`))
					})
				},
			)
			req.on('timeout', () => req.destroy(new Error('Booth Dashboard did not answer')))
			req.on('error', reject)
			req.end(payload)
		})
	}
}
