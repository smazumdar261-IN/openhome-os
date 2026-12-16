'use strict';
'require view';
'require rpc';
'require ui';
'require dom';

var callGetStatus = rpc.declare({
	object: 'luci.adguard_lan',
	method: 'getStatus',
	params: []
});

var callToggleDevice = rpc.declare({
	object: 'luci.adguard_lan',
	method: 'toggleDevice',
	params: [ 'mac', 'ip', 'name', 'enable' ]
});

var callEnableBulk = rpc.declare({
	object: 'luci.adguard_lan',
	method: 'enableBulk',
	params: [ 'devices' ]
});

var callDisableAll = rpc.declare({
	object: 'luci.adguard_lan',
	method: 'disableAll',
	params: []
});

var callSync = rpc.declare({
	object: 'luci.adguard_lan',
	method: 'sync',
	params: []
});

return view.extend({
	selectedMacs: {},
	filterMode: 'all',
	lastData: null,

	load: function() {
		return callGetStatus();
	},

	refreshView: function() {
		return callGetStatus().then(L.bind(function(data) {
			this.lastData = data;
			this.renderContent(data);
		}, this));
	},

	markOnlineDevices: function() {
		if (!this.lastData || !Array.isArray(this.lastData.devices)) return;
		this.selectedMacs = {};
		this.lastData.devices.forEach(L.bind(function(d) {
			if (d.online && d.ip) {
				this.selectedMacs[d.mac] = true;
			}
		}, this));
		this.renderContent(this.lastData);
	},

	clearMarks: function() {
		this.selectedMacs = {};
		if (this.lastData) this.renderContent(this.lastData);
	},

	handleToggle: function(dev, enableFlag) {
		if (!dev.ip) {
			ui.addNotification(null, E('p', {}, _('Cannot bind static lease: device %s has no IPv4 address yet.').format(dev.mac)), 4000, 'warning');
			return;
		}
		return callToggleDevice(dev.mac, dev.ip, dev.hostname || '', enableFlag ? '1' : '0').then(L.bind(function(res) {
			if (res && res.success) {
				ui.addNotification(null, E('p', {},
					enableFlag
						? _('Enabled AdGuard DNS & bound static DHCP lease (%s -> %s) for %s.').format(dev.mac, dev.ip, dev.hostname || dev.mac)
						: _('Disabled AdGuard DNS for %s (now uses ONT/direct DNS).').format(dev.hostname || dev.mac)
				), 4000, 'info');
			} else {
				ui.addNotification(null, E('p', {}, _('Failed: %s').format((res && res.error) || 'unknown error')), 5000, 'error');
			}
			return this.refreshView();
		}, this));
	},

	handleEnableMarked: function() {
		if (!this.lastData || !Array.isArray(this.lastData.devices)) return Promise.resolve();
		var list = [];
		this.lastData.devices.forEach(L.bind(function(d) {
			if (this.selectedMacs[d.mac] && d.ip) {
				list.push({ mac: d.mac, ip: d.ip, name: d.hostname || '' });
			}
		}, this));
		if (list.length === 0) {
			ui.addNotification(null, E('p', {}, _('No online devices marked. Click "Mark Online" or check devices first.')), 4000, 'warning');
			return Promise.resolve();
		}
		return callEnableBulk(list).then(L.bind(function(res) {
			this.selectedMacs = {};
			ui.addNotification(null, E('p', {}, _('Bound static leases and enabled AdGuard DNS for %d device(s).').format((res && res.enabled_count) || list.length)), 4000, 'info');
			return this.refreshView();
		}, this));
	},

	handleDisableAll: function() {
		return callDisableAll().then(L.bind(function() {
			this.selectedMacs = {};
			ui.addNotification(null, E('p', {}, _('Disabled AdGuard DNS for all LAN devices (router fallback/direct DNS active).')), 4000, 'info');
			return this.refreshView();
		}, this));
	},

	renderContent: function(data) {
		var container = document.getElementById('adguard-lan-root');
		if (!container) return;

		var devices = Array.isArray(data && data.devices) ? data.devices : [];
		var onlineCount = devices.filter(function(d) { return d.online; }).length;
		var enabledCount = devices.filter(function(d) { return d.adguard_enabled; }).length;

		var visible = devices.filter(L.bind(function(d) {
			if (this.filterMode === 'online') return d.online;
			if (this.filterMode === 'enabled') return d.adguard_enabled;
			return true;
		}, this));

		var statusCards = E('div', { 'class': 'agl-cards' }, [
			E('div', { 'class': 'agl-card' }, [
				E('div', { 'class': 'agl-k' }, _('WireGuard Tunnel (wg_vps)')),
				E('div', { 'class': 'agl-v ' + (data.wg_up ? 'ok' : 'bad') }, data.wg_up ? _('Connected') : _('Disconnected')),
				E('div', { 'class': 'agl-m' }, data.handshake_age_sec != null ? _('Handshake %ds ago').format(data.handshake_age_sec) : _('No active handshake'))
			]),
			E('div', { 'class': 'agl-card' }, [
				E('div', { 'class': 'agl-k' }, _('VPS AdGuard DNS (<YOUR_WG_IP>)')),
				E('div', { 'class': 'agl-v ' + (data.adguard_dns_ok ? 'ok' : 'bad') }, data.adguard_dns_ok ? _('Healthy') : _('Unreachable')),
				E('div', { 'class': 'agl-m' }, data.router_using_adguard ? _('Router DNS: AdGuard Home') : _('Router DNS: ONT Failover'))
			]),
			E('div', { 'class': 'agl-card' }, [
				E('div', { 'class': 'agl-k' }, _('ONT / Direct DNS')),
				E('div', { 'class': 'agl-v' }, data.ont_dns || '<YOUR_ONT_IP>'),
				E('div', { 'class': 'agl-m' }, _('Used automatically on failover or disabled devices'))
			]),
			E('div', { 'class': 'agl-card' }, [
				E('div', { 'class': 'agl-k' }, _('LAN Devices')),
				E('div', { 'class': 'agl-v' }, '%d / %d'.format(enabledCount, onlineCount)),
				E('div', { 'class': 'agl-m' }, _('AdGuard Enabled / Online Now'))
			])
		]);

		var toolbar = E('div', { 'class': 'agl-bar' }, [
			E('div', { 'class': 'agl-tabs' }, [
				E('button', {
					'type': 'button',
					'class': 'agl-btn' + (this.filterMode === 'all' ? ' active' : ''),
					'click': L.bind(function() { this.filterMode = 'all'; this.renderContent(this.lastData); }, this)
				}, _('All (%d)').format(devices.length)),
				E('button', {
					'type': 'button',
					'class': 'agl-btn' + (this.filterMode === 'online' ? ' active' : ''),
					'click': L.bind(function() { this.filterMode = 'online'; this.renderContent(this.lastData); }, this)
				}, _('Online Only (%d)').format(onlineCount)),
				E('button', {
					'type': 'button',
					'class': 'agl-btn' + (this.filterMode === 'enabled' ? ' active' : ''),
					'click': L.bind(function() { this.filterMode = 'enabled'; this.renderContent(this.lastData); }, this)
				}, _('AdGuard Enabled (%d)').format(enabledCount))
			]),
			E('div', { 'class': 'agl-actions' }, [
				E('button', {
					'type': 'button',
					'class': 'agl-btn',
					'click': ui.createHandlerFn(this, 'markOnlineDevices')
				}, _('Mark All Online')),
				E('button', {
					'type': 'button',
					'class': 'agl-btn primary',
					'click': ui.createHandlerFn(this, 'handleEnableMarked')
				}, _('Enable Marked (Bind Static + AdGuard)')),
				E('button', {
					'type': 'button',
					'class': 'agl-btn danger',
					'click': ui.createHandlerFn(this, 'handleDisableAll')
				}, _('Disable All')),
				E('button', {
					'type': 'button',
					'class': 'agl-btn',
					'click': ui.createHandlerFn(this, 'refreshView')
				}, _('Refresh'))
			])
		]);

		var rows = visible.map(L.bind(function(d) {
			var checked = !!this.selectedMacs[d.mac];
			return E('tr', { 'class': d.online ? 'agl-row-online' : 'agl-row-offline' }, [
				E('td', {}, [
					E('input', {
						'type': 'checkbox',
						'checked': checked ? 'checked' : null,
						'disabled': (!d.ip) ? 'disabled' : null,
						'change': L.bind(function(ev) {
							if (ev.target.checked) this.selectedMacs[d.mac] = true;
							else delete this.selectedMacs[d.mac];
						}, this)
					})
				]),
				E('td', {}, [
					E('span', { 'class': 'agl-pill ' + (d.online ? 'on' : 'off') }, d.online ? _('Online') : _('Offline'))
				]),
				E('td', {}, [
					E('div', { 'style': 'font-weight:600;' }, d.hostname || 'Unknown Device'),
					E('div', { 'class': 'agl-m' }, d.conn_type || 'LAN')
				]),
				E('td', { 'class': 'mono' }, [
					E('div', {}, d.ip || '-'),
					E('div', { 'class': 'agl-m' }, d.mac)
				]),
				E('td', {}, [
					E('span', { 'class': 'agl-pill ' + (d.is_static ? 'static' : 'dyn') },
						d.is_static ? _('Static Bound') : _('Dynamic'))
				]),
				E('td', {}, [
					E('span', { 'class': 'agl-pill ' + (d.adguard_enabled ? 'on' : 'off') },
						d.adguard_enabled ? _('AdGuard DNS') : _('ONT / Direct'))
				]),
				E('td', { 'style': 'text-align:right;' }, [
					d.adguard_enabled
						? E('button', {
							'type': 'button',
							'class': 'agl-btn danger',
							'click': ui.createHandlerFn(this, 'handleToggle', d, false)
						}, _('Disable'))
						: E('button', {
							'type': 'button',
							'class': 'agl-btn ok',
							'click': ui.createHandlerFn(this, 'handleToggle', d, true)
						}, _('Enable'))
				])
			]);
		}, this));

		if (rows.length === 0) {
			rows.push(E('tr', {}, [
				E('td', { 'colspan': '7', 'style': 'text-align:center;padding:24px;opacity:0.7;' }, _('No matching LAN devices found.'))
			]));
		}

		var table = E('div', { 'class': 'agl-table-wrap' }, [
			E('table', { 'class': 'table agl-table' }, [
				E('thead', {}, [
					E('tr', {}, [
						E('th', {}, _('Mark')),
						E('th', {}, _('State')),
						E('th', {}, _('Device')),
						E('th', {}, _('IP / MAC')),
						E('th', {}, _('DHCP Lease')),
						E('th', {}, _('DNS Route')),
						E('th', { 'style': 'text-align:right;' }, _('Action'))
					])
				]),
				E('tbody', {}, rows)
			])
		]);

		dom.content(container, [ statusCards, toolbar, table ]);
	},

	render: function(data) {
		this.lastData = data;
		var style = E('style', {}, [
			'#agl-wrap { font-size: 14px; }',
			'#agl-wrap .agl-sub { color: var(--fluent-text-secondary, #adadad); margin: 4px 0 16px; }',
			'#agl-wrap .agl-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; margin-bottom: 16px; }',
			'#agl-wrap .agl-card { background: var(--fluent-card-bg, #292929); border: 1px solid var(--fluent-card-border, #3d3d3d); border-radius: 12px; padding: 14px; }',
			'#agl-wrap .agl-k { font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: var(--fluent-text-secondary, #adadad); }',
			'#agl-wrap .agl-v { font-size: 18px; font-weight: 700; margin: 4px 0; color: var(--fluent-text, #fff); }',
			'#agl-wrap .agl-v.ok { color: #7ee2b0; }',
			'#agl-wrap .agl-v.bad { color: #ff8f8f; }',
			'#agl-wrap .agl-m { font-size: 12px; color: var(--fluent-text-secondary, #adadad); }',
			'#agl-wrap .agl-bar { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 10px; margin-bottom: 14px; }',
			'#agl-wrap .agl-tabs, #agl-wrap .agl-actions { display: flex; flex-wrap: wrap; gap: 8px; }',
			'#agl-wrap .agl-btn { padding: 8px 12px; border-radius: 8px; border: 1px solid var(--fluent-btn-secondary-border, #525252); background: var(--fluent-btn-secondary-bg, #292929); color: var(--fluent-text, #fff); cursor: pointer; font-weight: 500; }',
			'#agl-wrap .agl-btn:hover { background: var(--fluent-btn-secondary-bg-hover, #3d3d3d); }',
			'#agl-wrap .agl-btn.active, #agl-wrap .agl-btn.primary { border-color: #3b82f6; background: #1e3a5f; color: #93c5fd; }',
			'#agl-wrap .agl-btn.ok { border-color: #1f7a4d; background: #1a3a2a; color: #7ee2b0; }',
			'#agl-wrap .agl-btn.danger { border-color: #8a4440; background: #3d1d1d; color: #ff9b9b; }',
			'#agl-wrap .agl-table-wrap { overflow-x: auto; background: var(--fluent-card-bg, #292929); border: 1px solid var(--fluent-card-border, #3d3d3d); border-radius: 12px; }',
			'#agl-wrap .agl-table { width: 100%; border-collapse: collapse; }',
			'#agl-wrap .agl-table th, #agl-wrap .agl-table td { padding: 10px 12px; border-bottom: 1px solid var(--fluent-card-border, #3d3d3d); text-align: left; }',
			'#agl-wrap .agl-pill { display: inline-block; padding: 3px 9px; border-radius: 999px; font-size: 12px; font-weight: 600; }',
			'#agl-wrap .agl-pill.on { background: #1a3a2a; color: #7ee2b0; border: 1px solid #1f7a4d; }',
			'#agl-wrap .agl-pill.off { background: #333; color: #bbb; border: 1px solid #4a4a4a; }',
			'#agl-wrap .agl-pill.static { background: #1e3a5f; color: #93c5fd; border: 1px solid #3b82f6; }',
			'#agl-wrap .agl-pill.dyn { background: #3a2f1a; color: #ffb866; border: 1px solid #7a5a1f; }',
			'#agl-wrap .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; }'
		].join('\n'));

		var root = E('div', { 'id': 'agl-wrap' }, [
			style,
			E('h2', {}, _('AdGuard LAN Device Control')),
			E('p', { 'class': 'agl-sub' }, _('Choose which LAN devices use VPS AdGuard DNS (<YOUR_WG_IP>). Enabling a device automatically binds a static DHCP lease to its MAC address. Disabled devices bypass AdGuard and use ONT/direct DNS. If AdGuard or WireGuard goes down, enabled devices automatically fail over to ONT DNS.')),
			E('div', { 'id': 'adguard-lan-root' })
		]);

		setTimeout(L.bind(function() {
			this.renderContent(data);
		}, this), 0);

		return root;
	},

	handleSave: function() {
		var hasSelected = Object.keys(this.selectedMacs).length > 0;
		var p = hasSelected ? this.handleEnableMarked() : callSync().then(L.bind(this.refreshView, this));
		return p.then(function() {
			ui.addNotification(null, E('p', {}, _('AdGuard LAN settings saved.')), 3000, 'info');
		});
	},

	handleSaveApply: function() {
		var hasSelected = Object.keys(this.selectedMacs).length > 0;
		var p = hasSelected ? this.handleEnableMarked() : callSync().then(L.bind(this.refreshView, this));
		return p.then(function() {
			ui.addNotification(null, E('p', {}, _('AdGuard LAN static bindings and nftables DNS rules applied.')), 4000, 'info');
		});
	},

	handleReset: function() {
		this.selectedMacs = {};
		return this.refreshView();
	}
});
