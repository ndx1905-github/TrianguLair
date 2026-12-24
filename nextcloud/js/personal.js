/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Nextcloud › Settings › TrianguLair: saves the folder, the Ollama server and the sharing of an
 * Ollama server with friends (revokes its key), makes the public link. Plain script, no build
 * step; the texts come translated from the template (data-*), the CSRF token from the page
 * (<head data-requesttoken>).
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

		const ollamaForm = document.getElementById('triangulair-ollama-form')
		ollamaForm?.addEventListener('submit', async (e) => {
			e.preventDefault()
			const ollamaUrl = document.getElementById('triangulair-ollama').value
			try {
				const r = await call('PUT', '/settings', { ollamaUrl })
				if (r.ok) {
					document.getElementById('triangulair-ollama').value = r.json.user.ollamaUrl
					show('triangulair-ollama-msg', d.saved)
				} else {
					show('triangulair-ollama-msg', r.json.error === 'invalidOllamaUrl' ? d.invalidOllama : d.error, true)
				}
			} catch (err) {
				show('triangulair-ollama-msg', d.error, true)
			}
		})

		const tshareForm = document.getElementById('triangulair-tshare-form')
		tshareForm?.addEventListener('submit', async (e) => {
			e.preventDefault()
			const body = {
				enabled: document.getElementById('triangulair-tshare-enabled').checked,
				url: document.getElementById('triangulair-tshare-url').value,
				model: document.getElementById('triangulair-tshare-model').value,
				daily: parseInt(document.getElementById('triangulair-tshare-daily').value, 10) || null,
				maxChars: parseInt(document.getElementById('triangulair-tshare-max').value, 10) || null,
			}
			try {
				const r = await call('PUT', '/translate/settings', body)
				if (r.ok) {
					document.getElementById('triangulair-tshare-url').value = r.json.settings.url
					show('triangulair-tshare-msg', d.saved)
				} else {
					const text = { invalidUrl: d.invalidTshareUrl, addressNotAllowed: d.invalidTshareUrl, invalidModel: d.invalidModel }[r.json.error] || d.error
					show('triangulair-tshare-msg', text, true)
				}
			} catch (err) {
				show('triangulair-tshare-msg', d.error, true)
			}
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
