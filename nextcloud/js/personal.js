/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Nextcloud › Settings › TrianguLair: saves the folder and the translations (my Ollama server when
 * this Nextcloud has no translation of its own, a test, my friends' use of it; revokes their key),
 * makes the public link. Plain script, no build step; the texts come translated from the
 * template (data-*), the CSRF token from the page (<head data-requesttoken>).
 */
(function () {
	'use strict'

	function start() {
		const root = document.getElementById('triangulair-settings')
		if (!root) {
			return
		}
		const d = root.dataset
		const token = () => document.head.dataset.requesttoken || ''

		function show(id, text, error) {
			const el = document.getElementById(id)
			if (!el) {
				return
			}
			el.textContent = text
			el.classList.toggle('error', !!error)
		}

		async function call(method, path, body) {
			const res = await fetch(d.api + path, {
				method,
				credentials: 'same-origin',
				headers: {
					'Content-Type': 'application/json',
					Accept: 'application/json',
					requesttoken: token(),
					'X-Requested-With': 'XMLHttpRequest',
				},
				body: body ? JSON.stringify(body) : undefined,
			})
			let json = {}
			try {
				json = await res.json()
			} catch (e) {
				json = {}
			}
			return { ok: res.ok, status: res.status, json }
		}

		function problemText(problem) {
			const key = {
				linksDisabled: 'problemLinksDisabled',
				passwordEnforced: 'problemPasswordEnforced',
				publicDavMissing: 'problemPublicDavMissing',
			}[problem] || 'problemFailed'
			return d[key]
		}

		const folderForm = document.getElementById('triangulair-folder-form')
		folderForm?.addEventListener('submit', async (e) => {
			e.preventDefault()
			const folder = document.getElementById('triangulair-folder').value
			try {
				const r = await call('PUT', '/settings', { folder })
				if (r.ok) {
					document.getElementById('triangulair-folder').value = r.json.user.folder
					show('triangulair-folder-msg', d.saved)
				} else {
					show('triangulair-folder-msg', r.json.error === 'invalidFolder' ? d.invalidFolder : d.error, true)
				}
			} catch (err) {
				show('triangulair-folder-msg', d.error, true)
			}
		})

		// The current folder moved or renamed (its links follow it; the app's devices find it by its file id).
		document.getElementById('triangulair-folder-move')?.addEventListener('click', async () => {
			const folder = document.getElementById('triangulair-folder').value
			try {
				const r = await call('PUT', '/settings', { folder, move: true })
				if (r.ok) {
					document.getElementById('triangulair-folder').value = r.json.user.folder
					show('triangulair-folder-msg', d.moved)
				} else {
					show('triangulair-folder-msg', r.json.error === 'invalidFolder' ? d.invalidFolder : r.json.error === 'folderExists' ? d.folderExists : d.error, true)
				}
			} catch (err) {
				show('triangulair-folder-msg', d.error, true)
			}
		})

		async function saveTranslate(body, msg) {
			try {
				const r = await call('PUT', '/translate/settings', body)
				if (r.ok) {
					document.getElementById('triangulair-tshare-url').value = r.json.settings.url
					show(msg, d.saved)
				} else {
					const text = { invalidUrl: d.invalidTshareUrl, addressNotAllowed: d.invalidTshareUrl, invalidModel: d.invalidModel }[r.json.error] || d.error
					show(msg, text, true)
				}
			} catch (err) {
				show(msg, d.error, true)
			}
		}

		// My Ollama server (when this Nextcloud has no translation of its own): no need to share it.
		document.getElementById('triangulair-tself-form')?.addEventListener('submit', (e) => {
			e.preventDefault()
			void saveTranslate({
				url: document.getElementById('triangulair-tshare-url').value,
				model: document.getElementById('triangulair-tshare-model').value,
			}, 'triangulair-tself-msg')
		})

		// Test: a real translation through this server (counts as one of mine today).
		document.getElementById('triangulair-tself-test')?.addEventListener('click', async () => {
			show('triangulair-tself-msg', '…')
			try {
				const r = await call('POST', '/translate/mine', { text: 'Hello', source: 'en', target: 'fr' })
				if (r.ok && r.json.text) {
					show('triangulair-tself-msg', d.testOk.replace('{text}', r.json.text))
				} else {
					show('triangulair-tself-msg', d.testFailed, true)
				}
			} catch (err) {
				show('triangulair-tself-msg', d.testFailed, true)
			}
		})

		// My friends may use it too: its own switch and quota.
		document.getElementById('triangulair-tshare-form')?.addEventListener('submit', (e) => {
			e.preventDefault()
			void saveTranslate({
				enabled: document.getElementById('triangulair-tshare-enabled').checked,
				daily: parseInt(document.getElementById('triangulair-tshare-daily').value, 10) || null,
			}, 'triangulair-tshare-msg')
		})

		document.getElementById('triangulair-tshare-revoke')?.addEventListener('click', async (e) => {
			try {
				const r = await call('DELETE', '/translate/token')
				if (r.ok) {
					show('triangulair-tshare-key', d.tshareRevoked)
					e.target.disabled = true
				} else {
					show('triangulair-tshare-msg', d.error, true)
				}
			} catch (err) {
				show('triangulair-tshare-msg', d.error, true)
			}
		})

		document.getElementById('triangulair-share')?.addEventListener('click', async () => {
			try {
				const r = await call('POST', '/share')
				const share = r.json.share
				if (share && share.readUrl) {
					show('triangulair-share-msg', d.linkOk)
				} else {
					show('triangulair-share-msg', problemText(share && share.problem), true)
				}
			} catch (err) {
				show('triangulair-share-msg', d.error, true)
			}
		})
	}

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', start)
	} else {
		start()
	}
})()
