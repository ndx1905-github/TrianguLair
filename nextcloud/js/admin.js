/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Administration › Sharing › TrianguLair: saves the hosted guests' settings. Plain script, no build
 * step; texts from the template (data-*), the CSRF token from the page (<head data-requesttoken>).
 */
(function () {
	'use strict'

	function start() {
		const root = document.getElementById('triangulair-admin')
		const form = document.getElementById('triangulair-admin-form')
		if (!root || !form) {
			return
		}
		const d = root.dataset
		const msg = document.getElementById('triangulair-admin-msg')
		function show(text, error) {
			msg.textContent = text
			msg.classList.toggle('error', !!error)
		}
		form.addEventListener('submit', async (e) => {
			e.preventDefault()
			const body = {
				enabled: document.getElementById('triangulair-hosting-enabled').checked,
				defaultQuotaMb: parseInt(document.getElementById('triangulair-default-quota').value, 10) || null,
				maxQuotaMb: parseInt(document.getElementById('triangulair-max-quota').value, 10) || null,
				deleteOnUninstall: document.getElementById('triangulair-delete-on-uninstall').checked,
				defaultCredits: Number.isFinite(parseInt(document.getElementById('triangulair-default-credits').value, 10)) ? parseInt(document.getElementById('triangulair-default-credits').value, 10) : null,
			}
			try {
				const res = await fetch(d.api + '/hosting/admin', {
					method: 'PUT',
					credentials: 'same-origin',
					headers: {
						'Content-Type': 'application/json',
						Accept: 'application/json',
						requesttoken: document.head.dataset.requesttoken || '',
						'X-Requested-With': 'XMLHttpRequest',
					},
					body: JSON.stringify(body),
				})
				show(res.ok ? d.saved : d.error, !res.ok)
			} catch (err) {
				show(d.error, true)
			}
		})
	}

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', start)
	} else {
		start()
	}
})()
