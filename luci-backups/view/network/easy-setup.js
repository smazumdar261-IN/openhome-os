'use strict';
'require view';
'require rpc';
'require ui';

var callGetConfig = rpc.declare({
	object: 'luci.easy_network',
	method: 'getConfig',
	params: []
});

var callApplyConfig = rpc.declare({
	object: 'luci.easy_network',
	method: 'applyConfig',
	params: [ 'config' ]
});

return view.extend({
	cfg: null,
	advOpen: false,

	load: function() {
		return callGetConfig();
	},

	val: function(id) {
		var el = document.getElementById(id);
		return el ? el.value : '';
	},

	checked: function(id) {
		var el = document.getElementById(id);
		return el ? !!el.checked : false;
	},

	updateProtoVisibility: function() {
		var proto = this.val('en-wan-proto');
		var pppoeBox = document.getElementById('en-pppoe-fields');
		var staticBox = document.getElementById('en-static-fields');
		var hint = document.getElementById('en-proto-hint');
		if (pppoeBox) pppoeBox.style.display = (proto === 'pppoe') ? 'grid' : 'none';
		if (staticBox) staticBox.style.display = (proto === 'static') ? 'grid' : 'none';
		if (hint) {
			if (proto === 'dhcp') hint.textContent = _('Recommended for Jio ONT / Fiber modems: automatically gets IP from your modem.');
			else if (proto === 'pppoe') hint.textContent = _('Used when your ISP gave you a Broadband Username & Password (ONT in Bridge mode).');
			else hint.textContent = _('Only for leased lines or ISPs that gave you a fixed IP address, subnet mask, and gateway.');
		}
	},

	collectPayload: function() {
		return {
			wan_proto: this.val('en-wan-proto'),
			pppoe_user: this.val('en-pppoe-user'),
			pppoe_pass: this.val('en-pppoe-pass'),
			pppoe_svc: this.val('en-pppoe-svc'),
			wan_ip: this.val('en-wan-ip'),
			wan_netmask: this.val('en-wan-mask'),
			wan_gw: this.val('en-wan-gw'),
			lan_ip: this.val('en-lan-ip'),
			lan_netmask: this.val('en-lan-mask'),
			dhcp_enabled: this.checked('en-dhcp-en'),
			dhcp_start: parseInt(this.val('en-dhcp-start'), 10) || 100,
			dhcp_limit: parseInt(this.val('en-dhcp-limit'), 10) || 150,
			dhcp_lease: this.val('en-dhcp-lease'),
			sqm_enabled: this.checked('en-sqm-en'),
			sqm_down_mbps: parseInt(this.val('en-sqm-down'), 10) || 92,
			sqm_up_mbps: parseInt(this.val('en-sqm-up'), 10) || 92,
			packet_steering: this.checked('en-pkt-steer'),
			wan_vlan: this.val('en-wan-vlan'),
			wan_mac: this.val('en-wan-mac'),
			wan_mtu: this.val('en-wan-mtu'),
			ipv6_mode: this.val('en-ipv6-mode'),
			use_isp_dns: this.checked('en-isp-dns'),
			wan_dns: this.val('en-wan-dns')
		};
	},

	doApply: function() {
		var payload = this.collectPayload();
		return callApplyConfig(payload).then(function(res) {
			if (res && res.success) {
				if (res.lan_ip_changed) {
					ui.addNotification(null, E('p', {}, _('Saved! Router LAN IP changed to %s. Redirecting in 5 seconds...').format(res.new_lan_ip)), 8000, 'info');
					setTimeout(function() {
						window.location.href = window.location.protocol + '//' + res.new_lan_ip + '/';
					}, 5000);
				} else {
					ui.addNotification(null, E('p', {}, _('WAN, LAN, DHCP, and Gaming QoS settings saved and applied.')), 4500, 'info');
				}
			} else {
				ui.addNotification(null, E('p', {}, _('Error: %s').format((res && res.error) || 'Apply failed')), 6000, 'error');
			}
		}).catch(function(err) {
			ui.addNotification(null, E('p', {}, _('Failed to apply: %s').format(err.message || err)), 6000, 'error');
		});
	},

	render: function(data) {
		this.cfg = data || {};
		var c = this.cfg;

		var style = E('style', {}, [
			'#en-wrap { font-size: 14px; max-width: 1120px; }',
			'#en-wrap .en-top { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 14px; }',
			'#en-wrap .en-sub { color: var(--fluent-text-secondary, #adadad); margin: 4px 0 0; font-size: 13px; }',
			'#en-wrap .en-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 16px; margin-bottom: 16px; }',
			'#en-wrap .en-card { background: var(--fluent-card-bg, #292929); border: 1px solid var(--fluent-card-border, #3d3d3d); border-radius: 12px; padding: 18px; }',
			'#en-wrap .en-card h3 { margin: 0 0 6px; font-size: 15px; font-weight: 700; display: flex; align-items: center; justify-content: space-between; color: var(--fluent-text, #fff); }',
			'#en-wrap .en-help { font-size: 12.5px; color: var(--fluent-text-secondary, #adadad); margin: 0 0 14px; line-height: 1.45; }',
			'#en-wrap .en-fields { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }',
			'#en-wrap .en-field { display: flex; flex-direction: column; gap: 5px; }',
			'#en-wrap .en-field.full { grid-column: 1 / -1; }',
			'#en-wrap .en-field label { font-size: 12px; font-weight: 600; color: var(--fluent-text, #fff); }',
			'#en-wrap .en-note { font-size: 11.5px; color: var(--fluent-text-secondary, #adadad); line-height: 1.35; }',
			'#en-wrap input[type=text], #en-wrap input[type=password], #en-wrap input[type=number], #en-wrap select { background: var(--fluent-bg, #1f1f1f); border: 1px solid var(--fluent-card-border, #3d3d3d); border-radius: 8px; padding: 8px 10px; color: var(--fluent-text, #fff); min-height: 38px; width: 100%; box-sizing: border-box; }',
			'#en-wrap .en-chk { display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; border-radius: 10px; background: var(--fluent-bg, #1f1f1f); border: 1px solid var(--fluent-card-border, #3d3d3d); }',
			'#en-wrap .en-chk input { margin-top: 3px; width: 16px; height: 16px; }',
			'#en-wrap .en-badge { font-size: 11.5px; padding: 2px 9px; border-radius: 999px; font-weight: 600; }',
			'#en-wrap .en-badge.ok { background: #1a3a2a; color: #7ee2b0; border: 1px solid #1f7a4d; }',
			'#en-wrap .en-badge.safe { background: #1e3a5f; color: #93c5fd; border: 1px solid #3b82f6; }',
			'#en-wrap .en-badge.warn { background: #3a2f1a; color: #ffb866; border: 1px solid #7a5a1f; }',
			'#en-wrap .en-btn { display: inline-flex; align-items: center; gap: 6px; padding: 8px 14px; border-radius: 8px; border: 1px solid var(--fluent-btn-secondary-border, #525252); background: var(--fluent-btn-secondary-bg, #292929); color: var(--fluent-text, #fff); cursor: pointer; text-decoration: none; font-weight: 600; font-size: 13px; }',
			'#en-wrap .en-btn.primary { background: #1e3a5f; border-color: #3b82f6; color: #93c5fd; }',
			'@media (max-width: 640px) { #en-wrap .en-fields { grid-template-columns: 1fr; } }'
		].join('\n'));

		var wanCard = E('div', { 'class': 'en-card' }, [
			E('h3', {}, [
				document.createTextNode(_('1. Internet (WAN) Setup')),
				E('span', { 'class': 'en-badge ' + (c.live_up ? 'ok' : 'warn') }, c.live_up ? (_('Online: ') + (c.live_ip || '')) : _('Disconnected'))
			]),
			E('p', { 'class': 'en-help' }, _('Choose how your router connects to your ISP / ONT fiber modem.')),
			E('div', { 'class': 'en-fields' }, [
				E('div', { 'class': 'en-field full' }, [
					E('label', {}, _('Connection Type')),
					E('select', {
						'id': 'en-wan-proto',
						'change': L.bind(this.updateProtoVisibility, this)
					}, [
						E('option', { 'value': 'dhcp', 'selected': c.wan_proto === 'dhcp' ? 'selected' : null }, _('Automatic IP (DHCP) — Recommended for Jio / ONT')),
						E('option', { 'value': 'pppoe', 'selected': c.wan_proto === 'pppoe' ? 'selected' : null }, _('PPPoE (ISP Username & Password)')),
						E('option', { 'value': 'static', 'selected': c.wan_proto === 'static' ? 'selected' : null }, _('Static IP (Fixed ISP Address)'))
					]),
					E('div', { 'id': 'en-proto-hint', 'class': 'en-note' }, '')
				])
			]),
			E('div', { 'id': 'en-pppoe-fields', 'class': 'en-fields', 'style': 'margin-top:12px;' }, [
				E('div', { 'class': 'en-field' }, [
					E('label', {}, _('PPPoE Username')),
					E('input', { 'id': 'en-pppoe-user', 'type': 'text', 'value': c.pppoe_user || '' })
				]),
				E('div', { 'class': 'en-field' }, [
					E('label', {}, _('PPPoE Password')),
					E('input', { 'id': 'en-pppoe-pass', 'type': 'password', 'value': c.pppoe_pass || '' })
				]),
				E('div', { 'class': 'en-field full' }, [
					E('label', {}, _('Service Name (Optional)')),
					E('input', { 'id': 'en-pppoe-svc', 'type': 'text', 'placeholder': _('Leave blank unless ISP gave one'), 'value': c.pppoe_svc || '' })
				])
			]),
			E('div', { 'id': 'en-static-fields', 'class': 'en-fields', 'style': 'margin-top:12px;' }, [
				E('div', { 'class': 'en-field' }, [
					E('label', {}, _('ISP IP Address')),
					E('input', { 'id': 'en-wan-ip', 'type': 'text', 'placeholder': '<YOUR_ISP_IP>', 'value': c.wan_ip || '' })
				]),
				E('div', { 'class': 'en-field' }, [
					E('label', {}, _('Subnet Mask')),
					E('input', { 'id': 'en-wan-mask', 'type': 'text', 'value': c.wan_netmask || '255.255.255.0' })
				]),
				E('div', { 'class': 'en-field full' }, [
					E('label', {}, _('ISP Gateway IP')),
					E('input', { 'id': 'en-wan-gw', 'type': 'text', 'placeholder': '<YOUR_ONT_IP>', 'value': c.wan_gw || '' })
				])
			])
		]);

		var lanCard = E('div', { 'class': 'en-card' }, [
			E('h3', {}, [
				document.createTextNode(_('2. Home Network (LAN & DHCP)')),
				E('span', { 'class': 'en-badge safe' }, _('Simple Mode'))
			]),
			E('p', { 'class': 'en-help' }, _('Router admin IP and automatic IP range given to phones, PCs, and TVs.')),
			E('div', { 'class': 'en-fields' }, [
				E('div', { 'class': 'en-field' }, [
					E('label', {}, _('Router LAN IP')),
					E('input', { 'id': 'en-lan-ip', 'type': 'text', 'value': c.lan_ip || '192.168.1.1' }),
					E('div', { 'class': 'en-note' }, _('Keep different from ONT IP (e.g. 192.168.1.1 vs ONT <YOUR_ONT_IP>).'))
				]),
				E('div', { 'class': 'en-field' }, [
					E('label', {}, _('Subnet Mask')),
					E('select', { 'id': 'en-lan-mask' }, [
						E('option', { 'value': '255.255.255.0', 'selected': c.lan_netmask === '255.255.255.0' ? 'selected' : null }, '255.255.255.0 (/24 - 254 devices)'),
						E('option', { 'value': '255.255.0.0', 'selected': c.lan_netmask === '255.255.0.0' ? 'selected' : null }, '255.255.0.0 (/16)')
					])
				]),
				E('div', { 'class': 'en-field full' }, [
					E('label', { 'class': 'en-chk' }, [
						E('input', { 'id': 'en-dhcp-en', 'type': 'checkbox', 'checked': c.dhcp_enabled !== false ? 'checked' : null }),
						E('div', {}, [
							E('div', { 'style': 'font-weight:600;' }, _('Enable DHCP Server (Recommended)')),
							E('div', { 'class': 'en-note' }, _('Automatically assigns IPs to devices. Only disable if using as a dumb AP.'))
						])
					])
				]),
				E('div', { 'class': 'en-field' }, [
					E('label', {}, _('DHCP Start Offset')),
					E('input', { 'id': 'en-dhcp-start', 'type': 'number', 'min': '2', 'max': '240', 'value': c.dhcp_start || 100 })
				]),
				E('div', { 'class': 'en-field' }, [
					E('label', {}, _('Max DHCP Leases')),
					E('input', { 'id': 'en-dhcp-limit', 'type': 'number', 'min': '10', 'max': '250', 'value': c.dhcp_limit || 150 })
				]),
				E('div', { 'class': 'en-field full' }, [
					E('label', {}, _('Lease Time')),
					E('select', { 'id': 'en-dhcp-lease' }, [
						E('option', { 'value': '6h', 'selected': c.dhcp_lease === '6h' ? 'selected' : null }, '6 hours'),
						E('option', { 'value': '12h', 'selected': (!c.dhcp_lease || c.dhcp_lease === '12h') ? 'selected' : null }, '12 hours (Recommended)'),
						E('option', { 'value': '24h', 'selected': c.dhcp_lease === '24h' ? 'selected' : null }, '24 hours')
					])
				])
			])
		]);

		var gamingCard = E('div', { 'class': 'en-card' }, [
			E('h3', {}, [
				document.createTextNode(_('3. Gaming & Performance QoS')),
				E('span', { 'class': 'en-badge ok' }, _('Low-Ping CAKE'))
			]),
			E('p', { 'class': 'en-help' }, _('Prevents ping spikes during 4K streaming or downloads. Enter ~90–95% of your real internet speed in Mbps.')),
			E('div', { 'class': 'en-fields' }, [
				E('div', { 'class': 'en-field full' }, [
					E('label', { 'class': 'en-chk' }, [
						E('input', { 'id': 'en-sqm-en', 'type': 'checkbox', 'checked': c.sqm_enabled ? 'checked' : null, 'disabled': !c.sqm_available ? 'disabled' : null }),
						E('div', {}, [
							E('div', { 'style': 'font-weight:600;' }, _('Enable Smart Anti-Bufferbloat QoS (SQM CAKE)')),
							E('div', { 'class': 'en-note' }, c.sqm_available ? _('Keeps gaming & video call ping flat even when downloads run.') : _('SQM package not installed yet.'))
						])
					])
				]),
				E('div', { 'class': 'en-field' }, [
					E('label', {}, _('Download Speed (Mbps)')),
					E('input', { 'id': 'en-sqm-down', 'type': 'number', 'min': '5', 'max': '2500', 'value': c.sqm_down_mbps || 92 })
				]),
				E('div', { 'class': 'en-field' }, [
					E('label', {}, _('Upload Speed (Mbps)')),
					E('input', { 'id': 'en-sqm-up', 'type': 'number', 'min': '5', 'max': '2500', 'value': c.sqm_up_mbps || 92 })
				]),
				E('div', { 'class': 'en-field full' }, [
					E('label', { 'class': 'en-chk' }, [
						E('input', { 'id': 'en-pkt-steer', 'type': 'checkbox', 'checked': c.packet_steering ? 'checked' : null }),
						E('div', {}, [
							E('div', { 'style': 'font-weight:600;' }, _('Multi-Core Packet Steering (Recommended)')),
							E('div', { 'class': 'en-note' }, _('Spreads network traffic across all CPU cores for maximum throughput.'))
						])
					])
				])
			])
		]);

		var advBody = E('div', { 'id': 'en-adv-body', 'style': 'display:none; margin-top:14px;' }, [
			E('div', { 'class': 'en-fields' }, [
				E('div', { 'class': 'en-field' }, [
					E('label', {}, [
						document.createTextNode(_('ISP VLAN ID (802.1Q) ')),
						E('span', { 'class': 'en-badge warn' }, _('Leave blank for Jio ONT'))
					]),
					E('input', { 'id': 'en-wan-vlan', 'type': 'number', 'min': '1', 'max': '4094', 'placeholder': _('Blank = No VLAN'), 'value': c.wan_vlan || '' }),
					E('div', { 'class': 'en-note' }, _('Only set if your ISP fiber requires a VLAN tag (e.g. Airtel 100, BSNL 101). Leave empty behind an ONT router.'))
				]),
				E('div', { 'class': 'en-field' }, [
					E('label', {}, [
						document.createTextNode(_('Clone MAC Address ')),
						E('span', { 'class': 'en-badge safe' }, _('Usually leave blank'))
					]),
					E('input', { 'id': 'en-wan-mac', 'type': 'text', 'placeholder': 'AA:BB:CC:DD:EE:FF', 'value': c.wan_mac || '' }),
					E('div', { 'class': 'en-note' }, _('Only needed if your ISP binds your account to a previous router MAC.'))
				]),
				E('div', { 'class': 'en-field' }, [
					E('label', {}, [
						document.createTextNode(_('Custom WAN MTU ')),
						E('span', { 'class': 'en-badge safe' }, _('Auto default'))
					]),
					E('input', { 'id': 'en-wan-mtu', 'type': 'number', 'min': '576', 'max': '9000', 'placeholder': '1500 (DHCP) / 1492 (PPPoE)', 'value': c.wan_mtu || '' }),
					E('div', { 'class': 'en-note' }, _('Leave blank unless websites hang on PPPoE (try 1492 or 1480).'))
				]),
				E('div', { 'class': 'en-field' }, [
					E('label', {}, [
						document.createTextNode(_('IPv6 Mode ')),
						E('span', { 'class': 'en-badge safe' }, _('Safe to leave Auto'))
					]),
					E('select', { 'id': 'en-ipv6-mode' }, [
						E('option', { 'value': 'auto', 'selected': c.ipv6_mode === 'auto' ? 'selected' : null }, _('Automatic (DHCPv6 on WAN, IPv4-clean LAN)')),
						E('option', { 'value': 'passthrough', 'selected': c.ipv6_mode === 'passthrough' ? 'selected' : null }, _('IPv6 Passthrough / Relay (Pass ONT IPv6 to LAN)')),
						E('option', { 'value': 'disabled', 'selected': c.ipv6_mode === 'disabled' ? 'selected' : null }, _('Disabled'))
					]),
					E('div', { 'class': 'en-note' }, _('Use Passthrough if your ONT provides IPv6 and you want devices to get native IPv6.'))
				]),
				E('div', { 'class': 'en-field full' }, [
					E('label', { 'class': 'en-chk' }, [
						E('input', { 'id': 'en-isp-dns', 'type': 'checkbox', 'checked': c.use_isp_dns !== false ? 'checked' : null }),
						E('div', {}, [
							E('div', { 'style': 'font-weight:600;' }, _('Use ISP / ONT DNS as Automatic Failover (Recommended)')),
							E('div', { 'class': 'en-note' }, _('Allows automatic DNS failover when AdGuard/WireGuard goes down. Uncheck only to force custom WAN DNS servers below.'))
						])
					])
				]),
				E('div', { 'class': 'en-field full' }, [
					E('label', {}, _('Custom WAN Upstream DNS (only used if above is unchecked)')),
					E('input', { 'id': 'en-wan-dns', 'type': 'text', 'placeholder': '1.1.1.1, 8.8.8.8', 'value': c.wan_dns || '' })
				])
			])
		]);

		var advCard = E('div', { 'class': 'en-card' }, [
			E('h3', {}, [
				document.createTextNode(_('4. Advanced Options (With Plain Guidance)')),
				E('button', {
					'type': 'button',
					'class': 'en-btn',
					'click': L.bind(function(ev) {
						this.advOpen = !this.advOpen;
						var b = document.getElementById('en-adv-body');
						if (b) b.style.display = this.advOpen ? 'block' : 'none';
						ev.target.textContent = this.advOpen ? _('Hide Advanced Options') : _('Show Advanced Options');
					}, this)
				}, _('Show Advanced Options'))
			]),
			E('p', { 'class': 'en-help' }, _('Normal users behind a Jio ONT can leave all advanced fields at default. Expand only for ISP VLAN tagging, MAC cloning, MTU, or IPv6 relay.')),
			advBody
		]);

		var root = E('div', { 'id': 'en-wrap' }, [
			style,
			E('div', { 'class': 'en-top' }, [
				E('div', {}, [
					E('h2', { 'style': 'margin:0;' }, _('Easy WAN & LAN Setup')),
					E('p', { 'class': 'en-sub' }, _('Consumer-friendly internet, LAN, and gaming QoS setup — with full OpenWrt power one click away.'))
				]),
				E('div', { 'style': 'display:flex;gap:8px;flex-wrap:wrap;' }, [
					E('a', { 'class': 'en-btn', 'href': L.url('admin/services/adguard-lan') }, _('AdGuard LAN Control')),
					E('a', { 'class': 'en-btn', 'href': L.url('admin/network/network') }, _('Expert Interfaces'))
				])
			]),
			E('div', { 'class': 'en-grid' }, [ wanCard, lanCard ]),
			E('div', { 'class': 'en-grid' }, [ gamingCard, advCard ])
		]);

		setTimeout(L.bind(this.updateProtoVisibility, this), 0);
		return root;
	},

	handleSave: function() {
		return this.doApply();
	},

	handleSaveApply: function() {
		return this.doApply();
	},

	handleReset: function() {
		window.location.reload();
	}
});
