// Booth Dashboard — Companion module
// Lets Companion control the Booth Dashboard app: switch screens to a page (all screens or one),
// step through pages, show a message, lock / unlock screens, identify or reload screens, switch
// Operate/Edit mode, run an Automation event and reset a checklist. Feedbacks and variables show which
// page each screen is on and whether it's locked.
import { InstanceBase, InstanceStatus, combineRgb } from '@companion-module/base'
import { DashboardClient } from './client.js'

const WHITE = combineRgb(255, 255, 255)
const BLACK = combineRgb(0, 0, 0)
const DARK = combineRgb(30, 41, 59)
const BLUE = combineRgb(37, 99, 235)
const GREEN = combineRgb(22, 163, 74)
const AMBER = combineRgb(217, 119, 6)
const PURPLE = combineRgb(124, 58, 237)

const EMPTY_STATE = { enabled: true, pages: [], screens: [], devices: [], automations: [], checklists: [], lock: { all: false, pinSet: false } }
const AUTOMATION_KIND = { message: 'message', lock: 'lock / unlock', page: 'switch page' }

/** A safe, readable variable id from a screen name: "Front of House iPad" → "front_of_house_ipad". */
function slugify(name, used) {
	let base = String(name || 'screen').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'screen'
	let s = base
	for (let n = 2; used.has(s); n++) s = `${base}_${n}`
	used.add(s)
	return s
}

export default class BoothDashboardInstance extends InstanceBase {
	async init(config) {
		this.config = config
		this.state = EMPTY_STATE
		this.defsKey = ''
		this.slugs = new Map() // device id → variable-safe name
		this.updateDefinitions()
		this.connect()
	}

	async destroy() {
		this.client?.close()
	}

	async configUpdated(config) {
		this.config = config
		this.client?.close()
		this.connect()
	}

	getConfigFields() {
		return [
			{
				type: 'static-text',
				id: 'info',
				width: 12,
				label: 'Booth Dashboard',
				value:
					'Controls the Booth Dashboard app. In Booth Dashboard → Settings, make sure “Let Companion control the screens” is ticked. If Booth Dashboard runs on this computer, the address is 127.0.0.1.',
			},
			{ type: 'textinput', id: 'host', label: 'Booth Dashboard address', width: 8, default: '127.0.0.1' },
			{ type: 'number', id: 'port', label: 'Port', width: 4, default: 8080, min: 1, max: 65535 },
			{
				type: 'textinput',
				id: 'pin',
				label: 'Edit PIN (only needed if Booth Dashboard has one and runs on a different computer)',
				width: 12,
				default: '',
			},
		]
	}

	// ------------------------------------------------------------- connection
	connect() {
		const host = String(this.config.host || '127.0.0.1').trim()
		const port = Number(this.config.port) || 8080
		this.client = new DashboardClient({
			host,
			port,
			pin: this.config.pin || '',
			onStatus: (status, message) => {
				if (status === 'ok') this.updateStatus(InstanceStatus.Ok)
				else if (status === 'connecting') this.updateStatus(InstanceStatus.Connecting)
				else {
					this.updateStatus(/PIN|turned off/i.test(message || '') ? InstanceStatus.BadConfig : InstanceStatus.ConnectionFailure, message)
					this.log('debug', `Booth Dashboard: ${message}`)
				}
			},
			onState: (state) => this.applyState(state),
		})
		this.client.start()
	}

	applyState(state) {
		this.state = { ...EMPTY_STATE, ...state }
		this.updateDefinitions()
		this.updateVariables()
		this.checkAllFeedbacks()
	}

	async send(body) {
		try {
			await this.client.command(body)
		} catch (e) {
			this.log('warn', `Booth Dashboard: ${e.message}`)
		}
	}

	// ------------------------------------------------------------- lists for drop-downs
	pageChoices() {
		return this.state.pages.map((p) => ({ id: p.id, label: p.label }))
	}
	screenChoices(extra) {
		const devices = this.state.devices.map((d) => ({ id: d.device, label: d.connected ? d.name : `${d.name} (not connected)` }))
		return [...extra, ...devices]
	}

	/** Re-send actions, feedbacks, variables and presets when the lists they use change. */
	updateDefinitions() {
		const key = JSON.stringify([
			this.state.pages.map((p) => [p.id, p.label]),
			this.state.devices.map((d) => [d.device, d.name, d.connected]),
			this.state.automations.map((a) => [a.id, a.name, a.kinds?.join('+') || a.action]),
			this.state.checklists.map((c) => [c.id, c.name]),
		])
		if (key === this.defsKey) return
		this.defsKey = key
		// stable variable names per screen (by name, kept for as long as the module runs)
		const used = new Set()
		const slugs = new Map()
		for (const d of this.state.devices) slugs.set(d.device, slugify(d.name, used))
		this.slugs = slugs
		this.setActionDefinitions(this.actionDefinitions())
		this.setFeedbackDefinitions(this.feedbackDefinitions())
		this.setVariableDefinitions(this.variableDefinitions())
		this.setPresets()
	}

	// ------------------------------------------------------------- actions
	actionDefinitions() {
		const pages = this.pageChoices()
		const screenAll = { type: 'dropdown', id: 'screen', label: 'Screen', default: 'all', choices: this.screenChoices([{ id: 'all', label: 'All screens' }]), allowCustom: true }
		return {
			go_page: {
				name: 'Go to page',
				description: 'Switch screens in Operate mode to a page (anyone editing just gets a notice).',
				options: [
					screenAll,
					{ type: 'dropdown', id: 'page', label: 'Page', default: pages[0]?.id ?? '', choices: pages, allowCustom: true, tooltip: 'Pick a page, or type its name' },
				],
				callback: async (a) => this.send({ command: 'page', screen: a.options.screen || 'all', page: a.options.page }),
			},
			next_page: {
				name: 'Next page',
				options: [screenAll],
				callback: async (a) => this.send({ command: 'page', screen: a.options.screen || 'all', step: 1 }),
			},
			previous_page: {
				name: 'Previous page',
				options: [screenAll],
				callback: async (a) => this.send({ command: 'page', screen: a.options.screen || 'all', step: -1 }),
			},
			show_message: {
				name: 'Show a message on screens',
				description: 'A big message across the top of the screen (tap it to dismiss).',
				options: [
					screenAll,
					{ type: 'textinput', id: 'text', label: 'Message', default: 'Service starts in 5 minutes', useVariables: true },
					{ type: 'checkbox', id: 'until_dismissed', label: 'Stay up until dismissed', default: false, disableAutoExpression: true, tooltip: 'Stays on screen until someone taps it, swipes it up, or you use “Dismiss messages”.' },
					{ type: 'number', id: 'seconds', label: 'Show for (seconds)', default: 8, min: 1, max: 600, isVisibleExpression: '!$(options:until_dismissed)' },
					{
						type: 'dropdown',
						id: 'style',
						label: 'Style',
						default: 'info',
						choices: [
							{ id: 'info', label: 'Info (blue)' },
							{ id: 'warn', label: 'Warning (amber)' },
							{ id: 'alert', label: 'Alert (red, pulsing)' },
						],
					},
				],
				callback: async (a) =>
					this.send({
						command: 'message',
						screen: a.options.screen || 'all',
						text: String(a.options.text ?? ''),
						seconds: a.options.seconds,
						untilDismissed: !!a.options.until_dismissed,
						style: a.options.style,
					}),
			},
			dismiss_message: {
				name: 'Dismiss messages',
				description: 'Clears any message showing on the screens (e.g. one that stays up until dismissed).',
				options: [screenAll],
				callback: async (a) => this.send({ command: 'clear-message', screen: a.options.screen || 'all' }),
			},
			identify_screens: {
				name: 'Identify screens',
				description: 'Shows each screen’s name in big letters for a few seconds — handy for telling the iPads apart.',
				options: [screenAll],
				callback: async (a) => this.send({ command: 'identify', screen: a.options.screen || 'all' }),
			},
			set_mode: {
				name: 'Switch Operate / Edit mode',
				options: [
					screenAll,
					{ type: 'dropdown', id: 'mode', label: 'Mode', default: 'operate', choices: [{ id: 'operate', label: 'Operate' }, { id: 'edit', label: 'Edit' }] },
				],
				callback: async (a) => this.send({ command: 'mode', screen: a.options.screen || 'all', mode: a.options.mode }),
			},
			lock_screens: {
				name: 'Lock / unlock screens',
				description: 'A locked screen shows a lock screen and asks for the lock PIN (set in Booth Dashboard) before anyone can use it.',
				options: [
					screenAll,
					{
						type: 'dropdown',
						id: 'mode',
						label: 'Do',
						default: 'lock',
						choices: [
							{ id: 'lock', label: 'Lock' },
							{ id: 'unlock', label: 'Unlock' },
							{ id: 'toggle', label: 'Lock if unlocked, unlock if locked' },
						],
					},
				],
				callback: async (a) =>
					this.send({ command: a.options.mode === 'toggle' ? 'toggle-lock' : a.options.mode === 'unlock' ? 'unlock' : 'lock', screen: a.options.screen || 'all' }),
			},
			reload_screens: {
				name: 'Reload screens',
				description: 'Refreshes the dashboard on the screens (unsaved edits are saved first).',
				options: [screenAll],
				callback: async (a) => this.send({ command: 'reload', screen: a.options.screen || 'all' }),
			},
			run_automation: {
				name: 'Run an Automation event now',
				options: [
					{
						type: 'dropdown',
						id: 'id',
						label: 'Automation event',
						default: this.state.automations[0]?.id ?? '',
						choices: this.state.automations.map((x) => ({ id: x.id, label: `${x.name} (${(x.kinds?.length ? x.kinds : [x.action]).map((k) => AUTOMATION_KIND[k] || 'switch page').join(' + ')})` })),
						allowCustom: true,
					},
				],
				callback: async (a) => this.send({ command: 'automation', id: a.options.id }),
			},
			reset_checklist: {
				name: 'Reset a checklist',
				description: 'Unticks every item (on every screen).',
				options: [
					{
						type: 'dropdown',
						id: 'id',
						label: 'Checklist',
						default: this.state.checklists[0]?.id ?? '',
						choices: this.state.checklists.map((c) => ({ id: c.id, label: `${c.name} (${c.page})` })),
					},
				],
				callback: async (a) => this.send({ command: 'checklist-reset', id: a.options.id }),
			},
		}
	}

	// ------------------------------------------------------------- feedbacks
	/** The connected screens an option refers to ('any' / 'all' / one device). */
	screensFor(screen) {
		const live = this.state.screens
		if (screen === 'any' || screen === 'all') return live
		return live.filter((s) => s.device === screen)
	}
	pageMatches(s, page) {
		if (s.pageId === page) return true
		const p = this.state.pages.find((x) => x.id === s.pageId)
		const want = String(page ?? '').toLowerCase()
		return !!p && (p.name.toLowerCase() === want || p.label.toLowerCase() === want)
	}

	feedbackDefinitions() {
		const pages = this.pageChoices()
		const screenAny = {
			type: 'dropdown',
			id: 'screen',
			label: 'Screen',
			default: 'any',
			choices: this.screenChoices([
				{ id: 'any', label: 'Any screen' },
				{ id: 'all', label: 'Every connected screen' },
			]),
		}
		const screenOne = { type: 'dropdown', id: 'screen', label: 'Screen', default: this.state.devices[0]?.device ?? '', choices: this.screenChoices([]) }
		return {
			screen_on_page: {
				type: 'boolean',
				name: 'Screen is on a page',
				description: 'Lights the button while a screen (or any / every screen) shows the page.',
				defaultStyle: { bgcolor: BLUE, color: WHITE },
				options: [screenAny, { type: 'dropdown', id: 'page', label: 'Page', default: pages[0]?.id ?? '', choices: pages, allowCustom: true }],
				callback: (fb) => {
					const list = this.screensFor(fb.options.screen)
					if (!list.length) return false
					return fb.options.screen === 'all' ? list.every((s) => this.pageMatches(s, fb.options.page)) : list.some((s) => this.pageMatches(s, fb.options.page))
				},
			},
			screen_connected: {
				type: 'boolean',
				name: 'Screen is connected',
				defaultStyle: { bgcolor: GREEN, color: WHITE },
				options: [screenOne],
				callback: (fb) => this.state.screens.some((s) => s.device === fb.options.screen),
			},
			screen_locked: {
				type: 'boolean',
				name: 'Screen is locked',
				description: 'Lights while a screen (or any / every connected screen) is locked.',
				defaultStyle: { bgcolor: PURPLE, color: WHITE },
				options: [screenAny],
				callback: (fb) => {
					const sc = fb.options.screen
					if (sc === 'any' || sc === 'all') {
						const list = this.state.screens
						if (!list.length) return sc === 'all' && !!this.state.lock?.all
						return sc === 'all' ? list.every((s) => s.locked) : list.some((s) => s.locked)
					}
					return !!this.state.devices.find((d) => d.device === sc)?.locked
				},
			},
			screen_mode: {
				type: 'boolean',
				name: 'Screen is in Operate / Edit mode',
				defaultStyle: { bgcolor: AMBER, color: BLACK },
				options: [
					screenAny,
					{ type: 'dropdown', id: 'mode', label: 'Mode', default: 'edit', choices: [{ id: 'operate', label: 'Operate' }, { id: 'edit', label: 'Edit' }] },
				],
				callback: (fb) => {
					const list = this.screensFor(fb.options.screen)
					if (!list.length) return false
					return fb.options.screen === 'all' ? list.every((s) => s.mode === fb.options.mode) : list.some((s) => s.mode === fb.options.mode)
				},
			},
		}
	}

	// ------------------------------------------------------------- variables
	variableDefinitions() {
		const defs = {
			screens_connected: { name: 'Number of screens connected' },
			screens_operate: { name: 'Number of screens in Operate mode' },
			screens_list: { name: 'Names of the connected screens' },
			screens_locked: { name: 'Number of connected screens that are locked' },
		}
		for (const d of this.state.devices) {
			const s = this.slugs.get(d.device)
			defs[`page_${s}`] = { name: `${d.name}: page it's showing` }
			defs[`mode_${s}`] = { name: `${d.name}: mode (operate / edit)` }
			defs[`connected_${s}`] = { name: `${d.name}: connected (true / false)` }
			defs[`locked_${s}`] = { name: `${d.name}: locked (true / false)` }
		}
		return defs
	}

	updateVariables() {
		const live = this.state.screens
		const values = {
			screens_connected: live.length,
			screens_operate: live.filter((s) => s.mode === 'operate').length,
			screens_list: [...new Set(live.map((s) => s.name))].join(', '),
			screens_locked: new Set(live.filter((s) => s.locked).map((s) => s.device)).size,
		}
		for (const d of this.state.devices) {
			const s = this.slugs.get(d.device)
			const scr = live.find((x) => x.device === d.device)
			const page = scr && this.state.pages.find((p) => p.id === scr.pageId)
			values[`page_${s}`] = page ? page.label : ''
			values[`mode_${s}`] = scr ? scr.mode : ''
			values[`connected_${s}`] = scr ? 'true' : 'false'
			values[`locked_${s}`] = d.locked ? 'true' : 'false'
		}
		this.setVariableValues(values)
	}

	// ------------------------------------------------------------- presets
	setPresets() {
		const presets = {}
		const pageIds = []
		for (const p of this.state.pages) {
			const id = `page_${p.id}`
			pageIds.push(id)
			presets[id] = {
				type: 'simple',
				name: `Go to ${p.label} (all screens)`,
				style: { text: p.label, size: 'auto', color: WHITE, bgcolor: DARK },
				steps: [{ down: [{ actionId: 'go_page', options: { screen: 'all', page: p.id } }], up: [] }],
				feedbacks: [{ feedbackId: 'screen_on_page', options: { screen: 'any', page: p.id }, style: { bgcolor: BLUE, color: WHITE } }],
			}
		}
		const tool = (id, name, text, actionId, options = {}) => {
			presets[id] = {
				type: 'simple',
				name,
				style: { text, size: 'auto', color: WHITE, bgcolor: DARK },
				steps: [{ down: [{ actionId, options }], up: [] }],
				feedbacks: [],
			}
			return id
		}
		const navIds = [
			tool('nav_prev', 'Previous page (all screens)', '◀ PREV\\nPAGE', 'previous_page', { screen: 'all' }),
			tool('nav_next', 'Next page (all screens)', 'NEXT ▶\\nPAGE', 'next_page', { screen: 'all' }),
			tool('identify_all', 'Identify all screens', 'IDENTIFY\\nSCREENS', 'identify_screens', { screen: 'all' }),
			tool('reload_all', 'Reload all screens', 'RELOAD\\nSCREENS', 'reload_screens', { screen: 'all' }),
			tool('message', 'Show a message', 'MESSAGE', 'show_message', { screen: 'all', text: 'Service starts in 5 minutes', seconds: 8, until_dismissed: false, style: 'info' }),
			tool('dismiss', 'Dismiss messages', 'DISMISS\\nMESSAGE', 'dismiss_message', { screen: 'all' }),
		]
		const lockFb = (screen) => [{ feedbackId: 'screen_locked', options: { screen }, style: { bgcolor: PURPLE, color: WHITE } }]
		const lockIds = [
			tool('lock_all', 'Lock all screens (purple while any screen is locked)', 'LOCK\\nALL', 'lock_screens', { screen: 'all', mode: 'lock' }),
			tool('unlock_all', 'Unlock all screens', 'UNLOCK\\nALL', 'lock_screens', { screen: 'all', mode: 'unlock' }),
			tool('lock_toggle_all', 'Lock / unlock all screens (toggle; purple while any is locked)', 'SCREEN\\nLOCK', 'lock_screens', { screen: 'all', mode: 'toggle' }),
		]
		presets.lock_all.feedbacks = lockFb('any')
		presets.lock_toggle_all.feedbacks = lockFb('any')
		for (const d of this.state.devices) {
			const s = this.slugs.get(d.device)
			const id = `lock_${s}`
			lockIds.push(id)
			presets[id] = {
				type: 'simple',
				name: `${d.name}: lock / unlock (purple while locked)`,
				style: { text: `LOCK\\n${d.name}`, size: 'auto', color: WHITE, bgcolor: DARK },
				steps: [{ down: [{ actionId: 'lock_screens', options: { screen: d.device, mode: 'toggle' } }], up: [] }],
				feedbacks: lockFb(d.device),
			}
		}
		const screenIds = []
		for (const d of this.state.devices) {
			const s = this.slugs.get(d.device)
			const id = `screen_${s}`
			screenIds.push(id)
			presets[id] = {
				type: 'simple',
				name: `${d.name} (shows its page; press to identify)`,
				style: { text: `${d.name}\\n$(${this.label}:page_${s})`, size: 'auto', color: WHITE, bgcolor: DARK },
				steps: [{ down: [{ actionId: 'identify_screens', options: { screen: d.device } }], up: [] }],
				feedbacks: [{ feedbackId: 'screen_connected', options: { screen: d.device }, style: { bgcolor: GREEN, color: WHITE } }],
			}
		}
		const structure = [
			{ id: 'pages', name: 'Pages', description: 'Switch every screen to a page; lights while any screen shows it.', definitions: pageIds },
			{ id: 'screens', name: 'Screens', description: 'One button per screen: shows the page it’s on, green while connected, press to identify it.', definitions: screenIds },
			{ id: 'tools', name: 'Navigation & tools', definitions: navIds },
			{ id: 'lock', name: 'Screen lock', description: 'Lock or unlock screens; purple while locked. Locked screens ask for the lock PIN set in Booth Dashboard.', definitions: lockIds },
		].filter((sec) => sec.definitions.length)
		this.setPresetDefinitions(structure, presets)
	}
}
