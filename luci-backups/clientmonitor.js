'use strict';
'require view';
'require rpc';
'require poll';
'require dom';
'require ui';

var callGetClients = rpc.declare({
	object: 'luci.clientmonitor',
	method: 'getClients',
	params: [ 'period' ]
});

var callToggleBlock = rpc.declare({
	object: 'luci.clientmonitor',
	method: 'toggleBlock',
	params: [ 'mac', 'name', 'ip', 'state' ]
});

var callSetName = rpc.declare({
	object: 'luci.clientmonitor',
	method: 'setName',
	params: [ 'mac', 'name', 'ip', 'state' ]
});

var callResetData = rpc.declare({
	object: 'luci.clientmonitor',
	method: 'resetData',
	params: [ 'mac' ],
	expect: { success: true }
});

var callSetSetting = rpc.declare({
	object: 'luci.clientmonitor',
	method: 'setSetting',
	params: [ 'key', 'val' ],
	expect: { success: true }
});

var callApproveClient = rpc.declare({
	object: 'luci.clientmonitor',
	method: 'approveClient',
	params: [ 'mac', 'name', 'ip' ],
	expect: { success: true }
});

var callApplyRules = rpc.declare({
	object: 'luci.clientmonitor',
	method: 'applyRules',
	params: []
});

var lastSample = {};
var lastTime = Date.now();
var currentSortKey = 'rx_speed';
var currentSortDesc = true;
var filterMode = 'active'; // 'active' | 'all' | 'blocked'
var lastClientsData = null;
var clientMaxTotals = {};
var cmLiveSamples = [];
var searchTerm = '';

var AVATAR_COLORS = [
	'#5e72e4', '#2c9a76', '#b4732a', '#2a8fb4',
	'#b4442a', '#8a9a2c', '#b42a8f', '#4a7ae4',
	'#e67e22', '#16a085', '#9b59b6', '#34495e'
];

function getAvatarColor(key) {
	if (!key) return '#5e72e4';
	var hash = 0;
	for (var i = 0; i < key.length; i++) {
		hash = (hash << 5) - hash + key.charCodeAt(i);
		hash |= 0;
	}
	return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

function svg(type, extraClass, strokeColor) {
	var s = strokeColor ? (' stroke="' + strokeColor + '"') : '';
	var c = extraClass ? (' ' + extraClass) : '';
	switch (type) {
		case 'reset':
			return '<svg class="ic2' + c + '" viewBox="0 0 24 24" fill="none"' + (strokeColor ? s : ' stroke="#ffb866"') + ' stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14-4M4 5v4h4M4 13a8 8 0 0 0 14 4M20 19v-4h-4"></path></svg>';
		case 'shield':
			return '<svg class="ic icb' + c + '" viewBox="0 0 24 24" fill="none" stroke="var(--fluent-primary, #4da6ff)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"></path><path d="M8.5 12l2.5 2.5 4.5-5"></path></svg>';
		case 'barchart':
			return '<svg class="ic' + c + '" viewBox="0 0 24 24" fill="none" stroke="var(--fluent-primary, #4da6ff)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-8M22 20H2"></path></svg>';
		case 'speed':
			return '<svg class="ic' + c + '" viewBox="0 0 24 24" fill="none" stroke="var(--fluent-primary, #4da6ff)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12h4l3-8 4 16 3-8h4"></path></svg>';
		case 'down':
			return '<svg class="ic2' + c + '" viewBox="0 0 24 24" fill="none"' + (strokeColor ? s : ' stroke="currentColor"') + ' stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v14M6 12l6 6 6-6"></path></svg>';
		case 'up':
			return '<svg class="ic2' + c + '" viewBox="0 0 24 24" fill="none"' + (strokeColor ? s : ' stroke="currentColor"') + ' stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20V6M6 12l6-6 6 6"></path></svg>';
		case 'search':
			return '<svg class="ic' + c + '" viewBox="0 0 24 24" fill="none" stroke="#a3acb8" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M21 21l-4.5-4.5"></path></svg>';
		case 'calendar':
			return '<svg class="ic' + c + '" viewBox="0 0 24 24" fill="none" stroke="#a3acb8" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="2"></rect><path d="M4 10h16M9 3v4M15 3v4"></path></svg>';
		case 'edit':
			return '<svg class="ic2' + c + '" viewBox="0 0 24 24" fill="none" stroke="#a3acb8" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"></path><path d="M13.5 6.5l4 4"></path></svg>';
		case 'block':
			return '<svg class="ic2' + c + '" viewBox="0 0 24 24" fill="none"' + (strokeColor ? s : ' stroke="#ff9b9b"') + ' stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M5.6 5.6l12.8 12.8"></path></svg>';
		case 'check':
			return '<svg class="ic2' + c + '" viewBox="0 0 24 24" fill="none"' + (strokeColor ? s : ' stroke="#7ee2b0"') + ' stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"></path></svg>';
		case 'menu':
			return '<svg class="ic' + c + '" viewBox="0 0 24 24" fill="none" stroke="#e8eaed" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"></path></svg>';
		default:
			return '';
	}
}

function svgNode(type, extraClass, strokeColor) {
	var wrapper = document.createElement('span');
	wrapper.style.display = 'inline-flex';
	wrapper.style.alignItems = 'center';
	wrapper.style.justifyContent = 'center';
	wrapper.innerHTML = svg(type, extraClass, strokeColor);
	return wrapper.firstElementChild;
}

function cmTopRows(clients, totalBytes) {
	var a = clients.slice().sort(function(x, y) {
		return ((+y.rx_bytes || 0) + (+y.tx_bytes || 0)) - ((+x.rx_bytes || 0) + (+x.tx_bytes || 0));
	}).slice(0, 5);
	if (!a.length || !totalBytes) return [ E('div', { 'class': 'tu', 'style': 'text-align:center;color:#a3acb8;padding:24px 0;' }, _('No traffic measured yet')) ];
	return a.map(function(c) {
		var v = (+c.rx_bytes || 0) + (+c.tx_bytes || 0);
		var p = Math.min(100, v / totalBytes * 100);
		var n = c.hostname || (_('Unknown client') + ' (' + (c.ip || '-') + ')');
		return E('div', { 'class': 'tu' }, [
			E('div', { 'class': 'kv' }, [
				E('span', { 'class': 'tn' }, n),
				E('b', { 'class': 'mono' }, formatVolume(v) + ' · ' + Math.round(p) + '%')
			]),
			E('div', { 'class': 'bar' }, [
				E('i', { 'style': 'width:' + Math.max(2, p) + '%;background:#fb8c3a;' })
			])
		]);
	});
}

function cmUpdateChart(down, up) {
	cmLiveSamples.push({ down: down || 0, up: up || 0 });
	if (cmLiveSamples.length > 60) cmLiveSamples.shift();
	var m = 50000;
	cmLiveSamples.forEach(function(s) { m = Math.max(m, s.down, s.up); });

	var dv = document.getElementById('cm-chart-down-value');
	var uv = document.getElementById('cm-chart-up-value');
	var canvas = document.getElementById('cm-speed-canvas');
	var collecting = document.getElementById('cm-chart-collecting');

	if (collecting) collecting.style.display = cmLiveSamples.length < 2 ? 'grid' : 'none';
	if (dv) dv.textContent = formatBitRate(down);
	if (uv) uv.textContent = formatBitRate(up);
	if (!canvas) return;

	var g2 = document.querySelector('#cm .g2');
	if (g2) {
		var cards = g2.querySelectorAll(':scope > .c');
		if (cards.length >= 2) {
			var leftCard = cards[0];
			var rightCard = cards[1];
			var chWrap = rightCard.querySelector('.ch-wrap');
			if (chWrap) {
				var leftH = leftCard.offsetHeight;
				if (leftH > 100) {
					var nonCanvasH = rightCard.offsetHeight - chWrap.offsetHeight;
					var targetH = Math.max(160, leftH - nonCanvasH);
					if (Math.abs(chWrap.offsetHeight - targetH) > 1) {
						chWrap.style.height = targetH + 'px';
						canvas.style.height = targetH + 'px';
					}
				}
			}
		}
	}

	var rect = canvas.getBoundingClientRect();
	var ratio = window.devicePixelRatio || 1;
	var w = Math.max(1, rect.width || 600);
	var h = Math.max(1, rect.height || 202);
	if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
		canvas.width = Math.round(w * ratio);
		canvas.height = Math.round(h * ratio);
	}
	var ctx = canvas.getContext('2d');
	if (!ctx) return;
	ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
	ctx.clearRect(0, 0, w, h);

	// Gridlines at 25%, 50%, 75%
	ctx.strokeStyle = '#333333';
	ctx.lineWidth = 1;
	[0.25, 0.5, 0.75].forEach(function(pct) {
		var y = Math.round(h * pct) + 0.5;
		ctx.beginPath();
		ctx.moveTo(0, y);
		ctx.lineTo(w, y);
		ctx.stroke();
	});

	function draw(key, color) {
		if (cmLiveSamples.length < 2) return;
		ctx.beginPath();
		cmLiveSamples.forEach(function(sample, i) {
			var x = (i / (cmLiveSamples.length - 1)) * w;
			var val = Math.min(1, Math.max(0, sample[key] / m));
			var y = h - 8 - val * (h - 20);
			if (i === 0) ctx.moveTo(x, y);
			else ctx.lineTo(x, y);
		});
		ctx.strokeStyle = color;
		ctx.lineWidth = 2.5;
		ctx.lineJoin = 'round';
		ctx.lineCap = 'round';
		ctx.stroke();
	}

	draw('down', '#3ecf8e');
	draw('up', '#5e9bff');
}

function formatBitRate(n) {
	n = parseFloat(n) || 0;
	if (n <= 0) return '0 bps';
	var bits = n * 8;
	if (bits < 1000) return bits.toFixed(0) + ' bps';
	if (bits < 1000000) return (bits / 1000).toFixed(1) + ' Kbps';
	if (bits < 1000000000) {
		var mbps = bits / 1000000;
		return (mbps >= 10 ? mbps.toFixed(1) : mbps.toFixed(2)) + ' Mbps';
	}
	var gbps = bits / 1000000000;
	return (gbps >= 10 ? gbps.toFixed(1) : gbps.toFixed(2)) + ' Gbps';
}

function formatVolume(bytes) {
	bytes = parseFloat(bytes) || 0;
	if (bytes <= 0) return '0 B';
	var k = 1000;
	var sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
	var i = Math.floor(Math.log(bytes) / Math.log(k));
	if (i < 0) i = 0;
	if (i >= sizes.length) i = sizes.length - 1;
	var val = bytes / Math.pow(k, i);
	return (val >= 10 ? val.toFixed(1) : val.toFixed(2)) + ' ' + sizes[i];
}

function extractClients(data) {
	if (!data) return [];
	var raw = [];
	if (Array.isArray(data)) raw = data;
	else if (data.clients && Array.isArray(data.clients)) raw = data.clients;
	return raw.map(function(c, idx) {
		if (c._origIdx == null) c._origIdx = idx;
		return c;
	});
}

return view.extend({
	currentPeriod: (typeof window !== 'undefined' && window.localStorage && window.localStorage.getItem('clientmonitor_period')) || 'current',
	day0Date: '2026-11-01',

	getPeriodTitle: function(data) {
		if (data && data.period_label) {
			return (this.currentPeriod === 'current') ? _('Total Measured Bandwidth') : (_('Total Bandwidth · ') + data.period_label);
		}
		switch (this.currentPeriod) {
			case '7d': return _('Total Bandwidth (7 Days)');
			case '15d': return _('Total Bandwidth (15 Days)');
			case '1m': return _('Total Bandwidth (1 Month)');
			case '6m': return _('Total Bandwidth (6 Months)');
			default: return _('Total Measured Bandwidth');
		}
	},

	getPeriodSubtitle: function(data) {
		switch (this.currentPeriod) {
			case '7d': return _('Last 7 days');
			case '15d': return _('Last 15 days');
			case '1m': return _('Last 1 month');
			case '6m': return _('Last 6 months');
			default: return _('Live session');
		}
	},

	getPeriodBadge: function(data) {
		switch (this.currentPeriod) {
			case '7d': return ' (7d)';
			case '15d': return ' (15d)';
			case '1m': return ' (1m)';
			case '6m': return ' (6m)';
			default: return '';
		}
	},

	updatePeriodButtonsUI: function(data) {
		var p = this.currentPeriod || 'current';
		['current', '7d', '15d', '1m', '6m'].forEach(function(pid) {
			var btn = document.getElementById('period-btn-' + pid);
			if (btn) {
				if (p === pid) {
					btn.classList.add('on');
					btn.setAttribute('aria-pressed', 'true');
				} else {
					btn.classList.remove('on');
					btn.setAttribute('aria-pressed', 'false');
				}
			}
		});

		var titleNode = document.getElementById('stat-total-bytes-title');
		if (titleNode) titleNode.textContent = this.getPeriodTitle(data);

		var subNode = document.getElementById('stat-total-bytes-subtitle');
		if (subNode) subNode.textContent = this.getPeriodSubtitle(data);

		var thTotal = document.getElementById('th-label-total');
		if (thTotal) thTotal.textContent = _('Total used') + this.getPeriodBadge(data);
	},

	handleSetPeriod: function(period) {
		this.currentPeriod = period || 'current';
		if (typeof window !== 'undefined' && window.localStorage) {
			window.localStorage.setItem('clientmonitor_period', this.currentPeriod);
		}
		clientMaxTotals = {};
		this.updatePeriodButtonsUI();
		return callGetClients(this.currentPeriod).then(L.bind(this.updateTable, this));
	},

	handleSetDay0Date: function(ev) {
		var target = ev.target;
		var newDate = target && target.value;
		if (newDate && /^\d{4}-\d{2}-\d{2}$/.test(newDate)) {
			this.day0Date = newDate;
			clientMaxTotals = {};
			return callSetSetting('day0_date', newDate).then(L.bind(function() {
				return callGetClients(this.currentPeriod || 'current').then(L.bind(this.updateTable, this));
			}, this));
		}
	},

	handleSetDay0Today: function() {
		var now = new Date();
		var y = now.getFullYear();
		var m = String(now.getMonth() + 1).padStart(2, '0');
		var d = String(now.getDate()).padStart(2, '0');
		var todayStr = y + '-' + m + '-' + d;
		this.day0Date = todayStr;
		var input = document.getElementById('day0-date-input');
		if (input) input.value = todayStr;
		clientMaxTotals = {};
		return callSetSetting('day0_date', todayStr).then(L.bind(function() {
			return callGetClients(this.currentPeriod || 'current').then(L.bind(this.updateTable, this));
		}, this));
	},

	handleSetDay0FirstOfMonth: function() {
		var now = new Date();
		var y = now.getFullYear();
		var m = String(now.getMonth() + 1).padStart(2, '0');
		var firstOfMonth = y + '-' + m + '-01';
		this.day0Date = firstOfMonth;
		var input = document.getElementById('day0-date-input');
		if (input) input.value = firstOfMonth;
		clientMaxTotals = {};
		return callSetSetting('day0_date', firstOfMonth).then(L.bind(function() {
			return callGetClients(this.currentPeriod || 'current').then(L.bind(this.updateTable, this));
		}, this));
	},

	load: function() {
		this.currentPeriod = (typeof window !== 'undefined' && window.localStorage && window.localStorage.getItem('clientmonitor_period')) || 'current';
		return callGetClients(this.currentPeriod);
	},

	handleSort: function(key) {
		if (currentSortKey === key) {
			currentSortDesc = !currentSortDesc;
		} else {
			currentSortKey = key;
			currentSortDesc = true;
		}
		var sortSelect = document.getElementById('cm-sort');
		if (sortSelect) sortSelect.value = currentSortKey;
		this.handleRefreshList();
	},

	handleSortSelect: function(key) {
		currentSortKey = key || 'rx_speed';
		currentSortDesc = true;
		this.handleRefreshList();
	},

	handleRefreshList: function() {
		if (!lastClientsData) return;
		var r = this.renderRows(extractClients(lastClientsData), 0, true);
		var t = document.getElementById('client-monitor-list');
		if (t) dom.content(t, r.rows);
	},

	handleSetFilter: function(mode) {
		filterMode = mode;
		this.updateFilterButtons();
		this.handleRefreshList();
	},

	updateFilterButtons: function() {
		var btnActive = document.getElementById('filter-btn-active');
		var btnAll = document.getElementById('filter-btn-all');
		var btnBlocked = document.getElementById('filter-btn-blocked');

		if (btnActive) {
			if (filterMode === 'active') { btnActive.classList.add('on'); btnActive.setAttribute('aria-selected', 'true'); }
			else { btnActive.classList.remove('on'); btnActive.setAttribute('aria-selected', 'false'); }
		}
		if (btnAll) {
			if (filterMode === 'all') { btnAll.classList.add('on'); btnAll.setAttribute('aria-selected', 'true'); }
			else { btnAll.classList.remove('on'); btnAll.setAttribute('aria-selected', 'false'); }
		}
		if (btnBlocked) {
			if (filterMode === 'blocked') { btnBlocked.classList.add('on'); btnBlocked.setAttribute('aria-selected', 'true'); }
			else { btnBlocked.classList.remove('on'); btnBlocked.setAttribute('aria-selected', 'false'); }
		}

		var banner = document.getElementById('blocked-info-banner');
		if (banner) {
			banner.style.display = (filterMode === 'blocked') ? 'block' : 'none';
		}
	},

	handleResetTraffic: function() {
		var modalContent = [
			E('p', { 'style': 'font-size: 1rem; margin-bottom: 16px; line-height: 1.5; color: #e8eaed;' }, [
				_('Are you sure you want to reset bandwidth counters for '),
				E('strong', { 'style': 'color: #fb8c3a;' }, _('ALL client devices')),
				_(' to 0 Kbps? This will not disconnect devices or change firewall rules.')
			]),
			E('div', { 'style': 'display: flex; gap: 10px; justify-content: flex-end; margin-top: 20px;' }, [
				E('button', {
					'class': 'b gh',
					'click': function() { ui.hideModal(); }
				}, _('Cancel')),
				E('button', {
					'class': 'b top-b',
					'click': L.bind(function() {
						ui.hideModal();
						ui.showModal(_('Resetting Bandwidth Metrics...'), [
							E('div', { 'class': 'spinning' }, _('Applying baseline across all devices...'))
						]);
						callResetData('all').then(L.bind(function() {
							clientMaxTotals = {};
							ui.hideModal();
							ui.addNotification(null, E('p', {}, _('Bandwidth counters have been reset to 0 Kbps for all devices!')), 4000, 'info');
							callGetClients(this.currentPeriod || 'current').then(L.bind(this.updateTable, this));
						}, this)).catch(function(err) {
							ui.hideModal();
							ui.addNotification(null, E('p', {}, _('Failed to reset bandwidth: ') + (err.message || err)), 5000, 'danger');
						});
					}, this)
				}, _('Confirm Reset All'))
			])
		];
		ui.showModal(_('Reset Bandwidth Usage (All Devices)'), modalContent);
	},

	handleResetDeviceTraffic: function(mac, hostTitle) {
		var modalContent = [
			E('p', { 'style': 'font-size: 1rem; margin-bottom: 16px; line-height: 1.5; color: #e8eaed;' }, [
				_('Are you sure you want to reset bandwidth usage for '),
				E('strong', { 'style': 'color: #fb8c3a;' }, hostTitle),
				_(' ('), E('code', { 'class': 'mono' }, mac), _(') to 0 Kbps?')
			]),
			E('div', { 'style': 'display: flex; gap: 10px; justify-content: flex-end; margin-top: 20px;' }, [
				E('button', {
					'class': 'b gh',
					'click': function() { ui.hideModal(); }
				}, _('Cancel')),
				E('button', {
					'class': 'b rs',
					'click': L.bind(function() {
						ui.hideModal();
						ui.showModal(_('Resetting Device...'), [
							E('div', { 'class': 'spinning' }, _('Applying baseline for ') + hostTitle + '...')
						]);
						callResetData(mac).then(L.bind(function() {
							delete clientMaxTotals[mac];
							ui.hideModal();
							ui.addNotification(null, E('p', {}, _('Bandwidth counter reset to 0 Kbps for %s (%s)!').format(hostTitle, mac)), 3500, 'info');
							callGetClients(this.currentPeriod || 'current').then(L.bind(this.updateTable, this));
						}, this)).catch(function(err) {
							ui.hideModal();
							ui.addNotification(null, E('p', {}, _('Failed to reset counter: ') + (err.message || err)), 5000, 'danger');
						});
					}, this)
				}, _('Confirm Reset Device'))
			])
		];
		ui.showModal(_('Reset Client Bandwidth Usage'), modalContent);
	},

	handleRename: function(mac, currentName, ip) {
		var defaultVal = (currentName && currentName !== 'Unknown Client' && currentName.indexOf('Static Device') !== 0 && currentName.indexOf('Client (') !== 0) ? currentName : '';
		var input = E('input', {
			'type': 'text',
			'style': 'width: 100%; font-size: 14px; padding: 10px 14px; margin-top: 10px; background: #1f1f1f; border: 1px solid #3a3a3a; border-radius: 8px; color: #e8eaed;',
			'placeholder': _('e.g. My-Phone, Living-Room-TV, Laptop'),
			'value': defaultVal
		});
		var modalContent = [
			E('p', { 'style': 'margin-bottom: 8px; color: #a3acb8;' }, [
				_('Enter a custom name / alias for device with MAC: '),
				E('code', { 'class': 'mono', 'style': 'color: #e8eaed; font-weight: bold;' }, mac),
				ip ? E('span', { 'style': 'margin-left: 8px; color: #a3acb8;' }, '(' + ip + ')') : ''
			]),
			E('div', { 'style': 'margin: 12px 0;' }, [ input ]),
			E('div', { 'style': 'display: flex; gap: 10px; justify-content: flex-end; margin-top: 20px;' }, [
				E('button', {
					'class': 'b gh',
					'click': function() { ui.hideModal(); }
				}, _('Cancel')),
				E('button', {
					'class': 'b',
					'style': 'background: #5e72e4; border-color: #5e72e4; color: #fff; font-weight: 600;',
					'click': L.bind(function() {
						var newName = input.value.trim().replace(/\s+/g, '-');
						if (!newName) return;
						ui.hideModal();
						ui.showModal(_('Saving...'), [
							E('div', { 'class': 'spinning' }, _('Updating device name in OpenWrt...'))
						]);
						callSetName(mac, newName, ip).then(L.bind(function() {
							ui.hideModal();
							ui.addNotification(null, E('p', {}, _('Device %s renamed to "%s" successfully!').format(mac, newName)), 3000, 'info');
							callGetClients(this.currentPeriod || 'current').then(L.bind(this.updateTable, this));
						}, this)).catch(function(err) {
							ui.hideModal();
							ui.addNotification(null, E('p', {}, _('Failed to set name: ') + (err.message || err)), 5000, 'danger');
						});
					}, this)
				}, _('Save Name'))
			])
		];
		ui.showModal(_('Set Device Name / Alias'), modalContent);
		setTimeout(function() { input.focus(); }, 100);
	},

	handleToggle: function(mac, hostTitle, ip, isCurrentlyBlocked) {
		if (!isCurrentlyBlocked) {
			var modalContent = [
				E('p', { 'style': 'font-size: 1rem; line-height: 1.5; margin-bottom: 12px; color: #e8eaed;' }, [
					_('Are you sure you want to block '),
					E('strong', { 'style': 'color: #ff9b9b;' }, hostTitle || mac),
					_(' ('), E('code', { 'class': 'mono' }, mac), _(')?')
				]),
				E('div', { 'style': 'padding: 14px 16px; border-radius: 10px; background: #3d1d1d; border: 1px solid #8a4440; margin-bottom: 16px; font-size: 13px; line-height: 1.45;' }, [
					E('div', { 'style': 'font-weight: 700; color: #ff9b9b; margin-bottom: 6px;' }, _('⛔ Actions that will be enforced immediately:')),
					E('ul', { 'style': 'margin: 0; padding-left: 18px; color: #f2c0c0;' }, [
						E('li', {}, _('Kicked off Wi-Fi immediately and banned at the radio hardware layer (hostapd)')),
						E('li', {}, _('Rejected from associating even if the user turns Wi-Fi off and on')),
						E('li', {}, _('Dropped at firewall from accessing internet, LAN devices, and router DNS')),
						E('li', {}, _('All active connections terminated and DHCP lease evicted'))
					])
				]),
				E('div', { 'style': 'display: flex; gap: 10px; justify-content: flex-end;' }, [
					E('button', {
						'class': 'b gh',
						'click': function() { ui.hideModal(); }
					}, _('Cancel')),
					E('button', {
						'class': 'b bk',
						'style': 'font-weight: 600;',
						'click': L.bind(function() {
							ui.hideModal();
							this.executeToggle(mac, hostTitle, ip, 'block');
						}, this)
					}, _('Confirm Block Device'))
				])
			];
			ui.showModal(_('Block Device Access'), modalContent);
		} else {
			this.executeToggle(mac, hostTitle, ip, 'unblock');
		}
	},

	executeToggle: function(mac, hostTitle, ip, targetAction) {
		ui.showModal(_('Updating Network Access...'), [
			E('div', { 'class': 'spinning' }, _('Enforcing hardware and firewall rules on router...'))
		]);
		return callToggleBlock(mac, hostTitle, ip, targetAction).then(L.bind(function(res) {
			ui.hideModal();
			ui.addNotification(null, E('p', {},
				res.blocked ? _('Client %s has been permanently blocked from Wi-Fi and Internet.').format(hostTitle || mac)
				            : _('Client %s has been unblocked successfully. Access restored.').format(hostTitle || mac)
			), 4000, res.blocked ? 'warning' : 'info');
		}, this)).catch(L.bind(function(err) {
			ui.hideModal();
			ui.addNotification(null, E('p', {}, _('Block operation error: ') + (err.message || err)), 5000, 'danger');
		}, this)).finally(L.bind(function() {
			callGetClients(this.currentPeriod || 'current').then(L.bind(this.updateTable, this));
		}, this));
	},

	handleToggleAutoQuarantine: function() {
		var isEnabled = (lastClientsData && (lastClientsData.auto_quarantine === true || lastClientsData.auto_quarantine === 'true' || lastClientsData.auto_quarantine === 1));
		var targetState = !isEnabled;
		var title = targetState ? _('Enable Auto-Quarantine for New Devices?') : _('Disable Auto-Quarantine?');
		var msg = targetState
			? _('When enabled, ANY newly connected device or randomized MAC will be placed in Quarantine with 0 Kbps internet access until you explicitly click "Approve Device". All currently connected household devices remain approved and uninterrupted.')
			: _('When disabled, any device that connects with the correct Wi-Fi password will receive standard internet access immediately.');
		var modalContent = [
			E('p', { 'style': 'font-size: 1rem; line-height: 1.5; margin-bottom: 16px; color: #e8eaed;' }, msg),
			E('div', { 'style': 'display: flex; gap: 10px; justify-content: flex-end;' }, [
				E('button', {
					'class': 'b gh',
					'click': function() { ui.hideModal(); }
				}, _('Cancel')),
				E('button', {
					'class': 'b',
					'style': targetState ? 'background: #1f7a4d; border-color: #1f7a4d; color: #fff; font-weight: 600;' : 'background: #7a5a1f; border-color: #7a5a1f; color: #ffb866; font-weight: 600;',
					'click': L.bind(function() {
						ui.hideModal();
						ui.showModal(_('Updating Setting...'), [
							E('div', { 'class': 'spinning' }, _('Saving Auto-Quarantine preference...'))
						]);
						callSetSetting('auto_quarantine', targetState ? 'true' : 'false').then(L.bind(function() {
							ui.hideModal();
							ui.addNotification(null, E('p', {}, targetState ? _('Auto-Quarantine for New Devices is now ENABLED!') : _('Auto-Quarantine is now DISABLED.')), 4000, 'info');
							callGetClients(this.currentPeriod || 'current').then(L.bind(this.updateTable, this));
						}, this)).catch(L.bind(function(err) {
							ui.hideModal();
							ui.addNotification(null, E('p', {}, _('Failed to update setting: ') + (err.message || err)), 5000, 'danger');
						}, this));
					}, this)
				}, targetState ? _('Confirm Enable') : _('Confirm Disable'))
			])
		];
		ui.showModal(title, modalContent);
	},

	handleApproveDevice: function(mac, hostTitle, ip) {
		ui.showModal(_('Approving Device...'), [
			E('div', { 'class': 'spinning' }, _('Granting full internet and network access for ') + (hostTitle || mac) + '...')
		]);
		return callApproveClient(mac, hostTitle || 'Approved Device', ip || '').then(L.bind(function() {
			ui.hideModal();
			ui.addNotification(null, E('p', {}, _('Device %s has been approved and granted network access!').format(hostTitle || mac)), 4000, 'info');
		}, this)).catch(L.bind(function(err) {
			ui.hideModal();
			ui.addNotification(null, E('p', {}, _('Approve error: ') + (err.message || err)), 5000, 'danger');
		}, this)).finally(L.bind(function() {
			callGetClients(this.currentPeriod || 'current').then(L.bind(this.updateTable, this));
		}, this));
	},

	renderRows: function(clients, dt, isReSortOnly) {
		var rows = [];
		var totalRxSpeed = 0;
		var totalTxSpeed = 0;
		var totalBytes = 0;
		var onlineClientsCount = 0;
		var totalKnownCount = clients.length;
		var blockedClientsCount = 0;
		var quarantinedCount = 0;
		var maxTotalBytes = 1;

		clients.forEach(function(c) {
			var isBlocked = (c.blocked === true);
			var isQuarantined = (c.quarantined === true);
			var isOnline = (!isBlocked && c.online === true);
			if (isBlocked) {
				blockedClientsCount++;
				if (c.quarantined === true) quarantinedCount++;
			} else if (isOnline) {
				onlineClientsCount++;
			}

			var curRawRx = (c.raw_rx != null) ? parseFloat(c.raw_rx) : (parseFloat(c.rx_bytes) || 0);
			var curRawTx = (c.raw_tx != null) ? parseFloat(c.raw_tx) : (parseFloat(c.tx_bytes) || 0);
			var prev = lastSample[c.mac] || { rx: curRawRx, tx: curRawTx };
			var curRx = parseFloat(c.rx_bytes) || 0;
			var curTx = parseFloat(c.tx_bytes) || 0;

			if (c.mac) {
				if (!clientMaxTotals[c.mac]) {
					clientMaxTotals[c.mac] = { rx: curRx, tx: curTx };
				} else {
					if (curRx < 10000 && clientMaxTotals[c.mac].rx > 500000) {
						clientMaxTotals[c.mac].rx = curRx;
					} else if (curRx > clientMaxTotals[c.mac].rx) {
						clientMaxTotals[c.mac].rx = curRx;
					} else {
						curRx = clientMaxTotals[c.mac].rx;
					}
					if (curTx < 10000 && clientMaxTotals[c.mac].tx > 500000) {
						clientMaxTotals[c.mac].tx = curTx;
					} else if (curTx > clientMaxTotals[c.mac].tx) {
						clientMaxTotals[c.mac].tx = curTx;
					} else {
						curTx = clientMaxTotals[c.mac].tx;
					}
				}
				c.rx_bytes = curRx;
				c.tx_bytes = curTx;
			}

			var deltaRx = Math.max(0, curRawRx - prev.rx);
			var deltaTx = Math.max(0, curRawTx - prev.tx);
			var rxSpeed = (dt > 0) ? (deltaRx / dt) : (c._rxSpeed != null ? c._rxSpeed : 0);
			var txSpeed = (dt > 0) ? (deltaTx / dt) : (c._txSpeed != null ? c._txSpeed : 0);
			if (isBlocked) {
				rxSpeed = 0;
				txSpeed = 0;
			} else if (!isOnline && deltaRx === 0 && deltaTx === 0) {
				rxSpeed = 0;
				txSpeed = 0;
			}
			if (!isReSortOnly && dt > 0) {
				lastSample[c.mac] = { rx: curRawRx, tx: curRawTx };
			}
			c._rxSpeed = rxSpeed;
			c._txSpeed = txSpeed;
			if (isOnline) {
				totalRxSpeed += rxSpeed;
				totalTxSpeed += txSpeed;
			}
			var devTotal = curRx + curTx;
			totalBytes += devTotal;
			if (devTotal > maxTotalBytes) maxTotalBytes = devTotal;
		});

		clients.sort(function(a, b) {
			if (a.blocked !== b.blocked) {
				return a.blocked ? 1 : -1;
			}
			if (a.online !== b.online) {
				return a.online ? -1 : 1;
			}
			if (!currentSortKey) {
				return (a._origIdx != null && b._origIdx != null) ? (a._origIdx - b._origIdx) : 0;
			}
			var valA, valB;
			if (currentSortKey === 'rx_bytes') {
				valA = (parseFloat(a.rx_bytes) || 0) + (parseFloat(a.tx_bytes) || 0);
				valB = (parseFloat(b.rx_bytes) || 0) + (parseFloat(b.tx_bytes) || 0);
			} else if (currentSortKey === 'rx_speed') {
				valA = (a._rxSpeed || 0) + (a._txSpeed || 0);
				valB = (b._rxSpeed || 0) + (b._txSpeed || 0);
				if (valA === valB) {
					return ((parseFloat(b.rx_bytes) || 0) + (parseFloat(b.tx_bytes) || 0)) - ((parseFloat(a.rx_bytes) || 0) + (parseFloat(a.tx_bytes) || 0));
				}
			} else if (currentSortKey === 'hostname') {
				valA = (a.hostname || '').toLowerCase();
				valB = (b.hostname || '').toLowerCase();
				if (valA < valB) return currentSortDesc ? -1 : 1;
				if (valA > valB) return currentSortDesc ? 1 : -1;
				return (a._origIdx != null && b._origIdx != null) ? (a._origIdx - b._origIdx) : 0;
			} else if (currentSortKey === 'ip') {
				var ipToNum = function(ip) {
					if (!ip) return 0;
					var parts = ip.split('.').map(Number);
					if (parts.length !== 4) return 0;
					return (parts[0] * 16777216) + (parts[1] * 65536) + (parts[2] * 256) + parts[3];
				};
				valA = ipToNum(a.ip);
				valB = ipToNum(b.ip);
			} else {
				return (a._origIdx != null && b._origIdx != null) ? (a._origIdx - b._origIdx) : 0;
			}
			return currentSortDesc ? (valB - valA) : (valA - valB);
		});

		clients.forEach(function(c) {
			var isBlocked = (c.blocked === true);
			var isQuarantined = (c.quarantined === true);
			var isOnline = (!isBlocked && c.online === true);

			if (searchTerm && ((c.hostname || '') + ' ' + (c.ip || '') + ' ' + (c.mac || '')).toLowerCase().indexOf(searchTerm) < 0) return;
			if (filterMode === 'active') {
				if (isBlocked || !isOnline) return;
			} else if (filterMode === 'blocked') {
				if (!isBlocked) return;
			}

			var hostTitle = c.hostname || _('Unknown client');
			var isUnknown = (!c.hostname || c.hostname === 'Unknown Client' || c.hostname === 'Unknown client' || c.hostname.indexOf('Static Device') === 0 || c.hostname.indexOf('Client (') === 0 || c.hostname.indexOf('Blocked Client') === 0);

			var avatarNode;
			if (isUnknown) {
				avatarNode = E('span', { 'class': 'av unk', 'aria-hidden': 'true' }, '?');
			} else {
				var initial = hostTitle.replace(/^[^a-zA-Z0-9]+/, '').charAt(0).toUpperCase() || '?';
				avatarNode = E('span', {
					'class': 'av',
					'style': 'background:' + getAvatarColor(c.mac || hostTitle),
					'aria-hidden': 'true'
				}, initial);
			}

			var statusText = _('offline');
			var dotBg = '#7f8c8d';
			var statusColor = '#a3acb8';
			if (isQuarantined) {
				statusText = _('quarantined');
				dotBg = '#f39c12';
				statusColor = '#ffb866';
			} else if (isBlocked) {
				statusText = _('banned');
				dotBg = '#e74c3c';
				statusColor = '#ff9b9b';
			} else if (isOnline) {
				statusText = c.conns ? (c.conns + ' ' + _('connections')) : _('idle');
				dotBg = '#3ecf8e';
				statusColor = '#7ee2b0';
			}

			var devTotalBytes = (parseFloat(c.rx_bytes) || 0) + (parseFloat(c.tx_bytes) || 0);
			var pctOfMax = maxTotalBytes > 0 ? Math.min(100, Math.round(devTotalBytes / maxTotalBytes * 100)) : 0;

			var tagClass = 'tag';
			var tagStyle = '';
			var tagText = _('Offline');
			if (isQuarantined) {
				tagStyle = 'background:#7a5a1f;color:#ffb866;';
				tagText = _('Quarantined');
			} else if (isBlocked) {
				tagStyle = 'background:#5a1f1f;color:#ff9b9b;';
				tagText = _('Blocked');
			} else if (isOnline) {
				tagClass = 'tag ok3';
				tagText = _('Online');
			}

			var actionBtns = [];
			if (!isBlocked) {
				actionBtns.push(E('button', {
					'class': 'b rs',
					'title': _('Reset bandwidth consumption for %s to 0 Kbps').format(hostTitle),
					'click': ui.createHandlerFn(this, 'handleResetDeviceTraffic', c.mac, hostTitle)
				}, [
					svgNode('reset'),
					document.createTextNode(_('Reset'))
				]));
			}

			if (isQuarantined) {
				actionBtns.push(E('button', {
					'class': 'b ok',
					'title': _('Approve and allow full internet access for %s').format(hostTitle),
					'click': ui.createHandlerFn(this, 'handleApproveDevice', c.mac, hostTitle, c.ip)
				}, [
					svgNode('check', null, '#7ee2b0'),
					document.createTextNode(_('Approve'))
				]));
			} else if (isBlocked) {
				actionBtns.push(E('button', {
					'class': 'b ok',
					'title': _('Unblock Wi-Fi & Internet access for %s').format(hostTitle),
					'click': ui.createHandlerFn(this, 'handleToggle', c.mac, hostTitle, c.ip, true)
				}, [
					svgNode('check', null, '#7ee2b0'),
					document.createTextNode(_('Unblock'))
				]));
			} else {
				actionBtns.push(E('button', {
					'class': 'b bk',
					'title': _('Block Wi-Fi & Internet access for %s').format(hostTitle),
					'click': ui.createHandlerFn(this, 'handleToggle', c.mac, hostTitle, c.ip, false)
				}, [
					svgNode('block'),
					document.createTextNode(_('Block client'))
				]));
			}

			var rowNode = E('div', { 'class': 'dv', 'id': 'client-row-' + c.mac.replace(/:/g, '') }, [
				// Column 1: Device
				E('div', { 'class': 'dn' }, [
					avatarNode,
					E('div', { 'class': 'dnx' }, [
						E('div', { 'class': 'nrow' }, [
							E('b', {
								'class': 'nm' + (isUnknown ? ' it' : ''),
								'title': isUnknown ? _('Click to assign a name') : '',
								'click': isUnknown ? ui.createHandlerFn(this, 'handleRename', c.mac, hostTitle, c.ip) : null
							}, hostTitle),
							E('button', {
								'class': 'ed',
								'aria-label': _('Rename %s').format(hostTitle),
								'title': _('Click to rename device'),
								'click': ui.createHandlerFn(this, 'handleRename', c.mac, hostTitle, c.ip)
							}, [ svgNode('edit') ])
						]),
						E('div', { 'class': 'dst', 'style': 'color:' + statusColor }, [
							E('i', { 'class': 'dot', 'style': 'background:' + dotBg }),
							E('span', {}, statusText)
						])
					])
				]),

				// Column 2: Network
				E('div', { 'class': 'dnet' }, [
					E('span', { 'class': 'mono' }, c.ip || '-'),
					E('span', { 'class': 'mono mac' }, c.mac || '-')
				]),

				// Column 3: Live speed
				E('div', { 'class': 'dlive' }, [
					E('span', { 'class': 'sd' + (isOnline && c._rxSpeed > 0 ? ' on' : '') }, [
						svgNode('down', null, isOnline && c._rxSpeed > 0 ? '#3ecf8e' : '#a3acb8'),
						document.createTextNode(isBlocked ? '-' : formatBitRate(c._rxSpeed))
					]),
					E('span', { 'class': 'su' + (isOnline && c._txSpeed > 0 ? ' on' : '') }, [
						svgNode('up', null, isOnline && c._txSpeed > 0 ? '#5e9bff' : '#a3acb8'),
						document.createTextNode(isBlocked ? '-' : formatBitRate(c._txSpeed))
					])
				]),

				// Column 4: Total used
				E('div', { 'class': 'dtot' }, [
					E('div', { 'class': 'tt' }, [
						E('span', {}, [
							svgNode('down', null, '#3ecf8e'),
							document.createTextNode(formatVolume(c.rx_bytes))
						]),
						E('span', {}, [
							svgNode('up', null, '#5e9bff'),
							document.createTextNode(formatVolume(c.tx_bytes))
						])
					]),
					E('div', { 'class': 'bar' }, [
						E('i', { 'style': 'width:' + Math.max(2, pctOfMax) + '%' })
					])
				]),

				// Column 5: Status
				E('div', { 'class': 'dsx' }, [
					E('span', { 'class': tagClass, 'style': tagStyle }, tagText)
				]),

				// Column 6: Actions
				E('div', { 'class': 'dac' }, actionBtns)
			]);

			rows.push(rowNode);
		}, this);

		if (rows.length === 0) {
			var emptyMsg = _('No client devices found.');
			if (filterMode === 'active') {
				emptyMsg = _('No active client devices currently connected.');
			} else if (filterMode === 'blocked') {
				emptyMsg = _('No devices are currently blocked.');
			}
			rows.push(E('div', { 'class': 'dv', 'style': 'display:block;text-align:center;padding:36px 18px;color:#a3acb8;grid-column:1/-1;' }, [
				emptyMsg
			]));
		}

		return {
			rows: rows,
			totalRxSpeed: totalRxSpeed,
			totalTxSpeed: totalTxSpeed,
			totalBytes: totalBytes,
			onlineClientsCount: onlineClientsCount,
			totalKnownCount: totalKnownCount,
			blockedClientsCount: blockedClientsCount,
			quarantinedCount: quarantinedCount
		};
	},

	updateTable: function(data) {
		lastClientsData = data;
		var clients = extractClients(data);
		var now = Date.now();
		var dt = (now - lastTime) / 1000;
		if (dt <= 0) dt = 2;
		lastTime = now;
		var statResult = this.renderRows(clients, dt, false);

		var cmTop = document.getElementById('cm-top-list');
		if (cmTop) dom.content(cmTop, cmTopRows(clients, statResult.totalBytes));
		cmUpdateChart(statResult.totalRxSpeed, statResult.totalTxSpeed);

		var statClients = document.getElementById('stat-total-clients');
		var statDown = document.getElementById('stat-down-speed');
		var statUp = document.getElementById('stat-up-speed');
		var statTotal = document.getElementById('stat-total-bytes');

		if (statClients) statClients.textContent = statResult.onlineClientsCount;
		var knownCount = document.getElementById('cm-known-count');
		if (knownCount) knownCount.textContent = _('of %d known devices').format(statResult.totalKnownCount);
		var onlineProgress = document.getElementById('cm-online-progress');
		if (onlineProgress) onlineProgress.style.width = Math.round(statResult.onlineClientsCount / Math.max(1, statResult.totalKnownCount) * 100) + '%';
		if (statDown) statDown.textContent = formatBitRate(statResult.totalRxSpeed);
		if (statUp) statUp.textContent = formatBitRate(statResult.totalTxSpeed);
		if (statTotal) statTotal.textContent = formatVolume(statResult.totalBytes);

		if (data && data.day0_date) {
			this.day0Date = data.day0_date;
			var dInput = document.getElementById('day0-date-input');
			if (dInput && dInput.value !== data.day0_date && document.activeElement !== dInput) {
				dInput.value = data.day0_date;
			}
		}

		var statTotalTitle = document.getElementById('stat-total-bytes-title');
		if (statTotalTitle) statTotalTitle.textContent = this.getPeriodTitle(data);

		var statTotalSub = document.getElementById('stat-total-bytes-subtitle');
		if (statTotalSub) statTotalSub.textContent = this.getPeriodSubtitle(data);

		var thTotal = document.getElementById('th-label-total');
		if (thTotal) thTotal.textContent = _('Total used') + this.getPeriodBadge(data);

		var autoQuarantine = (data && (data.auto_quarantine === true || data.auto_quarantine === 'true' || data.auto_quarantine === 1));
		var toggleBtn = document.getElementById('auto-quarantine-toggle-btn');
		var statusTag = document.getElementById('quarantine-status-tag');
		var statusText = document.getElementById('auto-quarantine-status-text');
		if (toggleBtn && statusTag) {
			if (autoQuarantine) {
				toggleBtn.setAttribute('aria-checked', 'true');
				statusTag.className = 'chip ok3';
				statusTag.textContent = _('On');
				if (statusText) {
					statusText.textContent = _('On');
					statusText.style.color = '#7ee2b0';
					statusText.style.fontWeight = '600';
				}
			} else {
				toggleBtn.setAttribute('aria-checked', 'false');
				statusTag.className = 'chip gr';
				statusTag.textContent = _('Off (default)');
				if (statusText) {
					statusText.textContent = _('Off');
					statusText.style.color = '#a3acb8';
					statusText.style.fontWeight = 'normal';
				}
			}
		}

		var pillActive = document.getElementById('filter-pill-count-active');
		var pillAll = document.getElementById('filter-pill-count-all');
		var pillBlocked = document.getElementById('filter-pill-count-blocked');
		if (pillActive) pillActive.textContent = statResult.onlineClientsCount;
		if (pillAll) pillAll.textContent = statResult.totalKnownCount;
		if (pillBlocked) {
			var bText = String(statResult.blockedClientsCount);
			if (statResult.quarantinedCount > 0) {
				bText = statResult.blockedClientsCount + ' · ' + statResult.quarantinedCount + ' 🛡️';
			}
			pillBlocked.textContent = bText;
		}

		var dlist = document.getElementById('client-monitor-list');
		if (dlist) {
			dom.content(dlist, statResult.rows);
		}
	},

	render: function(data) {
		lastClientsData = data;
		var clients = extractClients(data);
		lastTime = Date.now();
		var statResult = this.renderRows(clients, 0, false);
		var self = this;

		var cmStyle = `
#cm {
	margin: 0;
	background: transparent;
	color: var(--fluent-text, #ffffff);
	font-family: var(--fluent-font-family, "Segoe UI", system-ui, -apple-system, sans-serif);
	font-size: 14px;
	padding: 0;
	container-type: inline-size;
	box-sizing: border-box;
	width: 100%;
}
#cm * { box-sizing: border-box; }
#cm .top { display: flex; align-items: center; gap: 12px 16px; flex-wrap: wrap; margin-bottom: 6px; }
#cm .top h1 { margin: 0; font-size: 24px; font-weight: 700; color: var(--fluent-text, #ffffff); flex: 1 1 280px; }
#cm .menu { display: none; width: 44px; height: 44px; align-items: center; justify-content: center; border: 1px solid var(--fluent-card-border, #3d3d3d); border-radius: 10px; background: var(--fluent-card-bg, #292929); }
#cm .sub { color: var(--fluent-text-secondary, #adadad); font-size: 13px; margin: 0 0 16px; line-height: 1.5; }
#cm .c { background: var(--fluent-card-bg, #292929); border: 1px solid var(--fluent-card-border, #3d3d3d); border-radius: 12px; padding: 18px; min-width: 0; overflow: hidden; margin-bottom: 16px; }
#cm .ic { width: 20px; height: 20px; flex: none; vertical-align: middle; }
#cm .ic.icb { width: 36px; height: 36px; padding: 8px; background: var(--fluent-bg-hover, #383838); border-radius: 50%; }
#cm .ic2 { width: 14px; height: 14px; flex: none; vertical-align: middle; }
#cm .k { font-size: 12px; color: var(--fluent-text-secondary, #adadad); text-transform: uppercase; letter-spacing: .04em; }
#cm .m { font-size: 12px; color: var(--fluent-text-secondary, #adadad); }
#cm .mono { font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 12.5px; }
#cm h2 { margin: 0 0 14px; font-size: 14px; font-weight: 600; letter-spacing: .03em; text-transform: uppercase; display: flex; align-items: center; gap: 10px; color: var(--fluent-text, #ffffff); }
#cm h2 span { flex: 1; min-width: 0; }
#cm button, #cm select, #cm input { font: inherit; font-size: 13px; color: var(--fluent-text, #ffffff); }
#cm button { cursor: pointer; }
#cm .b { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 44px; padding: 0 14px; border-radius: 10px; border: 1px solid var(--fluent-btn-secondary-border, #525252); background: var(--fluent-btn-secondary-bg, #292929); white-space: nowrap; font-weight: 500; transition: background .15s, border-color .15s; }
#cm .b:hover { background: var(--fluent-btn-secondary-bg-hover, #3d3d3d); }
#cm .b.rs { border-color: #7a5a1f; background: #3a2f1a; color: #ffb866; }
#cm .b.rs:hover { background: #4a3c20; }
#cm .b.bk { border-color: #8a4440; background: #3d1d1d; color: #ff9b9b; }
#cm .b.bk:hover { background: #4d2626; }
#cm .b.ok { border-color: #1f7a4d; background: #1a3a2a; color: #7ee2b0; }
#cm .b.ok:hover { background: #224c36; }
#cm .b.gh { background: var(--fluent-btn-secondary-bg, #292929); border: 1px solid var(--fluent-btn-secondary-border, #525252); }
#cm .b.gh:hover { background: var(--fluent-btn-secondary-bg-hover, #3d3d3d); }
#cm .b.top-b { border-color: #7a5a1f; background: #3a2f1a; color: #ffb866; font-weight: 600; }
#cm .b.top-b:hover { background: #4a3c20; }
#cm .qc { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; border-left: 4px solid var(--fluent-primary, #4da6ff); background: var(--fluent-card-bg, #292929); }
#cm .qt { flex: 1 1 320px; min-width: 0; }
#cm .qt b { font-size: 16px; color: var(--fluent-text, #ffffff); }
#cm .chip { font-style: normal; font-size: 12px; font-weight: 600; padding: 3px 10px; border-radius: 20px; white-space: nowrap; margin-left: 8px; vertical-align: middle; }
#cm .chip.gr { background: var(--fluent-bg-hover, #383838); color: var(--fluent-text-secondary, #adadad); }
#cm .chip.ok3 { background: #1f7a4d; color: #fff; }
#cm .qs { display: flex; align-items: center; gap: 10px; }
#cm .swb { width: 52px; height: 30px; border-radius: 15px; border: 0; background: #4a4a4a; position: relative; padding: 0; cursor: pointer; transition: background .15s; }
#cm .swb i { position: absolute; top: 3px; left: 3px; width: 24px; height: 24px; border-radius: 50%; background: #fff; transition: left .15s; }
#cm .swb[aria-checked=true] { background: #1f7a4d; }
#cm .swb[aria-checked=true] i { left: 25px; }
#cm .sg { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; margin-bottom: 16px; }
#cm .sg .c { margin: 0; }
#cm .v { font-size: 28px; font-weight: 700; margin: 6px 0 4px; overflow-wrap: anywhere; }
#cm .bar { height: 6px; border-radius: 3px; background: var(--fluent-progress-bg, #3d3d3d); margin: 8px 0 2px; overflow: hidden; }
#cm .bar i { display: block; height: 100%; background: var(--fluent-primary, #4da6ff); border-radius: 3px; transition: width .3s ease; }
#cm .g2 { display: grid; grid-template-columns: 5fr 7fr; gap: 16px; margin-bottom: 16px; align-items: stretch; }
#cm .g2 .c { margin: 0; display: flex; flex-direction: column; height: 100%; }
#cm #cm-top-list { flex: 1; display: flex; flex-direction: column; justify-content: space-between; }
#cm .kv { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 12px; font-size: 13px; }
#cm .kv .tn { overflow-wrap: anywhere; min-width: 0; color: var(--fluent-text, #ffffff); }
#cm .kv b { font-weight: 500; margin-left: auto; color: var(--fluent-text, #ffffff); }
#cm .tu { flex: 1; display: flex; flex-direction: column; justify-content: center; padding: 4px 0; border-bottom: 1px solid var(--fluent-card-border, #3d3d3d); }
#cm .tu .bar { margin: 5px 0 1px; }
#cm .tu:last-child { border: 0; }
#cm .ch-wrap { position: relative; width: 100%; flex: 1 1 202px; min-height: 202px; }
#cm .ch { width: 100%; height: 202px; display: block; background: var(--fluent-bg, #1f1f1f); border-radius: 10px; }
#cm .ax2 { display: flex; justify-content: space-between; font-size: 12px; color: var(--fluent-text-secondary, #adadad); margin-top: 6px; }
#cm .lgd { display: flex; gap: 18px; flex-wrap: wrap; margin-bottom: 10px; font-size: 13px; }
#cm .lgd span { display: inline-flex; align-items: center; gap: 6px; color: var(--fluent-text-secondary, #adadad); }
#cm .lgd b { font-weight: 600; }
#cm .ctl { padding: 16px; }
#cm .cr { display: flex; gap: 12px 16px; flex-wrap: wrap; align-items: center; justify-content: space-between; }
#cm .cr.b2 { margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--fluent-card-border, #3d3d3d); }
#cm .cg { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; min-width: 0; }
#cm .cg.r { margin-left: auto; flex: 1 1 520px; justify-content: flex-end; flex-wrap: nowrap; }
#cm .seg { display: inline-flex; gap: 4px; padding: 4px; background: var(--fluent-bg, #1f1f1f); border: 1px solid var(--fluent-card-border, #3d3d3d); border-radius: 12px; max-width: 100%; }
#cm .sb2 { min-height: 40px; padding: 0 14px; border-radius: 9px; border: 1px solid transparent; background: transparent; color: var(--fluent-text-secondary, #adadad); white-space: nowrap; flex: none; cursor: pointer; transition: all .15s ease; }
#cm .sb2:hover { color: #fff; background: var(--fluent-bg-hover, #383838); }
#cm .sb2 em { font-style: normal; font-size: 12px; color: var(--fluent-text-secondary, #adadad); margin-left: 4px; }
#cm .sb2.on { background: var(--fluent-primary, #4da6ff); color: #fff; font-weight: 600; }
#cm .sb2.on em { color: #e8f3ff; }
#cm .sb2.or.on { background: #fb8c3a; color: #1b1b1b; font-weight: 600; }
#cm .sb2.or.on em { color: #3a200a; }
#cm .sb2.rd { color: #ff9b9b; }
#cm .sb2.rd.on { background: #8a4440; color: #fff; font-weight: 600; }
#cm .sb2.rd.on em { color: #ffe0e0; }
#cm .srch { display: flex; align-items: center; gap: 10px; background: var(--fluent-bg, #1f1f1f); border: 1px solid var(--fluent-card-border, #3d3d3d); border-radius: 10px; padding: 0 12px; min-height: 44px; flex: 1 1 220px; min-width: 0; }
#cm .srch input { flex: 1; min-width: 0; background: transparent; border: 0; outline: 0; min-height: 42px; color: var(--fluent-text, #ffffff); }
#cm .srch input::placeholder { color: var(--fluent-text-secondary, #adadad); }
#cm select { min-height: 44px; background: var(--fluent-bg, #1f1f1f); border: 1px solid var(--fluent-card-border, #3d3d3d); border-radius: 10px; padding: 0 12px; flex: 0 0 250px; max-width: 100%; color: var(--fluent-text, #ffffff); cursor: pointer; }
#cm .dt { display: flex; align-items: center; gap: 8px; background: var(--fluent-bg, #1f1f1f); border: 1px solid var(--fluent-card-border, #3d3d3d); border-radius: 10px; padding: 0 10px; min-height: 44px; }
#cm .dt input { background: transparent; border: 0; outline: 0; color-scheme: dark; min-height: 42px; color: var(--fluent-text, #ffffff); cursor: pointer; }
#cm .dlist { padding: 0; overflow: hidden; }
#cm .dh, #cm .dv { display: grid; grid-template-columns: minmax(220px, 1.5fr) minmax(170px, 1fr) minmax(130px, .8fr) minmax(200px, 1.1fr) 84px minmax(180px, auto); gap: 12px 16px; align-items: center; padding: 14px 18px; }
#cm .dh { font-size: 12px; color: var(--fluent-text-secondary, #adadad); text-transform: uppercase; letter-spacing: .04em; background: var(--fluent-table-header-bg, #292929); border-bottom: 1px solid var(--fluent-card-border, #3d3d3d); padding-top: 12px; padding-bottom: 12px; font-weight: 600; }
#cm .dh span { user-select: none; }
#cm .dv { border-top: 1px solid var(--fluent-card-border, #3d3d3d); transition: background .15s ease; }
#cm .dv:hover { background: var(--fluent-table-row-hover, #383838); }
#cm .dlg .dv:first-child { border-top: 0; }
#cm .dn { display: flex; align-items: center; gap: 12px; min-width: 0; }
#cm .av { flex: none; width: 40px; height: 40px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-weight: 700; color: #fff; font-size: 16px; }
#cm .av.unk { background: var(--fluent-bg-hover, #383838) !important; border: 1px dashed #6a6a6a; color: var(--fluent-text-secondary, #adadad); }
#cm .dnx { min-width: 0; }
#cm .nrow { display: flex; align-items: center; gap: 6px; }
#cm .nm { font-size: 14px; font-weight: 600; overflow-wrap: anywhere; color: var(--fluent-text, #ffffff); }
#cm .nm.it { font-style: italic; font-weight: 500; color: var(--fluent-text-secondary, #adadad); }
#cm .ed { flex: none; width: 32px; height: 32px; display: inline-flex; align-items: center; justify-content: center; border-radius: 8px; border: 0; background: transparent; cursor: pointer; opacity: 0.6; transition: opacity .15s; }
#cm .ed:hover { opacity: 1; background: rgba(255,255,255,0.08); }
#cm .dst { display: flex; align-items: center; gap: 6px; font-size: 12px; color: #7ee2b0; margin-top: 2px; }
#cm .dot { width: 8px; height: 8px; border-radius: 50%; background: #3ecf8e; display: inline-block; flex: none; }
#cm .dnet, #cm .dlive { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
#cm .mac { color: var(--fluent-text-secondary, #adadad); overflow-wrap: anywhere; }
#cm .sd, #cm .su { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--fluent-text-secondary, #adadad); }
#cm .sd.on { color: #3ecf8e; font-weight: 600; }
#cm .su.on { color: #5e9bff; font-weight: 600; }
#cm .tt { display: flex; gap: 14px; flex-wrap: wrap; font-size: 13px; }
#cm .tt span { display: inline-flex; align-items: center; gap: 5px; color: var(--fluent-text-secondary, #adadad); }
#cm .dtot .bar i { background: #fb8c3a; }
#cm .tag { font-size: 12px; padding: 3px 10px; border-radius: 20px; background: var(--fluent-bg-hover, #383838); color: var(--fluent-text-secondary, #adadad); white-space: nowrap; font-weight: 600; display: inline-block; text-align: center; }
#cm .tag.ok3 { background: #1f7a4d; color: #fff; }
#cm .dac { display: flex; gap: 8px; justify-content: flex-end; }
#cm .dnet::before, #cm .dlive::before, #cm .dtot::before { display: none; }
#cm .ft { text-align: center; font-size: 12px; color: var(--fluent-primary, #4da6ff); margin-top: 24px; overflow-wrap: anywhere; }

/* Responsive grid adjustments */
@media(max-width: 900px) {
	#cm { padding: 0; }
}
@container (max-width: 1280px) {
	#cm .dlist { background: transparent; border: 0; overflow: visible; }
	#cm .dh { display: none; }
	#cm .dlg { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
	#cm .dv { background: var(--fluent-card-bg, #292929); border: 1px solid var(--fluent-card-border, #3d3d3d); border-radius: 12px; padding: 16px; grid-template-columns: 1fr 1fr; grid-template-areas: "n s" "net net" "live tot" "ac ac"; align-items: start; }
	#cm .dlg .dv:first-child { border-top: 1px solid var(--fluent-card-border, #3d3d3d); }
	#cm .dn { grid-area: n; }
	#cm .dsx { grid-area: s; justify-self: end; }
	#cm .dnet { grid-area: net; }
	#cm .dlive { grid-area: live; }
	#cm .dtot { grid-area: tot; }
	#cm .dac { grid-area: ac; justify-content: stretch; }
	#cm .dac .b { flex: 1; }
	#cm .dnet::before, #cm .dlive::before, #cm .dtot::before { display: block; font-size: 11px; color: #a3acb8; text-transform: uppercase; letter-spacing: .05em; margin-bottom: 4px; }
	#cm .dnet::before { content: "Network"; }
	#cm .dlive::before { content: "Live speed"; }
	#cm .dtot::before { content: "Total used"; }
}
@container (max-width: 900px) {
	#cm .sg { grid-template-columns: repeat(2, minmax(0, 1fr)); }
	#cm .g2 { grid-template-columns: 1fr; }
	#cm .cg.r { margin-left: 0; width: 100%; flex-wrap: wrap; }
	#cm .cr > .cg:first-child { width: 100%; }
}
@container (max-width: 680px) {
	#cm .dlg { grid-template-columns: 1fr; }
	#cm select { flex: 1 1 100%; }
	#cm .dv { grid-template-areas: "n s" "net net" "live live" "tot tot" "ac ac"; }
	#cm .seg { overflow-x: auto; width: 100%; }
	#cm .cg { width: 100%; }
	#cm .top .b { width: 100%; }
	#cm .qs { width: 100%; justify-content: space-between; }
	#cm .dt { flex: 1 1 100%; flex-wrap: wrap; padding: 6px 10px; }
	#cm .dt input { flex: 1; }
	#cm .b.gh { flex: 1; }
}
@container (max-width: 380px) {
	#cm .sg { grid-template-columns: minmax(0, 1fr); }
}
`;

		var isAutoQuar = (data && (data.auto_quarantine === true || data.auto_quarantine === 'true' || data.auto_quarantine === 1));

		var viewNode = E('div', { 'id': 'cm' }, [
			E('style', {}, cmStyle),

			// Top header
			E('div', { 'class': 'top' }, [
				E('span', { 'class': 'menu' }, [ svgNode('menu') ]),
				E('h1', {}, _('Client Access & Bandwidth Monitor')),
				E('button', {
					'class': 'b top-b',
					'title': _('Reset cumulative bandwidth usage for all clients to 0 Kbps'),
					'click': ui.createHandlerFn(this, 'handleResetTraffic')
				}, [
					svgNode('reset'),
					document.createTextNode(_('Reset all devices bandwidth'))
				])
			]),
			E('p', { 'class': 'sub' },
				_("Monitor each device's live download and upload speed and data used, and block devices with hardware and firewall blocking.")
			),

			// Auto-quarantine card
			E('div', { 'class': 'c qc', 'id': 'auto-quarantine-box' }, [
				svgNode('shield'),
				E('div', { 'class': 'qt' }, [
					E('b', {}, _('Auto-quarantine for new devices')),
					E('span', {
						'class': 'chip ' + (isAutoQuar ? 'ok3' : 'gr'),
						'id': 'quarantine-status-tag'
					}, isAutoQuar ? _('On') : _('Off (default)')),
					E('div', { 'class': 'm', 'style': 'margin-top: 4px;' },
						_('When on, a new device (or one using a random MAC) gets no Internet until you tap Approve. Known household devices are not affected.')
					)
				]),
				E('div', { 'class': 'qs' }, [
					E('span', {
						'class': 'm',
						'id': 'auto-quarantine-status-text',
						'style': isAutoQuar ? 'color:#7ee2b0;font-weight:600;' : ''
					}, isAutoQuar ? _('On') : _('Off')),
					E('button', {
						'class': 'swb',
						'id': 'auto-quarantine-toggle-btn',
						'role': 'switch',
						'aria-checked': isAutoQuar ? 'true' : 'false',
						'aria-label': _('Auto-quarantine for new devices'),
						'click': ui.createHandlerFn(this, 'handleToggleAutoQuarantine')
					}, [
						E('i', {})
					])
				])
			]),

			// 4 Summary Metrics Cards
			E('div', { 'class': 'sg' }, [
				E('div', { 'class': 'c' }, [
					E('div', { 'class': 'k' }, _('Active online devices')),
					E('div', { 'class': 'v', 'id': 'stat-total-clients', 'style': 'color:#5e9bff;' }, String(statResult.onlineClientsCount)),
					E('div', { 'class': 'm', 'id': 'cm-known-count' }, _('of %d known devices').format(statResult.totalKnownCount)),
					E('div', { 'class': 'bar' }, [
						E('i', {
							'id': 'cm-online-progress',
							'style': 'width:' + Math.round(statResult.onlineClientsCount / Math.max(1, statResult.totalKnownCount) * 100) + '%;'
						})
					])
				]),
				E('div', { 'class': 'c' }, [
					E('div', { 'class': 'k' }, _('Live download')),
					E('div', { 'class': 'v', 'id': 'stat-down-speed', 'style': 'color:#3ecf8e;' }, formatBitRate(statResult.totalRxSpeed)),
					E('div', { 'class': 'm' }, _('Right now, all devices'))
				]),
				E('div', { 'class': 'c' }, [
					E('div', { 'class': 'k' }, _('Live upload')),
					E('div', { 'class': 'v', 'id': 'stat-up-speed', 'style': 'color:#5e9bff;' }, formatBitRate(statResult.totalTxSpeed)),
					E('div', { 'class': 'm' }, _('Right now, all devices'))
				]),
				E('div', { 'class': 'c' }, [
					E('div', { 'class': 'k', 'id': 'stat-total-bytes-title' }, this.getPeriodTitle(data)),
					E('div', { 'class': 'v', 'id': 'stat-total-bytes', 'style': 'color:#fb8c3a;' }, formatVolume(statResult.totalBytes)),
					E('div', { 'class': 'm', 'id': 'stat-total-bytes-subtitle' }, this.getPeriodSubtitle(data))
				])
			]),

			// 2 Columns Insights
			E('div', { 'class': 'g2' }, [
				// Left: Who is using the most data
				E('section', { 'class': 'c' }, [
					E('h2', {}, [
						svgNode('barchart'),
						E('span', {}, _('Who is using the most data'))
					]),
					E('div', { 'id': 'cm-top-list' }, cmTopRows(clients, statResult.totalBytes))
				]),

				// Right: Live speed
				E('section', { 'class': 'c' }, [
					E('h2', {}, [
						svgNode('speed'),
						E('span', {}, _('Live speed'))
					]),
					E('div', { 'class': 'lgd' }, [
						E('span', {}, [
							svgNode('down', null, '#3ecf8e'),
							document.createTextNode(_('Download ')),
							E('b', { 'id': 'cm-chart-down-value', 'style': 'color:#3ecf8e;' }, formatBitRate(statResult.totalRxSpeed))
						]),
						E('span', {}, [
							svgNode('up', null, '#5e9bff'),
							document.createTextNode(_('Upload ')),
							E('b', { 'id': 'cm-chart-up-value', 'style': 'color:#5e9bff;' }, formatBitRate(statResult.totalTxSpeed))
						])
					]),
					E('div', { 'class': 'ch-wrap', 'style': 'position:relative;width:100%;height:202px;' }, [
						E('canvas', {
							'id': 'cm-speed-canvas',
							'class': 'ch',
							'role': 'img',
							'aria-label': _('Live download and upload speed over the last 60 seconds')
						}),
						E('div', {
							'id': 'cm-chart-collecting',
							'style': 'position:absolute;inset:0;display:grid;place-items:center;color:#a3acb8;font-size:12px;'
						}, _('Collecting speed data...'))
					]),
					E('div', { 'class': 'ax2' }, [
						E('span', {}, _('60 s ago')),
						E('span', {}, _('Now'))
					])
				])
			]),

			// Controls & Filter Card
			E('div', { 'class': 'c ctl' }, [
				// Row 1: Filter tabs + Search + Sort
				E('div', { 'class': 'cr' }, [
					E('div', { 'class': 'cg' }, [
						E('div', { 'class': 'seg', 'role': 'tablist', 'aria-label': _('Device filter') }, [
							E('button', {
								'id': 'filter-btn-active',
								'class': 'sb2 on',
								'role': 'tab',
								'aria-selected': 'true',
								'click': ui.createHandlerFn(this, 'handleSetFilter', 'active')
							}, [
								document.createTextNode(_('Online devices ')),
								E('em', { 'id': 'filter-pill-count-active' }, String(statResult.onlineClientsCount))
							]),
							E('button', {
								'id': 'filter-btn-all',
								'class': 'sb2',
								'role': 'tab',
								'aria-selected': 'false',
								'click': ui.createHandlerFn(this, 'handleSetFilter', 'all')
							}, [
								document.createTextNode(_('All known devices ')),
								E('em', { 'id': 'filter-pill-count-all' }, String(statResult.totalKnownCount))
							]),
							E('button', {
								'id': 'filter-btn-blocked',
								'class': 'sb2 rd',
								'role': 'tab',
								'aria-selected': 'false',
								'click': ui.createHandlerFn(this, 'handleSetFilter', 'blocked')
							}, [
								document.createTextNode(_('Blocked & quarantined ')),
								E('em', { 'id': 'filter-pill-count-blocked' }, (function() {
									var t = String(statResult.blockedClientsCount);
									if (statResult.quarantinedCount > 0) t = statResult.blockedClientsCount + ' · ' + statResult.quarantinedCount + ' 🛡️';
									return t;
								})())
							])
						])
					]),
					E('div', { 'class': 'cg r' }, [
						E('label', { 'class': 'srch' }, [
							svgNode('search'),
							E('input', {
								'type': 'search',
								'id': 'cm-search',
								'placeholder': _('Search name, IP or MAC'),
								'aria-label': _('Search devices'),
								'value': searchTerm,
								'input': L.bind(function(ev) {
									searchTerm = (ev.target.value || '').toLowerCase().trim();
									this.handleRefreshList();
								}, this)
							})
						]),
						E('select', {
							'id': 'cm-sort',
							'aria-label': _('Sort devices'),
							'change': L.bind(function(ev) {
								this.handleSortSelect(ev.target.value);
							}, this)
						}, [
							E('option', { 'value': 'rx_speed' }, _('Sort: live speed (high to low)')),
							E('option', { 'value': 'rx_bytes' }, _('Sort: total used')),
							E('option', { 'value': 'hostname' }, _('Sort: name')),
							E('option', { 'value': 'ip' }, _('Sort: IP address'))
						])
					])
				]),

				// Row 2: Traffic window + Start day
				E('div', { 'class': 'cr b2' }, [
					E('div', { 'class': 'cg' }, [
						E('span', { 'class': 'k' }, _('Traffic window')),
						E('div', { 'class': 'seg', 'role': 'group', 'aria-label': _('Traffic window') }, (function(self) {
							var curP = self.currentPeriod || 'current';
							var periods = [
								{ id: 'current', label: _('Live session') },
								{ id: '7d', label: _('7 days') },
								{ id: '15d', label: _('15 days') },
								{ id: '1m', label: _('1 month') },
								{ id: '6m', label: _('6 months') }
							];
							return periods.map(function(item) {
								var isSel = (curP === item.id);
								return E('button', {
									'id': 'period-btn-' + item.id,
									'class': 'sb2 or' + (isSel ? ' on' : ''),
									'aria-pressed': isSel ? 'true' : 'false',
									'click': ui.createHandlerFn(self, 'handleSetPeriod', item.id)
								}, item.label);
							});
						})(this))
					]),
					E('div', { 'class': 'cg r' }, [
						E('label', { 'class': 'dt' }, [
							svgNode('calendar'),
							E('span', { 'class': 'k' }, _('Start day')),
							E('input', {
								'type': 'date',
								'id': 'day0-date-input',
								'value': (data && data.day0_date) || this.day0Date || '2026-11-01',
								'aria-label': _('Start day'),
								'change': ui.createHandlerFn(this, 'handleSetDay0Date')
							})
						]),
						E('button', {
							'class': 'b gh',
							'click': ui.createHandlerFn(this, 'handleSetDay0Today')
						}, _('Today')),
						E('button', {
							'class': 'b gh',
							'click': ui.createHandlerFn(this, 'handleSetDay0FirstOfMonth')
						}, _('1st of month'))
					])
				])
			]),

			// Device List Section
			E('section', { 'class': 'c dlist' }, [
				E('div', { 'class': 'dh' }, [
					E('span', {
						'style': 'cursor:pointer;',
						'title': _('Click to sort by Device Name'),
						'click': ui.createHandlerFn(this, 'handleSort', 'hostname')
					}, _('Device')),
					E('span', {
						'style': 'cursor:pointer;',
						'title': _('Click to sort by IP Address'),
						'click': ui.createHandlerFn(this, 'handleSort', 'ip')
					}, _('Network')),
					E('span', {
						'style': 'cursor:pointer;',
						'title': _('Click to sort by Live Speed'),
						'click': ui.createHandlerFn(this, 'handleSort', 'rx_speed')
					}, _('Live speed')),
					E('span', {
						'id': 'th-label-total',
						'style': 'cursor:pointer;',
						'title': _('Click to sort by Total Used'),
						'click': ui.createHandlerFn(this, 'handleSort', 'rx_bytes')
					}, _('Total used') + this.getPeriodBadge(data)),
					E('span', {}, _('Status')),
					E('span', { 'style': 'text-align:right;' }, _('Actions'))
				]),
				E('div', { 'class': 'dlg', 'id': 'client-monitor-list' }, statResult.rows)
			]),

			// Blocked Info Banner
			E('div', {
				'id': 'blocked-info-banner',
				'style': (filterMode === 'blocked' ? 'display:block;' : 'display:none;') + 'margin-top:16px;padding:16px 20px;border-radius:14px;background:#2d1b1b;border:1px solid #8a4440;color:#ff9b9b;line-height:1.5;'
			}, [
				E('div', { 'style': 'font-weight:700;margin-bottom:6px;display:flex;align-items:center;gap:8px;font-size:15px;color:#ff6b6b;' }, [
					E('span', {}, '🛡️'),
					document.createTextNode(_('Permanent Two-Tier Hardware & Firewall Protection'))
				]),
				E('div', { 'style': 'opacity:0.9;font-size:13px;color:#e8eaed;' }, [
					_('Blocked devices are banned at both the Wi-Fi Radio layer (hostapd hardware association deny list) and the Firewall layer (dropping all internet, LAN, and router DNS queries).')
				])
			])
		]);

		poll.add(L.bind(function() {
			return callGetClients(this.currentPeriod || 'current').then(L.bind(this.updateTable, this));
		}, this), 2);

		try {
			if (typeof poll.start === 'function') poll.start();
		} catch (e) {}

		return viewNode;
	},

	handleSave: function() {
		return callApplyRules().then(L.bind(function() {
			return callGetClients(this.currentPeriod || 'current').then(L.bind(function(data) {
				this.updateTable(data);
				ui.addNotification(null, E('p', {}, _('Client Monitor block, quarantine, and device rules saved.')), 4000, 'info');
			}, this));
		}, this)).catch(function(err) {
			ui.addNotification(null, E('p', {}, _('Failed to save Client Monitor rules: %s').format(err.message || err)), 5000, 'error');
		});
	},

	handleSaveApply: function() {
		return callApplyRules().then(L.bind(function() {
			return callGetClients(this.currentPeriod || 'current').then(L.bind(function(data) {
				this.updateTable(data);
				ui.addNotification(null, E('p', {}, _('Client Monitor firewall, hostapd bans, and quarantine rules applied.')), 4000, 'info');
			}, this));
		}, this)).catch(function(err) {
			ui.addNotification(null, E('p', {}, _('Failed to apply Client Monitor rules: %s').format(err.message || err)), 5000, 'error');
		});
	},

	handleReset: function() {
		return callGetClients(this.currentPeriod || 'current').then(L.bind(function(data) {
			this.updateTable(data);
			ui.addNotification(null, E('p', {}, _('Client Monitor view refreshed.')), 3000, 'info');
		}, this));
	}
});
