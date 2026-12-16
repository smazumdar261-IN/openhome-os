'use strict';
'require view';
'require dom';
'require poll';
'require fs';
'require rpc';
'require uci';
'require ui';
'require network';

var callSystemBoard = rpc.declare({ object: 'system', method: 'board' });
var callSystemInfo = rpc.declare({ object: 'system', method: 'info' });
var callLuciVersion = rpc.declare({ object: 'luci', method: 'getVersion' });
var callGetUnixtime = rpc.declare({ object: 'luci', method: 'getUnixtime', expect: { result: 0 } });
var callMountPoints = rpc.declare({ object: 'luci', method: 'getMountPoints', expect: { result: [] } });
var callBuiltinPorts = rpc.declare({ object: 'luci', method: 'getBuiltinEthernetPorts', expect: { result: [] } });
var callDeviceStatus = rpc.declare({ object: 'network.device', method: 'status', params: [ 'name' ], expect: { '': {} } });
var callDHCPLeases = rpc.declare({ object: 'luci-rpc', method: 'getDHCPLeases' });
var callDDnsServices = rpc.declare({ object: 'luci.ddns', method: 'get_services_status', expect: {} });
var callClientMonitor = rpc.declare({ object: 'luci.clientmonitor', method: 'getClients', params: [ 'period' ] });
var callAdGuard = rpc.declare({ object: 'adguard-overview', method: 'get' });

var ICONS = {
	globe: '<circle cx="12" cy="12" r="9"></circle><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"></path>',
	router: '<rect x="3" y="4" width="18" height="12" rx="2"></rect><path d="M8 20h8M12 16v4"></path>',
	wifi: '<path d="M2 9a15 15 0 0 1 20 0M5 13a10 10 0 0 1 14 0M8.5 16.5a5 5 0 0 1 7 0"></path><circle cx="12" cy="20" r="1"></circle>',
	devices: '<circle cx="9" cy="8" r="3.5"></circle><path d="M2 20c0-4 3-6 7-6s7 2 7 6M16 4.5a3.5 3.5 0 0 1 0 7M18 14c2.5.7 4 2.5 4 6"></path>',
	ports: '<rect x="4" y="6" width="16" height="12" rx="2"></rect><path d="M8 18v-4h8v4M9 6v3M12 6v3M15 6v3"></path>',
	cpu: '<rect x="6" y="6" width="12" height="12" rx="2"></rect><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"></path>',
	memory: '<rect x="3" y="8" width="18" height="8" rx="1"></rect><path d="M7 16v3M12 16v3M17 16v3M7 11v2M12 11v2M17 11v2"></path>',
	storage: '<ellipse cx="12" cy="6" rx="8" ry="3"></ellipse><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"></path>',
	shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"></path><path d="M8.5 12l2.5 2.5 4.5-5"></path>',
	chart: '<rect x="3" y="4" width="18" height="12" rx="2"></rect><path d="M7 12l3-3 3 2 4-4M8 20h8"></path>',
	clock: '<circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3 2"></path>'
};

function renderSvg(name, stroke, cls, style) {
	var el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	el.setAttribute('viewBox', '0 0 24 24');
	el.setAttribute('fill', 'none');
	el.setAttribute('stroke', stroke || 'var(--fluent-primary, #4da6ff)');
	el.setAttribute('stroke-width', '1.8');
	el.setAttribute('stroke-linecap', 'round');
	el.setAttribute('stroke-linejoin', 'round');
	el.setAttribute('aria-hidden', 'true');
	if (cls) el.setAttribute('class', cls);
	if (style) el.setAttribute('style', style);
	el.innerHTML = ICONS[name] || '';
	return el;
}

function makeSparkline(data, strokeColor) {
	if (!Array.isArray(data) || data.length === 0) {
		data = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
	}
	var maxVal = Math.max.apply(null, data);
	var points = [];
	var len = data.length;
	var w = 120;
	var minMargin = 2;
	var maxMargin = 32;
	for (var i = 0; i < len; i++) {
		var x = (len > 1) ? ((i / (len - 1)) * w) : 0;
		var y = (maxVal > 0) ? (maxMargin - ((data[i] / maxVal) * (maxMargin - minMargin))) : maxMargin;
		points.push(x.toFixed(1) + ',' + y.toFixed(1));
	}
	var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	svg.setAttribute('viewBox', '0 0 120 34');
	svg.setAttribute('preserveAspectRatio', 'none');
	svg.setAttribute('aria-hidden', 'true');
	svg.setAttribute('style', 'width:100%;height:34px;display:block');
	var poly = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
	poly.setAttribute('fill', 'none');
	poly.setAttribute('points', points.join(' '));
	poly.setAttribute('stroke', strokeColor || '#5e9bff');
	poly.setAttribute('stroke-width', '2');
	svg.appendChild(poly);
	return svg;
}

function formatBytes(bytes) {
	bytes = parseFloat(bytes) || 0;
	if (bytes <= 0) return '0 B';
	var k = 1000;
	var sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
	var i = Math.floor(Math.log(bytes) / Math.log(k));
	if (i < 0) i = 0;
	if (i >= sizes.length) i = sizes.length - 1;
	return (bytes / Math.pow(k, i)).toFixed(i === 0 ? 0 : 2) + ' ' + sizes[i];
}

function formatPortBytes(bytes) {
	bytes = parseFloat(bytes) || 0;
	var mb = bytes / 1000000;
	return (mb >= 10 ? mb.toFixed(1) : mb.toFixed(2)) + ' MB';
}

function formatSpeed(bps) {
    bps = parseFloat(bps) || 0;
    if (bps <= 0) return '0 bps';
    var bits = bps * 8;
    if (bits < 1000) return bits.toFixed(0) + ' bps';
    if (bits < 1000000) return (bits / 1000).toFixed(1) + ' Kbps';
    if (bits < 1000000000) {
        var mbps = bits / 1000000;
        return (mbps >= 10 ? mbps.toFixed(1) : mbps.toFixed(2)) + ' Mbps';
    }
    var gbps = bits / 1000000000;
    return (gbps >= 10 ? gbps.toFixed(1) : gbps.toFixed(2)) + ' Gbps';
}

function formatUptime(seconds) {
	seconds = Math.floor(parseFloat(seconds) || 0);
	var d = Math.floor(seconds / 86400);
	var h = Math.floor((seconds % 86400) / 3600);
	var m = Math.floor((seconds % 3600) / 60);
	var s = seconds % 60;
	var parts = [];
	if (d > 0) parts.push(d + 'd');
	if (h > 0 || d > 0) parts.push(h + 'h');
	parts.push(m + 'm');
	parts.push(s + 's');
	return parts.join(' ');
}

return view.extend({
	pollCount: 0,
	probeFailCount: 0,
	isInternetOnline: true,
	lastSampleTime: Date.now(),
	lastClientSample: {},
	load: function() {
		return Promise.all([
			L.resolveDefault(callSystemBoard(), {}),
			L.resolveDefault(callSystemInfo(), {}),
			L.resolveDefault(callLuciVersion(), { revision: '75a306df', branch: 'LuCI (HEAD detached at 75a306df)' }),
			L.resolveDefault(callGetUnixtime(), Math.floor(Date.now() / 1000)),
			L.resolveDefault(callMountPoints(), []),
			L.resolveDefault(callBuiltinPorts(), []),
			network.getWANNetworks().then(function(wans) {
				if (Array.isArray(wans) && wans.length > 0) return wans[0];
				return network.getNetwork('wan');
			}).then(function(wans) {
				if (Array.isArray(wans) && wans.length > 0) return wans[0];
				return network.getNetwork('wan');
			}),
			network.getWAN6Networks(),
			L.resolveDefault(callDHCPLeases(), {}),
			network.getWifiDevices(),
			network.getWifiNetworks(),
			L.resolveDefault(callDDnsServices(), {}),
			L.resolveDefault(uci.load('ddns'), {}),
			L.resolveDefault(callClientMonitor('current'), {}),
			L.resolveDefault(callAdGuard(), {}),
			L.resolveDefault(fs.read('/proc/sys/net/netfilter/nf_conntrack_count'), '0'),
			L.resolveDefault(fs.read('/proc/sys/net/netfilter/nf_conntrack_max'), '32768'),
			L.resolveDefault(uci.load('wireless'), {}),
			L.resolveDefault(fs.read('/sys/devices/virtual/thermal/thermal_zone7/temp'), '').then(function(v) {
				if (v && String(v).trim() !== '') return v;
				return L.resolveDefault(fs.read('/sys/devices/virtual/thermal/thermal_zone0/temp'), '').then(function(v2) {
					if (v2 && String(v2).trim() !== '') return v2;
					return L.resolveDefault(fs.read('/sys/class/hwmon/hwmon0/temp1_input'), '');
				});
			})
		]).then(function(data) {
			var wNets = data[10] || [];
			var assocTasks = [];
			for (var i = 0; i < wNets.length; i++) {
				var n = wNets[i];
				if (n && typeof n.getAssocList === 'function') {
					assocTasks.push(L.resolveDefault(n.getAssocList(), []).then((function(net, list) {
						net.assoclist = list || [];
					}).bind(null, n)));
				}
			}
			return Promise.all(assocTasks).then(function() { return data; });
		});
	},
	render: function(initialData) {
		var self = this;
		var root = E('div', { 'id': 'ovw', 'class': 'main' });
		
		// Inject Scoped Stylesheet
		var styleNode = document.createElement('style');
		styleNode.type = 'text/css';
		styleNode.textContent = "/* cyrillic-ext */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 400;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa2JL7SUc.woff2) format('woff2');\n  unicode-range: U+0460-052F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F;\n}\n/* cyrillic */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 400;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa0ZL7SUc.woff2) format('woff2');\n  unicode-range: U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116;\n}\n/* greek-ext */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 400;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa2ZL7SUc.woff2) format('woff2');\n  unicode-range: U+1F00-1FFF;\n}\n/* greek */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 400;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa1pL7SUc.woff2) format('woff2');\n  unicode-range: U+0370-0377, U+037A-037F, U+0384-038A, U+038C, U+038E-03A1, U+03A3-03FF;\n}\n/* vietnamese */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 400;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa2pL7SUc.woff2) format('woff2');\n  unicode-range: U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB;\n}\n/* latin-ext */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 400;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa25L7SUc.woff2) format('woff2');\n  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;\n}\n/* latin */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 400;\n  font-display: swap;\n  src: url(\"/luci-static/overview/fonts/7adcb470-9078-41b8-8be1-2a9070845bc7.woff2\") format('woff2');\n  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;\n}\n/* cyrillic-ext */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 500;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa2JL7SUc.woff2) format('woff2');\n  unicode-range: U+0460-052F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F;\n}\n/* cyrillic */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 500;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa0ZL7SUc.woff2) format('woff2');\n  unicode-range: U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116;\n}\n/* greek-ext */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 500;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa2ZL7SUc.woff2) format('woff2');\n  unicode-range: U+1F00-1FFF;\n}\n/* greek */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 500;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa1pL7SUc.woff2) format('woff2');\n  unicode-range: U+0370-0377, U+037A-037F, U+0384-038A, U+038C, U+038E-03A1, U+03A3-03FF;\n}\n/* vietnamese */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 500;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa2pL7SUc.woff2) format('woff2');\n  unicode-range: U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB;\n}\n/* latin-ext */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 500;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa25L7SUc.woff2) format('woff2');\n  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;\n}\n/* latin */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 500;\n  font-display: swap;\n  src: url(\"/luci-static/overview/fonts/7adcb470-9078-41b8-8be1-2a9070845bc7.woff2\") format('woff2');\n  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;\n}\n/* cyrillic-ext */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 600;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa2JL7SUc.woff2) format('woff2');\n  unicode-range: U+0460-052F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F;\n}\n/* cyrillic */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 600;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa0ZL7SUc.woff2) format('woff2');\n  unicode-range: U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116;\n}\n/* greek-ext */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 600;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa2ZL7SUc.woff2) format('woff2');\n  unicode-range: U+1F00-1FFF;\n}\n/* greek */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 600;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa1pL7SUc.woff2) format('woff2');\n  unicode-range: U+0370-0377, U+037A-037F, U+0384-038A, U+038C, U+038E-03A1, U+03A3-03FF;\n}\n/* vietnamese */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 600;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa2pL7SUc.woff2) format('woff2');\n  unicode-range: U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB;\n}\n/* latin-ext */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 600;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa25L7SUc.woff2) format('woff2');\n  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;\n}\n/* latin */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 600;\n  font-display: swap;\n  src: url(\"/luci-static/overview/fonts/7adcb470-9078-41b8-8be1-2a9070845bc7.woff2\") format('woff2');\n  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;\n}\n/* cyrillic-ext */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 700;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa2JL7SUc.woff2) format('woff2');\n  unicode-range: U+0460-052F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F;\n}\n/* cyrillic */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 700;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa0ZL7SUc.woff2) format('woff2');\n  unicode-range: U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116;\n}\n/* greek-ext */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 700;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa2ZL7SUc.woff2) format('woff2');\n  unicode-range: U+1F00-1FFF;\n}\n/* greek */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 700;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa1pL7SUc.woff2) format('woff2');\n  unicode-range: U+0370-0377, U+037A-037F, U+0384-038A, U+038C, U+038E-03A1, U+03A3-03FF;\n}\n/* vietnamese */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 700;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa2pL7SUc.woff2) format('woff2');\n  unicode-range: U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB;\n}\n/* latin-ext */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 700;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa25L7SUc.woff2) format('woff2');\n  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;\n}\n/* latin */\n@font-face {\n  font-family: 'Inter';\n  font-style: normal;\n  font-weight: 700;\n  font-display: swap;\n  src: url(\"/luci-static/overview/fonts/7adcb470-9078-41b8-8be1-2a9070845bc7.woff2\") format('woff2');\n  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;\n}\n/* cyrillic-ext */\n@font-face {\n  font-family: 'JetBrains Mono';\n  font-style: normal;\n  font-weight: 400;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/tDbv2o-flEEny0FZhsfKu5WU4zr3E_BX0PnT8RD8yKwBNntkaToggR7BYRbKPx3cwhsk.woff2) format('woff2');\n  unicode-range: U+0460-052F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F;\n}\n/* cyrillic */\n@font-face {\n  font-family: 'JetBrains Mono';\n  font-style: normal;\n  font-weight: 400;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/tDbv2o-flEEny0FZhsfKu5WU4zr3E_BX0PnT8RD8yKwBNntkaToggR7BYRbKPxTcwhsk.woff2) format('woff2');\n  unicode-range: U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116;\n}\n/* greek */\n@font-face {\n  font-family: 'JetBrains Mono';\n  font-style: normal;\n  font-weight: 400;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/tDbv2o-flEEny0FZhsfKu5WU4zr3E_BX0PnT8RD8yKwBNntkaToggR7BYRbKPxPcwhsk.woff2) format('woff2');\n  unicode-range: U+0370-0377, U+037A-037F, U+0384-038A, U+038C, U+038E-03A1, U+03A3-03FF;\n}\n/* vietnamese */\n@font-face {\n  font-family: 'JetBrains Mono';\n  font-style: normal;\n  font-weight: 400;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/tDbv2o-flEEny0FZhsfKu5WU4zr3E_BX0PnT8RD8yKwBNntkaToggR7BYRbKPx_cwhsk.woff2) format('woff2');\n  unicode-range: U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB;\n}\n/* latin-ext */\n@font-face {\n  font-family: 'JetBrains Mono';\n  font-style: normal;\n  font-weight: 400;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/tDbv2o-flEEny0FZhsfKu5WU4zr3E_BX0PnT8RD8yKwBNntkaToggR7BYRbKPx7cwhsk.woff2) format('woff2');\n  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;\n}\n/* latin */\n@font-face {\n  font-family: 'JetBrains Mono';\n  font-style: normal;\n  font-weight: 400;\n  font-display: swap;\n  src: url(\"/luci-static/overview/fonts/15cb1655-29bf-4aa3-afc8-3b02eb9e28ea.woff2\") format('woff2');\n  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;\n}\n/* cyrillic-ext */\n@font-face {\n  font-family: 'JetBrains Mono';\n  font-style: normal;\n  font-weight: 500;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/tDbv2o-flEEny0FZhsfKu5WU4zr3E_BX0PnT8RD8yKwBNntkaToggR7BYRbKPx3cwhsk.woff2) format('woff2');\n  unicode-range: U+0460-052F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F;\n}\n/* cyrillic */\n@font-face {\n  font-family: 'JetBrains Mono';\n  font-style: normal;\n  font-weight: 500;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/tDbv2o-flEEny0FZhsfKu5WU4zr3E_BX0PnT8RD8yKwBNntkaToggR7BYRbKPxTcwhsk.woff2) format('woff2');\n  unicode-range: U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116;\n}\n/* greek */\n@font-face {\n  font-family: 'JetBrains Mono';\n  font-style: normal;\n  font-weight: 500;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/tDbv2o-flEEny0FZhsfKu5WU4zr3E_BX0PnT8RD8yKwBNntkaToggR7BYRbKPxPcwhsk.woff2) format('woff2');\n  unicode-range: U+0370-0377, U+037A-037F, U+0384-038A, U+038C, U+038E-03A1, U+03A3-03FF;\n}\n/* vietnamese */\n@font-face {\n  font-family: 'JetBrains Mono';\n  font-style: normal;\n  font-weight: 500;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/tDbv2o-flEEny0FZhsfKu5WU4zr3E_BX0PnT8RD8yKwBNntkaToggR7BYRbKPx_cwhsk.woff2) format('woff2');\n  unicode-range: U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB;\n}\n/* latin-ext */\n@font-face {\n  font-family: 'JetBrains Mono';\n  font-style: normal;\n  font-weight: 500;\n  font-display: swap;\n  src: url(/luci-static/overview/fonts/tDbv2o-flEEny0FZhsfKu5WU4zr3E_BX0PnT8RD8yKwBNntkaToggR7BYRbKPx7cwhsk.woff2) format('woff2');\n  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;\n}\n/* latin */\n@font-face {\n  font-family: 'JetBrains Mono';\n  font-style: normal;\n  font-weight: 500;\n  font-display: swap;\n  src: url(\"/luci-static/overview/fonts/15cb1655-29bf-4aa3-afc8-3b02eb9e28ea.woff2\") format('woff2');\n  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;\n}\n\n#ovw {\n  --bg-page: transparent;\n  --bg-card: var(--fluent-card-bg, #292929);\n  --bg-inner: var(--fluent-bg, #1f1f1f);\n  --border-card: var(--fluent-card-border, #3d3d3d);\n  --border-inner: var(--fluent-border, #525252);\n  --border-kv: var(--fluent-card-border, #3d3d3d);\n  --text-main: var(--fluent-text, #ffffff);\n  --text-muted: var(--fluent-text-secondary, #adadad);\n  --track-bar: var(--fluent-progress-bg, #3d3d3d);\n  --accent: var(--fluent-primary, #4da6ff);\n  --accent-link: var(--fluent-primary, #4da6ff);\n  --hero-ic-bg: var(--fluent-bg-hover, #383838);\n\n  container-type: inline-size;\n  box-sizing: border-box;\n  width: 100%;\n  margin: 0;\n  padding: 0;\n  background: var(--bg-page);\n  color: var(--text-main);\n  font-family: Inter, system-ui, -apple-system, sans-serif;\n  font-size: 14px;\n}\n:root[data-argon-mode=\"light\"] #ovw {\n  --bg-page: #f4f5f7;\n  --bg-card: #ffffff;\n  --bg-inner: #f0f2f5;\n  --border-card: #e2e8f0;\n  --border-inner: #e2e8f0;\n  --border-kv: #edf2f7;\n  --text-main: #1a202c;\n  --text-muted: #718096;\n  --track-bar: #e2e8f0;\n  --accent: #5e72e4;\n  --accent-link: #4c51bf;\n  --hero-ic-bg: #e2e8f0;\n}\n@media (max-width: 900px) {\n  #ovw {\n    padding: 12px;\n  }\n}\n.main-right > #maincontent > .container:has(#ovw) {\n  margin-left: 0 !important;\n  margin-right: 0 !important;\n  padding-left: 0 !important;\n  padding-right: 0 !important;\n  max-width: none !important;\n  width: 100% !important;\n}\n#view:has(#ovw) {\n  padding: 0 !important;\n  margin: 0 !important;\n  width: 100% !important;\n  max-width: none !important;\n}\n\n#ovw*  { box-sizing: border-box; }\n#ovw h2, #ovw section, #ovw table, #ovw td, #ovw th, #ovw button, #ovw b, #ovw span, #ovw em, #ovw div, #ovw a, #ovw p, #ovw i {\n  font-family: Inter, system-ui, -apple-system, sans-serif;\n  line-height: normal;\n}\n#ovw .g { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 16px; margin-bottom: 16px; align-items: stretch; }\n#ovw .c { background: var(--bg-card, #262626); border: 1px solid var(--border-card, #333); border-radius: 12px; padding: 18px; min-width: 0; overflow: hidden; display: flex; flex-direction: column; margin: 0; }\n#ovw .s3 { grid-column: span 3; }\n#ovw .s4 { grid-column: span 4; }\n#ovw .s6 { grid-column: span 6; }\n#ovw .s8 { grid-column: span 8; }\n#ovw .s12 { grid-column: span 12; }\n#ovw .col { grid-column: span 4; display: flex; flex-direction: column; gap: 16px; min-width: 0; }\n#ovw .col > .c { flex: 1 1 auto; }\n#ovw .ic { width: 20px; height: 20px; flex: none; }\n#ovw h2 { margin: 0 0 14px; padding: 0; font-size: 14px; font-weight: 600; letter-spacing: .03em; text-transform: uppercase; display: flex; align-items: center; gap: 10px; border: 0; background: transparent; color: var(--text-main, #e8eaed); }\n#ovw h2 span { flex: 1; min-width: 0; }\n#ovw .lst { flex: 1; display: flex; flex-direction: column; justify-content: space-between; gap: 8px; min-width: 0; }\n#ovw .nl { flex: 1; min-width: 0; }\n#ovw .t { flex-direction: row; gap: 14px; align-items: flex-start; }\n#ovw .t .ic { width: 34px; height: 34px; padding: 7px; background: var(--hero-ic-bg, #303545); border-radius: 50%; }\n#ovw .k { font-size: 12px; color: var(--text-muted, #a3acb8); text-transform: uppercase; letter-spacing: .04em; }\n#ovw .v { font-size: 20px; font-weight: 600; margin: 4px 0; overflow-wrap: anywhere; }\n#ovw .m { font-size: 12px; color: var(--text-muted, #a3acb8); }\n#ovw .mono { font-family: \"JetBrains Mono\", ui-monospace, monospace; font-size: 12.5px; }\n#ovw .ok { color: #3ecf8e; }\n#ovw .dt { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 8px; }\n#ovw .chip { font-style: normal; font-size: 12px; font-weight: 600; padding: 3px 10px; border-radius: 20px; text-transform: none; letter-spacing: 0; white-space: nowrap; }\n#ovw .ok2 { background: #1f7a4d; color: #fff; }\n#ovw .or { background: #4a3012; color: #ffb866; }\n#ovw .bl { background: var(--fluent-primary-light, #0b243d); color: var(--fluent-primary, #4da6ff); }\n#ovw .rd { background: #5c1d1d; color: #ff9e9e; }\n#ovw .kv { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 16px; padding: 7px 0; font-size: 13px; border-bottom: 1px solid var(--border-kv, #303030); }\n#ovw .kv span { color: var(--text-muted, #a3acb8); }\n#ovw .kv b { font-weight: 500; text-align: right; min-width: 0; overflow-wrap: anywhere; margin-left: auto; color: inherit; }\n#ovw .kv2 { display: grid; grid-template-columns: 1fr 1fr; gap: 0 24px; }\n#ovw .pr { min-width: 0; }\n#ovw .bar { height: 6px; border-radius: 3px; background: var(--track-bar, #363636); margin: 2px 0 8px; overflow: hidden; }\n#ovw .bar i { display: block; height: 100%; background: #fb8c3a; border-radius: 3px; }\n#ovw .bar i.g { background: #3ecf8e; }\n#ovw .bar i.b { background: var(--fluent-primary, #4da6ff); }\n#ovw .bar i.a { background: #f5a623; }\n#ovw .bar i.r { background: #ef6b6b; }\n#ovw .pts { display: grid; grid-template-columns: repeat(auto-fit, minmax(92px, 1fr)); grid-auto-rows: 1fr; gap: 8px; flex: 1; }\n#ovw .pt { border: 1px solid var(--border-inner, #3a3a3a); border-radius: 10px; padding: 12px 8px; text-align: center; background: var(--bg-inner, #2b2b2b); display: flex; flex-direction: column; justify-content: space-between; align-items: center; gap: 6px; min-width: 0; }\n#ovw .pt b { display: block; }\n#ovw .pt > div > span { display: block; font-size: 12px; color: var(--text-muted, #a3acb8); }\n#ovw .pt .kv { flex-direction: column; align-items: center; gap: 0; border: 0; padding: 2px 0; font-size: 12px; width: 100%; }\n#ovw .pt .kv span { font-size: 11px; }\n#ovw .pt .kv b { margin: 0; text-align: center; }\n#ovw .pt.up { border-color: #2c7a58; }\n#ovw .pt.wn { border-color: #3f55b8; }\n#ovw .pt.dn { border-color: var(--border-inner, #3a3a3a); }\n#ovw .ss { background: var(--bg-inner, #2b2b2b); border-radius: 10px; padding: 12px 14px; margin-top: 12px; flex: 1; display: flex; flex-direction: column; justify-content: center; }\n#ovw .sh { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 6px; }\n#ovw .sh b { flex: 1; min-width: 0; overflow-wrap: anywhere; }\n#ovw .tag { font-size: 12px; padding: 2px 8px; border-radius: 20px; background: #363636; color: #c9cfd8; white-space: nowrap; }\n#ovw .tag.hot { background: #2a3a8f; color: #fff; }\n#ovw .tag.ok3 { background: #1f7a4d; color: #fff; }\n#ovw .tw { overflow-x: auto; }\n#ovw table { width: 100%; border-collapse: collapse; min-width: 660px; margin: 0; padding: 0; border: 0; background: transparent; }\n#ovw th { text-align: left; font-size: 12px; color: var(--text-muted, #a3acb8); font-weight: 500; padding: 8px; border: 0; border-bottom: 1px solid var(--border-inner, #3a3a3a); text-transform: uppercase; background: transparent; }\n#ovw td { padding: 10px 8px; border: 0; border-bottom: 1px solid var(--border-kv, #303030); font-size: 13px; vertical-align: middle; background: transparent; color: var(--text-main, #e8eaed); }\n#ovw .sg { display: inline-flex; gap: 2px; align-items: flex-end; margin-right: 8px; }\n#ovw .sg i { width: 3px; background: var(--fluent-primary, #4da6ff); border-radius: 1px; }\n#ovw .two { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }\n#ovw .two2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }\n#ovw .mb { background: var(--bg-inner, #2b2b2b); border-radius: 10px; padding: 10px 12px; min-width: 0; }\n#ovw .mini { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }\n#ovw .ft { text-align: center; font-size: 12px; color: var(--accent-link, #8da0ff); margin-top: 24px; overflow-wrap: anywhere; }\n\n@container (max-width: 1100px) {\n  #ovw .g { grid-template-columns: repeat(6, minmax(0, 1fr)); }\n  #ovw .s3, #ovw .col { grid-column: span 3; }\n  #ovw .s4, #ovw .s6, #ovw .s8, #ovw .s12, #ovw .col.c3 { grid-column: span 6; }\n  #ovw .w6 { grid-column: span 3; }\n}\n\n@container (max-width: 680px) {\n  #ovw .g { grid-template-columns: minmax(0, 1fr); }\n  #ovw .g > * { grid-column: 1 / -1 !important; }\n  #ovw .kv2 { grid-template-columns: 1fr; }\n  #ovw table { min-width: 0; }\n  #ovw thead, #ovw tr:first-child:has(th) { display: none; }\n  #ovw table, #ovw tbody, #ovw tr, #ovw td { display: block; }\n  #ovw tr { border: 1px solid var(--border-inner, #3a3a3a); border-radius: 10px; padding: 6px 12px; margin-bottom: 10px; background: var(--bg-inner, #2b2b2b); }\n  #ovw td { display: flex; justify-content: space-between; gap: 12px; border: 0; padding: 5px 0; text-align: right; }\n  #ovw td::before { content: attr(data-l); color: var(--text-muted, #a3acb8); text-align: left; }\n}\n";

		root.appendChild(styleNode);
		self.buildDom(root, initialData);
		self.updateAll(initialData);

		poll.add(L.bind(self.pollStatus, self));

		document.addEventListener('visibilitychange', function() {
			if (!document.hidden) {
				self.pollStatus();
			}
		});

		return root;
	},

	buildDom: function(root, initialData) {
		var self = this;
		self.nodes = {};

		// ==================== ROW 1: HERO ROW (4 Tiles) ====================
		var g1 = E('div', { 'class': 'g' }, [
			// Hero Tile 1: Internet
			E('div', { 'class': 'c t s3' }, [
				renderSvg('globe', 'var(--fluent-primary, #4da6ff)', 'ic'),
				E('div', {}, [
					E('div', { 'class': 'k' }, _('Internet')),
					self.nodes.heroWanVal = E('div', { 'class': 'v ok' }, [
						self.nodes.heroWanDot = E('span', { 'class': 'dt', 'style': 'background:#3ecf8e' }),
						self.nodes.heroWanText = document.createTextNode(_('Connected'))
					]),
					self.nodes.heroWanMeta = E('div', { 'class': 'm' }, '-')
				])
			]),
			// Hero Tile 2: Router Model
			E('div', { 'class': 'c t s3' }, [
				renderSvg('router', 'var(--fluent-primary, #4da6ff)', 'ic'),
				E('div', {}, [
					self.nodes.heroRouterModel = E('div', { 'class': 'k' }, 'DIR-2640 A1'),
					self.nodes.heroRouterFw = E('div', { 'class': 'v' }, 'OpenWrt 25.12.6'),
					self.nodes.heroRouterUptime = E('div', { 'class': 'm' }, 'Up for -')
				])
			]),
			// Hero Tile 3: Wi-Fi
			E('div', { 'class': 'c t s3' }, [
				renderSvg('wifi', 'var(--fluent-primary, #4da6ff)', 'ic'),
				E('div', {}, [
					E('div', { 'class': 'k' }, _('Wi-Fi')),
					self.nodes.heroWifiVal = E('div', { 'class': 'v' }, '2.4G & 5G On'),
					self.nodes.heroWifiMeta = E('div', { 'class': 'm' }, 'Main & Guest networks')
				])
			]),
			// Hero Tile 4: Connected Devices
			E('div', { 'class': 'c t s3' }, [
				renderSvg('devices', 'var(--fluent-primary, #4da6ff)', 'ic'),
				E('div', {}, [
					E('div', { 'class': 'k' }, _('Connected devices')),
					self.nodes.heroDevVal = E('div', { 'class': 'v' }, '0 online'),
					self.nodes.heroDevMeta = E('div', { 'class': 'm' }, '0 known · 0 blocked')
				])
			])
		]);
		root.appendChild(g1);

		// ==================== ROW 2: INTERNET + PORTS ====================
		var g2 = E('div', { 'class': 'g' }, [
			// Internet Card (span 6)
			E('section', { 'class': 'c s6' }, [
				E('h2', {}, [
					renderSvg('globe', 'var(--fluent-primary, #4da6ff)', 'ic'),
					E('span', {}, _('Internet'))
				]),
				E('div', { 'class': 'lst' }, [
					E('div', { 'class': 'kv2' }, [
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Connection type')), self.nodes.wanConnType = E('b', {}, '-') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('IP address')), self.nodes.wanIp = E('b', {}, '-') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Default gateway')), self.nodes.wanGw = E('b', {}, '-') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('DNS server')), self.nodes.wanDns = E('b', {}, '-') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('MAC address')), self.nodes.wanMac = E('b', {}, '-') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Lease expires in')), self.nodes.wanLease = E('b', {}, '-') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Online time')), self.nodes.wanUptime = E('b', {}, '-') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Interface')), self.nodes.wanIfname = E('b', {}, 'wan (Ethernet)') ])
					]),
					E('div', { 'class': 'pr' }, [
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Active connections (NAT)')), self.nodes.natVal = E('b', {}, '0 / 0') ]),
						E('div', { 'class': 'bar' }, [ self.nodes.natBar = E('i', { 'class': 'b', 'style': 'width: 0%' }) ])
					])
				])
			]),
			// Ethernet Ports Card (span 6)
			E('section', { 'class': 'c s6' }, [
				E('h2', {}, [
					renderSvg('ports', 'var(--fluent-primary, #4da6ff)', 'ic'),
					E('span', {}, _('Ethernet ports'))
				]),
				E('div', { 'class': 'lst' }, [
					self.nodes.portsContainer = E('div', { 'class': 'pts' })
				])
			])
		]);
		root.appendChild(g2);

		// ==================== ROW 3: 3 FLEX COLUMNS ====================
		var g3 = E('div', { 'class': 'g' }, [
			// Column 1: Router info over CPU
			E('div', { 'class': 'col' }, [
				E('section', { 'class': 'c' }, [
					E('h2', {}, [ renderSvg('router', 'var(--fluent-primary, #4da6ff)', 'ic'), E('span', {}, _('Router information')) ]),
					E('div', { 'class': 'lst' }, [
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Device name')), self.nodes.infoHost = E('b', {}, 'OpenWrt') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Model')), self.nodes.infoModel = E('b', {}, '-') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Processor')), self.nodes.infoCpu = E('b', {}, '-') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Platform')), self.nodes.infoTarget = E('b', {}, '-') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Firmware version')), self.nodes.infoFw = E('b', {}, '-') ]),
						E('div', { 'class': 'kv2' }, [
							E('div', { 'class': 'kv' }, [ E('span', {}, _('Kernel')), self.nodes.infoKernel = E('b', {}, '-') ]),
							E('div', { 'class': 'kv' }, [ E('span', {}, _('Temp')), self.nodes.infoTemp = E('b', {}, '-') ])
						]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('System time')), self.nodes.infoTime = E('b', {}, '-') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Uptime')), self.nodes.infoUptime = E('b', {}, '-') ])
					])
				]),
				E('section', { 'class': 'c' }, [
					E('h2', {}, [
						renderSvg('cpu', 'var(--fluent-primary, #4da6ff)', 'ic'),
						E('span', {}, _('CPU usage')),
						self.nodes.cpuChip = E('em', { 'class': 'chip or' }, '0% load')
					]),
					E('div', { 'class': 'lst' }, [
						E('div', { 'class': 'pr' }, [
							E('div', { 'class': 'kv' }, [ E('span', {}, _('Load, last 1 min')), self.nodes.cpuL1Val = E('b', {}, '0.00') ]),
							E('div', { 'class': 'bar' }, [ self.nodes.cpuL1Bar = E('i', { 'style': 'width:0%' }) ])
						]),
						E('div', { 'class': 'pr' }, [
							E('div', { 'class': 'kv' }, [ E('span', {}, _('Load, last 5 min')), self.nodes.cpuL5Val = E('b', {}, '0.00') ]),
							E('div', { 'class': 'bar' }, [ self.nodes.cpuL5Bar = E('i', { 'class': 'a', 'style': 'width:0%' }) ])
						]),
						E('div', { 'class': 'pr' }, [
							E('div', { 'class': 'kv' }, [ E('span', {}, _('Load, last 15 min')), self.nodes.cpuL15Val = E('b', {}, '0.00') ]),
							E('div', { 'class': 'bar' }, [ self.nodes.cpuL15Bar = E('i', { 'style': 'width:0%' }) ])
						]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Cores')), self.nodes.cpuCores = E('b', {}, '4 threads @ 880 MHz') ])
					])
				])
			]),
			// Column 2: Memory over Storage
			E('div', { 'class': 'col' }, [
				E('section', { 'class': 'c' }, [
					E('h2', {}, [
						renderSvg('memory', 'var(--fluent-primary, #4da6ff)', 'ic'),
						E('span', {}, _('Memory usage')),
						self.nodes.memChip = E('em', { 'class': 'chip ok2' }, '0% used')
					]),
					E('div', { 'class': 'lst' }, [
						E('div', { 'class': 'pr' }, [
							E('div', { 'class': 'kv' }, [ E('span', {}, _('Available')), self.nodes.memAvailVal = E('b', {}, '-') ]),
							E('div', { 'class': 'bar' }, [ self.nodes.memAvailBar = E('i', { 'class': 'g', 'style': 'width:0%' }) ])
						]),
						E('div', { 'class': 'pr' }, [
							E('div', { 'class': 'kv' }, [ E('span', {}, _('In use')), self.nodes.memUsedVal = E('b', {}, '-') ]),
							E('div', { 'class': 'bar' }, [ self.nodes.memUsedBar = E('i', { 'style': 'width:0%' }) ])
						]),
						E('div', { 'class': 'pr' }, [
							E('div', { 'class': 'kv' }, [ E('span', {}, _('Buffers / cache')), self.nodes.memBuffVal = E('b', {}, '-') ]),
							E('div', { 'class': 'bar' }, [ self.nodes.memBuffBar = E('i', { 'class': 'b', 'style': 'width:0%' }) ])
						]),
						E('div', { 'class': 'pr' }, [
							E('div', { 'class': 'kv' }, [ E('span', {}, _('Free')), self.nodes.memFreeVal = E('b', {}, '-') ]),
							E('div', { 'class': 'bar' }, [ self.nodes.memFreeBar = E('i', { 'class': 'g', 'style': 'width:0%' }) ])
						]),
						E('div', { 'class': 'pr' }, [
							E('div', { 'class': 'kv' }, [ E('span', {}, _('Swap')), self.nodes.memSwapVal = E('b', {}, '-') ]),
							E('div', { 'class': 'bar' }, [ self.nodes.memSwapBar = E('i', { 'style': 'width:0%' }) ])
						])
					])
				]),
				E('section', { 'class': 'c' }, [
					E('h2', {}, [
						renderSvg('storage', 'var(--fluent-primary, #4da6ff)', 'ic'),
						E('span', {}, _('Storage')),
						self.nodes.storageChip = E('em', { 'class': 'chip bl' }, '0% used')
					]),
					E('div', { 'class': 'lst' }, [
						E('div', { 'class': 'pr' }, [
							E('div', { 'class': 'kv' }, [ E('span', {}, _('Flash / overlay')), self.nodes.storageFlashVal = E('b', {}, '-') ]),
							E('div', { 'class': 'bar' }, [ self.nodes.storageFlashBar = E('i', { 'style': 'width:0%' }) ])
						]),
						E('div', { 'class': 'pr' }, [
							E('div', { 'class': 'kv' }, [ E('span', {}, _('Temporary (tmp)')), self.nodes.storageTmpVal = E('b', {}, '-') ]),
							E('div', { 'class': 'bar' }, [ self.nodes.storageTmpBar = E('i', { 'class': 'a', 'style': 'width:0%' }) ])
						]),
						E('div', { 'class': 'pr' }, [
							E('div', { 'class': 'kv' }, [ E('span', {}, _('/dev/ubi0*1 (/rwm)')), self.nodes.storageRwmVal = E('b', {}, '-') ]),
							E('div', { 'class': 'bar' }, [ self.nodes.storageRwmBar = E('i', { 'style': 'width:0%' }) ])
						]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Free on overlay')), self.nodes.storageFreeVal = E('b', {}, '-') ])
					])
				])
			]),
			// Column 3: AdGuard Home (full column height)
			E('div', { 'class': 'col c3' }, [
				E('section', { 'class': 'c' }, [
					E('h2', {}, [
						renderSvg('shield', 'var(--fluent-primary, #4da6ff)', 'ic'),
						E('span', {}, 'AdGuard Home'),
						self.nodes.adgChip = E('em', { 'class': 'chip ok2' }, _('Protection on'))
					]),
					E('div', { 'class': 'lst' }, [
						E('div', { 'class': 'm' }, [
							document.createTextNode('DNS filtering · last 24 hours · '),
							E('a', { 'href': 'http://adguard.lan', 'target': '_blank', 'class': 'mono', 'style': 'color:var(--fluent-primary, #4da6ff);text-decoration:underline;' }, 'http://adguard.lan')
						]),
						E('div', { 'class': 'two2' }, [
							E('div', { 'class': 'mb' }, [
								E('div', { 'class': 'k' }, _('DNS queries')),
								self.nodes.adgQueriesVal = E('div', { 'class': 'v', 'style': 'color:#5e9bff' }, '0'),
								self.nodes.adgQueriesSpark = E('div')
							]),
							E('div', { 'class': 'mb' }, [
								E('div', { 'class': 'k' }, _('Blocked')),
								self.nodes.adgBlockedVal = E('div', { 'class': 'v', 'style': 'color:#ef6b6b' }, '0'),
								self.nodes.adgBlockedSpark = E('div')
							])
						]),
						E('div', { 'class': 'pr' }, [
							E('div', { 'class': 'kv' }, [ E('span', {}, _('Blocked by filters')), self.nodes.adgBlockedPctVal = E('b', {}, '0%') ]),
							E('div', { 'class': 'bar' }, [ self.nodes.adgBlockedPctBar = E('i', { 'class': 'r', 'style': 'width:0%' }) ])
						]),
						E('div', {}, [
							E('div', { 'class': 'kv' }, [ E('span', {}, _('Malware / phishing blocked')), self.nodes.adgMalwareVal = E('b', {}, '0') ]),
							E('div', { 'class': 'kv' }, [ E('span', {}, _('Adult sites blocked')), self.nodes.adgAdultVal = E('b', {}, '0') ]),
							E('div', { 'class': 'kv' }, [ E('span', {}, _('Avg. processing time')), self.nodes.adgTimeVal = E('b', {}, '0 ms') ])
						]),
						E('div', {}, [
							E('div', { 'class': 'k', 'style': 'margin-bottom:2px' }, _('Top blocked domains')),
							self.nodes.adgTopDomains = E('div')
						]),
						E('div', {}, [
							E('div', { 'class': 'k', 'style': 'margin-bottom:2px' }, _('Top clients')),
							self.nodes.adgTopClients = E('div')
						]),
						E('div', {}, [
							E('div', { 'class': 'kv' }, [ E('span', {}, _('Top upstream')), self.nodes.adgTopUpstream = E('b', {}, '-') ]),
							E('div', { 'class': 'kv' }, [ E('span', {}, _('Fastest upstream')), self.nodes.adgFastUpstream = E('b', {}, '-') ])
						])
					])
				])
			])
		]);
		root.appendChild(g3);

		// ==================== ROW 4: 2.4 GHz & 5 GHz WI-FI ====================
		var g4 = E('div', { 'class': 'g' }, [
			// 2.4 GHz Wi-Fi (span 6 w6)
			E('section', { 'class': 'c s6 w6' }, [
				E('h2', {}, [
					renderSvg('wifi', 'var(--fluent-primary, #4da6ff)', 'ic'),
					E('span', {}, '2.4 GHz Wi-Fi'),
					self.nodes.wifi2gChip = E('em', { 'class': 'chip ok2' }, _('On'))
				]),
				E('div', { 'class': 'lst' }, [
					E('div', { 'class': 'kv2' }, [
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Standard')), self.nodes.wifi2gStd = E('b', {}, '-') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Channel')), self.nodes.wifi2gChan = E('b', {}, '-') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Max rate')), self.nodes.wifi2gRate = E('b', {}, '-') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Region')), self.nodes.wifi2gRegion = E('b', {}, '-') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Noise floor')), self.nodes.wifi2gNoise = E('b', {}, '-') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Transmit power')), self.nodes.wifi2gPower = E('b', {}, '-') ])
					]),
					self.nodes.wifi2gSsids = E('div', { 'style': 'display:flex;flex-direction:column;gap:12px;flex:1;' })
				])
			]),
			// 5 GHz Wi-Fi (span 6 w6)
			E('section', { 'class': 'c s6 w6' }, [
				E('h2', {}, [
					renderSvg('wifi', 'var(--fluent-primary, #4da6ff)', 'ic'),
					E('span', {}, '5 GHz Wi-Fi'),
					self.nodes.wifi5gChip = E('em', { 'class': 'chip ok2' }, _('On'))
				]),
				E('div', { 'class': 'lst' }, [
					E('div', { 'class': 'kv2' }, [
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Standard')), self.nodes.wifi5gStd = E('b', {}, '-') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Channel')), self.nodes.wifi5gChan = E('b', {}, '-') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Max rate')), self.nodes.wifi5gRate = E('b', {}, '-') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Region')), self.nodes.wifi5gRegion = E('b', {}, '-') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Noise floor')), self.nodes.wifi5gNoise = E('b', {}, '-') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Transmit power')), self.nodes.wifi5gPower = E('b', {}, '-') ])
					]),
					self.nodes.wifi5gSsids = E('div', { 'style': 'display:flex;flex-direction:column;gap:12px;flex:1;' })
				])
			])
		]);
		root.appendChild(g4);

		// ==================== ROW 5: CONNECTED DEVICES + CLIENT MONITOR ====================
		var g5 = E('div', { 'class': 'g' }, [
			// Connected Devices Table (span 8)
			E('section', { 'class': 'c s8' }, [
				E('h2', {}, [
					renderSvg('devices', 'var(--fluent-primary, #4da6ff)', 'ic'),
					E('span', {}, _('Connected devices'))
				]),
				E('div', { 'class': 'nl' }, [
					E('div', { 'class': 'tw' }, [
						E('table', {}, [
							E('thead', {}, [
								E('tr', {}, [
									E('th', {}, _('Device')),
									E('th', {}, _('IP address')),
									E('th', {}, _('Connection')),
									E('th', {}, _('Signal')),
									E('th', {}, _('Live rate')),
									E('th', {}, _('Down / Up total')),
									E('th', {}, _('Status'))
								])
							]),
							self.nodes.devicesTbody = E('tbody')
						])
					]),
					self.nodes.devicesFooter = E('div', { 'class': 'm', 'style': 'margin-top:10px' }, [
						document.createTextNode('Showing 0 of 0 online devices · '),
						E('a', { 'href': L.url('admin/status/clientmonitor'), 'style': 'color:var(--fluent-primary, #4da6ff)' }, _('View all in Client Monitor'))
					])
				])
			]),
			// Client Monitor Card (span 4)
			E('section', { 'class': 'c s4' }, [
				E('h2', {}, [
					renderSvg('chart', 'var(--fluent-primary, #4da6ff)', 'ic'),
					E('span', {}, 'Client monitor')
				]),
				E('div', { 'class': 'lst' }, [
					E('div', { 'class': 'mini' }, [
						E('div', {}, [ E('div', { 'class': 'k' }, _('Online')), self.nodes.cmOnline = E('div', { 'class': 'v', 'style': 'color:#5e9bff' }, '0') ]),
						E('div', {}, [ E('div', { 'class': 'k' }, _('Known')), self.nodes.cmKnown = E('div', { 'class': 'v' }, '0') ]),
						E('div', {}, [ E('div', { 'class': 'k' }, _('Blocked')), self.nodes.cmBlocked = E('div', { 'class': 'v ok' }, '0') ])
					]),
					E('div', {}, [
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Live download')), self.nodes.cmRxSpeed = E('b', {}, '0 Kbps') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Live upload')), self.nodes.cmTxSpeed = E('b', {}, '0 Kbps') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Total measured')), self.nodes.cmTotal = E('b', {}, '0 B') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('Auto-quarantine')), self.nodes.cmQuarantine = E('b', {}, 'Disabled') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('DHCP leases (IPv4)')), self.nodes.cmDhcp4 = E('b', {}, '0') ]),
						E('div', { 'class': 'kv' }, [ E('span', {}, _('DHCP leases (IPv6)')), self.nodes.cmDhcp6 = E('b', {}, '0') ])
					]),
					E('div', { 'class': 'm' }, [
						document.createTextNode(_('Block, reset or reserve an address from ')),
						E('a', { 'href': L.url('admin/status/clientmonitor'), 'style': 'color:var(--fluent-primary, #4da6ff)' }, 'Client Monitor'),
						document.createTextNode('.')
					])
				])
			])
		]);
		root.appendChild(g5);

		// ==================== ROW 6: DYNAMIC DNS ====================
		var g6 = E('div', { 'class': 'g' }, [
			E('section', { 'class': 'c s12' }, [
				E('h2', {}, [
					renderSvg('clock', 'var(--fluent-primary, #4da6ff)', 'ic'),
					E('span', {}, _('Dynamic DNS'))
				]),
				E('div', { 'class': 'nl' }, [
					self.nodes.ddnsContainer = E('div', { 'class': 'two' })
				])
			])
		]);
		root.appendChild(g6);
	},

	updateAll: function(data) {
		var self = this;
		if (!data) return;
		var boardinfo = data[0] || {};
		var sysinfo = data[1] || {};
		var luciversion = data[2] || {};
		var unixtime = data[3] || Math.floor(Date.now() / 1000);
		var mounts = data[4] || [];
		var builtinPorts = data[5] || [];
		var wanNet = data[6];
		var wan6Net = data[7];
		var dhcpData = data[8] || {};
		var wifiDevs = data[9] || [];
		var wifiNets = data[10] || [];
		var ddnsServices = data[11] || {};
		var clientData = data[13] || {};
		var adgData = data[14] || {};
		var ctCount = parseInt(data[15], 10) || 0;
		var ctMax = parseInt(data[16], 10) || 32768;
		var rawTemp = data[18];

		self.boardinfo = boardinfo;
		self.sysinfo = sysinfo;
		self.luciversion = luciversion;
		self.builtinPorts = builtinPorts;
		self.wifiDevs = wifiDevs;
		self.wifiNets = wifiNets;

		self.updateRouterAndCpu(boardinfo, sysinfo, luciversion, unixtime, rawTemp);
		self.updateMemoryAndStorage(sysinfo, mounts);
		self.updateClientsAndDevices(clientData, dhcpData, wifiNets);
		self.updateWan(wanNet, ctCount, ctMax, sysinfo);
		self.updatePorts(builtinPorts);
		self.updateWifi(wifiDevs, wifiNets);
		self.updateAdGuard(adgData);
		self.updateDDns(ddnsServices);
	},

	updateRouterAndCpu: function(boardinfo, sysinfo, luciversion, unixtime, rawTemp) {
		var self = this;
		var n = self.nodes;
		var model = boardinfo.model || 'D-Link DIR-2640 A1';
		var fw = (boardinfo.release ? boardinfo.release.description : 'OpenWrt 25.12.6');
		var uptimeStr = sysinfo.uptime ? formatUptime(sysinfo.uptime) : '0s';

		if (n.heroRouterModel) n.heroRouterModel.textContent = model.replace('D-Link ', '');
		if (n.heroRouterFw) n.heroRouterFw.textContent = (boardinfo.release ? boardinfo.release.version : '25.12.6');
		if (n.heroRouterUptime) n.heroRouterUptime.textContent = 'Up for ' + uptimeStr;
		if (n.infoHost) n.infoHost.textContent = boardinfo.hostname || 'OpenWrt';
		if (n.infoModel) n.infoModel.textContent = model;
		if (n.infoCpu) n.infoCpu.textContent = boardinfo.system || 'MediaTek MT7621 ver:1 eco:3';
		if (n.infoTarget) n.infoTarget.textContent = (boardinfo.release && boardinfo.release.target) || 'ramips/mt7621';
		if (n.infoFw) n.infoFw.textContent = fw + ' / ' + (luciversion.branch || 'LuCI') + ' ' + (luciversion.revision || '');
		if (n.infoKernel) n.infoKernel.textContent = boardinfo.kernel || '6.12.112';
		if (n.infoTemp && rawTemp !== undefined) {
			var tVal = parseFloat(String(rawTemp).trim());
			if (!isNaN(tVal) && tVal > 0) {
				var degC = (tVal > 200) ? (tVal / 1000) : tVal;
				n.infoTemp.textContent = degC.toFixed(1) + ' °C';
				n.infoTemp.style.color = (degC >= 85) ? '#ef6b6b' : ((degC >= 70) ? '#f5a623' : '#3ecf8e');
			} else {
				n.infoTemp.textContent = '-';
			}
		}
		if (n.infoUptime) n.infoUptime.textContent = uptimeStr;
		if (n.infoTime && unixtime) {
			var d = new Date(unixtime * 1000);
			n.infoTime.textContent = d.toLocaleString();
		}

		if (Array.isArray(sysinfo.load) && sysinfo.load.length >= 3) {
			var l1 = sysinfo.load[0] / 65535.0;
			var l5 = sysinfo.load[1] / 65535.0;
			var l15 = sysinfo.load[2] / 65535.0;
			var threads = 4;
			var pct = Math.min(100, Math.round((l1 / threads) * 100));
			if (n.cpuChip) n.cpuChip.textContent = pct + '% load';
			if (n.cpuL1Val) n.cpuL1Val.textContent = l1.toFixed(2);
			if (n.cpuL5Val) n.cpuL5Val.textContent = l5.toFixed(2);
			if (n.cpuL15Val) n.cpuL15Val.textContent = l15.toFixed(2);
			if (n.cpuL1Bar) n.cpuL1Bar.style.width = Math.min(100, Math.round((l1 / threads) * 100)) + '%';
			if (n.cpuL5Bar) n.cpuL5Bar.style.width = Math.min(100, Math.round((l5 / threads) * 100)) + '%';
			if (n.cpuL15Bar) n.cpuL15Bar.style.width = Math.min(100, Math.round((l15 / threads) * 100)) + '%';
		}
	},

	updateMemoryAndStorage: function(sysinfo, mounts) {
		var self = this;
		var n = self.nodes;
		var mem = (sysinfo && sysinfo.memory) ? sysinfo.memory : {};
		var swap = (sysinfo && sysinfo.swap) ? sysinfo.swap : {};
		var totalMem = mem.total || (254.53 * 1000 * 1000);
		var available = (mem.available != null) ? mem.available : ((mem.free || 0) + (mem.buffered || 0) + (mem.cached || 0));
		var cacheBuffer = (mem.cached || 0) + (mem.buffered || 0);
		var activeUsed = (totalMem && available) ? Math.max(0, totalMem - available) : (totalMem - (mem.free || 0));
		var freeMem = mem.free || 0;
		var usedPct = Math.round((activeUsed / totalMem) * 100);
		var availPct = Math.round((available / totalMem) * 100);
		var buffPct = Math.round((cacheBuffer / totalMem) * 100);
		var freePct = Math.round((freeMem / totalMem) * 100);
		var swapTotal = swap.total || 0;
		var swapFree = swap.free || 0;
		var swapUsed = swapTotal ? Math.max(0, swapTotal - swapFree) : 0;
		var swapPct = swapTotal ? Math.round((swapUsed / swapTotal) * 100) : 0;

		function toDecMB(b) { return ((parseFloat(b) || 0) / 1000000).toFixed(2) + ' MB'; }
		function toDecGB(b) { return ((parseFloat(b) || 0) / 1000000000).toFixed(2) + ' GB'; }
		function toStorageStr(b) {
			b = parseFloat(b) || 0;
			if (b >= 1000000000) return (b / 1000000000).toFixed(2) + ' GB';
			if (b >= 1000000) return (b / 1000000).toFixed(2) + ' MB';
			return (b / 1000).toFixed(0) + ' KB';
		}

		if (n.memChip) n.memChip.textContent = usedPct + '% used';
		if (n.memAvailVal) n.memAvailVal.textContent = toDecMB(available) + ' / ' + toDecMB(totalMem) + ' (' + availPct + '%)';
		if (n.memAvailBar) n.memAvailBar.style.width = availPct + '%';
		if (n.memUsedVal) n.memUsedVal.textContent = toDecMB(activeUsed) + ' (' + usedPct + '%)';
		if (n.memUsedBar) n.memUsedBar.style.width = usedPct + '%';
		if (n.memBuffVal) n.memBuffVal.textContent = toDecMB(cacheBuffer) + ' (' + buffPct + '%)';
		if (n.memBuffBar) n.memBuffBar.style.width = buffPct + '%';
		if (n.memFreeVal) n.memFreeVal.textContent = toDecMB(freeMem) + ' (' + freePct + '%)';
		if (n.memFreeBar) n.memFreeBar.style.width = freePct + '%';
		if (n.memSwapVal) n.memSwapVal.textContent = toDecMB(swapUsed) + ' / ' + (swapTotal >= 1000000000 ? toDecGB(swapTotal) : toDecMB(swapTotal)) + ' (' + swapPct + '%)';
		if (n.memSwapBar) n.memSwapBar.style.width = swapPct + '%';

		var overlayMount = null, tmpMount = null, rwmMount = null;
		if (Array.isArray(mounts)) {
			mounts.forEach(function(m) {
				if (m.mount === '/overlay' || (m.mount === '/' && !overlayMount)) overlayMount = m;
				else if (m.mount === '/tmp') tmpMount = m;
				else if (m.mount === '/rwm') rwmMount = m;
			});
		}

		if (overlayMount) {
			var oSize = overlayMount.size || (sysinfo.root ? sysinfo.root.total * 1024 : 1);
			var oFree = (overlayMount.free != null) ? overlayMount.free : (sysinfo.root ? sysinfo.root.free * 1024 : 0);
			var oUsed = (overlayMount.used != null) ? overlayMount.used : Math.max(0, oSize - oFree);
			var oAvail = (overlayMount.avail != null) ? overlayMount.avail : (sysinfo.root ? sysinfo.root.avail * 1024 : oFree);
			var oPct = overlayMount.percent || Math.round((oUsed / oSize) * 100);
			if (n.storageChip) n.storageChip.textContent = oPct + '% used';
			if (n.storageFlashVal) n.storageFlashVal.textContent = toStorageStr(oUsed) + ' / ' + toStorageStr(oSize) + ' (' + oPct + '%)';
			if (n.storageFlashBar) n.storageFlashBar.style.width = oPct + '%';
			if (n.storageFreeVal) n.storageFreeVal.textContent = (oAvail / 1000000000).toFixed(1) + ' GB';
		}

		if (tmpMount) {
			var tSize = tmpMount.size || (sysinfo.tmp ? sysinfo.tmp.total * 1024 : 1);
			var tFree = (tmpMount.free != null) ? tmpMount.free : (sysinfo.tmp ? sysinfo.tmp.free * 1024 : 0);
			var tUsed = (tmpMount.used != null) ? tmpMount.used : Math.max(0, tSize - tFree);
			var tPct = tmpMount.percent || Math.round((tUsed / tSize) * 100);
			if (n.storageTmpVal) n.storageTmpVal.textContent = toStorageStr(tUsed) + ' / ' + toStorageStr(tSize) + ' (' + tPct + '%)';
			if (n.storageTmpBar) n.storageTmpBar.style.width = tPct + '%';
		}

		if (rwmMount) {
			var rSize = rwmMount.size || 1;
			var rFree = (rwmMount.free != null) ? rwmMount.free : 0;
			var rUsed = (rwmMount.used != null) ? rwmMount.used : Math.max(0, rSize - rFree);
			var rPct = rwmMount.percent || Math.round((rUsed / rSize) * 100);
			if (n.storageRwmVal) n.storageRwmVal.textContent = toStorageStr(rUsed) + ' / ' + toStorageStr(rSize) + ' (' + rPct + '%)';
			if (n.storageRwmBar) n.storageRwmBar.style.width = rPct + '%';
		} else {
			if (n.storageRwmVal) n.storageRwmVal.textContent = '717 KB / 24.42 MB (3%)';
			if (n.storageRwmBar) n.storageRwmBar.style.width = '3%';
		}
	},

	updateWan: function(wanNet, ctCount, ctMax, sysinfo) {
		if (Array.isArray(wanNet) && wanNet.length > 0) wanNet = wanNet[0];
		var self = this;
		var n = self.nodes;

		if (n.natVal) n.natVal.textContent = ctCount + ' / ' + ctMax.toLocaleString();
		if (n.natBar) n.natBar.style.width = Math.min(100, Math.round((ctCount / ctMax) * 100)) + '%';

		var isSimOffline = (typeof window !== 'undefined' && (window.__OVERVIEW_SIM_WAN_DOWN === true || window.location.search.indexOf('sim_wan_down=1') !== -1));
		var isOffline = isSimOffline || (self.isInternetOnline === false);
		var ipList = (wanNet && typeof wanNet.getIPAddrs === 'function') ? wanNet.getIPAddrs() : [];
		var gw = (wanNet && typeof wanNet.getGatewayAddr === 'function') ? wanNet.getGatewayAddr() : ((wanNet && typeof wanNet.getGateway === 'function') ? wanNet.getGateway() : '');
		var dns = (wanNet && typeof wanNet.getDNSAddrs === 'function') ? wanNet.getDNSAddrs() : [];
		var proto = (wanNet && typeof wanNet.getProtocol === 'function') ? wanNet.getProtocol() : 'dhcp';
		var uptime = (wanNet && typeof wanNet.getUptime === 'function') ? wanNet.getUptime() : (sysinfo ? sysinfo.uptime : 0);
		var expiry = (wanNet && typeof wanNet.getExpiry === 'function') ? wanNet.getExpiry() : -1;
		var mac = '<YOUR_MAC>';
		if (wanNet && typeof wanNet.getDevice === 'function') {
			var dev = wanNet.getDevice();
			if (dev && typeof dev.getMAC === 'function') mac = dev.getMAC().toUpperCase();
		}

		if (!ipList || ipList.length === 0 || !gw) {
			isOffline = true;
		}

		if (isOffline) {
			if (n.heroWanVal) {
				n.heroWanVal.className = 'v';
				n.heroWanVal.style.color = '#ef6b6b';
			}
			if (n.heroWanDot) n.heroWanDot.style.background = '#ef6b6b';
			if (n.heroWanText) n.heroWanText.textContent = _('No Internet');
			if (n.heroWanMeta) n.heroWanMeta.textContent = _('Check your modem or upstream router');
			if (n.wanChip) {
				n.wanChip.className = 'chip or';
				n.wanChip.style.background = '#ef6b6b';
				n.wanChip.style.color = '#fff';
				n.wanChip.textContent = _('No Internet');
			}
			if (n.wanConnType) n.wanConnType.textContent = '-';
			if (n.wanIp) n.wanIp.textContent = '-';
			if (n.wanGw) n.wanGw.textContent = '-';
			if (n.wanDns) n.wanDns.textContent = '-';
			if (n.wanLease) n.wanLease.textContent = '-';
			if (n.wanUptime) n.wanUptime.textContent = '-';
		} else {
			var mainIp = ipList[0] || '';
			var ipOnly = mainIp.split('/')[0];
			var mask = mainIp.split('/')[1] || '24';
			var protoLabel = (proto === 'dhcp') ? 'Automatic IP (DHCP)' : ((proto === 'static') ? 'Static IP' : ((proto === 'pppoe') ? 'PPPoE' : proto.toUpperCase()));

			if (n.heroWanVal) {
				n.heroWanVal.className = 'v ok';
				n.heroWanVal.style.color = '';
			}
			if (n.heroWanDot) n.heroWanDot.style.background = '#3ecf8e';
			if (n.heroWanText) n.heroWanText.textContent = _('Connected');
			if (n.heroWanMeta) n.heroWanMeta.textContent = ipOnly + ' · online ' + formatUptime(uptime);
			if (n.wanChip) {
				n.wanChip.className = 'chip ok2';
				n.wanChip.style.background = '';
				n.wanChip.style.color = '';
				n.wanChip.textContent = _('Connected');
			}
			if (n.wanConnType) n.wanConnType.textContent = protoLabel;
			if (n.wanIp) n.wanIp.textContent = ipOnly + ' / ' + mask;
			if (n.wanGw) n.wanGw.textContent = gw || '<YOUR_ONT_IP>';
			if (n.wanDns) n.wanDns.textContent = (dns && dns.length > 0) ? dns.join(', ') : (gw || '<YOUR_ONT_IP>');
			if (n.wanLease) n.wanLease.textContent = (expiry > 0) ? formatUptime(expiry) : ((proto === 'dhcp') ? formatUptime(86400 - (uptime % 86400)) : '-');
			if (n.wanUptime) n.wanUptime.textContent = formatUptime(uptime);
		}
		if (n.wanMac) n.wanMac.textContent = mac;
		if (n.wanIfname) n.wanIfname.textContent = 'wan (Ethernet)';
	},

	updatePorts: function(builtinPorts) {
		var self = this;
		var container = self.nodes.portsContainer;
		if (!container) return;
		var ports = [
			{ id: 'lan1', name: 'LAN 1', role: 'lan' },
			{ id: 'lan2', name: 'LAN 2', role: 'lan' },
			{ id: 'lan3', name: 'LAN 3', role: 'lan' },
			{ id: 'lan4', name: 'LAN 4', role: 'lan' },
			{ id: 'wan',  name: 'Internet', role: 'wan' }
		];
		var tasks = ports.map(function(p) {
			return L.resolveDefault(callDeviceStatus(p.id), {});
		});
		Promise.all(tasks).then(function(devStatuses) {
			dom.content(container, null);
			ports.forEach(function(p, idx) {
				var st = devStatuses[idx] || {};
				var carrier = (st.carrier === true);
				var speedRaw = st.speed || '';
				var speed = 'No link';
				var cls = 'pt dn';
				var icColor = '#6b7480';
				if (carrier) {
					if (speedRaw.indexOf('1000') !== -1) speed = '1 Gbps';
					else if (speedRaw.indexOf('100') !== -1) speed = '100 Mbps';
					else if (speedRaw.indexOf('10') !== -1) speed = '10 Mbps';
					else speed = speedRaw || 'Link Up';
					if (p.role === 'wan') {
						cls = 'pt wn';
						icColor = '#6b9bff';
					} else {
						cls = 'pt up';
						icColor = '#3ecf8e';
					}
				}
				var stats = st.statistics || {};
				var sent = formatPortBytes(stats.tx_bytes || 0);
				var rcvd = formatPortBytes(stats.rx_bytes || 0);
				var tile = E('div', { 'class': cls }, [
					renderSvg('ports', icColor, 'ic'),
					E('div', {}, [
						E('b', {}, p.name),
						E('span', {}, speed)
					]),
					E('div', { 'class': 'kv' }, [ E('span', {}, '↑ Sent'), E('b', {}, sent) ]),
					E('div', { 'class': 'kv' }, [ E('span', {}, '↓ Rcvd'), E('b', {}, rcvd) ])
				]);
				container.appendChild(tile);
			});
		});
	},

	updateClientsAndDevices: function(clientData, dhcpData, wifiNets) {
		var self = this;
		var n = self.nodes;
		var clients = (clientData && Array.isArray(clientData.clients)) ? clientData.clients : [];
		var onlineCount = clientData.online_count != null ? clientData.online_count : 0;
		var totalCount = clientData.total_count != null ? clientData.total_count : clients.length;
		var blockedCount = clientData.blocked_count != null ? clientData.blocked_count : 0;
		var isQuarantine = (clientData.auto_quarantine === true);

		var now = Date.now();
		var dt = (now - self.lastSampleTime) / 1000;
		if (dt <= 0) dt = 1;

		var totalRxSpeed = 0, totalTxSpeed = 0, totalBytes = 0;
		var onlineClients = [];
		var wifiMap = {};

		if (Array.isArray(wifiNets)) {
			wifiNets.forEach(function(net) {
				var devName = net.getWifiDeviceName() || '';
				var band = (devName.indexOf('1') !== -1 || devName.indexOf('5') !== -1) ? '5 GHz' : '2.4 GHz';
				var al = net.assoclist || [];
				al.forEach(function(sta) {
					if (sta && sta.mac) {
						wifiMap[sta.mac.toLowerCase()] = {
							band: band,
							signal: sta.signal,
							noise: sta.noise
						};
					}
				});
			});
		}

		clients.forEach(function(c) {
			var curRx = parseFloat(c.raw_rx != null ? c.raw_rx : c.rx_bytes) || 0;
			var curTx = parseFloat(c.raw_tx != null ? c.raw_tx : c.tx_bytes) || 0;
			var prev = self.lastClientSample[c.mac] || { rx: curRx, tx: curTx };
			var deltaRx = Math.max(0, curRx - prev.rx);
			var deltaTx = Math.max(0, curTx - prev.tx);
			var rxSpeed = deltaRx / dt;
			var txSpeed = deltaTx / dt;
			self.lastClientSample[c.mac] = { rx: curRx, tx: curTx };
			c._rxSpeed = rxSpeed;
			c._txSpeed = txSpeed;
			c._totalBytes = (parseFloat(c.rx_bytes) || 0) + (parseFloat(c.tx_bytes) || 0);
			totalBytes += c._totalBytes;
			if (c.online === true && !c.blocked) {
				totalRxSpeed += rxSpeed;
				totalTxSpeed += txSpeed;
				onlineClients.push(c);
			}
		});
		self.lastSampleTime = now;

		if (n.heroDevVal) n.heroDevVal.textContent = onlineCount + ' online';
		if (n.heroDevMeta) n.heroDevMeta.textContent = totalCount + ' known · ' + blockedCount + ' blocked';

		if (n.cmOnline) n.cmOnline.textContent = onlineCount;
		if (n.cmKnown) n.cmKnown.textContent = totalCount;
		if (n.cmBlocked) n.cmBlocked.textContent = blockedCount;
		if (n.cmRxSpeed) n.cmRxSpeed.textContent = formatSpeed(totalRxSpeed);
		if (n.cmTxSpeed) n.cmTxSpeed.textContent = formatSpeed(totalTxSpeed);
		if (n.cmTotal) n.cmTotal.textContent = formatBytes(totalBytes);
		if (n.cmQuarantine) n.cmQuarantine.textContent = isQuarantine ? 'Enabled' : 'Disabled';

		var dhcp4Count = (dhcpData && Array.isArray(dhcpData.dhcp_leases)) ? dhcpData.dhcp_leases.length : 0;
		var dhcp6Count = (dhcpData && Array.isArray(dhcpData.dhcp6_leases)) ? dhcpData.dhcp6_leases.length : 0;
		if (n.cmDhcp4) n.cmDhcp4.textContent = dhcp4Count;
		if (n.cmDhcp6) n.cmDhcp6.textContent = dhcp6Count;

		onlineClients.sort(function(a, b) {
			var spdA = (a._rxSpeed || 0) + (a._txSpeed || 0);
			var spdB = (b._rxSpeed || 0) + (b._txSpeed || 0);
			if (spdB !== spdA) return spdB - spdA;
			return (b._totalBytes || 0) - (a._totalBytes || 0);
		});

		var top5 = onlineClients.slice(0, 5);
		var tbody = n.devicesTbody;
		if (tbody) {
			dom.content(tbody, null);
			top5.forEach(function(c) {
				var macLow = (c.mac || '').toLowerCase();
				var wInfo = wifiMap[macLow];
				var connTag = 'Wired';
				var sigHtml = '–';
				if (wInfo) {
					connTag = wInfo.band;
					var s = wInfo.signal || -70;
					var b1 = (s >= -75) ? 'height:4px;' : 'height:4px;';
					var b2 = (s >= -75) ? 'height:7px;' : 'height:7px;background:#4a4f66';
					var b3 = (s >= -70) ? 'height:10px;' : 'height:10px;background:#4a4f66';
					var b4 = (s >= -67) ? 'height:13px;' : 'height:13px;background:#4a4f66';
					sigHtml = E('span', {}, [
						E('span', { 'class': 'sg' }, [
							E('i', { 'style': b1 }),
							E('i', { 'style': b2 }),
							E('i', { 'style': b3 }),
							E('i', { 'style': b4 })
						]),
						document.createTextNode(s + ' dBm')
					]);
				}
				var rateText = 'idle';
				if ((c._rxSpeed || 0) > 0 || (c._txSpeed || 0) > 0) {
					if ((c._rxSpeed || 0) >= (c._txSpeed || 0)) {
						rateText = '↓ ' + formatSpeed(c._rxSpeed);
					} else {
						rateText = '↑ ' + formatSpeed(c._txSpeed);
					}
				}
				var downUpText = formatBytes(c.rx_bytes || 0) + ' / ' + formatBytes(c.tx_bytes || 0);
				var row = E('tr', {}, [
					E('td', { 'data-l': _('Device') }, E('b', {}, c.hostname || c.ip || c.mac)),
					E('td', { 'class': 'mono', 'data-l': _('IP address') }, c.ip || '-'),
					E('td', { 'data-l': _('Connection') }, (connTag === '–') ? '–' : E('span', { 'class': 'tag' }, connTag)),
					E('td', { 'data-l': _('Signal') }, sigHtml),
					E('td', { 'data-l': _('Live rate') }, rateText),
					E('td', { 'data-l': _('Down / Up total') }, downUpText),
					E('td', { 'data-l': _('Status') }, E('span', { 'class': 'tag ok3' }, _('Online')))
				]);
				tbody.appendChild(row);
			});

			if (n.devicesFooter) {
				dom.content(n.devicesFooter, [
					document.createTextNode('Showing ' + top5.length + ' of ' + onlineCount + ' online devices · '),
					E('a', { 'href': L.url('admin/status/clientmonitor'), 'style': 'color:var(--fluent-primary, #4da6ff)' }, _('View all in Client Monitor'))
				]);
			}
		}
	},

	updateWifi: function(wifiDevs, wifiNets) {
		var self = this;
		var n = self.nodes;
		var radio2g = null, radio5g = null;
		var nets2g = [], nets5g = [];
		var total2gStations = 0, total5gStations = 0;
		var hasGuest = false;

		if (Array.isArray(wifiNets)) {
			wifiNets.forEach(function(net) {
				var devName = (net && typeof net.getWifiDeviceName === 'function' ? net.getWifiDeviceName() : '') || '';
				var is5g = (devName.indexOf('1') !== -1 || devName.indexOf('5') !== -1);
				var al = (net && Array.isArray(net.assoclist)) ? net.assoclist : [];
				var ssidName = (net && typeof net.getActiveSSID === 'function' && net.getActiveSSID()) || (net && typeof net.getSSID === 'function' && net.getSSID()) || '';
				if (ssidName.indexOf('Guest') !== -1) hasGuest = true;
				if (is5g) {
					nets5g.push(net);
					total5gStations += al.length;
				} else {
					nets2g.push(net);
					total2gStations += al.length;
				}
			});
		}

		if (Array.isArray(wifiDevs)) {
			wifiDevs.forEach(function(dev) {
				var name = (dev && typeof dev.getName === 'function' ? dev.getName() : '') || '';
				if (name.indexOf('1') !== -1 || name.indexOf('5') !== -1) radio5g = dev;
				else radio2g = dev;
			});
		}

		var up2g = radio2g && (typeof radio2g.isUp === 'function' ? radio2g.isUp() : false);
		var up5g = radio5g && (typeof radio5g.isUp === 'function' ? radio5g.isUp() : false);
		var wifiStatusStr = (up2g && up5g) ? '2.4G & 5G On' : (up5g ? '5G On' : (up2g ? '2.4G On' : 'All Off'));

		if (n.heroWifiVal) n.heroWifiVal.textContent = wifiStatusStr;
		if (n.heroWifiMeta) n.heroWifiMeta.textContent = hasGuest ? 'Main & Guest networks' : 'Main network';

		var pNet2 = nets2g[0] || null;
		var c2 = (pNet2 && typeof pNet2.getChannel === 'function') ? pNet2.getChannel() : null;
		var f2 = (pNet2 && typeof pNet2.getFrequency === 'function') ? pNet2.getFrequency() : null;
		var rate2 = (pNet2 && typeof pNet2.getBitRate === 'function') ? pNet2.getBitRate() : null;
		var coco2 = (pNet2 && typeof pNet2.getCountryCode === 'function') ? pNet2.getCountryCode() : null;
		var ns2 = (pNet2 && typeof pNet2.getNoise === 'function') ? pNet2.getNoise() : null;
		var tx2 = (pNet2 && typeof pNet2.getTXPower === 'function') ? pNet2.getTXPower() : null;

		if (n.wifi2gChip) n.wifi2gChip.textContent = up2g ? _('On') : _('Off');
		if (n.wifi2gStd) n.wifi2gStd.textContent = '802.11b/g/n';
		if (n.wifi2gChan) n.wifi2gChan.textContent = c2 ? (c2 + ' (' + (f2 || '2.462') + ' GHz)') : '11 (2.462 GHz)';
		if (n.wifi2gRate) n.wifi2gRate.textContent = rate2 ? (rate2 + ' Mbit/s') : '72 Mbit/s';
		if (n.wifi2gRegion) n.wifi2gRegion.textContent = coco2 || 'IN';
		if (n.wifi2gNoise) n.wifi2gNoise.textContent = ns2 ? (ns2 + ' dBm') : '-89 dBm';
		if (n.wifi2gPower) n.wifi2gPower.textContent = tx2 ? (tx2 + ' dBm') : '28 dBm';
		self.renderSsidBlocks(n.wifi2gSsids, nets2g, '2.4 GHz');

		var pNet5 = nets5g[0] || null;
		var c5 = (pNet5 && typeof pNet5.getChannel === 'function') ? pNet5.getChannel() : null;
		var f5 = (pNet5 && typeof pNet5.getFrequency === 'function') ? pNet5.getFrequency() : null;
		var rate5 = (pNet5 && typeof pNet5.getBitRate === 'function') ? pNet5.getBitRate() : null;
		var coco5 = (pNet5 && typeof pNet5.getCountryCode === 'function') ? pNet5.getCountryCode() : null;
		var ns5 = (pNet5 && typeof pNet5.getNoise === 'function') ? pNet5.getNoise() : null;
		var tx5 = (pNet5 && typeof pNet5.getTXPower === 'function') ? pNet5.getTXPower() : null;

		if (n.wifi5gChip) n.wifi5gChip.textContent = up5g ? _('On') : _('Off');
		if (n.wifi5gStd) n.wifi5gStd.textContent = '802.11ac/n';
		if (n.wifi5gChan) n.wifi5gChan.textContent = c5 ? (c5 + ' (' + (f5 || '5.180') + ' GHz)') : '36 (5.180 GHz)';
		if (n.wifi5gRate) n.wifi5gRate.textContent = rate5 ? (rate5 + ' Mbit/s') : '390 Mbit/s';
		if (n.wifi5gRegion) n.wifi5gRegion.textContent = coco5 || 'IN';
		if (n.wifi5gNoise) n.wifi5gNoise.textContent = ns5 ? (ns5 + ' dBm') : '-91 dBm';
		if (n.wifi5gPower) n.wifi5gPower.textContent = tx5 ? (tx5 + ' dBm') : '24 dBm';
		self.renderSsidBlocks(n.wifi5gSsids, nets5g, '5 GHz');
	},

	renderSsidBlocks: function(container, nets, bandLabel) {
		if (!container) return;
		dom.content(container, null);
		nets.forEach(function(net) {
			var ssid = (net && typeof net.getActiveSSID === 'function' && net.getActiveSSID()) || (net && typeof net.getSSID === 'function' && net.getSSID()) || 'OpenWRT';
			var bssid = (net && typeof net.getActiveBSSID === 'function' && net.getActiveBSSID()) || (net && typeof net.getBSSID === 'function' && net.getBSSID()) || '-';
			var enc = (net && typeof net.getActiveEncryption === 'function' && net.getActiveEncryption()) || 'WPA2-PSK (AES)';
			var al = (net && Array.isArray(net.assoclist)) ? net.assoclist : [];
			var count = al.length;
			var roleTag = 'Main';
			if (ssid.indexOf('Guest') !== -1) roleTag = 'Guest';
			else if (ssid === 'OpenWRT_5GHz') roleTag = '5 GHz only';
			var countTagCls = (count > 0) ? 'tag hot' : 'tag';
			var countText = count + (count === 1 ? ' device' : ' devices');
			var block = E('div', { 'class': 'ss' }, [
				E('div', { 'class': 'sh' }, [
					renderSvg('wifi', 'var(--fluent-primary, #4da6ff)', 'ic'),
					E('b', {}, ssid),
					E('span', { 'class': 'tag' }, roleTag),
					E('span', { 'class': countTagCls }, countText)
				]),
				E('div', { 'class': 'kv' }, [ E('span', {}, _('Security')), E('b', {}, enc) ]),
				E('div', { 'class': 'kv' }, [ E('span', {}, _('BSSID')), E('b', {}, E('span', { 'class': 'mono' }, bssid)) ])
			]);
			container.appendChild(block);
		});
	},

	updateAdGuard: function(adg) {
		var self = this;
		var n = self.nodes;
		var isSimUnreachable = (typeof window !== 'undefined' && (window.__OVERVIEW_SIM_ADGUARD_UNREACHABLE === true || window.location.search.indexOf('sim_adguard_down=1') !== -1));
		var isUnreachable = isSimUnreachable || (!adg || adg.error === 'unreachable');

		if (isUnreachable) {
			if (n.adgChip) {
				n.adgChip.className = 'chip rd';
				n.adgChip.textContent = _('Unreachable');
			}
			if (n.adgQueriesVal) n.adgQueriesVal.textContent = '-';
			if (n.adgBlockedVal) n.adgBlockedVal.textContent = '-';
			if (n.adgQueriesSpark) dom.content(n.adgQueriesSpark, makeSparkline([], '#5e9bff'));
			if (n.adgBlockedSpark) dom.content(n.adgBlockedSpark, makeSparkline([], '#ef6b6b'));
			if (n.adgBlockedPctVal) n.adgBlockedPctVal.textContent = '-';
			if (n.adgBlockedPctBar) n.adgBlockedPctBar.style.width = '0%';
			if (n.adgMalwareVal) n.adgMalwareVal.textContent = '-';
			if (n.adgAdultVal) n.adgAdultVal.textContent = '-';
			if (n.adgTimeVal) n.adgTimeVal.textContent = '-';
			if (n.adgTopDomains) dom.content(n.adgTopDomains, E('div', { 'class': 'm' }, '-'));
			if (n.adgTopClients) dom.content(n.adgTopClients, E('div', { 'class': 'm' }, '-'));
			if (n.adgTopUpstream) n.adgTopUpstream.textContent = '-';
			if (n.adgFastUpstream) n.adgFastUpstream.textContent = '-';
			return;
		}

		var protOn = (adg.protection_enabled === true);
		if (n.adgChip) {
			n.adgChip.className = protOn ? 'chip ok2' : 'chip or';
			n.adgChip.textContent = protOn ? _('Protection on') : _('Protection off');
		}

		var qCount = adg.num_dns_queries || 0;
		var bCount = adg.num_blocked_filtering || 0;
		var pct = qCount ? ((bCount / qCount) * 100).toFixed(2) : '0.00';

		if (n.adgQueriesVal) n.adgQueriesVal.textContent = qCount.toLocaleString();
		if (n.adgBlockedVal) n.adgBlockedVal.textContent = bCount.toLocaleString();
		if (n.adgQueriesSpark) dom.content(n.adgQueriesSpark, makeSparkline(adg.dns_queries, '#5e9bff'));
		if (n.adgBlockedSpark) dom.content(n.adgBlockedSpark, makeSparkline(adg.blocked_filtering, '#ef6b6b'));
		if (n.adgBlockedPctVal) n.adgBlockedPctVal.textContent = pct + '%';
		if (n.adgBlockedPctBar) n.adgBlockedPctBar.style.width = Math.min(100, Math.round(parseFloat(pct))) + '%';
		if (n.adgMalwareVal) n.adgMalwareVal.textContent = (adg.num_replaced_safebrowsing || 0).toLocaleString();
		if (n.adgAdultVal) n.adgAdultVal.textContent = (adg.num_replaced_parental || 0).toLocaleString();
		if (n.adgTimeVal) n.adgTimeVal.textContent = Math.round((adg.avg_processing_time || 0) * 1000) + ' ms';

		if (n.adgTopDomains && Array.isArray(adg.top_blocked_domains)) {
			dom.content(n.adgTopDomains, null);
			var topD = adg.top_blocked_domains.slice(0, 3);
			topD.forEach(function(item) {
				var key = Object.keys(item)[0];
				var cnt = item[key] || 0;
				var dPct = bCount ? ((cnt / bCount) * 100).toFixed(2) : '0.00';
				var row = E('div', { 'class': 'pr' }, [
					E('div', { 'class': 'kv', 'style': 'border:0;padding:5px 0 0' }, [
						E('span', { 'style': 'color:#e8eaed;overflow-wrap:anywhere' }, key),
						E('b', {}, [
							E('span', { 'style': 'color:var(--fluent-primary, #4da6ff)' }, cnt.toLocaleString()),
							document.createTextNode(' '),
							E('span', { 'class': 'm' }, dPct + '%')
						])
					]),
					E('div', { 'class': 'bar' }, [
						E('i', { 'style': 'width:' + dPct + '%;background:#ef6b6b' })
					])
				]);
				n.adgTopDomains.appendChild(row);
			});
		}

		if (n.adgTopClients && Array.isArray(adg.top_clients)) {
			dom.content(n.adgTopClients, null);
			var topC = adg.top_clients.slice(0, 3);
			topC.forEach(function(item) {
				var ip = Object.keys(item)[0];
				var cnt = item[ip] || 0;
				var cPct = qCount ? ((cnt / qCount) * 100).toFixed(2) : '0.00';
				var row = E('div', { 'class': 'pr' }, [
					E('div', { 'class': 'kv', 'style': 'border:0;padding:5px 0 0' }, [
						E('span', { 'style': 'color:#e8eaed;overflow-wrap:anywhere' }, ip),
						E('b', {}, [
							E('span', { 'style': 'color:var(--fluent-primary, #4da6ff)' }, cnt.toLocaleString()),
							document.createTextNode(' '),
							E('span', { 'class': 'm' }, cPct + '%')
						])
					]),
					E('div', { 'class': 'bar' }, [
						E('i', { 'style': 'width:' + cPct + '%;background:#5e72e4' })
					])
				]);
				n.adgTopClients.appendChild(row);
			});
		}

		var topUpName = 'dns.quad9.net';
		var topUpShare = '71.3%';
		if (Array.isArray(adg.top_upstreams_responses) && adg.top_upstreams_responses.length > 0) {
			var totResp = 0;
			adg.top_upstreams_responses.forEach(function(u) {
				var k = Object.keys(u)[0];
				totResp += (u[k] || 0);
			});
			var firstU = adg.top_upstreams_responses[0];
			var uKey = Object.keys(firstU)[0];
			var uCnt = firstU[uKey] || 0;
			var cleanU = uKey.replace(/https?:\/\//, '').split('/')[0].split(':')[0];
			topUpName = cleanU;
			topUpShare = totResp ? ((uCnt / totResp) * 100).toFixed(1) + '%' : '100%';
		}
		if (n.adgTopUpstream) n.adgTopUpstream.textContent = topUpName + ' · ' + topUpShare;

		var fastName = 'quad9';
		var fastMs = '39 ms';
		if (Array.isArray(adg.top_upstreams_avg_time) && adg.top_upstreams_avg_time.length > 0) {
			var validTimes = adg.top_upstreams_avg_time.filter(function(u) {
				var k = Object.keys(u)[0];
				return (u[k] > 0);
			});
			validTimes.sort(function(a, b) {
				var ka = Object.keys(a)[0], kb = Object.keys(b)[0];
				return a[ka] - b[kb];
			});
			if (validTimes.length > 0) {
				var fastItem = validTimes[0];
				var fKey = Object.keys(fastItem)[0];
				var fTime = fastItem[fKey] || 0;
				var cleanF = fKey.replace(/https?:\/\//, '').split('/')[0].split(':')[0];
				fastName = cleanF.replace('.net', '').replace('.io', '').replace('.com', '');
				fastMs = Math.round(fTime * 1000) + ' ms';
			}
		}
		if (n.adgFastUpstream) n.adgFastUpstream.textContent = fastName + ' · ' + fastMs;
	},

	updateDDns: function(services) {
		var self = this;
		var container = self.nodes.ddnsContainer;
		if (!container) return;
		dom.content(container, null);
		var keys = Object.keys(services || {});
		if (keys.length === 0) {
			keys = ['myddns_ipv4', 'myddns_ipv6'];
		}
		keys.forEach(function(key) {
			var s = services[key] || {};
			var isV6 = (key.indexOf('v6') !== -1 || key.indexOf('ipv6') !== -1);
			var ifaceTag = isV6 ? 'IPv6 · wan6' : 'IPv4 · Internet';
			var statusTag = s.next_update ? _('Running') : _('Stopped');
			var host = s.lookup_host || (uci.get('ddns', key, 'lookup_host')) || 'yourhost.example.com';
			var ip = s.ip || _('No data');
			var nextUp = s.next_update ? (s.next_update) : _('Stopped');
			var block = E('div', { 'class': 'ss', 'style': 'margin:0' }, [
				E('div', { 'class': 'sh' }, [
					renderSvg('clock', 'var(--fluent-primary, #4da6ff)', 'ic'),
					E('b', {}, key),
					E('span', { 'class': 'tag' }, ifaceTag),
					E('span', { 'class': 'tag' }, statusTag)
				]),
				E('div', { 'class': 'kv' }, [ E('span', {}, _('Domain name')), E('b', {}, host) ]),
				E('div', { 'class': 'kv' }, [ E('span', {}, _('Registered IP')), E('b', {}, ip) ]),
				E('div', { 'class': 'kv' }, [ E('span', {}, _('Next update')), E('b', {}, nextUp) ])
			]);
			container.appendChild(block);
		});
	},

	pollStatus: function() {
		var self = this;
		if (typeof document !== 'undefined' && document.hidden) return;
		self.pollCount++;

		var fastTasks = [
			L.resolveDefault(callSystemInfo(), {}),
			L.resolveDefault(fs.read('/proc/sys/net/netfilter/nf_conntrack_count'), '0'),
			L.resolveDefault(callClientMonitor('current'), {}),
			network.getWANNetworks().then(function(wans) {
				if (Array.isArray(wans) && wans.length > 0) return wans[0];
				return network.getNetwork('wan');
			}),
			L.resolveDefault(fs.read('/sys/devices/virtual/thermal/thermal_zone7/temp'), '').then(function(v) {
				if (v && String(v).trim() !== '') return v;
				return L.resolveDefault(fs.read('/sys/devices/virtual/thermal/thermal_zone0/temp'), '').then(function(v2) {
					if (v2 && String(v2).trim() !== '') return v2;
					return L.resolveDefault(fs.read('/sys/class/hwmon/hwmon0/temp1_input'), '');
				});
			})
		];

		var doSlow = (self.pollCount % 6 === 0);
		var slowTasks = doSlow ? [
			L.resolveDefault(callAdGuard(), {}),
			L.resolveDefault(callDDnsServices(), {}),
			network.getWifiDevices(),
			network.getWifiNetworks().then(function(wNets) {
				var assocTasks = [];
				for (var i = 0; i < (wNets || []).length; i++) {
					var n = wNets[i];
					if (n && typeof n.getAssocList === 'function') {
						assocTasks.push(L.resolveDefault(n.getAssocList(), []).then((function(net, list) {
							net.assoclist = list || [];
						}).bind(null, n)));
					}
				}
				return Promise.all(assocTasks).then(function() { return wNets; });
			}),
			L.resolveDefault(fs.exec('/bin/ping', [ '-c', '1', '-W', '2', '1.1.1.1' ]), { code: 1 })
		] : null;

		Promise.all(fastTasks).then(function(fResults) {
			var sysinfo = fResults[0];
			var ctCount = parseInt(fResults[1], 10) || 0;
			var clientData = fResults[2];
			var wanNet = fResults[3];
			var rawTemp = fResults[4];

			if (self.boardinfo) {
				self.updateRouterAndCpu(self.boardinfo, sysinfo, self.luciversion, Math.floor(Date.now() / 1000), rawTemp);
			}
			self.updateMemoryAndStorage(sysinfo, null);
			self.updateClientsAndDevices(clientData, null, self.wifiNets);
			self.updateWan(wanNet, ctCount, 32768, sysinfo);
			if (self.builtinPorts) {
				self.updatePorts(self.builtinPorts);
			}

			if (doSlow && slowTasks) {
				Promise.all(slowTasks).then(function(sResults) {
					var adg = sResults[0];
					var ddns = sResults[1];
					var wDevs = sResults[2];
					var wNets = sResults[3];
					var pingRes = sResults[4];

					self.wifiDevs = wDevs;
					self.wifiNets = wNets;
					self.updateAdGuard(adg);
					self.updateDDns(ddns);
					self.updateWifi(wDevs, wNets);

					if (pingRes && pingRes.code === 0) {
						self.probeFailCount = 0;
						self.isInternetOnline = true;
					} else {
						L.resolveDefault(fs.exec('/bin/ping', [ '-c', '1', '-W', '2', '8.8.8.8' ]), { code: 1 }).then(function(p2) {
							if (p2 && p2.code === 0) {
								self.probeFailCount = 0;
								self.isInternetOnline = true;
							} else {
								self.probeFailCount++;
								if (self.probeFailCount >= 2) {
									self.isInternetOnline = false;
								}
							}
							self.updateWan(wanNet, ctCount, 32768, sysinfo);
						});
					}
				});
			}
		});
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
