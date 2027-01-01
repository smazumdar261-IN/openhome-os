/* OpenHome OS — Client-Side Interactive Live Demo Engine
 * Hosted exclusively on GitHub Pages (never deployed to real routers).
 * Intercepts POST /ubus and serves realistic, 100% fictional in-memory router state.
 */
(function () {
  'use strict';
  if (window.__OPENHOME_DEMO__) return;
  window.__OPENHOME_DEMO__ = true;

  const DEMO_SID = 'de000000000000000000000000000001';
  const SID_KEY = 'untangled-session';
  const START_TS = Math.floor(Date.now() / 1000);
  const BASE_UPTIME = 6 * 86400 + 14 * 3600 + 22 * 60;

  // Auto-authenticate unless visitor explicitly clicked Sign Out / ?login=1
  const wantLogin = /(?:[?&])login=1(?:&|$)/.test(location.search);
  try {
    if (!wantLogin) sessionStorage.setItem(SID_KEY, DEMO_SID);
    else sessionStorage.removeItem(SID_KEY);
  } catch {}

  const nowS = () => Math.floor(Date.now() / 1000);
  const uptime = () => BASE_UPTIME + (nowS() - START_TS);
  const jitter = (base, amp) => Math.max(0, +(base + (Math.random() - 0.5) * 2 * amp).toFixed(2));
  const wave = (t, period, min, max) => min + (max - min) * (0.5 + 0.5 * Math.sin((t / period) * Math.PI * 2));

  // ---- Fictional Demo State (mutated live in memory, resets on refresh) ----
  const clients = [
    { mac: '02:00:00:00:01:01', ip: '192.168.1.101', name: 'Workstation-PC', hostname: 'Workstation-PC', vendor: 'Dell', icon: 'desktop', conn: 'wired', band: 'wired', port: 'lan3', online: true, blocked: false, quarantined: false, approved: true, down_mbps: 18.4, up_mbps: 2.1, total_bytes: 48200000000, rx_bytes: 41000000000, tx_bytes: 7200000000, signal: null, last_seen: nowS() },
    { mac: '02:00:00:00:01:02', ip: '192.168.1.102', name: 'Living-Room-TV', hostname: 'Living-Room-TV', vendor: 'Sony', icon: 'tv', conn: 'wired', band: 'wired', port: 'lan2', online: true, blocked: false, quarantined: false, approved: true, down_mbps: 11.2, up_mbps: 0.4, total_bytes: 39600000000, rx_bytes: 38100000000, tx_bytes: 1500000000, signal: null, last_seen: nowS() },
    { mac: '02:00:00:00:01:03', ip: '192.168.1.103', name: 'Pixel-9-Pro', hostname: 'Pixel-9-Pro', vendor: 'Google', icon: 'phone', conn: 'wifi', band: '5g', online: true, blocked: false, quarantined: false, approved: true, down_mbps: 4.8, up_mbps: 0.9, total_bytes: 21800000000, rx_bytes: 18900000000, tx_bytes: 2900000000, signal: -52, last_seen: nowS() },
    { mac: '02:00:00:00:01:04', ip: '192.168.1.104', name: 'MacBook-Air', hostname: 'MacBook-Air', vendor: 'Apple', icon: 'laptop', conn: 'wifi', band: '5g', online: true, blocked: false, quarantined: false, approved: true, down_mbps: 6.3, up_mbps: 1.4, total_bytes: 29400000000, rx_bytes: 24000000000, tx_bytes: 5400000000, signal: -58, last_seen: nowS() },
    { mac: '02:00:00:00:01:05', ip: '192.168.1.105', name: 'iPad-Air', hostname: 'iPad-Air', vendor: 'Apple', icon: 'tablet', conn: 'wifi', band: '5g', online: true, blocked: false, quarantined: false, approved: true, down_mbps: 1.9, up_mbps: 0.2, total_bytes: 14100000000, rx_bytes: 12900000000, tx_bytes: 1200000000, signal: -61, last_seen: nowS() },
    { mac: '02:00:00:00:01:06', ip: '192.168.1.106', name: 'Kids-Switch', hostname: 'Kids-Switch', vendor: 'Nintendo', icon: 'console', conn: 'wifi', band: '2.4g', online: true, blocked: false, quarantined: false, approved: true, down_mbps: 0.7, up_mbps: 0.1, total_bytes: 9800000000, rx_bytes: 8900000000, tx_bytes: 900000000, signal: -66, last_seen: nowS() },
    { mac: '02:00:00:00:01:07', ip: '192.168.1.107', name: 'Smart-Speaker', hostname: 'Smart-Speaker', vendor: 'Sonos', icon: 'iot', conn: 'wifi', band: '2.4g', online: true, blocked: false, quarantined: false, approved: true, down_mbps: 0.3, up_mbps: 0.05, total_bytes: 3400000000, rx_bytes: 3100000000, tx_bytes: 300000000, signal: -69, last_seen: nowS() },
    { mac: '02:00:00:00:01:08', ip: '192.168.1.108', name: 'Kitchen-Camera', hostname: 'Kitchen-Camera', vendor: 'Aqara', icon: 'camera', conn: 'wifi', band: '2.4g', online: true, blocked: false, quarantined: false, approved: true, down_mbps: 0.2, up_mbps: 1.8, total_bytes: 12600000000, rx_bytes: 1200000000, tx_bytes: 11400000000, signal: -73, last_seen: nowS() },
    { mac: '02:00:00:00:01:09', ip: '192.168.1.109', name: 'Unknown-Guest-Phone', hostname: 'android-guest', vendor: 'Unknown', icon: 'phone', conn: 'wifi', band: '2.4g', online: true, blocked: true, quarantined: true, approved: false, down_mbps: 0, up_mbps: 0, total_bytes: 1200000, rx_bytes: 900000, tx_bytes: 300000, signal: -71, last_seen: nowS() },
    { mac: '02:00:00:00:01:12', ip: '192.168.1.112', name: 'Unknown-Watch', hostname: 'smartwatch-new', vendor: 'Unknown', icon: 'iot', conn: 'wifi', band: '2.4g', online: true, blocked: true, quarantined: true, approved: false, down_mbps: 0, up_mbps: 0, total_bytes: 420000, rx_bytes: 310000, tx_bytes: 110000, signal: -67, last_seen: nowS() },
    { mac: '02:00:00:00:01:10', ip: '192.168.1.110', name: 'Old-Tablet', hostname: 'Old-Tablet', vendor: 'Samsung', icon: 'tablet', conn: 'wifi', band: '2.4g', online: false, blocked: true, quarantined: false, approved: true, down_mbps: 0, up_mbps: 0, total_bytes: 5200000000, rx_bytes: 4900000000, tx_bytes: 300000000, signal: -76, last_seen: nowS() - 3600 },
    { mac: '02:00:00:00:01:11', ip: '192.168.1.111', name: 'Home-NAS', hostname: 'Home-NAS', vendor: 'Synology', icon: 'nas', conn: 'wired', band: 'wired', port: 'lan3', online: false, blocked: false, quarantined: false, approved: true, down_mbps: 0, up_mbps: 0, total_bytes: 118000000000, rx_bytes: 60000000000, tx_bytes: 58000000000, signal: null, last_seen: nowS() - 1800 },
  ];

  const cmSettings = { auto_quarantine: true };
  const meshNodes = [
    { mac: '02:00:00:00:02:01', ip: '192.168.1.2', name: 'Bedroom-AP (Mesh Node)', model: 'OpenHome AX3000 Node', online: true, mode: 'wired', backhaul: 'wired', port: 'lan3', speed: 1000, clients: 2, usteer_peer: true, last_seen: nowS(), ping_ms: 0.6 },
  ];

  const state = {
    dnsPreset: 'adguard-home',
    adgPaused: false,
    sqm: { enabled: true, iface: 'wan', down_mbps: 285, up_mbps: 140, qdisc: 'cake', script: 'piece_of_cake.qos' },
    qosDevices: [
      { mac: '02:00:00:00:01:01', down: 0, up: 0, prio: 'high' },
      { mac: '02:00:00:00:01:02', down: 80, up: 10, prio: 'normal' },
    ],
    adgLanClients: { '02:00:00:00:01:01': true, '02:00:00:00:01:03': true, '02:00:00:00:01:04': true },
    wgEnabled: { wg_vps: true },
    irqbalance: true,
    steering: true,
    steeringMode: 2,
    otaAuto: true,
    otaSchedule: '6h',
    speedtest: { running: false, phase: 'idle', started_at: 0, down_mbps: 294.6, up_mbps: 146.2, ping_ms: 8.4, jitter_ms: 1.2, loss_pct: 0, iface: 'wan', streams: 4 },
    speedHistory: [
      { ts: nowS() - 86400, down_mbps: 288.1, up_mbps: 142.5, ping_ms: 8.9, jitter_ms: 1.4, loss_pct: 0, iface: 'wan', streams: 4 },
      { ts: nowS() - 14400, down_mbps: 294.6, up_mbps: 146.2, ping_ms: 8.4, jitter_ms: 1.2, loss_pct: 0, iface: 'wan', streams: 4 },
    ],
    rxBase: 41200000000,
    txBase: 16800000000,
    wanRxBase: 86400000000,
    wanTxBase: 28900000000,
    lastTick: Date.now() / 1000 - 1.5,
  };

  // In-memory mutable UCI store
  const uciStore = {
    openhome: {
      monitor: { '.type': 'monitor', '.name': 'monitor', temp_warn: '75', temp_critical: '85', cpu_high: '95', cpu_high_secs: '120', interval: '30' },
      led: { '.type': 'led', '.name': 'led', mode: 'auto' },
    },
    openhome_mesh: {
      state: { '.type': 'state', '.name': 'state', role: 'main', mode: 'wired', hybrid_failover: '1' },
    },
    openhome_dns: {
      settings: { '.type': 'openhome_dns', '.name': 'settings', preset: 'adguard-home', adguard_mode: 'lan', adguard_host: '192.168.1.53', adguard_port: '53', adguard_admin: 'http://192.168.1.53:3000' },
    },
    openhome_qos: {
      d1: { '.type': 'qos', '.name': 'd1', mac: '02:00:00:00:01:01', down: '0', up: '0', prio: 'high' },
    },
    system: {
      cfg01: { '.type': 'system', '.name': 'cfg01', hostname: 'OpenHome-Demo', timezone: 'UTC', zonename: 'UTC' },
    },
    network: {
      lan: { '.type': 'interface', '.name': 'lan', proto: 'static', ipaddr: '192.168.1.1', netmask: '255.255.255.0', device: 'br-lan' },
      wan: { '.type': 'interface', '.name': 'wan', proto: 'dhcp', device: 'wan' },
      wan6: { '.type': 'interface', '.name': 'wan6', proto: 'dhcpv6', device: 'wan' },
      wg_vps: { '.type': 'interface', '.name': 'wg_vps', proto: 'wireguard', private_key: 'demo', addresses: ['10.8.0.2/24'] },
    },
    dhcp: {
      lan: { '.type': 'dhcp', '.name': 'lan', interface: 'lan', start: '100', limit: '150', leasetime: '12h' },
      h1: { '.type': 'host', '.name': 'h1', name: 'Workstation-PC', mac: '02:00:00:00:01:01', ip: '192.168.1.101' },
      h2: { '.type': 'host', '.name': 'h2', name: 'Living-Room-TV', mac: '02:00:00:00:01:02', ip: '192.168.1.102' },
    },
    wireless: {
      radio0: { '.type': 'wifi-device', '.name': 'radio0', type: 'mac80211', band: '2g', channel: '6', htmode: 'HE20', txpower: '23', hwmode: '11g' },
      radio1: { '.type': 'wifi-device', '.name': 'radio1', type: 'mac80211', band: '5g', channel: '36', htmode: 'HE80', txpower: '27', hwmode: '11a' },
      default_radio0: { '.type': 'wifi-iface', '.name': 'default_radio0', device: 'radio0', mode: 'ap', ssid: 'HomeWiFi', encryption: 'psk2', key: 'demo-wifi-key', network: 'lan', disabled: '0' },
      default_radio1: { '.type': 'wifi-iface', '.name': 'default_radio1', device: 'radio1', mode: 'ap', ssid: 'HomeWiFi', encryption: 'psk2', key: 'demo-wifi-key', network: 'lan', disabled: '0' },
      guest_radio0: { '.type': 'wifi-iface', '.name': 'guest_radio0', device: 'radio0', mode: 'ap', ssid: 'HomeWiFi_IoT', encryption: 'psk2', key: 'demo-iot-key', network: 'lan', disabled: '0' },
    },
    usteer: {
      openhome: { '.type': 'usteer', '.name': 'openhome', enabled: '1', ssid_list: ['HomeWiFi'], band_steering_interval: '10000', assoc_steering: '1' },
    },
    firewall: {
      defaults: { '.type': 'defaults', '.name': 'defaults', input: 'REJECT', output: 'ACCEPT', forward: 'REJECT', synflood_protect: '1' },
      z_lan: { '.type': 'zone', '.name': 'z_lan', name: 'lan', input: 'ACCEPT', output: 'ACCEPT', forward: 'ACCEPT', network: ['lan'] },
      z_wan: { '.type': 'zone', '.name': 'z_wan', name: 'wan', input: 'REJECT', output: 'ACCEPT', forward: 'REJECT', masq: '1', mtu_fix: '1', network: ['wan', 'wan6'] },
      z_vpn: { '.type': 'zone', '.name': 'z_vpn', name: 'vpn', input: 'REJECT', output: 'ACCEPT', forward: 'REJECT', masq: '1', network: ['wg_vps'] },
      f_lw: { '.type': 'forwarding', '.name': 'f_lw', src: 'lan', dest: 'wan' },
      f_lv: { '.type': 'forwarding', '.name': 'f_lv', src: 'lan', dest: 'vpn' },
      pf1: { '.type': 'redirect', '.name': 'pf1', name: 'Home-Server-HTTPS', src: 'wan', proto: 'tcp', src_dport: '8443', dest: 'lan', dest_ip: '192.168.1.101', dest_port: '443', enabled: '1' },
    },
    sqm: {
      eth1: { '.type': 'queue', '.name': 'eth1', interface: 'wan', enabled: '1', download: '285000', upload: '140000', qdisc: 'cake', script: 'piece_of_cake.qos' },
    },
    wifi_schedule: { global: { '.type': 'global', '.name': 'global', enabled: '0', logging: '0' } },
    ddns: { myddns_ipv4: { '.type': 'service', '.name': 'myddns_ipv4', enabled: '0', domain: 'home.example.org', interface: 'wan' } },
    dropbear: { main: { '.type': 'dropbear', '.name': 'main', Port: '22', PasswordAuth: 'on', RootPasswordAuth: 'on' } },
    watchcat: {},
    mwan3: {},
    upnpd: { config: { '.type': 'upnpd', '.name': 'config', enabled: '0' } },
    minidlna: { config: { '.type': 'minidlna', '.name': 'config', enabled: '0', friendly_name: 'OpenHome Media' } },
    ksmbd: { globals: { '.type': 'globals', '.name': 'globals', workgroup: 'WORKGROUP' } },
    openvpn: {},
    samba4: {},
  };

  function tickTraffic() {
    const t = Date.now() / 1000;
    const dt = Math.max(0.25, Math.min(5, t - state.lastTick));
    state.lastTick = t;
    const baseDown = wave(t, 45, 18, 62);
    const baseUp = wave(t, 37, 4, 15);
    state.rxBase += Math.round((baseDown * 1e6 / 8) * dt);
    state.txBase += Math.round((baseUp * 1e6 / 8) * dt);
    state.wanRxBase += Math.round((baseDown * 1.05 * 1e6 / 8) * dt);
    state.wanTxBase += Math.round((baseUp * 1.05 * 1e6 / 8) * dt);
    clients.forEach((c, idx) => {
      if (!c.online || c.blocked || c.quarantined) { c.down_mbps = 0; c.up_mbps = 0; return; }
      const d = idx === 0 ? jitter(baseDown * 0.42, 4) : idx === 1 ? jitter(baseDown * 0.25, 2.5) : jitter(wave(t + idx * 7, 30, 0.2, 6.5), 0.7);
      const u = idx === 7 ? jitter(1.9, 0.4) : jitter(baseUp * (idx < 2 ? 0.3 : 0.08), 0.4);
      c.down_mbps = d; c.up_mbps = u;
      c.rx_bytes += Math.round((d * 1e6 / 8) * dt);
      c.tx_bytes += Math.round((u * 1e6 / 8) * dt);
      c.total_bytes = c.rx_bytes + c.tx_bytes;
      c.last_seen = t;
    });
    // Advance simulated speed test
    if (state.speedtest.running) {
      const el = t - state.speedtest.started_at;
      if (el < 2) { state.speedtest.phase = 'ping'; state.speedtest.ping_ms = jitter(8.2, 0.9); state.speedtest.jitter_ms = jitter(1.1, 0.3); }
      else if (el < 7) { state.speedtest.phase = 'download'; state.speedtest.down_mbps = +(220 + (el - 2) * 16 + jitter(0, 8)).toFixed(1); }
      else if (el < 12) { state.speedtest.phase = 'upload'; state.speedtest.up_mbps = +(110 + (el - 7) * 8 + jitter(0, 5)).toFixed(1); }
      else {
        state.speedtest.running = false; state.speedtest.phase = 'done';
        state.speedHistory.push({ ts: t, down_mbps: state.speedtest.down_mbps, up_mbps: state.speedtest.up_mbps, ping_ms: state.speedtest.ping_ms, jitter_ms: state.speedtest.jitter_ms, loss_pct: 0, iface: state.speedtest.iface, streams: state.speedtest.streams });
      }
    }
  }

  function clientPayload() {
    tickTraffic();
    return {
      ok: true,
      auto_quarantine: cmSettings.auto_quarantine,
      settings: { auto_quarantine: cmSettings.auto_quarantine ? '1' : '0' },
      clients: clients.map((c) => ({
        mac: c.mac, ip: c.ip, name: c.name, hostname: c.hostname, vendor: c.vendor, icon: c.icon,
        type: c.conn, conn: c.conn, band: c.band, port: c.port || '', iface: c.conn === 'wired' ? (c.port || 'lan3') : (c.band === '5g' ? 'phy1-ap0' : 'phy0-ap0'),
        online: c.online, blocked: c.blocked, quarantined: c.quarantined, approved: c.approved,
        signal: c.signal, rx_rate: c.down_mbps * 125000, tx_rate: c.up_mbps * 125000,
        down_bps: Math.round(c.down_mbps * 1e6), up_bps: Math.round(c.up_mbps * 1e6),
        rx_bytes: c.rx_bytes, tx_bytes: c.tx_bytes, total_bytes: c.total_bytes, last_seen: c.last_seen,
      })),
    };
  }

  function buildNetHistory() {
    const t = nowS();
    const samples = [];
    for (let i = 35; i >= 0; i--) {
      const ok = i !== 18;
      samples.push({ ts: t - i * 2400, ok, reachable: ok, latency_ms: ok ? Math.round(jitter(18, 6)) : 0, dns_ok: true, dns_ms: Math.round(jitter(24, 9)), probe: '1.1.1.1' });
    }
    return {
      ok: true,
      samples,
      outages: [
        { ts: t - 18 * 2400, kind: 'wan_blip', message: 'Brief 4s upstream reconnect (recovered automatically)' },
        { ts: t - 36 * 1800, kind: 'dns_switch', message: 'DNS active: AdGuard Home (healthy)' },
      ],
    };
  }

  function buildConntrack() {
    return {
      result: [
        { bytes: 84200000, packets: 64200, layer3: 'ipv4', layer4: 'udp', timeout: 170, src: '192.168.1.101', dst: '142.250.180.46', sport: 51422, dport: 443 },
        { bytes: 51900000, packets: 41000, layer3: 'ipv4', layer4: 'tcp', timeout: 7400, src: '192.168.1.102', dst: '104.16.132.229', sport: 49120, dport: 443 },
        { bytes: 19400000, packets: 16200, layer3: 'ipv4', layer4: 'tcp', timeout: 7200, src: '192.168.1.104', dst: '140.82.121.4', sport: 55100, dport: 443 },
        { bytes: 12100000, packets: 9800, layer3: 'ipv4', layer4: 'udp', timeout: 155, src: '192.168.1.103', dst: '157.240.22.35', sport: 44211, dport: 443 },
        { bytes: 8200000, packets: 5400, layer3: 'ipv4', layer4: 'tcp', timeout: 6800, src: '192.168.1.103', dst: '149.154.167.91', sport: 59012, dport: 443 },
        { bytes: 1400000, packets: 3200, layer3: 'ipv4', layer4: 'udp', timeout: 55, src: '192.168.1.101', dst: '1.1.1.1', sport: 41200, dport: 53 },
        { bytes: 640000, packets: 820, layer3: 'ipv4', layer4: 'udp', timeout: 120, src: '192.168.1.105', dst: '17.253.144.10', sport: 60120, dport: 443 },
      ],
    };
  }

  function handleUbus(object, method, args) {
    args = args || {};
    const t = nowS();

    // Session
    if (object === 'session') {
      if (method === 'login') {
        try { sessionStorage.setItem(SID_KEY, DEMO_SID); } catch {}
        return { ubus_rpc_session: DEMO_SID, timeout: 86400, expires: 86400, acls: {}, data: { username: 'root' } };
      }
      if (method === 'destroy') { try { sessionStorage.removeItem(SID_KEY); } catch {} return {}; }
      if (method === 'access') return { access: true };
      if (method === 'get') return { values: { username: 'root' } };
    }

    // System
    if (object === 'system') {
      if (method === 'board') return { kernel: '6.6.73', hostname: 'OpenHome-Demo', system: 'ARMv8 Processor rev 0', model: 'OpenHome AX6000 Demo', board_name: 'openhome,ax6000-demo', release: { distribution: 'OpenHome OS', version: '24.10.1', revision: 'demo-live', target: 'filogic/mt7986', description: 'OpenHome OS Live Interactive Demo' } };
      if (method === 'info') return { localtime: t, uptime: uptime(), load: [Math.round(jitter(0.24, 0.08) * 65536), Math.round(0.21 * 65536), Math.round(0.18 * 65536)], memory: { total: 512 * 1024 * 1024, free: 198 * 1024 * 1024, shared: 2 * 1024 * 1024, buffered: 24 * 1024 * 1024, available: 286 * 1024 * 1024, cached: 64 * 1024 * 1024 }, swap: { total: 256 * 1024 * 1024, free: 256 * 1024 * 1024 } };
      if (method === 'reboot') return {};
    }

    // Client Monitor (with real interactive Auto-Quarantine, Approve, Block, Rename, Icon!)
    if (object === 'luci.clientmonitor') {
      if (method === 'getClients') return clientPayload();
      if (method === 'getLive') {
        const p = clientPayload();
        const speeds = {};
        p.clients.forEach((c) => {
          const rx = Math.round(c.down_bps / 8);
          const tx = Math.round(c.up_bps / 8);
          speeds[c.mac.toUpperCase()] = { rx, tx, rx_rate: rx, tx_rate: tx };
          speeds[c.mac] = speeds[c.mac.toUpperCase()];
        });
        return { ok: true, measured: true, speeds, uptime: uptime(), ts: t };
      }
      if (method === 'setSetting' && args.key === 'auto_quarantine') { cmSettings.auto_quarantine = String(args.val) === '1' || args.val === true; return { ok: true, auto_quarantine: cmSettings.auto_quarantine }; }
      if (method === 'approveClient') {
        const c = clients.find((x) => x.mac.toLowerCase() === String(args.mac || '').toLowerCase());
        if (c) { c.quarantined = false; c.blocked = false; c.approved = true; }
        return { ok: true };
      }
      if (method === 'toggleBlock') {
        const c = clients.find((x) => x.mac.toLowerCase() === String(args.mac || '').toLowerCase());
        if (c) {
          c.blocked = !!(args.block ?? !c.blocked);
          c.quarantined = false;
          c.approved = !c.blocked;
        }
        return { ok: true };
      }
      if (method === 'setName') { const c = clients.find((x) => x.mac.toLowerCase() === String(args.mac || '').toLowerCase()); if (c && args.name) c.name = String(args.name); return { ok: true }; }
      if (method === 'setIcon') { const c = clients.find((x) => x.mac.toLowerCase() === String(args.mac || '').toLowerCase()); if (c && args.icon) c.icon = String(args.icon); return { ok: true }; }
      if (method === 'resetData') return { ok: true };
    }

    // OpenHome backend
    if (object === 'openhome' || object === 'jiohome') {
      if (method === 'net_status') return { known: true, reachable: true, state: 'online', wan: { proto: 'dhcp', uptime: uptime(), up: true, device: 'wan', gateway: '100.64.0.1', ipv4: '100.64.0.42' }, last_probe_ok: true, probe: '1.1.1.1', latency_ms: Math.round(jitter(16, 4)), dns_ok: !state.adgPaused, dns_degraded: false, dns_tier: 'primary', dns_provider: state.dnsPreset === 'adguard-home' ? 'AdGuard Home' : state.dnsPreset.toUpperCase(), dns_server: '192.168.1.53', dns_ms: Math.round(jitter(21, 5)), consecutive_failures: 0, fail_threshold: 2, checked_at: t, age_s: 3, stale: false };
      if (method === 'net_history') return buildNetHistory();
      if (method === 'latency_probes') return { ok: true, at: t, cached: false, probes: [{ id: 'gateway', label: 'Gateway', host: '100.64.0.1', ok: true, ms: jitter(1.2, 0.3) }, { id: 'cloudflare', label: 'Cloudflare', host: '1.1.1.1', ok: true, ms: jitter(14.5, 2.2) }, { id: 'google', label: 'Google', host: '8.8.8.8', ok: true, ms: jitter(22.1, 3.1) }, { id: 'quad9', label: 'Quad9', host: '9.9.9.9', ok: true, ms: jitter(26.4, 3.5) }, { id: 'github', label: 'GitHub', host: 'github.com', ok: true, ms: jitter(34.8, 4.0) }] };
      if (method === 'net_diag') return {
        ok: true,
        tc: 'qdisc cake 8001: dev wan root refcnt 2 bandwidth 140Mbit diffserv3 triple-isolate nonat nowash no-ack-filter split-gso rtt 100.0ms\n Sent 1842100000 bytes 1420000 pkt (dropped 12, overlimits 8420 requeues 0)\n backlog 0b 0p requeues 0\nqdisc cake 8002: dev ifb4wan root refcnt 2 bandwidth 285Mbit diffserv3 triple-isolate nat wash no-ack-filter split-gso rtt 100.0ms\n Sent 6920000000 bytes 5120000 pkt (dropped 38, overlimits 19200 requeues 0)\n backlog 0b 0p requeues 0\n',
        brctl: 'port no\tmac addr\t\tis local?\tageing timer\n  2\t02:00:00:00:01:02\tno\t\t   0.42\n  3\t02:00:00:00:01:01\tno\t\t   0.11\n  3\t02:00:00:00:02:01\tno\t\t   0.25\n',
        fdb: '',
        route4: 'default via 100.64.0.1 dev wan proto static\n10.8.0.0/24 dev wg_vps proto kernel scope link src 10.8.0.2\n100.64.0.0/24 dev wan proto kernel scope link src 100.64.0.42\n192.168.1.0/24 dev br-lan proto kernel scope link src 192.168.1.1\n',
        route6: 'fe80::/64 dev br-lan proto kernel metric 256\n',
        rules: '0:\tfrom all lookup local\n32766:\tfrom all lookup main\n32767:\tfrom all lookup default\n',
        thermal: 'cpu-thermal=48200\nwifi0-thermal=51400\nwifi1-thermal=53100\nsoc-thermal=46900\n',
        conntrack: { count: 284, max: 32768 },
        caps: { docker: false, pkg_mgr: 'apk', fw: 'fw4' },
      };
      if (method === 'dns_status') return { preset: state.dnsPreset, adguard_paused: state.adgPaused, doh_installed: true, doh_running: ['nextdns', 'cloudflare', 'quad9', 'adguard'].includes(state.dnsPreset), doh_url: 'https://cloudflare-dns.com/dns-query', wg_watchdog: true, noresolv: '1', upstream: '192.168.1.53#53', nextdns: { active_slot: 1, accounts: [{ slot: 1, label: 'Home Profile', profile: 'demo01', has_key: true }] } };
      if (method === 'dns_apply') { state.dnsPreset = args.preset || 'adguard-home'; state.adgPaused = false; return { ok: true, preset: state.dnsPreset }; }
      if (method === 'dns_disable') { state.dnsPreset = 'isp'; return { ok: true, preset: 'isp' }; }
      if (method === 'dns_pause_adguard') { state.adgPaused = true; return { ok: true }; }
      if (method === 'dns_resume_adguard') { state.adgPaused = false; return { ok: true }; }
      if (method === 'adguard_home_status') return { ok: true, mode: 'lan', host: '192.168.1.53', port: 53, admin_url: 'http://192.168.1.53:3000', running: true, reachable: true };
      if (method === 'adguard_home_save') return { ok: true };
      if (method === 'nextdns_analytics') return { ok: true, queries: 94210, blocked: 12840, blocked_pct: 13.6 };
      if (method.startsWith('nextdns_')) return { ok: true };
      if (method === 'sqm_status') return { ok: true, installed: true, enabled: state.sqm.enabled, running: state.sqm.enabled, iface: state.sqm.iface, down_mbps: state.sqm.down_mbps, up_mbps: state.sqm.up_mbps, qdisc: state.sqm.qdisc, script: state.sqm.script };
      if (method === 'sqm_apply') { Object.assign(state.sqm, args); return { ok: true, ...state.sqm }; }
      if (method === 'qos_devices') return { ok: true, devices: state.qosDevices };
      if (method === 'qos_set_device') {
        const idx = state.qosDevices.findIndex((d) => d.mac === args.mac);
        if (idx >= 0) state.qosDevices[idx] = { mac: args.mac, down: +args.down || 0, up: +args.up || 0, prio: args.prio || 'normal' };
        else state.qosDevices.push({ mac: args.mac, down: +args.down || 0, up: +args.up || 0, prio: args.prio || 'normal' });
        return { ok: true };
      }
      if (method === 'qos_remove_device') { state.qosDevices = state.qosDevices.filter((d) => d.mac !== args.mac); return { ok: true }; }
      if (method === 'speedtest_start') { state.speedtest = { ...state.speedtest, running: true, phase: 'ping', started_at: t, iface: args.iface || 'wan', streams: +args.streams || 4 }; return { ok: true }; }
      if (method === 'speedtest_status') return { ok: true, ...state.speedtest };
      if (method === 'speedtest_cancel') { state.speedtest.running = false; state.speedtest.phase = 'idle'; return { ok: true }; }
      if (method === 'speedtest_history') return { ok: true, history: state.speedHistory };
      if (method === 'speedtest_clear_history') { state.speedHistory = []; return { ok: true }; }
      if (method === 'hw_status') return { ok: true, irqbalance: state.irqbalance, packet_steering: state.steering ? 1 : 0, steering_mode: state.steeringMode, temp_warn: 75, temp_critical: 85, cpu_high: 95, cpu_high_secs: 120, interval: 30 };
      if (method === 'hw_set_irqbalance') { state.irqbalance = !!args.on; return { ok: true }; }
      if (method === 'hw_set_steering') { state.steering = !!args.on; state.steeringMode = +args.mode || 2; return { ok: true }; }
      if (method === 'hw_apply_advanced') return { ok: true };
      if (method === 'ota_status') return { ok: true, repo: 'smazumdar261-IN/openhome-os', branch: 'main', installed_version: 'demo-live', local_sha: 'demo001', remote_sha: 'demo001', update_available: false, auto_update: state.otaAuto, schedule: state.otaSchedule, running: false };
      if (method === 'ota_config') { if ('auto_update' in args) state.otaAuto = !!args.auto_update; if (args.schedule) state.otaSchedule = args.schedule; return { ok: true }; }
      if (method === 'ota_check' || method === 'ota_apply' || method === 'ota_rollback') return { ok: true, message: 'Demo mode — OTA simulated.' };
      if (method === 'extra_pkgs_status') return { ok: true, pkgs: [{ id: 'banip', label: 'BanIP Attack Blocker', installed: true, enabled: true }, { id: 'minidlna', label: 'DLNA Media Server', installed: true, enabled: false }, { id: 'ksmbd', label: 'USB File Sharing (SMB)', installed: true, enabled: false }, { id: 'ttyd', label: 'Web Terminal', installed: true, enabled: true }] };
      if (method === 'extra_pkgs_toggle') return { ok: true };
      if (method === 'wg_list') return { ok: true, tunnels: [{ name: 'wg_vps', enabled: state.wgEnabled.wg_vps, up: state.wgEnabled.wg_vps, endpoint: '198.51.100.10:51820', rx_bytes: 184200000, tx_bytes: 42900000, latest_handshake: t - 34 }] };
      if (method === 'wg_toggle') { state.wgEnabled[args.name || 'wg_vps'] = !!args.on; return { ok: true }; }
      if (method === 'wg_vps_status') return { ok: true, configured: true, active: state.wgEnabled.wg_vps, endpoint_host: '198.51.100.10', endpoint_port: 51820, addresses: '10.8.0.2/24', latest_handshake: t - 34, rx_bytes: 184200000, tx_bytes: 42900000 };
    }

    // openwrt.services
    if (object === 'openwrt.services') {
      if (method === 'sys_overview') {
        tickTraffic();
        return {
          board: { model: 'OpenHome AX6000 Demo', board_name: 'openhome,ax6000-demo' },
          storage: [
            { device: '/dev/ubi0_2', mount: '/overlay', total_kb: 181760, used_kb: 41200, avail_kb: 140560, pct: 23 },
            { device: 'tmpfs', mount: '/tmp', total_kb: 222300, used_kb: 2400, avail_kb: 219900, pct: 1 },
            { device: '/dev/sda1', mount: '/mnt/sda1', total_kb: 61280000, used_kb: 4820000, avail_kb: 56460000, pct: 8 },
          ],
          wireguard: state.wgEnabled.wg_vps ? [{ iface: 'wg_vps', port: 51820, peers: [{ endpoint: '198.51.100.10:51820', allowed_ips: '0.0.0.0/0', latest_handshake: t - 34, rx_bytes: 184200000, tx_bytes: 42900000 }] }] : [],
          loadavg: [jitter(0.24, 0.06).toFixed(2), '0.21', '0.18'],
          ports: [
            { id: 'lan1', name: 'LAN 1', role: 'lan', up: false, speed: -1, rx_bytes: 0, tx_bytes: 0, mac: '02:00:00:00:00:11' },
            { id: 'lan2', name: 'LAN 2', role: 'lan', up: true, speed: 100, rx_bytes: 820000000, tx_bytes: 1940000000, mac: '02:00:00:00:00:12' },
            { id: 'lan3', name: 'LAN 3', role: 'lan', up: true, speed: 1000, rx_bytes: state.rxBase, tx_bytes: state.txBase, mac: '02:00:00:00:00:13' },
            { id: 'lan4', name: 'LAN 4', role: 'lan', up: false, speed: -1, rx_bytes: 0, tx_bytes: 0, mac: '02:00:00:00:00:14' },
            { id: 'wan', name: 'Internet', role: 'wan', up: true, speed: 1000, rx_bytes: state.wanRxBase, tx_bytes: state.wanTxBase, mac: '02:00:00:00:00:10' },
          ],
          nat: { count: 284, max: 32768 },
          cpu: { cores: 4, freq_mhz: 1600, temp_c: +jitter(48.2, 1.1).toFixed(1) },
          wifi: [
            { dev: 'phy0-ap0', essid: 'HomeWiFi', bssid: '02:00:00:00:AA:01', channel: 6, freq: '2.437 GHz', htmode: 'HE20', txpower: 23, noise: -98, bitrate: '286.8 MBit/s', encryption: 'WPA2-PSK', hwmode: '11ax/n/g', band: '2g', clients: 4 },
            { dev: 'phy1-ap0', essid: 'HomeWiFi', bssid: '02:00:00:00:AA:02', channel: 36, freq: '5.180 GHz', htmode: 'HE80', txpower: 27, noise: -102, bitrate: '1201.0 MBit/s', encryption: 'WPA2-PSK', hwmode: '11ax/ac/a', band: '5g', clients: 3 },
          ],
          sysopt: { running: true, governor: 'schedutil', pressure: 'Normal', thermal_state: 'Cool', temp_c: +jitter(48.2, 1.1).toFixed(1) },
          now: t,
        };
      }
      if (method === 'mesh_status') return { ok: true, role: uciStore.openhome_mesh.state.role, mode: uciStore.openhome_mesh.state.mode, wan_device: 'wan', lan: { mac: '02:00:00:00:00:01', proto: 'static', ip: '192.168.1.1', mask: 24 }, dhcp: { disabled: false, dhcpv4: 'server', ra: 'disabled', dhcpv6: 'disabled' }, nodes: meshNodes, usteer_running: true, mac_conflict: false };
      if (method === 'init_list') return { services: [{ name: 'openhome-monitor', start: 90, enabled: true, running: true, protected: false }, { name: 'openhome-sysopt', start: 91, enabled: true, running: true, protected: false }, { name: 'openhome-qos', start: 92, enabled: true, running: true, protected: false }, { name: 'usteer', start: 80, enabled: true, running: true, protected: false }, { name: 'nlbwmon', start: 90, enabled: true, running: true, protected: false }, { name: 'dnsmasq', start: 19, enabled: true, running: true, protected: true }, { name: 'uhttpd', start: 50, enabled: true, running: true, protected: true }, { name: 'rpcd', start: 12, enabled: true, running: true, protected: true }] };
      if (method === 'proc_list') return { procs: [{ pid: 1, user: 'root', cmd: '/sbin/procd', cpu: 0.1, mem: 0.6 }, { pid: 812, user: 'root', cmd: '/usr/sbin/uhttpd', cpu: 0.4, mem: 1.2 }, { pid: 1024, user: 'root', cmd: '/usr/sbin/dnsmasq', cpu: 0.8, mem: 2.1 }, { pid: 1440, user: 'root', cmd: '/usr/sbin/usteer', cpu: 0.3, mem: 0.8 }, { pid: 2100, user: 'root', cmd: 'openhome-sysoptd', cpu: 0.1, mem: 0.5 }] };
      if (method === 'led_list') return { leds: [{ name: 'green:status', trigger: 'default-on', brightness: 1 }, { name: 'amber:wan', trigger: 'netdev', brightness: 0 }] };
      if (method === 'tailscale_status') return { installed: true, running: true, logged_in: true, tailscale_ip: '100.100.42.10', hostname: 'openhome-demo', peers: [{ name: 'phone-remote', ip: '100.100.42.12', online: true }] };
      if (method === 'wifi_scan') return { results: [{ ssid: 'Neighbor-2G', bssid: '02:99:00:00:01:01', channel: 1, signal: -72, encryption: 'WPA2' }, { ssid: 'Office-5G', bssid: '02:99:00:00:01:02', channel: 44, signal: -64, encryption: 'WPA2/WPA3' }] };
      if (method === 'wifi_caps') return { ok: true, bands: ['2g', '5g'], sae: true, mesh_11s: true };
      if (method === 'doctor_report') return { ok: true, checks: [{ name: 'Stock LuCI Fallback', status: 'ok', detail: '/cgi-bin/luci/ untouched' }, { name: 'DNS Failover Watchdog', status: 'ok', detail: 'Active and healthy' }, { name: 'Rogue DHCP Guard', status: 'ok', detail: 'Active on br-lan' }, { name: 'ZRAM Swap', status: 'ok', detail: '256 MB compressed RAM swap' }] };
      if (method === 'compat_report') return { ok: true, openwrt: '24.10.1', pkg_mgr: 'apk', fw: 'fw4', offload: true, wed: true };
      if (method === 'wol_wake') return { ok: true, message: `Demo: Magic packet sent to ${args.mac || 'device'}` };
      return { ok: true };
    }

    // AdGuard Overview & Per-Device DNS Filter
    if (object === 'adguard-overview' && method === 'get') {
      const series = Array.from({ length: 24 }, (_, i) => ({ h: i, queries: Math.round(jitter(3900, 1400)), blocked: Math.round(jitter(540, 220)) }));
      return { ok: true, reachable: true, admin_url: 'http://192.168.1.53:3000', total_queries: 94210, blocked_filtering: 12840, blocked_pct: 13.6, malware: 2, adult: 0, avg_ms: 9, top_upstream: 'https://dns.cloudflare.com/dns-query', fastest_upstream: '192.168.1.53', top_blocked: [{ domain: 'doubleclick.net', count: 3120 }, { domain: 'metrics.example.com', count: 1840 }, { domain: 'telemetry.tracker.test', count: 960 }], top_clients: [{ ip: '192.168.1.101', count: 31200 }, { ip: '192.168.1.102', count: 24900 }], series, running: !state.adgPaused, enabled: true };
    }
    if (object === 'luci.adguard_lan') {
      if (method === 'getStatus') return { ok: true, enabled: true, mode: 'lan', router_using_adguard: !state.adgPaused, adguard_dns_ok: !state.adgPaused, active_servers: '192.168.1.53', devices: clients.filter((c) => !c.quarantined).map((c) => ({ mac: c.mac, ip: c.ip, name: c.name, online: c.online, enabled: !!state.adgLanClients[c.mac] })) };
      if (method === 'nextdnsStatus') return { ok: true, enabled: state.dnsPreset === 'nextdns', devices: [] };
      if (method === 'toggleDevice') { state.adgLanClients[args.mac] = !!args.enabled; return { ok: true }; }
      return { ok: true };
    }

    // LuCI & RPC helpers
    if (object === 'luci' && method === 'getConntrackList') return buildConntrack();
    if (object === 'luci-rpc') {
      if (method === 'getDHCPLeases') return { dhcp_leases: clients.map((c) => ({ macaddr: c.mac, ipaddr: c.ip, hostname: c.hostname, expires: 41200 })) };
      if (method === 'getHostHints') { const h = {}; clients.forEach((c) => { h[c.mac] = { name: c.name, ipaddrs: [c.ip], ip6addrs: [] }; }); return h; }
      if (method === 'getWirelessDevices') return { radio0: { up: true, config: uciStore.wireless.radio0, interfaces: [{ section: 'default_radio0', ifname: 'phy0-ap0', config: uciStore.wireless.default_radio0 }] }, radio1: { up: true, config: uciStore.wireless.radio1, interfaces: [{ section: 'default_radio1', ifname: 'phy1-ap0', config: uciStore.wireless.default_radio1 }] } };
    }
    if (object === 'network.interface' && method === 'dump') return { interface: [{ interface: 'lan', up: true, device: 'br-lan', proto: 'static', uptime: uptime(), 'ipv4-address': [{ address: '192.168.1.1', mask: 24 }], route: [], 'dns-server': [] }, { interface: 'wan', up: true, device: 'wan', l3_device: 'wan', proto: 'dhcp', uptime: uptime(), 'ipv4-address': [{ address: '100.64.0.42', mask: 24 }], route: [{ target: '0.0.0.0', mask: 0, nexthop: '100.64.0.1' }], 'dns-server': ['1.1.1.1', '9.9.9.9'] }] };
    if (object === 'network.device' && method === 'status') { tickTraffic(); return { 'br-lan': { up: true, statistics: { rx_bytes: state.rxBase, tx_bytes: state.txBase } }, wan: { up: true, speed: 1000, statistics: { rx_bytes: state.wanRxBase, tx_bytes: state.wanTxBase } } }; }
    if (object === 'usteer') return { clients: {}, remote: {} };
    if (object === 'luci.ddns') return { myddns_ipv4: { enabled: false, ip: '', last_update: 0 } };

    // Mutable in-memory UCI
    if (object === 'uci') {
      const cfg = args.config;
      if (method === 'get') {
        const store = uciStore[cfg] || {};
        if (args.section) return { values: store[args.section] || {} };
        return { values: store };
      }
      if (method === 'set' && cfg && args.section) {
        uciStore[cfg] = uciStore[cfg] || {};
        uciStore[cfg][args.section] = { ...(uciStore[cfg][args.section] || { '.name': args.section }), ...(args.values || {}) };
        return {};
      }
      if (method === 'add' && cfg) {
        const sec = args.name || ('sec_' + Math.random().toString(36).slice(2, 7));
        uciStore[cfg] = uciStore[cfg] || {};
        uciStore[cfg][sec] = { '.type': args.type || 'section', '.name': sec, ...(args.values || {}) };
        return { section: sec };
      }
      if (method === 'delete' && cfg && args.section) {
        if (args.option && uciStore[cfg]?.[args.section]) delete uciStore[cfg][args.section][args.option];
        else if (uciStore[cfg]) delete uciStore[cfg][args.section];
        return {};
      }
      return {};
    }

    // Virtual file reads & execs
    if (object === 'file') {
      if (method === 'read') {
        const p = String(args.path || '');
        if (p === '/tmp/sysinfo/model') return { data: 'OpenHome AX6000 Demo\n' };
        if (p === '/etc/openhome/profile') return { data: 'full\n' };
        if (p === '/proc/sys/net/netfilter/nf_conntrack_max') return { data: '32768\n' };
        if (p === '/proc/stat') {
          const tick = Math.round(t * 25);
          return { data: `cpu  ${tick} 120 ${Math.round(tick * 0.4)} ${tick * 12} 40 20 8 0\ncpu0 ${Math.round(tick * 0.25)} 30 ${Math.round(tick * 0.1)} ${tick * 3} 10 5 2 0\ncpu1 ${Math.round(tick * 0.25)} 30 ${Math.round(tick * 0.1)} ${tick * 3} 10 5 2 0\ncpu2 ${Math.round(tick * 0.25)} 30 ${Math.round(tick * 0.1)} ${tick * 3} 10 5 2 0\ncpu3 ${Math.round(tick * 0.25)} 30 ${Math.round(tick * 0.1)} ${tick * 3} 10 5 2 0\n` };
        }
        if (p === '/tmp/dhcp.leases') return { data: clients.map((c) => `${t + 40000} ${c.mac} ${c.ip} ${c.hostname} *`).join('\n') + '\n' };
        if (p === '/proc/net/arp') return { data: 'IP address       HW type     Flags       HW address            Mask     Device\n' + clients.filter((c) => c.online).map((c) => `${c.ip.padEnd(16)} 0x1         0x2         ${c.mac}     *        br-lan`).join('\n') + '\n' };
        if (p === '/etc/config/usteer') return { data: "config usteer 'openhome'\n\toption enabled '1'\n\tlist ssid_list 'HomeWiFi'\n" };
        return { data: '' };
      }
      if (method === 'exec') {
        const cmd = String(args.command || '');
        if (cmd.includes('logread')) return { code: 0, stdout: `${new Date().toUTCString()} daemon.info openhome-sysopt: Thermal cool (${jitter(48, 1).toFixed(1)}C), RAM healthy\n${new Date().toUTCString()} daemon.notice dnsmasq: DHCPACK(br-lan) 192.168.1.103 02:00:00:00:01:03 Pixel-9-Pro\n${new Date().toUTCString()} daemon.info usteer: Client 02:00:00:00:01:03 steered to 5 GHz (phy1-ap0)\n` };
        if (cmd.includes('ping')) return { code: 0, stdout: '64 bytes from 1.1.1.1: seq=0 ttl=57 time=14.2 ms\n64 bytes from 1.1.1.1: seq=1 ttl=57 time=14.6 ms\n2 packets transmitted, 2 received, 0% packet loss\n' };
        if (cmd.includes('nslookup')) return { code: 0, stdout: 'Server: 192.168.1.53\nAddress: 192.168.1.53:53\nName: github.com\nAddress: 140.82.121.4\n' };
        return { code: 0, stdout: '' };
      }
      if (method === 'list') return { entries: [] };
      return {};
    }

    return {};
  }

  // Intercept ONLY /ubus
  const realFetch = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    const url = typeof input === 'string' ? input : (input?.url || '');
    if (url.endsWith('/ubus') || url === '/ubus') {
      try {
        const body = init?.body ? JSON.parse(init.body) : {};
        const reqs = Array.isArray(body) ? body : [body];
        const replies = reqs.map((req) => {
          const params = req.params || [];
          const [, obj, meth, args] = params;
          const payload = handleUbus(obj, meth, args);
          return { jsonrpc: '2.0', id: req.id ?? 1, result: [0, payload] };
        });
        return new Response(JSON.stringify(Array.isArray(body) ? replies : replies[0]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      } catch (err) {
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32603, message: String(err) } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }
    return realFetch(input, init);
  };

  // Subtle floating demo banner
  function mountBanner() {
    if (document.getElementById('oh-demo-banner')) return;
    const bar = document.createElement('div');
    bar.id = 'oh-demo-banner';
    bar.style.cssText = 'position:fixed;left:50%;bottom:14px;transform:translateX(-50%);z-index:9999;display:flex;align-items:center;gap:10px;padding:7px 14px;border-radius:999px;background:rgba(11,21,38,0.92);color:#e6f0f8;border:1px solid rgba(20,184,166,0.45);box-shadow:0 8px 24px rgba(0,0,0,0.35);font:500 12px/1.2 system-ui,-apple-system,sans-serif;backdrop-filter:blur(8px);max-width:calc(100vw - 24px);white-space:nowrap;';
    bar.innerHTML = '<span style="width:7px;height:7px;border-radius:50%;background:#14b8a6;display:inline-block;flex:0 0 auto"></span>'
      + '<span style="overflow:hidden;text-overflow:ellipsis"><b>Interactive Demo</b> · Simulated data</span>'
      + '<a href="./privacy.html" style="color:#5eead4;text-decoration:none;font-weight:600">Privacy</a>'
      + '<a href="https://github.com/smazumdar261-IN/openhome-os" target="_blank" rel="noopener" style="color:#5eead4;text-decoration:none;font-weight:600">GitHub ↗</a>'
      + '<button type="button" aria-label="Hide demo badge" style="border:0;background:transparent;color:#94a3b8;cursor:pointer;font-size:14px;line-height:1;padding:0 2px">×</button>';
    bar.querySelector('button').onclick = () => bar.remove();
    // Shift slightly above mobile bottom nav
    const adjust = () => { bar.style.bottom = window.innerWidth <= 860 ? '70px' : '14px'; };
    adjust();
    window.addEventListener('resize', adjust);
    document.body.appendChild(bar);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountBanner);
  else mountBanner();
})();
