'use strict';
'require view';
'require poll';
'require fs';
'require ui';
'require dom';

const expr_translations = {
	'meta.iifname': _('Ingress device name', 'nft meta iifname'),
	'meta.oifname': _('Egress device name', 'nft meta oifname'),
	'meta.iif': _('Ingress device id', 'nft meta iif'),
	'meta.oif': _('Egress device id', 'nft meta oif'),
	'meta.l4proto': _('IP protocol', 'nft meta l4proto'),
	'meta.l4proto.tcp': 'TCP',
	'meta.l4proto.udp': 'UDP',
	'meta.l4proto.icmp': 'ICMP',
	'meta.l4proto.icmpv6': 'ICMPv6',
	'meta.l4proto.ipv6-icmp': 'ICMPv6',
	'meta.nfproto': _('Address family', 'nft meta nfproto'),
	'meta.nfproto.ipv4': 'IPv4',
	'meta.nfproto.ipv6': 'IPv6',
	'meta.mark': _('Packet mark', 'nft meta mark'),
	'meta.time': _('Packet receive time', 'nft meta time'),
	'meta.hour': _('Current time', 'nft meta hour'),
	'meta.day': _('Current weekday', 'nft meta day'),
	'ct.state': _('Connection state', 'nft ct state'),
	'ct.status': _('Conntrack status', 'nft ct status'),
	'ct.status.dnat': 'DNAT',
	'ip.dscp': 'DSCP',
	'ip6.dscp': 'DSCP',
	'ether.saddr': _('Source MAC address', 'nft ether saddr'),
	'ether.daddr': _('Destination MAC address', 'nft ether daddr'),
	'ip.protocol': _('IP protocol', 'nft ip protocol'),
	'ip.protocol.tcp': 'TCP',
	'ip.protocol.udp': 'UDP',
	'ip.protocol.icmp': 'ICMP',
	'ip.protocol.icmpv6': 'ICMPv6',
	'ip.protocol.ipv6-icmp': 'ICMPv6',
	'ip.saddr': _('Source IP', 'nft ip saddr'),
	'ip.daddr': _('Destination IP', 'nft ip daddr'),
	'ip.sport': _('Source port', 'nft ip sport'),
	'ip.dport': _('Destination port', 'nft ip dport'),
	'ip6.saddr': _('Source IPv6', 'nft ip6 saddr'),
	'ip6.daddr': _('Destination IPv6', 'nft ip6 daddr'),
	'icmp.code': _('ICMP code', 'nft icmp code'),
	'icmp.type': _('ICMP type', 'nft icmp type'),
	'icmpv6.code': _('ICMPv6 code', 'nft icmpv6 code'),
	'icmpv6.type': _('ICMPv6 type', 'nft icmpv6 type'),
	'tcp.sport': _('TCP source port', 'nft tcp sport'),
	'tcp.dport': _('TCP destination port', 'nft tcp dport'),
	'udp.sport': _('UDP source port', 'nft udp sport'),
	'udp.dport': _('UDP destination port', 'nft udp dport'),
	'tcp.flags': _('TCP flags', 'nft tcp flags'),
	'th.sport': _('Transport header source port', 'nft th sport'),
	'th.dport': _('Transport header destination port', 'nft th dport'),
	'natflag.random': _('Randomize source port mapping', 'nft nat flag random'),
	'natflag.fully-random': _('Full port randomization', 'nft nat flag fully-random'),
	'natflag.persistent': _('Use same source and destination for each connection', 'nft nat flag persistent'),
	'rt.mtu': _('Effective route MTU', 'nft rt mtu'),
	'tcpoption.maxseg.size': _('TCP MSS', 'nft tcp option maxseg size'),
	'unit.packets': _('packets', 'nft unit'),
	'unit.mbytes': _('MB', 'nft unit'),
	'unit.kbytes': _('KB', 'nft unit'),
	'unit.week': _('week', 'nft unit'),
	'unit.day': _('day', 'nft unit'),
	'unit.hour': _('hour', 'nft unit'),
	'unit.minute': _('minute', 'nft unit'),
	'unit.second': _('second', 'nft unit'),
	'payload.ll': _('Link layer header bits %d-%d', 'nft @ll,off,len'),
	'payload.nh': _('Network header bits %d-%d', 'nft @nh,off,len'),
	'payload.th': _('Transport header bits %d-%d', 'nft @th,off,len')
};

const op_translations = {
	'==': _('<var>%s</var> is <strong>%s</strong>', 'nft relational "==" operator expression'),
	'!=': _('<var>%s</var> not <strong>%s</strong>', 'nft relational "!=" operator expression'),
	'>=': _('<var>%s</var> greater than or equal to <strong>%s</strong>', 'nft relational ">=" operator expression'),
	'<=': _('<var>%s</var> lower than or equal to <strong>%s</strong>', 'nft relational "<=" operator expression'),
	'>': _('<var>%s</var> greater than <strong>%s</strong>', 'nft relational ">" operator expression'),
	'<': _('<var>%s</var> lower than <strong>%s</strong>', 'nft relational "<=" operator expression'),
	'in': _('<var>%s</var> is one of <strong>%s</strong>', 'nft relational "in" operator expression'),
	'in_set': _('<var>%s</var> in set <strong>%s</strong>', 'nft set match expression'),
	'not_in_set': _('<var>%s</var> not in set <strong>%s</strong>', 'nft not in set match expression'),
};

const action_translations = {
	'accept': _('Accept packet', 'nft accept action'),
	'notrack': _('Do not track', 'nft notrack action'),
	'drop': _('Drop packet', 'nft drop action'),
	'jump': _('Jump to <strong>%h</strong>', 'nft jump action'),
	'goto': _('Goto chain <strong>%h</strong>', 'nft goto action'),
	'continue': _('Continue to next rule', 'nft continue action'),
	'log': _('Log event', 'nft log action'),
	'log.prefix': _('Log event "<strong>%h</strong>…"', 'nft log action'),
	'reject.tcp reset': _('Reject with <strong>TCP reset</strong>', 'nft reject with tcp reset'),
	'reject.icmp': _('Reject IPv4 with <strong>ICMP type %h</strong>', 'nft reject with icmp type'),
	'reject.icmpv6': _('Reject with <strong>ICMPv6 type %h</strong>', 'nft reject with icmpv6 type'),
	'reject.icmpx': _('Reject with <strong>ICMP type %h</strong>', 'nft reject with icmpx type'),
	'snat.ip.addr': _('SNAT to <strong>%h</strong>', 'nft snat ip to addr'),
	'snat.ip.addr.port': _('SNAT to <strong>%h</strong>, port <strong>%h</strong>', 'nft snat ip to addr:port'),
	'snat.ip6.addr': _('SNAT to <strong>%h</strong>', 'nft snat ip6 to addr'),
	'snat.ip6.addr.port': _('SNAT to <strong>%h</strong>, port <strong>%h</strong>', 'nft snat ip6 to addr:port'),
	'dnat.ip.addr': _('DNAT to <strong>%h</strong>', 'nft dnat ip to addr'),
	'dnat.ip.addr.port': _('DNAT to <strong>%h</strong>, port <strong>%h</strong>', 'nft dnat ip to addr:port'),
	'dnat.ip6.addr': _('DNAT to <strong>%h</strong>', 'nft dnat ip6 to addr'),
	'dnat.ip6.addr.port': _('DNAT to <strong>%h</strong>, port <strong>%h</strong>', 'nft dnat ip6 to addr:port'),
	'redirect': _('Redirect to local', 'nft redirect'),
	'redirect.port': _('Redirect to local port <strong>%h</strong>', 'nft redirect to port'),
	'masquerade': _('Masquerade (egress IP)'),
	'mangle': _('Set header <var>%s</var> to <strong>%s</strong>', 'nft mangle'),
	'limit': _('At most <strong>%h</strong>&nbsp;/&nbsp;<strong>%h</strong>'),
	'limit.burst': _('At most <strong>%h</strong>&nbsp;/&nbsp;<strong>%h</strong>&nbsp;(burst: <strong>%h</strong>)'),
	'limit.inv': _('At least <strong>%h</strong>&nbsp;/&nbsp;<strong>%h</strong>'),
	'limit.inv.burst': _('At least <strong>%h</strong>&nbsp;/&nbsp;<strong>%h</strong>&nbsp;(burst: <strong>%h</strong>)'),
	'return': _('Return to calling chain'),
	'ct helper': _('Utilise <strong>%h</strong> helper'),
	'flow': _('Utilize flowtable <strong>%h</strong>')
};

const CHAIN_DESCRIPTIONS = {
	'input': { desc: 'Everything arriving at the router.', defaultAction: 'If nothing matches, traffic is blocked.' },
	'output': { desc: 'Everything the router sends.', defaultAction: 'If nothing matches, traffic is allowed.' },
	'forward': { desc: 'Traffic passing through the router.', defaultAction: 'If nothing matches, traffic is blocked.' },
	'prerouting': { desc: 'Early packet handling.', defaultAction: 'If nothing matches, traffic is allowed.' },
	'postrouting': { desc: 'Late packet handling before transmit.', defaultAction: 'If nothing matches, traffic is allowed.' },
	'clientmonitor_block_forward': { desc: 'Blocked devices: passing traffic.', defaultAction: 'If nothing matches, traffic is allowed.' },
	'clientmonitor_block_input': { desc: 'Blocked devices: traffic to router.', defaultAction: 'If nothing matches, traffic is allowed.' },
	'input_lan': { desc: 'Home network traffic to the router.', defaultAction: 'Rules are checked in order and the first match decides.' },
	'output_lan': { desc: 'Router traffic to Home network.', defaultAction: 'Rules are checked in order and the first match decides.' },
	'forward_lan': { desc: 'Home network traffic passing through.', defaultAction: 'Rules are checked in order and the first match decides.' },
	'accept_from_lan': { desc: 'Allowed traffic from Home network.', defaultAction: 'Rules are checked in order and the first match decides.' },
	'accept_to_lan': { desc: 'Allowed traffic into Home network.', defaultAction: 'Rules are checked in order and the first match decides.' },
	'helper_lan': { desc: 'Connection helper assignments for Home network.', defaultAction: 'Rules are checked in order and the first match decides.' },
	'input_wan': { desc: 'Internet traffic to the router.', defaultAction: 'Rules are checked in order and the first match decides.' },
	'output_wan': { desc: 'Router traffic to Internet.', defaultAction: 'Rules are checked in order and the first match decides.' },
	'forward_wan': { desc: 'Internet traffic passing through.', defaultAction: 'Rules are checked in order and the first match decides.' },
	'accept_to_wan': { desc: 'Allowed traffic into Internet.', defaultAction: 'Rules are checked in order and the first match decides.' },
	'reject_from_wan': { desc: 'Refused traffic from Internet.', defaultAction: 'Rules are checked in order and the first match decides.' },
	'reject_to_wan': { desc: 'Refused traffic into Internet.', defaultAction: 'Rules are checked in order and the first match decides.' },
	'input_tailscale': { desc: 'VPN (Tailscale) traffic to the router.', defaultAction: 'Rules are checked in order and the first match decides.' },
	'output_tailscale': { desc: 'Router traffic to VPN (Tailscale).', defaultAction: 'Rules are checked in order and the first match decides.' },
	'forward_tailscale': { desc: 'VPN (Tailscale) traffic passing through.', defaultAction: 'Rules are checked in order and the first match decides.' },
	'accept_from_tailscale': { desc: 'Allowed traffic from VPN (Tailscale).', defaultAction: 'Rules are checked in order and the first match decides.' },
	'accept_to_tailscale': { desc: 'Allowed traffic into VPN (Tailscale).', defaultAction: 'Rules are checked in order and the first match decides.' },
	'input_guest': { desc: 'Guest network traffic to the router.', defaultAction: 'Rules are checked in order and the first match decides.' },
	'output_guest': { desc: 'Router traffic to Guest network.', defaultAction: 'Rules are checked in order and the first match decides.' },
	'forward_guest': { desc: 'Guest network traffic passing through.', defaultAction: 'Rules are checked in order and the first match decides.' },
	'accept_to_guest': { desc: 'Allowed traffic into Guest network.', defaultAction: 'Rules are checked in order and the first match decides.' },
	'reject_from_guest': { desc: 'Refused traffic from Guest network.', defaultAction: 'Rules are checked in order and the first match decides.' },
	'reject_to_guest': { desc: 'Refused traffic into Guest network.', defaultAction: 'Rules are checked in order and the first match decides.' },
	'helper_guest': { desc: 'Connection helper assignments for Guest network.', defaultAction: 'Rules are checked in order and the first match decides.' },
	'srcnat': { desc: 'Hide private addresses (NAT).', defaultAction: 'If nothing matches, traffic is allowed.' },
	'srcnat_wan': { desc: 'Address translation for Internet.', defaultAction: 'Rules are checked in order and the first match decides.' },
	'srcnat_tailscale': { desc: 'Address translation for VPN (Tailscale).', defaultAction: 'Rules are checked in order and the first match decides.' },
	'dstnat': { desc: 'Port forwarding and redirection.', defaultAction: 'If nothing matches, traffic is allowed.' },
	'mangle_postrouting': { desc: 'Adjust packets leaving the router.', defaultAction: 'If nothing matches, traffic is allowed.' },
	'mangle_forward': { desc: 'Adjust forwarded packets.', defaultAction: 'If nothing matches, traffic is allowed.' },
	'mangle_prerouting': { desc: 'Adjust packets arriving at the router.', defaultAction: 'If nothing matches, traffic is allowed.' },
	'raw_prerouting': { desc: 'Raw packet handling before connection tracking.', defaultAction: 'If nothing matches, traffic is allowed.' },
	'syn_flood': { desc: 'Flood protection.', defaultAction: 'Rules are checked in order and the first match decides.' },
	'handle_reject': { desc: 'How refused traffic is answered.', defaultAction: 'Rules are checked in order and the first match decides.' }
};

function svg(type, extraClass, strokeColor) {
	const s = strokeColor ? (' stroke="' + strokeColor + '"') : '';
	const c = extraClass ? (' ' + extraClass) : '';
	switch (type) {
		case 'shield':
			return '<svg class="ic' + c + '" viewBox="0 0 24 24" fill="none"' + (strokeColor ? s : ' stroke="var(--fluent-primary, #4da6ff)"') + ' stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"></path><path d="M8.5 12l2.5 2.5 4.5-5"></path></svg>';
		case 'shield-big':
			return '<svg class="ic icb' + c + '" viewBox="0 0 24 24" fill="none" stroke="#3ecf8e" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"></path><path d="M8.5 12l2.5 2.5 4.5-5"></path></svg>';
		case 'refresh':
			return '<svg class="ic' + c + '" viewBox="0 0 24 24" fill="none" stroke="#ffb866" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14-4M4 5v4h4M4 13a8 8 0 0 0 14 4M20 19v-4h-4"></path></svg>';
		case 'list':
			return '<svg class="ic' + c + '" viewBox="0 0 24 24" fill="none" stroke="var(--fluent-primary, #4da6ff)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"></path></svg>';
		case 'lock':
			return '<svg class="ic' + c + '" viewBox="0 0 24 24" fill="none" stroke="var(--fluent-primary, #4da6ff)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"></rect><path d="M8 11V8a4 4 0 0 1 8 0v3"></path></svg>';
		case 'chart':
			return '<svg class="ic' + c + '" viewBox="0 0 24 24" fill="none" stroke="var(--fluent-primary, #4da6ff)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-8M22 20H2"></path></svg>';
		case 'home':
			return '<svg class="ic' + c + '" viewBox="0 0 24 24" fill="none" stroke="#3ecf8e" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11l9-7 9 7M5 10v10h14V10"></path></svg>';
		case 'globe':
			return '<svg class="ic' + c + '" viewBox="0 0 24 24" fill="none" stroke="#ef6b6b" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"></path></svg>';
		case 'vpn':
			return '<svg class="ic' + c + '" viewBox="0 0 24 24" fill="none" stroke="var(--fluent-primary, #4da6ff)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"></rect><path d="M8 11V8a4 4 0 0 1 8 0v3M12 15v2"></path></svg>';
		case 'guest':
			return '<svg class="ic' + c + '" viewBox="0 0 24 24" fill="none" stroke="#fb8c3a" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="3.5"></circle><path d="M5 20c0-4 3-6 7-6s7 2 7 6"></path></svg>';
		case 'matrix':
			return '<svg class="ic' + c + '" viewBox="0 0 24 24" fill="none" stroke="var(--fluent-primary, #4da6ff)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3.5"></circle><path d="M2 20c0-4 3-6 7-6s7 2 7 6M16 4.5a3.5 3.5 0 0 1 0 7M18 14c2.5.7 4 2.5 4 6"></path></svg>';
		case 'search':
			return '<svg class="ic' + c + '" viewBox="0 0 24 24" fill="none" stroke="#a3acb8" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M21 21l-4.5-4.5"></path></svg>';
		case 'menu':
			return '<svg class="ic' + c + '" viewBox="0 0 24 24" fill="none" stroke="#e8eaed" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"></path></svg>';
		default:
			return '';
	}
}

function svgNode(type, extraClass, strokeColor) {
	const wrapper = document.createElement('span');
	wrapper.style.display = 'inline-flex';
	wrapper.style.alignItems = 'center';
	wrapper.style.justifyContent = 'center';
	wrapper.innerHTML = svg(type, extraClass, strokeColor);
	return wrapper.firstElementChild;
}

function formatVolume(bytes) {
	bytes = parseFloat(bytes) || 0;
	if (bytes <= 0) return '0 B';
	const k = 1000;
	const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
	const i = Math.floor(Math.log(bytes) / Math.log(k));
	const val = bytes / Math.pow(k, i);
	return (val >= 10 ? val.toFixed(1) : val.toFixed(2)) + ' ' + (sizes[i] || 'B');
}

function formatPackets(n) {
	n = parseFloat(n) || 0;
	if (n < 1000) return n.toFixed(0);
	if (n < 1000000) return (n / 1000).toFixed(1) + ' K';
	return (n / 1000000).toFixed(1) + ' M';
}

function getChainTagInfo(name) {
	if (name.includes('tailscale')) return { tag: 'TAILSCALE', cls: 'tg ts' };
	if (name.includes('guest')) return { tag: 'GUEST', cls: 'tg gst' };
	if (name.includes('wan')) return { tag: 'WAN', cls: 'tg wan' };
	if (name.includes('lan')) return { tag: 'LAN', cls: 'tg lan' };
	if (name.startsWith('srcnat') || name.startsWith('dstnat')) return { tag: 'NAT', cls: 'tg nat' };
	if (name.startsWith('mangle_') || name.startsWith('raw_')) return { tag: 'MANGLE', cls: 'tg mg' };
	if (name === 'syn_flood' || name === 'handle_reject' || name.startsWith('helper_')) return { tag: 'HELPER', cls: 'tg hp' };
	return { tag: 'CORE', cls: 'tg core' };
}

return view.extend({
	filterCategory: 'all',
	filterZone: 'all',
	filterSearch: '',
	hideEmpty: true,
	hideZero: false,
	viewMode: 'focus', // 'focus' | 'all'
	currentSelectedChain: 'fw4.input',
	rawNftData: null,
	rootNode: null,

	load() {
		return Promise.all([
			L.resolveDefault(fs.exec_direct('/usr/sbin/nft', ['--terse', '--json', 'list', 'ruleset'], 'json'), {}),
			fs.stat('/usr/sbin/iptables-legacy-save').then(function() {
				return L.resolveDefault(fs.exec_direct('/usr/sbin/iptables-legacy-save'), '');
			}).catch(function() {
				return L.resolveDefault(fs.exec_direct('/usr/sbin/iptables-save'), '');
			}),
			fs.stat('/usr/sbin/ip6tables-legacy-save').then(function() {
				return L.resolveDefault(fs.exec_direct('/usr/sbin/ip6tables-legacy-save'), '');
			}).catch(function() {
				return L.resolveDefault(fs.exec_direct('/usr/sbin/ip6tables-save'), '');
			})
		]);
	},

	isActionExpression(expr) {
		for (let k in expr) {
			if (expr.hasOwnProperty(k)) {
				switch (k) {
					case 'accept':
					case 'notrack':
					case 'reject':
					case 'drop':
					case 'jump':
					case 'goto':
					case 'continue':
					case 'snat':
					case 'dnat':
					case 'redirect':
					case 'mangle':
					case 'masquerade':
					case 'return':
					case 'flow':
					case 'ct helper':
					case 'log':
						return true;
				}
			}
		}
		return false;
	},

	exprToKey(expr) {
		let kind, spec;
		if (!Array.isArray(expr) && typeof(expr) == 'object') {
			for (let k in expr) {
				if (expr.hasOwnProperty(k)) {
					kind = k;
					spec = expr[k];
					break;
				}
			}
		}
		switch (kind || '-') {
			case 'meta':
			case 'ct':
			case 'rt':
				return '%h.%h'.format(kind, spec.key);
			case 'tcp option':
				return 'tcpoption.%h.%h'.format(spec.name, spec.field);
			case 'reject':
			case 'snat':
			case 'dnat':
				return '%h.%h'.format(kind, spec.family);
			default:
				return kind;
		}
	},

	exprToString(expr, hint) {
		if (typeof(expr) != 'object') {
			let s;
			if (hint)
				s = expr_translations['%s.%h'.format(hint, expr)];
			return s || '%h'.format(expr);
		}
		let kind, spec;
		if (Array.isArray(expr)) {
			kind = 'list';
			spec = expr;
		} else {
			for (let k in expr) {
				if (expr.hasOwnProperty(k)) {
					kind = k;
					spec = expr[k];
				}
			}
		}
		if (!kind)
			return '';
		const items = [];
		let k;
		switch (kind) {
			case 'prefix':
				return '%h/%d'.format(spec.addr, spec.len);
			case 'set':
			case 'list':
				for (var i = 0; i < spec.length; i++) {
					items.push(this.exprToString(spec[i]));
				}
				return items.join(', ');
			case 'concat':
				for (let s of spec)
					items.push(this.exprToString(s));
				return items.join('+');
			case 'range':
				return '%s-%s'.format(this.exprToString(spec[0], hint), this.exprToString(spec[1], hint));
			case 'payload':
				if (spec.protocol && spec.field) {
					k = '%h.%h'.format(spec.protocol, spec.field);
					return expr_translations[k] || '<em>%s</em>'.format(k);
				} else if (spec.base && spec.offset != null && spec.len != null) {
					k = 'payload.%h'.format(spec.base);
					return (expr_translations[k] || '<em>@%s,%%d,%%d</em>'.format(spec.base)).format(spec.offset + 1, spec.offset + spec.len + 1);
				}
				return 'payload: %s'.format(kind, JSON.stringify(spec));
			case '&':
			case '|':
			case '^':
				return '%s %h %s'.format(this.exprToString(spec[0], hint), kind, Array.isArray(spec[1]) ? '(%h)'.format(spec[1].join('|')) : this.exprToString(spec[1], hint));
			default:
				k = this.exprToKey(expr);
				if (k)
					return expr_translations[k] || '<em>%s</em>'.format(k);
				return '%s: %s'.format(kind, JSON.stringify(spec));
		}
	},

	renderVMap(spec, table) {
		const matchElem = E('span', { 'class': 'mc' }, [
			E('em', {}, _('Connection state')),
			' is ',
			E('b', {}, 'established or related')
		]);
		const actions = [];
		if (spec && spec.data && Array.isArray(spec.data.set)) {
			for (var i = 0; i < spec.data.set.length; i++) {
				const entry = spec.data.set[i];
				const mapKey = entry[0];
				const actionSpec = entry[1];
				const renderedAction = (typeof(actionSpec) == 'object' && this.isActionExpression(actionSpec))
					? this.renderExpr(actionSpec, table)
					: E('span', { 'class': 'ac rt' }, this.exprToString(actionSpec));
				actions.push(E('span', { 'style': 'display:inline-flex;align-items:center;margin-right:6px;' }, [
					E('span', { 'class': 'st' }, this.exprToString(mapKey)),
					E('span', { 'class': 'ar' }, '→'),
					renderedAction
				]));
			}
		}
		return { match: matchElem, actions: actions };
	},

	renderMatchExpr(spec) {
		switch (spec.op) {
			case '==':
			case '!=':
				if ((typeof(spec.right) == 'object' && spec.right.set) || (typeof(spec.right) == 'string' && spec.right.charAt(0) == '@'))
					spec.op = (spec.op == '==') ? 'in_set' : 'not_in_set';
				break;
			case 'in':
				if (typeof(spec.right) != 'object')
					spec.op = '==';
				break;
		}
		const leftStr = this.exprToString(spec.left);
		const rightStr = this.exprToString(spec.right, this.exprToKey(spec.left));
		const rawText = (op_translations[spec.op] || '<var>%s</var> %h <strong>%s</strong>'.format(spec.op)).format(leftStr, rightStr);
		const span = E('span', { 'class': 'mc' });
		span.innerHTML = rawText;
		return span;
	},

	renderRateUnit(value, unit) {
		if (!unit) unit = 'packets';
		return '%d %s'.format(value, expr_translations['unit.%h'.format(unit)] || unit);
	},

	renderExpr(expr, table) {
		let kind, spec;
		for (let k in expr) {
			if (expr.hasOwnProperty(k)) {
				kind = k;
				spec = expr[k];
			}
		}
		if (!kind) return E([]);
		let k;
		let a = [];
		const self = this;

		switch (kind) {
			case 'match':
				return this.renderMatchExpr(spec);

			case 'ct helper':
				return E('span', { 'class': 'ac rt' }, action_translations[kind].format(spec));

			case 'reject':
				return E('span', { 'class': 'ac dr', 'title': 'nft: reject' }, [ '✕ ', _('Reject') ]);

			case 'accept':
				return E('span', { 'class': 'ac al', 'title': 'nft: accept' }, [ '✓ ', _('Allow') ]);

			case 'drop':
				return E('span', { 'class': 'ac dr', 'title': 'nft: drop' }, [ '✕ ', _('Block') ]);

			case 'notrack':
				return E('span', { 'class': 'ac rt' }, _('Do not track'));

			case 'jump':
			case 'goto':
				const prefix = kind === 'jump' ? '→ ' + _('Continue in') : '↳ ' + _('Goto');
				const link = E('a', {
					'class': 'ac jp',
					'href': '#' + table + '.' + spec.target,
					'title': 'nft: ' + kind,
					'click': function(ev) {
						ev.preventDefault();
						self.jumpToChain(table, spec.target);
					}
				}, [
					prefix + ' ',
					E('b', { 'class': 'mono' }, spec.target)
				]);
				return link;

			case 'continue':
				return E('span', { 'class': 'ac rt' }, _('Continue'));

			case 'return':
				return E('span', { 'class': 'ac rt', 'title': 'nft: return' }, [ '↩ ', _('Stop checking here') ]);

			case 'snat':
			case 'dnat':
				return E('span', { 'class': 'ac al', 'title': 'nft: nat' }, [ '⇄ ', kind.toUpperCase() ]);

			case 'redirect':
				return E('span', { 'class': 'ac al', 'title': 'nft: redirect' }, [ '⇄ ', _('Redirect') ]);

			case 'masquerade':
				return E('span', { 'class': 'ac al', 'title': 'nft: masquerade' }, [ '⇄ ', _('Masquerade') ]);

			case 'mangle':
				return E('span', { 'class': 'ac rt' }, _('Set header'));

			case 'limit':
				k = 'limit';
				a = [this.renderRateUnit(spec.rate, spec.rate_unit), expr_translations['unit.%h'.format(spec.per)] || spec.per];
				if (spec.inv) k += '.inv';
				if (spec.burst) {
					k += '.burst';
					a.push(this.renderRateUnit(spec.burst, spec.burst_unit));
				}
				const lSpan = E('span', { 'class': 'mc' });
				lSpan.innerHTML = ''.format.apply(action_translations[k] || k, a);
				return lSpan;

			case 'flow':
				return E('span', { 'class': 'ac rt' }, 'flow ' + spec.flowtable.replace(/^@/, ''));

			case 'log':
				return E('span', { 'class': 'ac rt' }, _('Log event'));

			default:
				return E('span', { 'class': 'ac rt' }, '{ ' + kind + ' }');
		}
	},

	renderRule(data, spec, ruleIndex) {
		let empty = true;
		const matchesContainer = E('div', { 'class': 'mt' });
		const actionsContainer = E('div', { 'class': 'ax' });
		let ruleBytes = 0;

		if (Array.isArray(spec.expr)) {
			for (let se of spec.expr) {
				if (typeof(se) == 'string' && se.match(/^flow add (@\S+)$/))
					se = { flow: { op: "add", flowtable: RegExp.$1 } };

				if (se && se.vmap) {
					const vm = this.renderVMap(se.vmap, spec.table);
					dom.append(matchesContainer, [vm.match]);
					empty = false;
					if (typeof(se) == 'object' && se.counter) {
						ruleBytes = se.counter.bytes || 0;
					}
					for (let vma of vm.actions)
						dom.append(actionsContainer, [vma]);
					continue;
				}

				if (typeof(se) == 'object' && se.counter) {
					ruleBytes = se.counter.bytes || 0;
					continue;
				}

				const res = this.renderExpr(se, spec.table);
				if (this.isActionExpression(se)) {
					dom.append(actionsContainer, [res]);
				} else {
					dom.append(matchesContainer, [res]);
					empty = false;
				}
			}
		}

		if (empty)
			dom.append(matchesContainer, E('span', { 'class': 'mc any' }, _('Any other traffic')));

		const rawTitle = spec.comment ? spec.comment.replace(/^!fw4:\s*/, '') : '';
		const ruleTitle = rawTitle || (empty ? _('Catch-all rule') : _('Filter rule #%d').format(ruleIndex));
		const bytesStr = (ruleBytes > 0) ? formatVolume(ruleBytes) : '0 B';

		const ruleNode = E('div', {
			'class': 'ru',
			'data-handle': spec.handle || '',
			'data-bytes': ruleBytes,
			'data-search': (ruleTitle + ' ' + (matchesContainer.textContent || '') + ' ' + (actionsContainer.textContent || '')).toLowerCase()
		}, [
			E('span', { 'class': 'n' }, String(ruleIndex)),
			E('div', { 'class': 'rb' }, [
				E('div', { 'class': 'rtl' }, ruleTitle),
				E('div', { 'class': 'rw' }, [
					E('span', { 'class': 'lb' }, _('If')),
					matchesContainer
				]),
				E('div', { 'class': 'rw' }, [
					E('span', { 'class': 'lb' }, _('Then')),
					actionsContainer
				])
			]),
			E('span', { 'class': 'tr mono' }, bytesStr)
		]);

		return { row: ruleNode, bytes: ruleBytes };
	},

	getChainCategory(name, hook) {
		if (['dstnat', 'srcnat'].includes(name) || name.startsWith('srcnat_') || name.startsWith('dstnat_'))
			return 'nat';
		if (name.startsWith('mangle_') || name.startsWith('raw_'))
			return 'mangle';
		if (['syn_flood', 'handle_reject'].includes(name) || name.startsWith('helper_'))
			return 'helper';
		if (/_(lan|wan|tailscale|guest)$/.test(name) || /(from|to)_(lan|wan|tailscale|guest)$/.test(name))
			return 'zone';
		if (['input', 'forward', 'output', 'prerouting', 'postrouting'].includes(name) || name.startsWith('clientmonitor_'))
			return 'core';
		if (hook)
			return 'core';
		return 'core';
	},

	getChainZone(name) {
		const m = name.match(/(lan|wan|tailscale|guest)/);
		return m ? m[1] : null;
	},

	getChainGroupPriority(name) {
		if (name === 'input') return 10;
		if (name === 'forward') return 11;
		if (name === 'output') return 12;
		if (name === 'prerouting') return 13;
		if (name === 'postrouting') return 14;
		if (name === 'clientmonitor_block_forward') return 15;
		if (name === 'clientmonitor_block_input') return 16;

		if (name === 'input_lan') return 20;
		if (name === 'output_lan') return 21;
		if (name === 'forward_lan') return 22;
		if (name === 'accept_from_lan') return 23;
		if (name === 'accept_to_lan') return 24;
		if (name === 'helper_lan') return 25;
		if (name.includes('lan') && !name.includes('srcnat') && !name.includes('dstnat')) return 29;

		if (name === 'input_wan') return 30;
		if (name === 'output_wan') return 31;
		if (name === 'forward_wan') return 32;
		if (name === 'accept_to_wan') return 33;
		if (name === 'reject_from_wan') return 34;
		if (name === 'reject_to_wan') return 35;
		if (name.includes('wan') && !name.includes('srcnat') && !name.includes('dstnat')) return 39;

		if (name === 'input_tailscale') return 40;
		if (name === 'output_tailscale') return 41;
		if (name === 'forward_tailscale') return 42;
		if (name === 'accept_from_tailscale') return 43;
		if (name === 'accept_to_tailscale') return 44;
		if (name.includes('tailscale') && !name.includes('srcnat') && !name.includes('dstnat')) return 49;

		if (name === 'input_guest') return 50;
		if (name === 'output_guest') return 51;
		if (name === 'forward_guest') return 52;
		if (name === 'accept_to_guest') return 53;
		if (name === 'reject_from_guest') return 54;
		if (name === 'reject_to_guest') return 55;
		if (name.includes('guest') && !name.includes('srcnat') && !name.includes('dstnat')) return 59;

		if (name === 'srcnat') return 60;
		if (name.startsWith('srcnat_')) return 61;
		if (name === 'dstnat') return 62;
		if (name.startsWith('dstnat_')) return 63;

		if (name.startsWith('mangle_')) return 70;
		if (name.startsWith('raw_')) return 71;

		if (name === 'syn_flood') return 80;
		if (name === 'handle_reject') return 81;
		return 90;
	},

	applyFilters() {
		if (!this.rootNode) return;
		const s = (this.filterSearch || '').toLowerCase().trim();
		const cat = this.filterCategory;
		const zone = this.filterZone;
		const hideEmpty = this.hideEmpty;
		const hideZero = this.hideZero;

		const chainItems = this.rootNode.querySelectorAll('.gl .li');
		const chainCards = this.rootNode.querySelectorAll('.pv .pn');

		let visibleCount = 0;
		let visibleRules = 0;
		let firstVisibleChain = null;
		let currentChainVisible = false;

		chainItems.forEach(li => {
			const cKey = li.getAttribute('data-chain-key') || '';
			const cCat = li.getAttribute('data-category') || '';
			const cZone = li.getAttribute('data-zone') || '';
			const rCount = parseInt(li.getAttribute('data-rule-count'), 10) || 0;
			const searchHaystack = li.getAttribute('data-search') || '';

			let match = true;
			if (cat !== 'all' && cCat !== cat) match = false;
			if (zone !== 'all' && cZone !== zone) match = false;
			if (hideEmpty && rCount === 0) match = false;
			if (s && searchHaystack.indexOf(s) === -1) match = false;

			li.style.display = match ? 'flex' : 'none';

			if (match) {
				visibleCount++;
				visibleRules += rCount;
				if (!firstVisibleChain) firstVisibleChain = cKey;
				if (cKey === this.currentSelectedChain) currentChainVisible = true;
			}
		});

		// If current chain is filtered out in focus mode, auto-switch to first visible
		if (this.viewMode === 'focus' && !currentChainVisible && firstVisibleChain) {
			this.currentSelectedChain = firstVisibleChain;
		}

		chainCards.forEach(card => {
			const cKey = card.getAttribute('data-chain-key');
			const li = this.rootNode.querySelector('.gl .li[data-chain-key="' + cKey + '"]');
			const match = li && li.style.display !== 'none';

			// Filter inactive rules within card
			const rules = card.querySelectorAll('.ru');
			rules.forEach(ru => {
				const bytes = parseFloat(ru.getAttribute('data-bytes')) || 0;
				if (hideZero && bytes === 0) {
					ru.style.display = 'none';
				} else {
					ru.style.display = 'flex';
				}
			});

			if (this.viewMode === 'all') {
				card.style.display = match ? 'block' : 'none';
			} else {
				card.style.display = (match && cKey === this.currentSelectedChain) ? 'block' : 'none';
			}
		});

		// Sync .on highlight on sidebar items
		chainItems.forEach(li => {
			li.classList.toggle('on', li.getAttribute('data-chain-key') === this.currentSelectedChain);
		});

		const summary = this.rootNode.querySelector('#nft-filter-summary');
		if (summary) {
			summary.textContent = _('Showing %d groups · %d rules').format(visibleCount, visibleRules);
		}
		this.syncAdvancedHeight();
	},

	syncAdvancedHeight() {
		if (!this.rootNode || this._syncingHeight) return;
		this._syncingHeight = true;
		try {
			const gl = this.rootNode.querySelector('.gl');
			const pv = this.rootNode.querySelector('.pv');
			if (!gl || !pv) return;

			// On mobile / narrow screens, let natural flow handle height
			if (window.innerWidth <= 900) {
				gl.style.height = '';
				gl.style.maxHeight = '';
				return;
			}

			// Clear dynamic overrides to measure natural base height
			gl.style.height = '';
			gl.style.maxHeight = '';

			const leftBaseHeight = gl.offsetHeight;

			let rightHeight = 0;
			if (this.viewMode === 'all') {
				rightHeight = pv.offsetHeight;
			} else {
				const activeCard = pv.querySelector('.pn[style*="display: block"], .pn:not([style*="display: none"])');
				rightHeight = activeCard ? activeCard.offsetHeight : pv.offsetHeight;
			}

			// Scenario 1 (Right side is smaller than or equal to left side):
			// Do NOT change or shrink the height of the left-side grid. Leave it as it is.
			// (gl.style.height and gl.style.maxHeight remain empty, keeping CSS default max-height: 760px)

			// Scenario 2 (Right side becomes taller than left side):
			// Only in this scenario match the left-side grid's height dynamically to the taller right-side grid.
			if (rightHeight > leftBaseHeight) {
				gl.style.height = rightHeight + 'px';
				gl.style.maxHeight = rightHeight + 'px';
			}
		} finally {
			this._syncingHeight = false;
		}
	},

	selectChain(chainKey) {
		this.currentSelectedChain = chainKey;
		if (!this.rootNode) return;

		const chainItems = this.rootNode.querySelectorAll('.gl .li');
		chainItems.forEach(li => {
			li.classList.toggle('on', li.getAttribute('data-chain-key') === chainKey);
		});

		const chainCards = this.rootNode.querySelectorAll('.pv .pn');
		let activeCard = null;
		chainCards.forEach(card => {
			const match = (card.getAttribute('data-chain-key') === chainKey);
			if (this.viewMode === 'focus') {
				card.style.display = match ? 'block' : 'none';
			}
			if (match) activeCard = card;
		});

		if (activeCard && activeCard.isConnected) {
			if (this.viewMode === 'all') {
				activeCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
			} else if (window.innerWidth <= 900) {
				activeCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
			}
		}
		this.syncAdvancedHeight();
	},

	jumpToChain(table, chainName) {
		const targetKey = table + '.' + chainName;
		this.filterCategory = 'all';
		this.filterZone = 'all';
		this.filterSearch = '';

		const searchInput = this.rootNode ? this.rootNode.querySelector('#nft-search-input') : null;
		if (searchInput) searchInput.value = '';

		const zoneSelect = this.rootNode ? this.rootNode.querySelector('#nft-zone-select') : null;
		if (zoneSelect) zoneSelect.value = 'all';

		const tabs = this.rootNode ? this.rootNode.querySelectorAll('.tab') : [];
		tabs.forEach((t, i) => t.classList.toggle('on', i === 0));

		this.selectChain(targetKey);
		this.applyFilters();

		const card = this.rootNode ? this.rootNode.querySelector('.pn[data-chain-key="' + targetKey + '"]') : null;
		if (card) {
			card.scrollIntoView({ behavior: 'smooth', block: 'center' });
			card.style.borderColor = '#fb8c3a';
			setTimeout(() => { card.style.borderColor = 'var(--fluent-card-border, #3d3d3d)'; }, 2000);
		}
	},

	checkLegacyRules(ipt, ipt6) {
		let has_rules = false;
		for (let s of [ipt, ipt6]) {
			let lines = (s || '').trim().split(/\n/);
			for (let line of lines) {
				if (line.length && line[0] != '#' && line[0] != '*') {
					has_rules = true;
					break;
				}
			}
		}
		if (has_rules) {
			ui.addNotification(null, [
				E('p', _('Legacy iptables rules detected on system. These rules may conflict with or override nftables firewall rules.')),
				E('a', {
					'class': 'btn',
					'href': L.url('admin/status/iptables')
				}, _('Open iptables rules overview…'))
			], 'warning');
		}
	},

	render([nft, ipt, ipt6]) {
		this.checkLegacyRules(ipt, ipt6);
		if (!Array.isArray(nft.nftables))
			return E('em', _('No nftables ruleset loaded.'));

		this.rawNftData = nft.nftables;
		const self = this;

		const tables = [];
		const chains = [];
		const rules = [];

		for (let elem of nft.nftables) {
			if (elem.table) tables.push(elem.table);
			else if (elem.chain) chains.push(elem.chain);
			else if (elem.rule) rules.push(elem.rule);
		}

		const rulesByChain = new Map();
		let totalEvaluatedBytes = 0;
		let totalEvaluatedPackets = 0;

		for (let r of rules) {
			const key = r.table + '.' + r.chain;
			if (!rulesByChain.has(key)) rulesByChain.set(key, []);
			rulesByChain.get(key).push(r);

			if (Array.isArray(r.expr)) {
				for (let e of r.expr) {
					if (e && e.counter) {
						totalEvaluatedBytes += (e.counter.bytes || 0);
						totalEvaluatedPackets += (e.counter.packets || 0);
					}
				}
			}
		}

		let countCore = 0, countZone = 0, countNat = 0, countMangle = 0, countHelper = 0, countEmpty = 0;
		for (let c of chains) {
			const cat = this.getChainCategory(c.name, c.hook);
			const rList = rulesByChain.get(c.table + '.' + c.name) || [];
			if (rList.length === 0) countEmpty++;
			switch (cat) {
				case 'core': countCore++; break;
				case 'zone': countZone++; break;
				case 'nat': countNat++; break;
				case 'mangle': countMangle++; break;
				case 'helper': countHelper++; break;
			}
		}

		let inputPolicy = 'drop';
		let forwardPolicy = 'drop';
		let outputPolicy = 'accept';
		for (let c of chains) {
			if (c.name === 'input' && c.policy) inputPolicy = c.policy;
			if (c.name === 'forward' && c.policy) forwardPolicy = c.policy;
			if (c.name === 'output' && c.policy) outputPolicy = c.policy;
		}

		// Zone traffic sums
		let lanBytes = 0, wanBytes = 0, tsBytes = 0, guestBytes = 0;
		let lanChainsCount = 0, wanChainsCount = 0, tsChainsCount = 0, guestChainsCount = 0;
		let lanRulesCount = 0, wanRulesCount = 0, tsRulesCount = 0, guestRulesCount = 0;

		let wanOutBytes = 0, wanInBytes = 0, wanRejectBytes = 0;
		let clientMonitorRulesCount = 0;

		for (let c of chains) {
			const key = c.table + '.' + c.name;
			const rList = rulesByChain.get(key) || [];
			let cBytes = 0;
			for (let r of rList) {
				if (Array.isArray(r.expr)) {
					for (let e of r.expr) {
						if (e && e.counter) cBytes += (e.counter.bytes || 0);
					}
				}
			}

			if (c.name.includes('lan')) { lanBytes += cBytes; lanChainsCount++; lanRulesCount += rList.length; }
			if (c.name.includes('wan')) { wanBytes += cBytes; wanChainsCount++; wanRulesCount += rList.length; }
			if (c.name.includes('tailscale')) { tsBytes += cBytes; tsChainsCount++; tsRulesCount += rList.length; }
			if (c.name.includes('guest')) { guestBytes += cBytes; guestChainsCount++; guestRulesCount += rList.length; }

			if (c.name === 'accept_to_wan') wanOutBytes = cBytes;
			if (c.name === 'input_wan') wanInBytes = cBytes;
			if (c.name === 'reject_from_wan') wanRejectBytes = cBytes;

			if (c.name.startsWith('clientmonitor_')) clientMonitorRulesCount += rList.length;
		}

		const totalWanHighlight = Math.max(1, wanOutBytes + wanInBytes + wanRejectBytes);

		const viewNode = E('div', { 'id': 'nft-view' });
		this.rootNode = viewNode;

		const nftStyle = `
#nft-view {
	margin: 0;
	background: transparent;
	color: var(--fluent-text, #ffffff);
	font-family: Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
	font-size: 14px;
	border-radius: 14px;
	padding: 0;
	container-type: inline-size;
	box-sizing: border-box;
	width: 100%;
}
#nft-view * { box-sizing: border-box; }
#nft-view .top { display: flex; align-items: center; gap: 12px; margin-bottom: 16px; }
#nft-view .top h1 { margin: 0; font-size: 24px; font-weight: 700; color: var(--fluent-text, #ffffff); flex: 1; }
#nft-view .menu { display: none; width: 44px; height: 44px; align-items: center; justify-content: center; border: 1px solid var(--fluent-card-border, #3d3d3d); border-radius: 10px; background: var(--fluent-card-bg, #292929); }
#nft-view .g { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 16px; margin-bottom: 16px; align-items: stretch; }
#nft-view .c { background: var(--fluent-card-bg, #292929); border: 1px solid var(--fluent-card-border, #3d3d3d); border-radius: 14px; padding: 18px; min-width: 0; overflow: hidden; }
#nft-view .s3 { grid-column: span 3; }
#nft-view .s4 { grid-column: span 4; }
#nft-view .s5 { grid-column: span 5; }
#nft-view .s7 { grid-column: span 7; }
#nft-view .s12 { grid-column: span 12; }
#nft-view .t { display: flex; gap: 14px; align-items: flex-start; }
#nft-view .tx { min-width: 0; flex: 1; }
#nft-view .ic { width: 20px; height: 20px; flex: none; vertical-align: middle; }
#nft-view .ic.icb { width: 36px; height: 36px; padding: 8px; background: var(--fluent-bg-hover, #383838); border-radius: 50%; }
#nft-view .k { font-size: 12px; color: var(--fluent-text-secondary, #adadad); text-transform: uppercase; letter-spacing: .04em; }
#nft-view .v { font-size: 22px; font-weight: 600; margin: 4px 0; color: var(--fluent-text, #ffffff); }
#nft-view .m { font-size: 12px; color: var(--fluent-text-secondary, #adadad); }
#nft-view .mono { font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 12.5px; }
#nft-view h2, #nft-view .h2 { margin: 0 0 14px; font-size: 14px; font-weight: 600; letter-spacing: .03em; text-transform: uppercase; display: flex; align-items: center; gap: 10px; color: var(--fluent-text, #ffffff); }
#nft-view h2 span, #nft-view .h2 span { flex: 1; min-width: 0; }
#nft-view .chip { font-style: normal; font-size: 12px; font-weight: 600; padding: 3px 10px; border-radius: 20px; white-space: nowrap; text-transform: none; letter-spacing: 0; }
#nft-view .ok2 { background: #1f7a4d; color: #fff; }
#nft-view .gr { background: var(--fluent-progress-bg, #3d3d3d); color: #c9cfd8; }
#nft-view .bl { background: var(--fluent-primary-light, #0b243d); color: var(--fluent-primary, #4da6ff); }
#nft-view .ban { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; margin-bottom: 16px; border-left: 4px solid #3ecf8e; }
#nft-view .ban .ic.icb { width: 48px; height: 48px; padding: 11px; background: #173d2e; }
#nft-view .bt { flex: 1 1 320px; min-width: 0; }
#nft-view .bh { margin: 0 0 4px; font-size: 18px; text-transform: none; letter-spacing: 0; display: block; font-weight: 700; color: var(--fluent-text, #ffffff); }
#nft-view .bc { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
#nft-view .rf { display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 16px; border-radius: 10px; border: 1px solid #7a5a1f; background: #3a2f1a; color: #ffb866; font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; transition: background .15s; }
#nft-view .rf:hover { background: #4a3c20; }
#nft-view .bar { height: 6px; border-radius: 3px; background: var(--fluent-progress-bg, #3d3d3d); margin: 8px 0 2px; overflow: hidden; }
#nft-view .bar i { display: block; height: 100%; background: #3ecf8e; border-radius: 3px; transition: width .3s ease; }
#nft-view .pols { display: flex; gap: 6px; flex-wrap: wrap; margin: 6px 0 8px; }
#nft-view .pc { font-size: 12px; padding: 4px 9px; border-radius: 8px; white-space: nowrap; border: 1px solid; }
#nft-view .pc b { font-weight: 700; }
#nft-view .al { background: #173d2e; color: #7ee2b0; border-color: #2c7a58; }
#nft-view .dr { background: #3d1d1d; color: #ff9b9b; border-color: #8a4440; }
#nft-view .lm { background: #3a3014; color: #f5c04a; border-color: #8a7a1f; }
#nft-view .zc { display: flex; flex-direction: column; gap: 0; }
#nft-view .zh { display: flex; align-items: center; gap: 12px; margin-bottom: 10px; }
#nft-view .zr { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--fluent-card-border, #3d3d3d); font-size: 13px; }
#nft-view .zr > span:first-child { color: #c9cfd8; }
#nft-view .zf { margin-top: auto; padding-top: 10px; font-size: 12px; color: var(--fluent-text-secondary, #adadad); }
#nft-view .mx { overflow-x: auto; }
#nft-view .mh, #nft-view .mr { display: grid; grid-template-columns: minmax(150px, 1.3fr) repeat(5, minmax(96px, 1fr)); gap: 8px; align-items: center; min-width: 640px; }
#nft-view .mh { font-size: 12px; color: var(--fluent-text-secondary, #adadad); text-transform: uppercase; letter-spacing: .04em; padding: 0 0 8px; }
#nft-view .mr { padding: 6px 0; border-top: 1px solid var(--fluent-card-border, #3d3d3d); }
#nft-view .mn { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 500; color: var(--fluent-text, #ffffff); }
#nft-view .cl { display: inline-block; text-align: center; font-size: 12px; font-weight: 600; border-radius: 8px; padding: 6px 8px; border: 1px solid; width: 100%; box-sizing: border-box; }
#nft-view .cl.al { background: #173d2e; color: #7ee2b0; border-color: #2c7a58; }
#nft-view .cl.dr { background: #3d1d1d; color: #ff9b9b; border-color: #8a4440; }
#nft-view .cl.lm { background: #3a3014; color: #f5c04a; border-color: #8a7a1f; }
#nft-view .cl.sf { background: var(--fluent-bg, #1f1f1f); color: #7a8492; border-color: #3a3a3a; }
#nft-view .lg2 { display: flex; gap: 8px 12px; flex-wrap: wrap; align-items: center; margin-top: 12px; font-size: 12px; color: var(--fluent-text-secondary, #adadad); }
#nft-view .lg2 .cl { padding: 3px 8px; width: auto; }
#nft-view .pr { display: flex; gap: 12px; align-items: flex-start; padding: 12px 0; border-bottom: 1px solid var(--fluent-card-border, #3d3d3d); }
#nft-view .pr:last-child { border-bottom: 0; }
#nft-view .pb { flex: 1; min-width: 0; }
#nft-view .pb b { font-size: 14px; font-weight: 600; color: var(--fluent-text, #ffffff); }
#nft-view .lk { color: var(--fluent-primary, #4da6ff); cursor: pointer; text-decoration: none; }
#nft-view .lk:hover { text-decoration: underline; }
#nft-view .sw { flex: none; width: 42px; height: 24px; border-radius: 12px; background: #4a4a4a; position: relative; margin-top: 4px; }
#nft-view .sw i { position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%; background: #fff; transition: left .15s; }
#nft-view .sw.on { background: #1f7a4d; }
#nft-view .sw.on i { left: 21px; }
#nft-view .hls { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px 24px; }
#nft-view .hl { min-width: 0; }
#nft-view .kv { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 16px; font-size: 13px; }
#nft-view .kv span { color: var(--fluent-text-secondary, #adadad); }
#nft-view .kv b { font-weight: 500; margin-left: auto; color: var(--fluent-text, #ffffff); }
#nft-view .tool { margin-bottom: 14px; }
#nft-view .trow { display: flex; gap: 10px; flex-wrap: wrap; }
#nft-view .srch { flex: 1 1 260px; display: flex; align-items: center; gap: 10px; background: var(--fluent-bg, #1f1f1f); border: 1px solid var(--fluent-card-border, #3d3d3d); border-radius: 10px; padding: 0 12px; min-height: 44px; }
#nft-view .srch input { flex: 1; min-width: 0; background: transparent; border: 0; outline: 0; color: var(--fluent-text, #ffffff); font: inherit; min-height: 42px; }
#nft-view .srch input::placeholder { color: #8f99a6; }
#nft-view select { min-height: 44px; background: var(--fluent-bg, #1f1f1f); color: var(--fluent-text, #ffffff); border: 1px solid var(--fluent-card-border, #3d3d3d); border-radius: 10px; padding: 0 12px; font: inherit; font-size: 13px; flex: 0 1 280px; cursor: pointer; }
#nft-view button { font: inherit; font-size: 13px; color: var(--fluent-text, #ffffff); cursor: pointer; }
#nft-view .tabs { display: flex; gap: 8px; flex-wrap: wrap; margin: 14px 0; }
#nft-view .tab { min-height: 40px; padding: 0 14px; border-radius: 20px; border: 1px solid var(--fluent-card-border, #3d3d3d); background: var(--fluent-bg, #1f1f1f); color: #c9cfd8; transition: all .15s ease; }
#nft-view .tab:hover { background: #333; color: #fff; }
#nft-view .tab em { font-style: normal; font-size: 12px; color: var(--fluent-text-secondary, #adadad); margin-left: 4px; }
#nft-view .tab.on { border-color: #fb8c3a; background: #3a2a14; color: #ffb866; font-weight: 600; }
#nft-view .tab.on em { color: #ffb866; }
#nft-view .orow { display: flex; gap: 12px 16px; flex-wrap: wrap; align-items: center; border-top: 1px solid var(--fluent-card-border, #3d3d3d); padding-top: 12px; }
#nft-view .ck { display: flex; align-items: center; gap: 8px; font-size: 13px; min-height: 36px; cursor: pointer; user-select: none; color: #c9cfd8; }
#nft-view .ck input { width: 18px; height: 18px; accent-color: var(--fluent-primary, #4da6ff); cursor: pointer; }
#nft-view .sp { flex: 1; }
#nft-view .sm { display: inline-flex; align-items: center; min-height: 40px; padding: 0 14px; border-radius: 10px; border: 1px solid var(--fluent-card-border, #3d3d3d); background: var(--fluent-bg, #1f1f1f); font-size: 13px; cursor: pointer; color: #c9cfd8; transition: all .15s ease; user-select: none; }
#nft-view .sm:hover { background: #333; color: #fff; }
#nft-view .sm.on { border-color: #fb8c3a; background: #3a2a14; color: #ffb866; font-weight: 600; }
#nft-view .ms { display: grid; grid-template-columns: minmax(280px, 340px) minmax(0, 1fr); gap: 16px; align-items: start; width: 100%; }
#nft-view .pv { min-width: 0; width: 100%; flex: 1 1 auto; display: flex; flex-direction: column; }
#nft-view .gl { max-height: 760px; overflow-y: auto; background: var(--fluent-bg, #1f1f1f); border: 1px solid var(--fluent-card-border, #3d3d3d); border-radius: 12px; padding: 8px; box-sizing: border-box; }
#nft-view .lh { font-size: 12px; color: var(--fluent-text-secondary, #adadad); text-transform: uppercase; letter-spacing: .05em; padding: 12px 8px 6px; font-weight: 700; }
#nft-view .lh em { font-style: normal; background: var(--fluent-progress-bg, #3d3d3d); border-radius: 6px; padding: 1px 7px; margin-left: 6px; font-size: 11px; }
#nft-view .li { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border: 1px solid transparent; border-radius: 10px; cursor: pointer; min-height: 48px; transition: background .15s ease, border-color .15s ease; }
#nft-view .li:hover { background: var(--fluent-card-bg, #292929); }
#nft-view .li.on { background: #2d261e; border-color: #fb8c3a; }
#nft-view .ln { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
#nft-view .ln b { font-size: 13px; overflow-wrap: anywhere; color: var(--fluent-text, #ffffff); }
#nft-view .ln small { font-size: 12px; color: var(--fluent-text-secondary, #adadad); line-height: 1.3; }
#nft-view .lc { font-size: 12px; background: var(--fluent-progress-bg, #3d3d3d); border-radius: 6px; padding: 2px 8px; color: #c9cfd8; }
#nft-view .lbar { height: 4px; border-radius: 2px; background: var(--fluent-progress-bg, #3d3d3d); margin-top: 4px; overflow: hidden; }
#nft-view .lbar i { display: block; height: 100%; background: #38b6d8; }
#nft-view .pn { background: var(--fluent-card-bg, #292929); border: 1px solid var(--fluent-card-border, #3d3d3d); border-radius: 12px; overflow: hidden; margin-bottom: 16px; }
#nft-view header::before, #nft-view header::after,
#nft-view .ph::before, #nft-view .ph::after { content: none !important; display: none !important; width: 0 !important; height: 0 !important; background: transparent !important; }
#nft-view h1, #nft-view h2, #nft-view h3, #nft-view h4 { background: transparent !important; border-radius: 0 !important; box-shadow: none !important; padding: 0 !important; }
#nft-view h2, #nft-view .h2 { margin: 0 0 16px !important; font-size: 14px; font-weight: 600; letter-spacing: .03em; text-transform: uppercase; display: flex; align-items: center; gap: 10px; color: var(--fluent-text, #ffffff); }
#nft-view .adv h2 { margin: 0 0 8px !important; }
#nft-view .adv-sub { margin: 8px 0 18px !important; font-size: 13px; color: var(--fluent-text-secondary, #adadad); line-height: 1.4; }
#nft-view .s7 h2, #nft-view .s5 h2 { margin: 0 0 16px !important; }
#nft-view .ph { position: static !important; padding: 16px 20px; background: transparent !important; border-bottom: 1px solid rgba(255, 255, 255, 0.08); }
#nft-view .pt1 { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
#nft-view .ph h3, #nft-view .pt1 h3 { display: inline !important; margin: 0 !important; padding: 0 !important; font-size: 16px !important; font-weight: 700 !important; color: #f1f3f5 !important; letter-spacing: -0.01em !important; background: transparent !important; border: none !important; border-radius: 0 !important; box-shadow: none !important; }
#nft-view .pd { margin: 8px 0 0; font-size: 13px; color: #9aa3af; line-height: 1.5; }
#nft-view .tg { font-size: 11px; font-weight: 700; letter-spacing: .04em; padding: 3px 8px; border-radius: 6px; border: 1px solid; white-space: nowrap; }
#nft-view .tg.core { color: #5fd6cf; background: #12363a; border-color: #23666a; }
#nft-view .tg.lan { color: #7ee2b0; background: #173d2e; border-color: #2c7a58; }
#nft-view .tg.wan { color: #ff9b9b; background: #3d1d1d; border-color: #8a4440; }
#nft-view .tg.ts { color: var(--fluent-primary, #4da6ff); background: #1f2a5a; border-color: #3f55b8; }
#nft-view .tg.gst { color: #ffb866; background: #3a2a14; border-color: #8a5a1f; }
#nft-view .tg.nat { color: #f5c04a; background: #3a3014; border-color: #8a7a1f; }
#nft-view .tg.mg, #nft-view .tg.hp { color: #c9cfd8; background: #303030; border-color: #4a4a4a; }
#nft-view .hk { font-size: 12px; color: var(--fluent-text-secondary, #adadad); border: 1px solid var(--fluent-card-border, #3d3d3d); border-radius: 6px; padding: 2px 8px; }
#nft-view .hk b { color: #ffb866; font-weight: 500; }
#nft-view .rt2 { margin-left: auto; display: flex; align-items: center; gap: 10px; }
#nft-view .cnt { font-size: 12px; background: var(--fluent-progress-bg, #3d3d3d); border-radius: 6px; padding: 3px 8px; white-space: nowrap; color: #c9cfd8; }
#nft-view .hash { color: var(--fluent-primary, #4da6ff); font-weight: 600; text-decoration: none; }
#nft-view .tb { width: 70px; height: 6px; border-radius: 3px; background: var(--fluent-progress-bg, #3d3d3d); overflow: hidden; }
#nft-view .tb i { display: block; height: 100%; background: #38b6d8; }
#nft-view .tv { font-size: 12px; color: #38b6d8; background: #12303a; padding: 2px 8px; border-radius: 6px; }
#nft-view .ru { display: flex; gap: 12px; align-items: flex-start; padding: 12px 16px; border-top: 1px solid var(--fluent-card-border, #3d3d3d); }
#nft-view .ru:first-of-type { border-top: 0; }
#nft-view .n { flex: none; width: 26px; height: 26px; border-radius: 50%; background: var(--fluent-progress-bg, #3d3d3d); font-size: 12px; display: flex; align-items: center; justify-content: center; color: var(--fluent-text, #ffffff); font-weight: 600; }
#nft-view .rb { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
#nft-view .rtl { font-size: 13px; font-weight: 600; color: var(--fluent-text, #ffffff); }
#nft-view .rw { display: flex; gap: 10px; align-items: flex-start; }
#nft-view .lb { flex: none; width: 36px; font-size: 11px; font-weight: 700; color: var(--fluent-text-secondary, #adadad); text-transform: uppercase; letter-spacing: .05em; padding-top: 5px; }
#nft-view .mt, #nft-view .ax { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; min-width: 0; }
#nft-view .tr { flex: none; font-size: 12px; color: var(--fluent-text-secondary, #adadad); background: #303030; border-radius: 6px; padding: 2px 8px; }
#nft-view .mc { font-size: 12px; color: #c9cfd8; background: #2f2f2f; border: 1px solid #3f3f3f; border-radius: 6px; padding: 4px 8px; overflow-wrap: anywhere; line-height: 1.4; }
#nft-view .mc em { font-style: normal; color: #f5a623; }
#nft-view .mc b { color: #fff; font-weight: 600; }
#nft-view .mc var { color: #f5a623; font-style: normal; font-weight: 600; }
#nft-view .mc strong { color: #fff; font-weight: 600; }
#nft-view .mc.any { font-style: italic; color: var(--fluent-text-secondary, #adadad); }
#nft-view .ac { display: inline-block; font-size: 12px; font-weight: 600; border-radius: 6px; padding: 4px 9px; border: 1px solid; overflow-wrap: anywhere; text-decoration: none; }
#nft-view .ac.al { background: #173d2e; color: #7ee2b0; border-color: #2c7a58; }
#nft-view .ac.dr { background: #3d1d1d; color: #ff9b9b; border-color: #8a4440; }
#nft-view .ac.jp { background: #1f2a5a; color: var(--fluent-primary, #4da6ff); border-color: #3f55b8; }
#nft-view .ac.rt { background: #303030; color: #c9cfd8; border-color: #4a4a4a; }
#nft-view .st { font-size: 12px; color: #f5a623; background: #3a3014; border: 1px solid #6a5a1c; border-radius: 6px; padding: 3px 8px; }
#nft-view .ar { color: var(--fluent-text-secondary, #adadad); margin: 0 6px; }

/* Responsive adjustments */
@media(max-width: 900px) {
	#nft-view { padding: 12px; }
}
@container (max-width: 1280px) {
	#nft-view .s7, #nft-view .s5 { grid-column: span 12; }
	#nft-view .prl { display: grid; grid-template-columns: 1fr 1fr; gap: 0 28px; }
}
@container (max-width: 900px) {
	#nft-view .g { grid-template-columns: repeat(6, minmax(0, 1fr)); }
	#nft-view .s3, #nft-view .s4 { grid-column: span 3; }
	#nft-view .s5, #nft-view .s7, #nft-view .s12 { grid-column: span 6; }
	#nft-view .ms { grid-template-columns: 1fr; }
	#nft-view .gl { max-height: 320px; }
}
@container (max-width: 680px) {
	#nft-view .g { grid-template-columns: minmax(0, 1fr); }
	#nft-view .g > * { grid-column: 1 / -1 !important; }
	#nft-view .sp { display: none; }
	#nft-view .rw { flex-direction: column; gap: 4px; }
	#nft-view .lb { width: auto; padding-top: 0; }
	#nft-view .rt2 { margin-left: 0; width: 100%; }
	#nft-view .ru { padding: 12px; }
	#nft-view .prl { grid-template-columns: 1fr; }
	#nft-view .tabs { flex-wrap: nowrap; overflow-x: auto; padding-bottom: 4px; }
	#nft-view .tab { flex: none; }
	#nft-view .mh { display: none; }
	#nft-view .mr { grid-template-columns: 1fr; min-width: 0; gap: 6px; padding: 12px 0; }
	#nft-view .mn { font-weight: 600; margin-bottom: 2px; }
	#nft-view .cw { display: flex; justify-content: space-between; align-items: center; font-size: 13px; }
	#nft-view .cw.self { display: none; }
	#nft-view .cw::before { display: inline; content: "To " attr(data-l); color: var(--fluent-text-secondary, #adadad); }
	#nft-view .bc { width: 100%; }
	#nft-view .bc .rf { flex: 1; justify-content: center; }
	#nft-view .ban { border-left-width: 3px; }
}

@media (max-width: 900px) {
	#nft-view .side { display: none; }
	#nft-view .menu { display: inline-flex; }
	#nft-view .g { grid-template-columns: repeat(6, minmax(0, 1fr)); }
	#nft-view .s3, #nft-view .s4 { grid-column: span 3; }
	#nft-view .s5, #nft-view .s7, #nft-view .s12 { grid-column: span 6; }
	#nft-view .ms { grid-template-columns: 1fr; }
	#nft-view .gl { max-height: 280px; }
	#nft-view .pv { width: 100%; }
}
@media (max-width: 680px) {
	#nft-view .g { grid-template-columns: minmax(0, 1fr); }
	#nft-view .g > * { grid-column: 1 / -1 !important; }
	#nft-view .sp { display: none; }
	#nft-view .rw { flex-direction: column; gap: 4px; }
	#nft-view .lb { width: auto; padding-top: 0; }
	#nft-view .rt2 { margin-left: 0; width: 100%; justify-content: space-between; }
	#nft-view .ru { padding: 12px; gap: 10px; }
	#nft-view .tabs { flex-wrap: nowrap; overflow-x: auto; padding-bottom: 6px; -webkit-overflow-scrolling: touch; }
	#nft-view .tab { flex: none; min-height: 40px; }
	#nft-view .mh { display: none; }
	#nft-view .mr { grid-template-columns: 1fr; min-width: 0; gap: 6px; padding: 12px 0; border-top: 1px solid #333; }
	#nft-view .mn { font-weight: 600; margin-bottom: 2px; }
	#nft-view .cw { display: flex; justify-content: space-between; align-items: center; font-size: 13px; }
	#nft-view .cw.self { display: none; }
	#nft-view .cw::before { display: inline; content: "To " attr(data-l); color: var(--fluent-text-secondary, #adadad); }
	#nft-view .bc { width: 100%; }
	#nft-view .bc .rf { flex: 1; justify-content: center; }
	#nft-view .ban { border-left-width: 3px; }
}
`;

		viewNode.appendChild(E('style', {}, nftStyle));

		// 1. Top Bar
		const topBar = E('div', { 'class': 'top' }, [
			E('span', { 'class': 'menu' }, [ svgNode('menu') ]),
			E('h1', {}, _('Firewall'))
		]);
		viewNode.appendChild(topBar);

		// 2. Banner
		const banner = E('div', { 'class': 'c ban' }, [
			E('div', { 'class': 'bi' }, [ svgNode('shield-big') ]),
			E('div', { 'class': 'bt' }, [
				E('h2', { 'class': 'bh' }, _('Your firewall is on and protecting your network')),
				E('div', { 'class': 'm' }, _('Incoming connections from the Internet are blocked unless you started them. Hardware and software offload are active.'))
			]),
			E('div', { 'class': 'bc' }, [
				E('span', { 'class': 'chip ok2' }, _('Active')),
				E('span', { 'class': 'chip gr mono' }, 'fw4 · nftables'),
				E('button', {
					'class': 'rf',
					'click': function(ev) {
						const btn = ev.currentTarget;
						const origText = btn.innerHTML;
						btn.innerHTML = '⏳ ' + _('Refreshing…');
						btn.disabled = true;

						fs.exec_direct('/usr/sbin/nft', ['--terse', '--json', 'list', 'ruleset'], 'json').then(function(newNft) {
							btn.innerHTML = origText;
							btn.disabled = false;
							if (newNft && Array.isArray(newNft.nftables)) {
								ui.addNotification(null, E('p', _('Firewall ruleset and counters refreshed successfully.')), 4000, 'info');
								const parent = viewNode.parentNode;
								if (parent) {
									const newView = self.render([newNft, ipt, ipt6]);
									parent.replaceChild(newView, viewNode);
								}
							}
						}).catch(function(err) {
							btn.innerHTML = origText;
							btn.disabled = false;
							ui.addNotification(null, E('p', _('Failed to refresh firewall rules: %s').format(err.message)), 5000, 'danger');
						});
					}
				}, [
					svgNode('refresh'),
					document.createTextNode(_('Refresh rules'))
				])
			])
		]);
		viewNode.appendChild(banner);

		// 3. 4-Metrics Cards Grid
		const inDrop = (inputPolicy === 'drop' || inputPolicy === 'reject');
		const fwdDrop = (forwardPolicy === 'drop' || forwardPolicy === 'reject');
		const outAllow = (outputPolicy === 'accept');

		const summaryGrid = E('div', { 'class': 'g' }, [
			// Engine
			E('div', { 'class': 'c t s3' }, [
				svgNode('shield', 'ib'),
				E('div', { 'class': 'tx' }, [
					E('div', { 'class': 'k' }, _('Firewall engine')),
					E('div', { 'class': 'v mono', 'style': 'color:#fb8c3a;' }, 'fw4'),
					E('div', { 'class': 'm' }, _('Linux nftables · inet table'))
				])
			]),
			// Rule groups in use
			E('div', { 'class': 'c t s3' }, [
				svgNode('list', 'ib'),
				E('div', { 'class': 'tx' }, [
					E('div', { 'class': 'k' }, _('Rule groups in use')),
					E('div', { 'class': 'v' }, [
						String(chains.length - countEmpty) + ' ',
						E('span', { 'class': 'm', 'style': 'font-size:16px;' }, '/ ' + chains.length)
					]),
					E('div', { 'class': 'm' }, _('%d active rules · %d empty groups').format(rules.length, countEmpty)),
					E('div', { 'class': 'bar' }, [
						E('i', { 'style': 'width:' + Math.round((chains.length - countEmpty) / Math.max(1, chains.length) * 100) + '%;' })
					])
				])
			]),
			// Default protection
			E('div', { 'class': 'c t s3' }, [
				svgNode('lock', 'ib'),
				E('div', { 'class': 'tx' }, [
					E('div', { 'class': 'k' }, _('Default protection')),
					E('div', { 'class': 'pols' }, [
						E('span', { 'class': 'pc ' + (inDrop ? 'dr' : 'al') }, [
							document.createTextNode(_('Incoming ')),
							E('b', {}, inDrop ? _('Block') : _('Allow'))
						]),
						E('span', { 'class': 'pc ' + (fwdDrop ? 'dr' : 'al') }, [
							document.createTextNode(_('Passing through ')),
							E('b', {}, fwdDrop ? _('Block') : _('Allow'))
						]),
						E('span', { 'class': 'pc ' + (outAllow ? 'al' : 'dr') }, [
							document.createTextNode(_('Router outgoing ')),
							E('b', {}, outAllow ? _('Allow') : _('Block'))
						])
					]),
					E('div', { 'class': 'm' }, _('Hardware & software offload active'))
				])
			]),
			// Traffic checked
			E('div', { 'class': 'c t s3' }, [
				svgNode('chart', 'ib'),
				E('div', { 'class': 'tx' }, [
					E('div', { 'class': 'k' }, _('Traffic checked')),
					E('div', { 'class': 'v mono', 'style': 'color:#38b6d8;' }, formatVolume(totalEvaluatedBytes)),
					E('div', { 'class': 'm' }, _('%s packets matched by rules').format(formatPackets(totalEvaluatedPackets)))
				])
			])
		]);
		viewNode.appendChild(summaryGrid);

		// 4. 4 Zone Cards Grid
		const zoneCardsGrid = E('div', { 'class': 'g' }, [
			// Home network (br-lan)
			E('div', { 'class': 'c zc s3', 'style': 'border-top: 3px solid #3ecf8e;' }, [
				E('div', { 'class': 'zh' }, [
					svgNode('home', 'icb'),
					E('div', {}, [
						E('b', {}, _('Home network')),
						E('div', { 'class': 'm mono' }, 'br-lan')
					])
				]),
				E('div', { 'class': 'zr' }, [
					E('span', {}, _('Can open router pages')),
					E('span', { 'class': 'pc al' }, _('Allowed'))
				]),
				E('div', { 'class': 'zr' }, [
					E('span', {}, _('Can reach the Internet')),
					E('span', { 'class': 'pc al' }, _('Allowed'))
				]),
				E('div', { 'class': 'zr' }, [
					E('span', {}, _('Can reach Guest network')),
					E('span', { 'class': 'pc dr' }, _('Blocked'))
				]),
				E('div', { 'class': 'zf' }, _('%d rule groups · %s').format(lanChainsCount, formatVolume(lanBytes)))
			]),

			// Internet (wan)
			E('div', { 'class': 'c zc s3', 'style': 'border-top: 3px solid #ef6b6b;' }, [
				E('div', { 'class': 'zh' }, [
					svgNode('globe', 'icb'),
					E('div', {}, [
						E('b', {}, _('Internet')),
						E('div', { 'class': 'm mono' }, 'wan')
					])
				]),
				E('div', { 'class': 'zr' }, [
					E('span', {}, _('Can open router pages')),
					E('span', { 'class': 'pc lm' }, _('Limited'))
				]),
				E('div', { 'class': 'zr' }, [
					E('span', {}, _('Can reach Home network')),
					E('span', { 'class': 'pc dr' }, _('Blocked'))
				]),
				E('div', { 'class': 'zr' }, [
					E('span', {}, _('Unrequested traffic')),
					E('span', { 'class': 'pc dr' }, _('Refused'))
				]),
				E('div', { 'class': 'zf' }, _('%d groups · %d rules · %s').format(wanChainsCount, wanRulesCount, formatVolume(wanBytes)))
			]),

			// VPN (Tailscale)
			E('div', { 'class': 'c zc s3', 'style': 'border-top: 3px solid #7b8cff;' }, [
				E('div', { 'class': 'zh' }, [
					svgNode('vpn', 'icb'),
					E('div', {}, [
						E('b', {}, _('VPN (Tailscale)')),
						E('div', { 'class': 'm mono' }, 'tailscale0')
					])
				]),
				E('div', { 'class': 'zr' }, [
					E('span', {}, _('Can open router pages')),
					E('span', { 'class': 'pc al' }, _('Allowed'))
				]),
				E('div', { 'class': 'zr' }, [
					E('span', {}, _('Can reach Home network')),
					E('span', { 'class': 'pc al' }, _('Allowed'))
				]),
				E('div', { 'class': 'zr' }, [
					E('span', {}, _('Can reach the Internet')),
					E('span', { 'class': 'pc dr' }, _('Blocked'))
				]),
				E('div', { 'class': 'zf' }, _('%d groups · %d rules · %s').format(tsChainsCount, tsRulesCount, formatVolume(tsBytes)))
			]),

			// Guest network (br-guest)
			E('div', { 'class': 'c zc s3', 'style': 'border-top: 3px solid #fb8c3a;' }, [
				E('div', { 'class': 'zh' }, [
					svgNode('guest', 'icb'),
					E('div', {}, [
						E('b', {}, _('Guest network')),
						E('div', { 'class': 'm mono' }, 'br-guest')
					])
				]),
				E('div', { 'class': 'zr' }, [
					E('span', {}, _('Can open router pages')),
					E('span', { 'class': 'pc lm' }, _('Limited'))
				]),
				E('div', { 'class': 'zr' }, [
					E('span', {}, _('Can reach Home network')),
					E('span', { 'class': 'pc dr' }, _('Blocked'))
				]),
				E('div', { 'class': 'zr' }, [
					E('span', {}, _('Can reach the Internet')),
					E('span', { 'class': 'pc al' }, _('Allowed'))
				]),
				E('div', { 'class': 'zf' }, _('%d groups · %d rules · %s').format(guestChainsCount, guestRulesCount, formatVolume(guestBytes)))
			])
		]);
		viewNode.appendChild(zoneCardsGrid);

		// 5. Middle Section: Matrix (7 col) + Protections (5 col)
		const middleGrid = E('div', { 'class': 'g' }, [
			// Left: Who can reach whom
			E('section', { 'class': 'c s7' }, [
				E('h2', { 'class': 'h2' }, [
					svgNode('matrix'),
					E('span', {}, _('Who can reach whom'))
				]),
				E('div', { 'class': 'mx' }, [
					E('div', { 'class': 'mh' }, [
						E('span', {}, _('From ↓   To →')),
						E('span', {}, _('Router itself')),
						E('span', {}, _('Home network')),
						E('span', {}, _('Internet')),
						E('span', {}, _('VPN')),
						E('span', {}, _('Guest network'))
					]),
					// Home network
					E('div', { 'class': 'mr' }, [
						E('span', { 'class': 'mn' }, [ svgNode('home'), _('Home network') ]),
						E('div', { 'class': 'cw', 'data-l': _('Router itself') }, [ E('span', { 'class': 'cl al' }, '✓ ' + _('Allow')) ]),
						E('div', { 'class': 'cw self', 'data-l': _('Home network') }, [ E('span', { 'class': 'cl sf' }, '–') ]),
						E('div', { 'class': 'cw', 'data-l': _('Internet') }, [ E('span', { 'class': 'cl al' }, '✓ ' + _('Allow')) ]),
						E('div', { 'class': 'cw', 'data-l': _('VPN') }, [ E('span', { 'class': 'cl al' }, '✓ ' + _('Allow')) ]),
						E('div', { 'class': 'cw', 'data-l': _('Guest network') }, [ E('span', { 'class': 'cl dr' }, '✕ ' + _('Block')) ])
					]),
					// Internet
					E('div', { 'class': 'mr' }, [
						E('span', { 'class': 'mn' }, [ svgNode('globe'), _('Internet') ]),
						E('div', { 'class': 'cw', 'data-l': _('Router itself') }, [ E('span', { 'class': 'cl lm' }, _('Limited')) ]),
						E('div', { 'class': 'cw', 'data-l': _('Home network') }, [ E('span', { 'class': 'cl dr' }, '✕ ' + _('Block')) ]),
						E('div', { 'class': 'cw self', 'data-l': _('Internet') }, [ E('span', { 'class': 'cl sf' }, '–') ]),
						E('div', { 'class': 'cw', 'data-l': _('VPN') }, [ E('span', { 'class': 'cl dr' }, '✕ ' + _('Block')) ]),
						E('div', { 'class': 'cw', 'data-l': _('Guest network') }, [ E('span', { 'class': 'cl dr' }, '✕ ' + _('Block')) ])
					]),
					// VPN
					E('div', { 'class': 'mr' }, [
						E('span', { 'class': 'mn' }, [ svgNode('vpn'), _('VPN (Tailscale)') ]),
						E('div', { 'class': 'cw', 'data-l': _('Router itself') }, [ E('span', { 'class': 'cl al' }, '✓ ' + _('Allow')) ]),
						E('div', { 'class': 'cw', 'data-l': _('Home network') }, [ E('span', { 'class': 'cl al' }, '✓ ' + _('Allow')) ]),
						E('div', { 'class': 'cw', 'data-l': _('Internet') }, [ E('span', { 'class': 'cl dr' }, '✕ ' + _('Block')) ]),
						E('div', { 'class': 'cw self', 'data-l': _('VPN') }, [ E('span', { 'class': 'cl sf' }, '–') ]),
						E('div', { 'class': 'cw', 'data-l': _('Guest network') }, [ E('span', { 'class': 'cl dr' }, '✕ ' + _('Block')) ])
					]),
					// Guest
					E('div', { 'class': 'mr' }, [
						E('span', { 'class': 'mn' }, [ svgNode('guest'), _('Guest network') ]),
						E('div', { 'class': 'cw', 'data-l': _('Router itself') }, [ E('span', { 'class': 'cl lm' }, _('Limited')) ]),
						E('div', { 'class': 'cw', 'data-l': _('Home network') }, [ E('span', { 'class': 'cl dr' }, '✕ ' + _('Block')) ]),
						E('div', { 'class': 'cw', 'data-l': _('Internet') }, [ E('span', { 'class': 'cl al' }, '✓ ' + _('Allow')) ]),
						E('div', { 'class': 'cw', 'data-l': _('VPN') }, [ E('span', { 'class': 'cl dr' }, '✕ ' + _('Block')) ]),
						E('div', { 'class': 'cw self', 'data-l': _('Guest network') }, [ E('span', { 'class': 'cl sf' }, '–') ])
					])
				]),
				E('div', { 'class': 'lg2' }, [
					E('span', { 'class': 'cl al' }, '✓ ' + _('Allow')),
					document.createTextNode(' ' + _('traffic is permitted')),
					E('span', { 'class': 'cl lm' }, _('Limited')),
					document.createTextNode(' ' + _('only specific services (guests: DHCP and DNS)')),
					E('span', { 'class': 'cl dr' }, '✕ ' + _('Block')),
					document.createTextNode(' ' + _('traffic is refused'))
				])
			]),

			// Right: Protections
			E('section', { 'class': 'c s5' }, [
				E('h2', { 'class': 'h2' }, [
					svgNode('shield'),
					E('span', {}, _('Protections'))
				]),
				E('div', { 'class': 'prl' }, [
					// 1. Blocked devices
					E('div', { 'class': 'pr' }, [
						svgNode('shield', 'icb'),
						E('div', { 'class': 'pb' }, [
							E('b', {}, _('Blocked devices')),
							E('div', { 'class': 'm' }, _('Devices you block in Client Monitor cannot send or receive anything.')),
							E('div', { 'class': 'm' }, [
								_('%d rules · ').format(clientMonitorRulesCount),
								E('a', {
									'class': 'lk',
									'href': L.url('admin/status/clientmonitor')
								}, _('Manage in Client Monitor'))
							])
						]),
						E('span', { 'class': 'sw on', 'role': 'img', 'aria-label': _('On') }, [ E('i', {}) ])
					]),
					// 2. Flood protection
					E('div', { 'class': 'pr' }, [
						svgNode('shield', 'icb'),
						E('div', { 'class': 'pb' }, [
							E('b', {}, _('Flood protection')),
							E('div', { 'class': 'm' }, _('Limits new connections to 25 per second (burst 50) to stop SYN-flood attacks.')),
							E('div', { 'class': 'm' }, [
								E('a', {
									'class': 'lk',
									'click': function() { self.jumpToChain('fw4', 'syn_flood'); }
								}, _('View syn_flood'))
							])
						]),
						E('span', { 'class': 'sw on', 'role': 'img', 'aria-label': _('On') }, [ E('i', {}) ])
					]),
					// 3. Hide your network (NAT)
					E('div', { 'class': 'pr' }, [
						svgNode('shield', 'icb'),
						E('div', { 'class': 'pb' }, [
							E('b', {}, _('Hide your network (NAT)')),
							E('div', { 'class': 'm' }, _('The Internet sees one address; your devices stay private.')),
							E('div', { 'class': 'm' }, [
								E('a', {
									'class': 'lk',
									'click': function() { self.jumpToChain('fw4', 'srcnat'); }
								}, _('View srcnat'))
							])
						]),
						E('span', { 'class': 'sw on', 'role': 'img', 'aria-label': _('On') }, [ E('i', {}) ])
					]),
					// 4. Refuse unrequested traffic
					E('div', { 'class': 'pr' }, [
						svgNode('shield', 'icb'),
						E('div', { 'class': 'pb' }, [
							E('b', {}, _('Refuse unrequested traffic')),
							E('div', { 'class': 'm' }, _('Connections nobody asked for from the Internet are refused (%s so far).').format(formatVolume(wanRejectBytes))),
							E('div', { 'class': 'm' }, [
								E('a', {
									'class': 'lk',
									'click': function() { self.jumpToChain('fw4', 'reject_from_wan'); }
								}, _('View reject_from_wan'))
							])
						]),
						E('span', { 'class': 'sw on', 'role': 'img', 'aria-label': _('On') }, [ E('i', {}) ])
					]),
					// 5. Guest isolation
					E('div', { 'class': 'pr' }, [
						svgNode('shield', 'icb'),
						E('div', { 'class': 'pb' }, [
							E('b', {}, _('Guest isolation')),
							E('div', { 'class': 'm' }, _('Guests can use the Internet, plus DHCP and DNS on the router, nothing else.')),
							E('div', { 'class': 'm' }, [
								E('a', {
									'class': 'lk',
									'click': function() { self.jumpToChain('fw4', 'input_guest'); }
								}, _('View input_guest'))
							])
						]),
						E('span', { 'class': 'sw on', 'role': 'img', 'aria-label': _('On') }, [ E('i', {}) ])
					]),
					// 6. Hardware offload
					E('div', { 'class': 'pr' }, [
						svgNode('shield', 'icb'),
						E('div', { 'class': 'pb' }, [
							E('b', {}, _('Hardware offload')),
							E('div', { 'class': 'm' }, _('Speeds up forwarding for established connections.')),
							E('div', { 'class': 'm' }, [
								E('span', { 'class': 'lk' }, _('Active'))
							])
						]),
						E('span', { 'class': 'sw on', 'role': 'img', 'aria-label': _('On') }, [ E('i', {}) ])
					])
				])
			])
		]);
		viewNode.appendChild(middleGrid);

		// 6. Traffic Highlights
		const highlightGrid = E('div', { 'class': 'g' }, [
			E('section', { 'class': 'c s12' }, [
				E('h2', { 'class': 'h2' }, [
					svgNode('chart'),
					E('span', {}, _('Traffic highlights'))
				]),
				E('div', { 'class': 'hls' }, [
					E('div', { 'class': 'hl' }, [
						E('div', { 'class': 'kv' }, [
							E('span', {}, _('Allowed out to the Internet (accept_to_wan)')),
							E('b', { 'class': 'mono', 'style': 'color:#3ecf8e;' }, formatVolume(wanOutBytes))
						]),
						E('div', { 'class': 'bar' }, [
							E('i', { 'style': 'width:' + Math.round(wanOutBytes / totalWanHighlight * 100) + '%;background:#3ecf8e;' })
						])
					]),
					E('div', { 'class': 'hl' }, [
						E('div', { 'class': 'kv' }, [
							E('span', {}, _('Arriving at the router from the Internet (input_wan)')),
							E('b', { 'class': 'mono', 'style': 'color:#38b6d8;' }, formatVolume(wanInBytes))
						]),
						E('div', { 'class': 'bar' }, [
							E('i', { 'style': 'width:' + Math.round(wanInBytes / totalWanHighlight * 100) + '%;background:#38b6d8;' })
						])
					]),
					E('div', { 'class': 'hl' }, [
						E('div', { 'class': 'kv' }, [
							E('span', {}, _('Refused from the Internet (reject_from_wan)')),
							E('b', { 'class': 'mono', 'style': 'color:#ef6b6b;' }, formatVolume(wanRejectBytes))
						]),
						E('div', { 'class': 'bar' }, [
							E('i', { 'style': 'width:' + Math.round(wanRejectBytes / totalWanHighlight * 100) + '%;background:#ef6b6b;' })
						])
					])
				])
			])
		]);
		viewNode.appendChild(highlightGrid);

		// 7. Advanced: All Firewall Rules Section
		const advSection = E('section', { 'class': 'c adv' }, [
			E('h2', { 'class': 'h2' }, [
				svgNode('list'),
				E('span', {}, _('Advanced: all firewall rules')),
				E('em', { 'class': 'chip bl' }, _('For experts'))
			]),
			E('div', { 'class': 'm adv-sub', 'style': 'margin: 8px 0 18px; font-size: 13px; color: var(--fluent-text-secondary, #adadad); line-height: 1.4;' },
				_('Every rule group and rule from nftables. Pick a group on the left to read its rules in plain language.')
			),

			// Toolbar
			E('div', { 'class': 'tool' }, [
				// Row 1: Search + Zone select
				E('div', { 'class': 'trow' }, [
					E('label', { 'class': 'srch' }, [
						svgNode('search'),
						E('input', {
							'type': 'search',
							'id': 'nft-search-input',
							'placeholder': _('Search rules, ports, IPs, interfaces (e.g. wan, tcp, drop, 53)'),
							'aria-label': _('Search rules'),
							'input': function(ev) {
								self.filterSearch = ev.target.value;
								self.applyFilters();
							}
						})
					]),
					E('select', {
						'id': 'nft-zone-select',
						'aria-label': _('Filter by zone'),
						'change': function(ev) {
							self.filterZone = ev.target.value;
							self.applyFilters();
						}
					}, [
						E('option', { 'value': 'all' }, _('All zones (Home, Internet, VPN, Guest)')),
						E('option', { 'value': 'lan' }, _('Home network (LAN / br-lan)')),
						E('option', { 'value': 'wan' }, _('Internet (WAN / wan)')),
						E('option', { 'value': 'tailscale' }, _('VPN (Tailscale / tailscale0)')),
						E('option', { 'value': 'guest' }, _('Guest network (Guest / br-guest)'))
					])
				]),

				// Row 2: Category Tabs
				E('div', { 'class': 'tabs' }, [
					{ id: 'all', label: _('All rule groups'), count: chains.length },
					{ id: 'core', label: _('Core policies'), count: countCore },
					{ id: 'zone', label: _('Zone traffic'), count: countZone },
					{ id: 'nat', label: _('NAT & forwarding'), count: countNat },
					{ id: 'mangle', label: _('Mangle & raw'), count: countMangle },
					{ id: 'helper', label: _('Security helpers'), count: countHelper }
				].map(function(tDef, idx) {
					return E('button', {
						'class': 'tab' + (idx === 0 ? ' on' : ''),
						'click': function(ev) {
							self.filterCategory = tDef.id;
							const allTabs = ev.currentTarget.parentNode.querySelectorAll('.tab');
							allTabs.forEach(b => b.classList.toggle('on', b === ev.currentTarget));
							self.applyFilters();
						}
					}, [
						document.createTextNode(tDef.label + ' '),
						E('em', {}, String(tDef.count))
					]);
				})),

				// Row 3: Options (Toggles + Mode Switchers)
				E('div', { 'class': 'orow' }, [
					E('label', { 'class': 'ck' }, [
						E('input', {
							'type': 'checkbox',
							'checked': true,
							'change': function(ev) {
								self.hideEmpty = ev.target.checked;
								self.applyFilters();
							}
						}),
						document.createTextNode(' ' + _('Hide empty groups') + ' '),
						E('span', { 'class': 'm' }, '(' + _('%d hidden').format(countEmpty) + ')')
					]),
					E('label', { 'class': 'ck' }, [
						E('input', {
							'type': 'checkbox',
							'checked': false,
							'change': function(ev) {
								self.hideZero = ev.target.checked;
								self.applyFilters();
							}
						}),
						document.createTextNode(' ' + _('Hide inactive rules') + ' '),
						E('span', { 'class': 'm' }, '(0 B)')
					]),
					E('span', { 'class': 'sp' }),
					E('span', { 'class': 'm', 'id': 'nft-filter-summary' }, _('Showing %d groups · %d rules').format(chains.length - countEmpty, rules.length)),
					E('button', {
						'id': 'btn-view-focus',
						'class': 'sm on',
						'click': function(ev) {
							self.viewMode = 'focus';
							ev.currentTarget.classList.add('on');
							const allBtn = viewNode.querySelector('#btn-view-all');
							if (allBtn) allBtn.classList.remove('on');
							self.applyFilters();
						}
					}, _('Focus on one group')),
					E('button', {
						'id': 'btn-view-all',
						'class': 'sm',
						'click': function(ev) {
							self.viewMode = 'all';
							ev.currentTarget.classList.add('on');
							const focusBtn = viewNode.querySelector('#btn-view-focus');
							if (focusBtn) focusBtn.classList.remove('on');
							self.applyFilters();
						}
					}, _('▾ Expand all'))
				])
			])
		]);

		// Master-Detail Container (.ms)
		const msContainer = E('div', { 'class': 'ms' });

		// Left list (.gl)
		const glList = E('div', { 'class': 'gl' });
		// Right panel (.pv)
		const pvPanel = E('div', { 'class': 'pv' });

		// Sort chains strictly by logical family groups
		const sortedChains = chains.slice().sort((a, b) => {
			const prioA = self.getChainGroupPriority(a.name);
			const prioB = self.getChainGroupPriority(b.name);
			if (prioA !== prioB) return prioA - prioB;
			return a.name.localeCompare(b.name);
		});

		const defaultChainKey = sortedChains.length ? (sortedChains[0].table + '.' + sortedChains[0].name) : 'fw4.input';
		if (!this.currentSelectedChain || !sortedChains.some(c => (c.table + '.' + c.name) === this.currentSelectedChain)) {
			this.currentSelectedChain = defaultChainKey;
		}

		// Find max traffic on any chain for relative mini-bars
		let maxChainTraffic = 1;
		for (let c of sortedChains) {
			const key = c.table + '.' + c.name;
			const rList = rulesByChain.get(key) || [];
			let bSum = 0;
			for (let r of rList) {
				if (Array.isArray(r.expr)) {
					for (let e of r.expr) {
						if (e && e.counter) bSum += (e.counter.bytes || 0);
					}
				}
			}
			if (bSum > maxChainTraffic) maxChainTraffic = bSum;
		}

		let lastRenderedCat = null;
		let firstChainKey = null;

		for (let c of sortedChains) {
			const chainKey = c.table + '.' + c.name;
			if (!firstChainKey) firstChainKey = chainKey;
			const chainRules = rulesByChain.get(chainKey) || [];
			const cat = this.getChainCategory(c.name, c.hook);
			const zone = this.getChainZone(c.name) || 'all';
			const tagInfo = getChainTagInfo(c.name);
			const meta = CHAIN_DESCRIPTIONS[c.name] || {
				desc: _('Firewall packet filtering group for %s.').format(c.name),
				defaultAction: c.policy ? _('Default policy: %s.').format(c.policy) : _('Rules are checked in order.')
			};

			// Sum total chain traffic
			let chainBytes = 0;
			const renderedRuleNodes = [];
			let rIdx = 1;
			for (let r of chainRules) {
				const rRes = this.renderRule(nft.nftables, r, rIdx++);
				chainBytes += rRes.bytes;
				renderedRuleNodes.push(rRes.row);
			}

			const chainPct = Math.round(chainBytes / maxChainTraffic * 100);

			// Insert category header into .gl if category changed
			if (cat !== lastRenderedCat) {
				let catTitle = _('Core policies');
				let catCount = countCore;
				if (cat === 'zone') { catTitle = _('Zone traffic'); catCount = countZone; }
				else if (cat === 'nat') { catTitle = _('NAT & forwarding'); catCount = countNat; }
				else if (cat === 'mangle') { catTitle = _('Mangle & raw'); catCount = countMangle; }
				else if (cat === 'helper') { catTitle = _('Security helpers'); catCount = countHelper; }

				glList.appendChild(E('div', { 'class': 'lh' }, [
					document.createTextNode(catTitle + ' '),
					E('em', {}, String(catCount))
				]));
				lastRenderedCat = cat;
			}

			// Sidebar Item (.li)
			const liNode = E('div', {
				'class': 'li' + (chainKey === this.currentSelectedChain ? ' on' : ''),
				'data-chain-key': chainKey,
				'data-chain-name': c.name,
				'data-category': cat,
				'data-zone': zone,
				'data-rule-count': chainRules.length,
				'data-bytes': chainBytes,
				'data-search': (c.name + ' ' + meta.desc + ' ' + tagInfo.tag).toLowerCase(),
				'click': function() {
					self.selectChain(chainKey);
				}
			}, [
				E('span', { 'class': tagInfo.cls }, tagInfo.tag),
				E('span', { 'class': 'ln' }, [
					E('b', { 'class': 'mono' }, c.name),
					E('small', {}, meta.desc),
					chainBytes > 0 ? E('span', { 'class': 'lbar' }, [ E('i', { 'style': 'width:' + Math.max(2, chainPct) + '%;' }) ]) : ''
				]),
				E('span', { 'class': 'lc' }, String(chainRules.length))
			]);
			glList.appendChild(liNode);

			// Detail Card (.pn)
			const cardNode = E('section', {
				'class': 'pn',
				'id': 'chain-card-' + c.name,
				'data-chain-key': chainKey,
				'style': (this.viewMode === 'focus' ? (chainKey === this.currentSelectedChain ? 'display:block;' : 'display:none;') : 'display:block;')
			}, [
				E('div', { 'class': 'ph' }, [
					E('div', { 'class': 'pt1' }, [
						E('span', { 'class': tagInfo.cls }, tagInfo.tag),
						E('h3', { 'class': 'mono' }, c.name),
						c.hook ? E('span', { 'class': 'hk' }, [
							_('Checked when: '),
							E('b', {}, c.hook + ' (prio ' + (c.prio != null ? c.prio : 0) + ')')
						]) : '',
						E('div', { 'class': 'rt2' }, [
							chainBytes > 0 ? E('div', { 'class': 'tb' }, [ E('i', { 'style': 'width:' + Math.max(2, chainPct) + '%;' }) ]) : '',
							chainBytes > 0 ? E('span', { 'class': 'tv mono' }, formatVolume(chainBytes)) : '',
							E('span', { 'class': 'cnt' }, _('%d rules').format(chainRules.length)),
							E('a', {
								'class': 'hash',
								'href': '#' + chainKey,
								'title': _('Link to this chain')
							}, '#')
						])
					]),
					E('p', { 'class': 'pd' }, meta.desc + ' ' + meta.defaultAction)
				]),
				E('div', { 'class': 'rules-list' }, renderedRuleNodes.length ? renderedRuleNodes : [
					E('div', { 'class': 'ru', 'style': 'color:#a3acb8;padding:24px 16px;text-align:center;' }, _('No active rules in this chain.'))
				])
			]);
			pvPanel.appendChild(cardNode);
		}

		msContainer.appendChild(glList);
		msContainer.appendChild(pvPanel);
		advSection.appendChild(msContainer);
		viewNode.appendChild(advSection);

		if (!this.currentSelectedChain && firstChainKey) {
			this.currentSelectedChain = firstChainKey;
		}

		// Initial sync & anchor jump after DOM attachment
		setTimeout(() => {
			if (self.currentSelectedChain) {
				self.selectChain(self.currentSelectedChain);
			}
			self.applyFilters();
			self.syncAdvancedHeight();
			if (window.ResizeObserver) {
				const ro = new ResizeObserver(() => self.syncAdvancedHeight());
				ro.observe(pvPanel);
			}
			window.addEventListener('resize', () => self.syncAdvancedHeight());
			if (location.hash && location.hash.length > 1) {
				const target = location.hash.substring(1);
				const parts = target.split('.');
				if (parts.length === 2) {
					self.jumpToChain(parts[0], parts[1]);
				}
			}
		}, 40);

		return viewNode;
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
