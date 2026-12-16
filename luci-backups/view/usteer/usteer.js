'use strict';'require view';'require rpc';'require poll';'require fs';'require dom';'require ui';'require form';'require uci';'require network';'require tools.widgets as widgets';let Hosts,Remotehosts,Remoteinfo,Localinfo,Clients,WifiNetworks,Initscript;const dns_cache=[];const hostapdClientData=[];function SplitWlan(wlan){let wlansplit=[];if(typeof wlan.split('#')[1]!=='undefined'){wlansplit=wlan.split('#');if(typeof dns_cache[wlansplit[0]]!=='undefined'){wlansplit[0]=dns_cache[wlansplit[0]];}}else{wlansplit[0]=_('This AP');wlansplit[1]=wlan;}
return wlansplit;}
let currentHearingFilter = 'connected';

function applyHearingFilter(mode, query) {
    if (mode) currentHearingFilter = mode;
    const searchInput = document.getElementById('hearing-search-input');
    const searchVal = (typeof query === 'string' ? query : (searchInput ? searchInput.value : '')).toLowerCase().trim();
    const btnConn = document.getElementById('btn-hearing-connected');
    const btnAll = document.getElementById('btn-hearing-all');
    if (btnConn && btnAll) {
        if (currentHearingFilter === 'connected') {
            btnConn.className = 'cbi-button cbi-button-apply';
            btnConn.style.opacity = '1';
            btnAll.className = 'cbi-button cbi-button-neutral';
            btnAll.style.opacity = '0.75';
        } else {
            btnAll.className = 'cbi-button cbi-button-apply';
            btnAll.style.opacity = '1';
            btnConn.className = 'cbi-button cbi-button-neutral';
            btnConn.style.opacity = '0.75';
        }
    }
    document.querySelectorAll('.usteer-hearing-card').forEach(function(card) {
        const isConn = card.getAttribute('data-connected') === '1';
        const search = card.getAttribute('data-search') || '';
        const matchesMode = (currentHearingFilter === 'all') || (currentHearingFilter === 'connected' && isConn);
        const matchesSearch = !searchVal || search.includes(searchVal);
        card.style.display = (matchesMode && matchesSearch) ? 'block' : 'none';
    });
}

function collectHearingClient(client_table_entries, mac) {
    if (typeof Clients[mac] !== 'undefined') {
        for (let wlanc in Clients[mac]) {
            let SSID = '';
            let freq = 0;
            if (typeof Localinfo[wlanc] !== 'undefined') {
                SSID = Localinfo[wlanc]['ssid'];
                freq = Localinfo[wlanc]['freq'];
            }
            if (typeof Remoteinfo[wlanc] !== 'undefined') {
                SSID = Remoteinfo[wlanc]['ssid'];
                freq = Remoteinfo[wlanc]['freq'];
            }
            const wlansplit = SplitWlan(wlanc);
            const freqVal = parseInt(freq) || 0;
            const freqText = (freqVal >= 5000) ? ('5 GHz (' + freqVal + ' MHz)') : ('2.4 GHz (' + freqVal + ' MHz)');
            
            const isConn = Clients[mac][wlanc]['connected'] === true;
            const statusHtml = isConn 
                ? '<span class="badge" style="background:#2ecc71; color:#fff; font-weight:600; padding:2px 8px; border-radius:4px; font-size:0.85em;">● Connected</span>'
                : '<span style="opacity:0.45; font-size:0.85em;">Available</span>';
            
            const sig = Clients[mac][wlanc]['signal'];
            let sigHtml = '<span style="opacity:0.5;">-</span>';
            if (typeof sig !== 'undefined') {
                let sigBg = 'rgba(231, 76, 60, 0.15)';
                let sigCol = '#e74c3c';
                let sigLabel = 'Weak';
                if (sig >= -65) {
                    sigBg = 'rgba(46, 204, 113, 0.15)';
                    sigCol = '#2ecc71';
                    sigLabel = 'Strong';
                } else if (sig >= -75) {
                    sigBg = 'rgba(241, 196, 15, 0.15)';
                    sigCol = '#f39c12';
                    sigLabel = 'Fair';
                }
                sigHtml = '<span class="badge" style="background:' + sigBg + '; color:' + sigCol + '; border:1px solid ' + sigCol + '44; padding:2px 8px; border-radius:4px; font-weight:600; font-size:0.85em;">● ' + sig + ' dBm (' + sigLabel + ')</span>';
            }
            
            client_table_entries.push([
                '<nobr>' + '%h'.format(wlansplit[0]) + '</nobr>',
                '<nobr>' + '%h'.format(wlansplit[1]) + '</nobr>',
                '%h'.format(SSID),
                freqText,
                statusHtml,
                sigHtml
            ]);
        }
    }
}

const HearingMap = form.DummyValue.extend({
    renderWidget() {
        const body = E([]);
        
        let connectedCount = 0;
        let totalCount = 0;
        const sortedMacs = Object.keys(Clients || {});
        for (let i = 0; i < sortedMacs.length; i++) {
            const mac = sortedMacs[i];
            totalCount++;
            let isConn = false;
            for (let wlan in Clients[mac]) {
                if (Clients[mac][wlan]['connected'] === true) isConn = true;
            }
            if (isConn) connectedCount++;
        }
        
        sortedMacs.sort(function(a, b) {
            let connA = false; for (let w in Clients[a]) if (Clients[a][w]['connected'] === true) connA = true;
            let connB = false; for (let w in Clients[b]) if (Clients[b][w]['connected'] === true) connB = true;
            if (connA !== connB) return connA ? -1 : 1;
            const nameA = Hosts[a.toUpperCase()]?.name || '';
            const nameB = Hosts[b.toUpperCase()]?.name || '';
            if (nameA && !nameB) return -1;
            if (!nameA && nameB) return 1;
            return a.localeCompare(b);
        });

        const headerCard = E('div', {
            'class': 'cbi-section',
            'style': 'margin-bottom: 20px; padding: 18px 20px; background: rgba(255, 255, 255, 0.03); border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 12px; box-sizing: border-box; width: 100%;'
        }, [
            E('div', { 'style': 'display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; flex-wrap: wrap; gap: 8px;' }, [
                E('h3', { 'style': 'margin: 0; font-size: 1.15rem; font-weight: 600;' }, _('Wi-Fi Hearing Map & Signal Survey')),
                E('div', { 'style': 'display: flex; gap: 8px;' }, [
                    E('span', { 'id': 'hearing-connected-badge', 'class': 'badge', 'style': 'background: rgba(46, 204, 113, 0.15); color: #2ecc71; border: 1px solid rgba(46, 204, 113, 0.35); padding: 4px 10px; border-radius: 4px; font-weight: bold; font-size: 0.85em;' }, _('%d Connected Clients').format(connectedCount)),
                    E('span', { 'id': 'hearing-total-badge', 'class': 'badge', 'style': 'background: rgba(255, 255, 255, 0.08); color: #aaa; border: 1px solid rgba(255, 255, 255, 0.12); padding: 4px 10px; border-radius: 4px; font-weight: 600; font-size: 0.85em;' }, _('%d Total Heard Devices').format(totalCount))
                ])
            ]),
            E('div', { 'class': 'cbi-map-descr', 'style': 'margin-bottom: 16px; opacity: 0.75; font-size: 0.9em; line-height: 1.4;' },
                _('Real-time signal strength (RSSI) across 2.4 GHz and 5 GHz radios for active clients and nearby Wi-Fi probe requests. Usteer uses this data to decide band-steering.')
            ),
            E('div', { 'style': 'display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px;' }, [
                E('div', { 'class': 'btn-group', 'style': 'display: inline-flex; border-radius: 6px; overflow: hidden; border: 1px solid rgba(255, 255, 255, 0.15);' }, [
                    E('button', {
                        'id': 'btn-hearing-connected',
                        'type': 'button',
                        'class': 'cbi-button cbi-button-apply',
                        'style': 'margin: 0; border-radius: 0; border: none; font-size: 0.85em; padding: 5px 14px; font-weight: 600;',
                        'click': function() {
                            applyHearingFilter('connected');
                        }
                    }, _('● Connected Clients Only (%d)').format(connectedCount)),
                    E('button', {
                        'id': 'btn-hearing-all',
                        'type': 'button',
                        'class': 'cbi-button cbi-button-neutral',
                        'style': 'margin: 0; border-radius: 0; border: none; font-size: 0.85em; padding: 5px 14px; opacity: 0.75;',
                        'click': function() {
                            applyHearingFilter('all');
                        }
                    }, _('All Detected Devices (%d)').format(totalCount))
                ]),
                E('div', { 'style': 'display: flex; align-items: center;' }, [
                    E('input', {
                        'id': 'hearing-search-input',
                        'type': 'text',
                        'placeholder': _('Filter by Name, IP, or MAC...'),
                        'style': 'padding: 5px 12px; border-radius: 6px; border: 1px solid rgba(255, 255, 255, 0.2); background: rgba(0,0,0,0.2); color: inherit; font-size: 0.85em; min-width: 240px;',
                        'input': function(ev) {
                            applyHearingFilter(null, ev.target.value);
                        }
                    })
                ])
            ])
        ]);
        body.appendChild(headerCard);

        const listContainer = E('div', { 'id': 'hearing-devices-list', 'style': 'display: flex; flex-direction: column; gap: 14px; width: 100%;' });
        
        for (let i = 0; i < sortedMacs.length; i++) {
            const mac = sortedMacs[i];
            const macUp = mac.toUpperCase();
            const macn = macUp.replace(/:/g, '');
            const hostInfo = Hosts[macUp] || {};
            const hostname = hostInfo.name || '';
            const ip = (hostInfo.ipaddrs && hostInfo.ipaddrs[0]) ? hostInfo.ipaddrs[0] : '';
            
            let isConnected = false;
            let connectedBand = '';
            for (let wlan in Clients[mac]) {
                if (Clients[mac][wlan]['connected'] === true) {
                    isConnected = true;
                    const freqVal = parseInt(Localinfo[wlan]?.freq || Remoteinfo[wlan]?.freq) || 0;
                    connectedBand = (freqVal >= 5000) ? '5 GHz' : '2.4 GHz';
                }
            }

            const card = E('div', {
                'id': 'hearing_card_' + macn,
                'class': 'cbi-section usteer-hearing-card',
                'data-connected': isConnected ? '1' : '0',
                'data-search': (hostname + ' ' + ip + ' ' + mac).toLowerCase(),
                'style': 'padding: 14px 18px; background: rgba(255, 255, 255, 0.02); border: 1px solid ' + (isConnected ? 'rgba(46, 204, 113, 0.25)' : 'rgba(255, 255, 255, 0.07)') + '; border-radius: 10px; width: 100%; box-sizing: border-box; transition: all 0.2s ease;'
            }, [
                E('div', { 'style': 'display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; flex-wrap: wrap; gap: 8px;' }, [
                    (() => {
                        const hItems = [];
                        if (hostname) hItems.push(E('span', { 'class': 'badge', 'style': 'background: rgba(52, 152, 219, 0.15); color: #3498db; border: 1px solid rgba(52, 152, 219, 0.35); padding: 3px 8px; border-radius: 4px; font-weight: 600; font-size: 0.9em;' }, hostname));
                        if (ip) hItems.push(E('span', { 'style': 'font-size: 0.85em; opacity: 0.85; font-weight: 500;' }, ip));
                        hItems.push(E('code', { 'style': 'font-size: 0.85em; background: rgba(255, 255, 255, 0.05); padding: 2px 6px; border-radius: 4px; border: 1px solid rgba(255, 255, 255, 0.1);' }, mac));
                        return E('div', { 'style': 'display: flex; align-items: center; gap: 8px; flex-wrap: wrap;' }, hItems);
                    })(),
                    E('div', { 'id': 'hearing_badge_' + macn }, [
                        isConnected
                            ? E('span', { 'class': 'badge', 'style': 'background: #2ecc71; color: #fff; font-weight: 600; padding: 3px 10px; border-radius: 4px; font-size: 0.82em;' }, _('● Connected to %s').format(connectedBand))
                            : E('span', { 'class': 'badge', 'style': 'background: rgba(255, 255, 255, 0.06); color: #888; border: 1px solid rgba(255, 255, 255, 0.1); padding: 3px 8px; border-radius: 4px; font-size: 0.8em;' }, _('Probe Request Only'))
                    ])
                ]),
                E('div', { 'style': 'width: 100%;' }, [
                    E('table', {
                        'class': 'table cbi-section-table',
                        'id': 'client_table' + macn,
                        'style': 'width: 100%; margin: 0 !important;'
                    }, [
                        E('tr', { 'class': 'tr table-titles' }, [
                            E('th', { 'class': 'th' }, _('Access Point')),
                            E('th', { 'class': 'th' }, _('Radio / Interface')),
                            E('th', { 'class': 'th' }, _('SSID')),
                            E('th', { 'class': 'th' }, _('Band / Frequency')),
                            E('th', { 'class': 'th', 'style': 'text-align: center;' }, _('Status')),
                            E('th', { 'class': 'th', 'style': 'text-align: center;' }, _('Signal Strength (RSSI)'))
                        ])
                    ])
                ])
            ]);

            listContainer.appendChild(card);
            const client_table = card.querySelector('#client_table' + macn);
            const client_table_entries = [];
            collectHearingClient(client_table_entries, mac);
            cbi_update_table(client_table, client_table_entries, E('em', _('No data')));
        }

        body.appendChild(listContainer);
        
        // Initial filter application
        setTimeout(function() {
            applyHearingFilter('connected');
        }, 100);

        return E('div', { 'class': 'usteer-cards-container', 'style': 'width: 100%; box-shadow: none; background: transparent; padding: 0; overflow: visible;' }, [body]);
    }
});
function collectWlanAPInfoEntries(connectioninfo_table_entries,wlanAPInfos){for(let wlan in wlanAPInfos){const wlansplit=SplitWlan(wlan);const freqVal=parseInt(wlanAPInfos[wlan]['freq'])||0;const freqText=(freqVal>=5000)?('5 GHz ('+freqVal+' MHz)'):('2.4 GHz ('+freqVal+' MHz)');const loadVal=wlanAPInfos[wlan]['load']+'%';const noiseVal=wlanAPInfos[wlan]['noise']?(wlanAPInfos[wlan]['noise']+' dBm'):'-';connectioninfo_table_entries.push(['<nobr>'+'%h'.format(wlansplit[0])+'</nobr>','<nobr>'+'%h'.format(wlansplit[1])+'</nobr>','%h'.format(wlanAPInfos[wlan]['bssid']),'%h'.format(wlanAPInfos[wlan]['ssid']),freqText,'%h'.format(wlanAPInfos[wlan]['n_assoc']),noiseVal,loadVal,'%h'.format(wlanAPInfos[wlan]['max_assoc']),typeof wlanAPInfos[wlan]['roam_events']['source']!=='undefined'?'%h'.format(wlanAPInfos[wlan]['roam_events']['source']):'0',typeof wlanAPInfos[wlan]['roam_events']['target']!=='undefined'?'%h'.format(wlanAPInfos[wlan]['roam_events']['target']):'0']);}};const RSN_CIPHER_MAP={"00-0f-ac-0":_("Use group cipher"),"00-0f-ac-1":"WEP-40","00-0f-ac-2":"TKIP","00-0f-ac-3":_("Reserved"),"00-0f-ac-4":"AES-CCMP-128","00-0f-ac-5":"WEP-104","00-0f-ac-6":"BIP-CMAC-128","00-0f-ac-7":_("Group addressed traffic not allowed"),"00-0f-ac-8":"AES-GCMP-128","00-0f-ac-9":"AES-GCMP-256","00-0f-ac-10":"AES-CCMP-256","00-0f-ac-11":"BIP-GMAC-128","00-0f-ac-12":"BIP-GMAC-256","00-0f-ac-13":"BIP-CMAC-256",};const RSN_AKM_MAP={"00-0f-ac-1":"802.1X","00-0f-ac-2":"PSK","00-0f-ac-3":"FT 802.1X","00-0f-ac-4":"FT PSK","00-0f-ac-5":"WPA2 Enterprise SHA-256","00-0f-ac-6":"WPA2 PSK SHA-256","00-0f-ac-7":"TDLS","00-0f-ac-8":"SAE","00-0f-ac-9":"FT SAE","00-0f-ac-10":_("AP PeerKey"),"00-0f-ac-11":"Suite B 192-bit","00-0f-ac-12":"Suite B 192-bit FT","00-0f-ac-13":"FILS SHA-256","00-0f-ac-14":"FILS SHA-384","00-0f-ac-15":"FILS FT SHA-256","00-0f-ac-16":"FILS FT SHA-384","00-0f-ac-17":"OWE","00-0f-ac-18":"FT OWE",};function translateCipher(value){if(!value)return"";return RSN_CIPHER_MAP[value]??_("Unrecognized cipher code")+": "+value;}
function translateAkm(value){if(!value)return _("Install hostapd_cli for AKM and cipher info");return RSN_AKM_MAP[value]??_("Unknown AKM")+": "+value;}
function tooltip(mac,IP,hostname,wlan){const body=E([]);body.appendChild(E('div','%h'.format(mac)));if(typeof IP!=='undefined'){for(let IPaddr in IP['ipaddrs'])body.appendChild(E('div','%h'.format(IP['ipaddrs'][IPaddr])));for(let IPaddr in IP['ip6addrs'])body.appendChild(E('div','%h'.format(IP['ip6addrs'][IPaddr])));;}
if(hostname!==''){body.appendChild(E('div','%h'.format(hostname)));}
if(wlan==_('This AP')){body.appendChild(E('div','%h '.format(translateAkm(hostapdClientData[mac.toUpperCase()]?.AKMSuiteSelector))+'%h'.format(translateCipher(hostapdClientData[mac.toUpperCase()]?.dot11RSNAStatsSelectedPairwiseCipher))));}
return body;}
function collectWlanAPInfos(compactconnectioninfo_table_entries,wlanAPInfos){for(let wlan in wlanAPInfos){const hostl=E([]);const wlansplit=SplitWlan(wlan);const freqVal=parseInt(wlanAPInfos[wlan]['freq'])||0;const freqText=(freqVal>=5000)?('5 GHz ('+freqVal+' MHz)'):('2.4 GHz ('+freqVal+' MHz)');const loadVal=wlanAPInfos[wlan]['load']+'%';let countAssociated=0;for(let mac in Clients){if(typeof Clients[mac]!=='undefined')
if(typeof Clients[mac][wlan]!=='undefined')
if(String(Clients[mac][wlan]['connected']).valueOf()==='true'){countAssociated++;let foundname=mac;let IP='';let hostname='';const macUp=mac.toUpperCase();if(typeof Hosts[macUp]!=='undefined'){if((typeof Hosts[macUp]['ipaddrs'][0]!=='undefined')&&(String(Hosts[macUp]['ipaddrs'][0]).length>0)){IP=Hosts[macUp]['ipaddrs'][0];foundname=IP;}
if((typeof Hosts[macUp]['name']!=='undefined')&&(String(Hosts[macUp]['name']).length>0)){hostname=Hosts[macUp]['name'];foundname=hostname;}}
hostl.appendChild(E('span',{'class':'cbi-tooltip-container','style':'display: inline-block; margin: 2px 6px 2px 0;'},[E('span',{'class':'badge','style':'background: rgba(52, 152, 219, 0.15); color: #3498db; border: 1px solid rgba(52, 152, 219, 0.35); padding: 3px 8px; border-radius: 4px; font-weight: 600; font-size: 0.9em;'},foundname),E('div',{'class':'cbi-tooltip'},tooltip(mac,Hosts[macUp],hostname,wlansplit[0]))]));}}
if(countAssociated===0){hostl.appendChild(E('em',{'style':'opacity: 0.5;'},_('None associated')));};compactconnectioninfo_table_entries.push(['<nobr>'+'%h'.format(wlansplit[0])+'</nobr>','<nobr>'+'%h'.format(wlansplit[1])+'</nobr>','%h'.format(wlanAPInfos[wlan]['ssid']),freqText,loadVal,'%h'.format(wlanAPInfos[wlan]['n_assoc']),hostl]);}};const callNetworkRrdnsLookup=rpc.declare({object:'network.rrdns',method:'lookup',params:['addrs','timeout','limit'],expect:{'':{}}});function collectRemoteHosts(remotehosttableentries,Remotehosts){const getUndefinedDnsCacheIPs=(Remotehosts,dns_cache)=>Object.keys(Remotehosts).filter(IPaddr=>!dns_cache.hasOwnProperty(IPaddr));const ipAddrs=getUndefinedDnsCacheIPs(Remotehosts,dns_cache);L.resolveDefault(callNetworkRrdnsLookup(ipAddrs,1000,1000),{}).then(function(replies){for(let address of ipAddrs){if(!address)
continue;if(replies[address]){dns_cache[address]=replies[address];continue;}else{if(Hosts.length>0)
dns_cache[address]=Hosts[Object.keys(Hosts).find(mac=>((typeof Hosts[mac]['name']!=='undefined')&&((Object.keys(Hosts[mac]['ip6addrs']).find(IPaddr2=>(address===Hosts[mac]['ip6addrs'][IPaddr2])))||(Object.keys(Hosts[mac]['ipaddrs']).find(IPaddr2=>(address===Hosts[mac]['ipaddrs'][IPaddr2]))))))]['name'];}}});for(let IPaddr in Remotehosts){remotehosttableentries.push([IPaddr,'%h'.format(dns_cache[IPaddr]),'%h'.format(Remotehosts[IPaddr]['id'])]);}}
const Clientinfooverview=form.DummyValue.extend({renderWidget(){const body=E([]);const remotehosttableentries=[];collectRemoteHosts(remotehosttableentries,Remotehosts);const hasRemote=Remotehosts&&Object.keys(Remotehosts).length>0;if(hasRemote){body.appendChild(E('h3',{'style':'margin-top: 10px; margin-bottom: 6px;'},_('Remote Mesh APs')));const remotehost_table=E('table',{'class':'table cbi-section-table','id':'remotehost_table'},[E('tr',{'class':'tr table-titles'},[E('th',{'class':'th'},_('IP address')),E('th',{'class':'th'},_('Hostname')),E('th',{'class':'th'},_('Identifier'))])]);cbi_update_table(remotehost_table,remotehosttableentries,E('em',_('No data')));body.appendChild(remotehost_table);}else{const remotehost_table=E('table',{'class':'table cbi-section-table','id':'remotehost_table','style':'display: none;'});body.appendChild(remotehost_table);}
const wlanCard=E('div',{'class':'cbi-section','style':'margin-bottom: 24px; padding: 18px 20px; background: rgba(255, 255, 255, 0.03); border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 12px; box-sizing: border-box; width: 100%;'},[E('div',{'style':'display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; flex-wrap: wrap; gap: 8px;'},[E('h3',{'style':'margin: 0; font-size: 1.15rem; font-weight: 600;'},_('Wireless Radios & Bands Status')),E('span',{'class':'badge','style':'background-color: #2ecc71; color: #fff; padding: 4px 10px; border-radius: 4px; font-weight: bold; font-size: 0.85em;'},_('Smart Connect Active'))]),E('div',{'class':'cbi-map-descr','style':'margin-bottom: 14px; opacity: 0.75; font-size: 0.9em;'},_('Local wireless radios broadcasting SSIDs, operating frequencies, and real-time channel load.')),E('div',{'style':'width: 100%;'},[E('table',{'class':'table cbi-section-table','id':'connectioninfo_table','style':'width: 100%; margin: 0 !important;'},[E('tr',{'class':'tr table-titles'},[E('th',{'class':'th'},_('Access Point')),E('th',{'class':'th'},_('Radio / Interface')),E('th',{'class':'th'},_('BSSID')),E('th',{'class':'th'},_('SSID')),E('th',{'class':'th'},_('Band / Frequency')),E('th',{'class':'th','style':'text-align: center;'},_('Clients')),E('th',{'class':'th','style':'text-align: center;'},_('Noise')),E('th',{'class':'th','style':'text-align: center;'},_('Channel Load')),E('th',{'class':'th','style':'text-align: center;'},_('Max Capacity')),E('th',{'class':'th','style':'text-align: center;'},_('Roam Out')),E('th',{'class':'th','style':'text-align: center;'},_('Roam In'))])])])]);body.appendChild(wlanCard);const connectioninfo_table=wlanCard.querySelector('#connectioninfo_table');const connectioninfo_table_entries=[];collectWlanAPInfoEntries(connectioninfo_table_entries,Localinfo);collectWlanAPInfoEntries(connectioninfo_table_entries,Remoteinfo);cbi_update_table(connectioninfo_table,connectioninfo_table_entries,E('em',_('No data')));
const clientCard=E('div',{'class':'cbi-section','style':'padding: 18px 20px; background: rgba(255, 255, 255, 0.03); border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 12px; box-sizing: border-box; width: 100%;'},[E('h3',{'style':'margin: 0 0 6px 0; font-size: 1.15rem; font-weight: 600;'},_('Connected Wireless Clients & Band Allocation')),E('div',{'class':'cbi-map-descr','style':'margin-bottom: 14px; opacity: 0.75; font-size: 0.9em;'},_('Active client devices steered to either 2.4 GHz or 5 GHz band based on signal quality and channel load.')),E('div',{'style':'width: 100%;'},[E('table',{'class':'table cbi-section-table','id':'compactconnectioninfo_table','style':'width: 100%; margin: 0 !important;'},[E('tr',{'class':'tr table-titles'},[E('th',{'class':'th'},_('Access Point')),E('th',{'class':'th'},_('Radio / Interface')),E('th',{'class':'th'},_('SSID')),E('th',{'class':'th'},_('Band / Frequency')),E('th',{'class':'th','style':'text-align: center;'},_('Channel Load')),E('th',{'class':'th','style':'text-align: center;'},_('Band Clients')),E('th',{'class':'th'},_('Connected Clients'))])])])]);body.appendChild(clientCard);const compactconnectioninfo_table=clientCard.querySelector('#compactconnectioninfo_table');const compactconnectioninfo_table_entries=[];collectWlanAPInfos(compactconnectioninfo_table_entries,Localinfo);collectWlanAPInfos(compactconnectioninfo_table_entries,Remoteinfo);cbi_update_table(compactconnectioninfo_table,compactconnectioninfo_table_entries,E('em',_('No clients currently associated.')));return E('div',{'class':'usteer-cards-container','style':'width: 100%; box-shadow: none; background: transparent; padding: 0; overflow: visible;'},[body]);}});const Settingstitle=form.DummyValue.extend({renderWidget(){const body=E([E('h3',_('Settings')),E('div',_('The first four options below are mandatory.')+' '+
_('Also be sure to enable rrm reports, 80211kv, etc.')+' '+
_('See <a %s>documentation</a>').format('href="https://openwrt.org/docs/guide-user/network/wifi/usteer"')),]);return E('div',[body]);}});let footerdata;const Settingsfooter=form.DummyValue.extend({renderWidget(){return E('div',{'style':'width:100%'},[footerdata]);}});function parseAllSta(text){const lines=text.split('\n');let currentMac=null;for(const raw of lines){const line=raw.trim();if(/^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/i.test(line)){currentMac=line.toUpperCase();hostapdClientData[currentMac]={};continue;}
if(currentMac&&line.includes('=')){const[key,value]=line.split('=');hostapdClientData[currentMac][key]=value;}}}
function getCipherAKM(){for(const wlan in Localinfo){fs.stat('/usr/sbin/hostapd_cli').then(stat=>{if(!stat||stat.type!=='file'){return;}
fs.exec_direct('/usr/sbin/hostapd_cli',['-i',wlan.split('.')[1],'all_sta']).then(res=>{parseAllSta(res);}).catch(err=>{});}).catch(function(){return null;});}}

function reorganizeSettingsTab(nodes) {
    const settingsTab = nodes.querySelector('div[data-tab="settings"]');
    if (!settingsTab) return;

    const units = {
        max_neighbor_reports: 'reports',
        sta_block_timeout: 'ms',
        local_sta_timeout: 'ms',
        measurement_report_timeout: 'ms',
        local_sta_update: 'ms',
        max_retry_band: 'retries',
        seen_policy_timeout: 'ms',
        load_balancing_threshold: 'delta',
        band_steering_threshold: 'delta',
        remote_update_interval: 'ms',
        remote_node_timeout: 'intervals',
        min_connect_snr: 'dBm',
        min_snr: 'dBm',
        min_snr_kick_delay: 'ms',
        steer_reject_timeout: 'ms',
        roam_process_timeout: 'ms',
        roam_scan_snr: 'dBm',
        roam_scan_tries: 'tries',
        roam_scan_timeout: 'ms',
        roam_scan_interval: 'ms',
        roam_trigger_snr: 'dBm',
        roam_kick_delay: 'ms',
        load_kick_threshold: '%',
        load_kick_delay: 'ms',
        load_kick_min_clients: 'clients',
        load_kick_reason_code: 'code',
        band_steering_interval: 'ms',
        band_steering_min_snr: 'dBm',
        link_measurement_interval: 'ms',
        reassociation_delay: 's',
        band_steering_signal_threshold: 'dBm'
    };

    for (let key in units) {
        const unit = units[key];
        const row = settingsTab.querySelector('[data-field$="' + key + '"]');
        if (row) {
            const input = row.querySelector('input[type="text"]');
            if (input && !row.querySelector('.usteer-unit-badge')) {
                input.style.setProperty('min-width', '0', 'important');
                input.style.setProperty('width', '80px', 'important');
                input.style.setProperty('max-width', '80px', 'important');
                input.style.setProperty('display', 'inline-block', 'important');
                input.style.setProperty('text-align', 'center', 'important');
                input.style.setProperty('font-weight', '600', 'important');
                input.style.setProperty('padding', '5px 8px', 'important');
                input.style.setProperty('border-radius', '6px', 'important');

                const badge = document.createElement('span');
                badge.className = 'usteer-unit-badge badge';
                badge.textContent = unit;
                badge.style.cssText = 'margin-left: 6px; padding: 4px 8px; background: rgba(52, 152, 219, 0.15); color: #3498db; border: 1px solid rgba(52, 152, 219, 0.3); border-radius: 4px; font-size: 0.82em; font-weight: 600; display: inline-block; vertical-align: middle; white-space: nowrap;';

                input.parentNode.style.display = 'inline-flex';
                input.parentNode.style.alignItems = 'center';
                input.parentNode.style.whiteSpace = 'nowrap';
                input.parentNode.style.width = 'auto';
                input.parentNode.style.maxWidth = 'none';
                input.parentNode.appendChild(badge);
            }
        }
    }

    const categories = [
        {
            id: 'sec-general',
            title: '⚙️ General Service & Networking',
            desc: 'Core Usteer daemon operational modes, interface bindings, and syslog logging.',
            fields: ['network', 'network_interface', 'syslog', 'local_mode', 'ipv6', 'debug_level']
        },
        {
            id: 'sec-band-steering',
            title: '📡 Band Steering & SNR Thresholds',
            desc: 'Controls frequency band steering triggers between 2.4 GHz and 5 GHz radios.',
            fields: ['band_steering_interval', 'band_steering_min_snr', 'band_steering_threshold', 'band_steering_signal_threshold', 'link_measurement_interval']
        },
        {
            id: 'sec-roaming',
            title: '🔄 Roaming & Client Steering Policy',
            desc: 'Parameters governing 802.11k/v roaming transitions, probe response filtering, and kick delays.',
            fields: ['assoc_steering', 'probe_steering', 'roam_trigger_snr', 'roam_kick_delay', 'roam_scan_snr', 'roam_scan_tries', 'roam_scan_interval', 'roam_scan_timeout', 'min_connect_snr', 'min_snr', 'min_snr_kick_delay', 'steer_reject_timeout', 'roam_process_timeout', 'reassociation_delay', 'aggressiveness']
        },
        {
            id: 'sec-timeouts',
            title: '⏱️ Station Cache & Neighbor Timeouts',
            desc: 'Timeouts for caching heard neighbor reports, disconnected client state tracking, and policy decisions.',
            fields: ['max_neighbor_reports', 'sta_block_timeout', 'local_sta_timeout', 'measurement_report_timeout', 'local_sta_update', 'seen_policy_timeout', 'max_retry_band', 'remote_update_interval', 'remote_node_timeout']
        },
        {
            id: 'sec-load-balance',
            title: '⚖️ Channel Load Balancing & Disassociation',
            desc: 'Thresholds to kick or disassociate clients when an access point or channel becomes overloaded.',
            fields: ['load_kick_threshold', 'load_kick_delay', 'load_kick_min_clients', 'load_kick_reason_code', 'load_balancing_threshold']
        },
        {
            id: 'sec-advanced',
            title: '📋 SSIDs, Diagnostics & Custom Scripts',
            desc: 'Filter specific SSIDs for steering, configure diagnostic event logging, and trigger node event scripts.',
            fields: ['ssid_list', 'event_log_types', 'node_up_script', 'aggressiveness_mac_list']
        }
    ];

    const oldTitle = settingsTab.querySelector('.cbi-value:first-child');
    if (oldTitle) oldTitle.style.display = 'none';

    const cardsWrapper = document.createElement('div');
    cardsWrapper.id = 'usteer-settings-cards';
    cardsWrapper.style.cssText = 'display: flex; flex-direction: column; gap: 20px; width: 100%; box-sizing: border-box;';

    categories.forEach(function(cat) {
        const card = document.createElement('div');
        card.className = 'cbi-section';
        card.style.cssText = 'padding: 18px 22px; background: rgba(255, 255, 255, 0.03); border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 12px; width: 100%; box-sizing: border-box;';

        const cardHead = document.createElement('div');
        cardHead.style.cssText = 'margin-bottom: 14px; border-bottom: 1px solid rgba(255, 255, 255, 0.07); padding-bottom: 8px;';
        cardHead.innerHTML = '<h3 style="margin: 0 0 4px 0; font-size: 1.15rem; font-weight: 600;">' + cat.title + '</h3><div style="font-size: 0.88em; opacity: 0.75; line-height: 1.4;">' + cat.desc + '</div>';
        card.appendChild(cardHead);

        const cardBody = document.createElement('div');
        cardBody.className = 'usteer-settings-grid';
        cardBody.style.cssText = 'display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px 24px; width: 100%; box-sizing: border-box;';

        cat.fields.forEach(function(fName) {
            const row = settingsTab.querySelector('[data-field$="' + fName + '"]');
            if (row) {
                row.style.cssText = 'margin: 0 !important; padding: 10px 14px !important; background: rgba(255, 255, 255, 0.02) !important; border: 1px solid rgba(255, 255, 255, 0.05) !important; border-radius: 8px !important; display: flex !important; flex-direction: row !important; flex-wrap: nowrap !important; justify-content: space-between !important; align-items: center !important; min-height: 52px !important; box-sizing: border-box !important;';

                const title = row.querySelector('.cbi-value-title');
                const desc = row.querySelector('.cbi-value-description');
                const field = row.querySelector('.cbi-value-field');

                let leftBlock = row.querySelector('.usteer-left-block');
                if (!leftBlock && title) {
                    leftBlock = document.createElement('div');
                    leftBlock.className = 'usteer-left-block';
                    leftBlock.style.cssText = 'flex: 1 1 auto !important; padding-right: 14px !important; min-width: 0 !important;';

                    title.style.cssText = 'text-align: left !important; font-weight: 600 !important; font-size: 0.92em !important; margin: 0 !important; padding: 0 !important; display: block !important;';
                    leftBlock.appendChild(title);

                    if (desc) {
                        desc.style.cssText = 'margin-top: 3px !important; font-size: 0.78em !important; opacity: 0.65 !important; line-height: 1.3 !important;';
                        leftBlock.appendChild(desc);
                    }
                    row.insertBefore(leftBlock, field);
                }

                if (field) {
                    field.style.cssText = 'flex: 0 0 auto !important; width: auto !important; max-width: none !important; margin: 0 !important; padding: 0 !important; text-align: right !important; display: flex !important; align-items: center !important; justify-content: flex-end !important; white-space: nowrap !important;';
                    const dynlist = field.querySelector('.cbi-dynlist');
                    if (dynlist) {
                        row.style.gridColumn = 'span 2';
                        field.style.flex = '1 1 300px';
                        dynlist.style.maxWidth = '350px';
                    }
                    const dropdown = field.querySelector('.cbi-dropdown');
                    if (dropdown) {
                        dropdown.style.minWidth = '170px';
                    }
                    const textInput = field.querySelector('input[type="text"]');
                    if (textInput && !units[fName]) {
                        textInput.style.maxWidth = '280px';
                    }
                }

                cardBody.appendChild(row);
            }
        });

        card.appendChild(cardBody);
        cardsWrapper.appendChild(card);
    });

    settingsTab.insertBefore(cardsWrapper, settingsTab.firstChild);
}

return view.extend({callHostHints:rpc.declare({object:'luci-rpc',method:'getHostHints',expect:{'':{}}}),callGetRemotehosts:rpc.declare({object:'usteer',method:'remote_hosts',expect:{'':{}}}),callGetRemoteinfo:rpc.declare({object:'usteer',method:'remote_info',expect:{'':{}}}),callGetLocalinfo:rpc.declare({object:'usteer',method:'local_info',expect:{'':{}}}),callGetClients:rpc.declare({object:'usteer',method:'get_clients',expect:{'':{}}}),load(){return Promise.all([rpc.list('usteer'),this.callHostHints().catch(function(){return null;}),this.callGetRemotehosts().catch(function(){return null;}),this.callGetRemoteinfo().catch(function(){return null;}),this.callGetLocalinfo().catch(function(){return null;}),this.callGetClients().catch(function(){return null;}),network.getWifiNetworks().catch(function(){return null;}),fs.read('/etc/init.d/usteer').catch(function(){return null;})]);},poll_status(nodes,data){Hosts=data[1];Remotehosts=data[2];Remoteinfo=data[3];Localinfo=data[4];Clients=data[5];getCipherAKM();const remotehosttableentries=[];collectRemoteHosts(remotehosttableentries,Remotehosts);const remoteEl=nodes.querySelector('#remotehost_table');if(remoteEl){cbi_update_table(remoteEl,remotehosttableentries,E('em',_('No data')));}const connectioninfo_table_entries=[];collectWlanAPInfoEntries(connectioninfo_table_entries,Localinfo);collectWlanAPInfoEntries(connectioninfo_table_entries,Remoteinfo);const connEl=nodes.querySelector('#connectioninfo_table');if(connEl){cbi_update_table(connEl,connectioninfo_table_entries,E('em',_('No data')));}const compactconnectioninfo_table_entries=[];collectWlanAPInfos(compactconnectioninfo_table_entries,Localinfo);collectWlanAPInfos(compactconnectioninfo_table_entries,Remoteinfo);const compactEl=nodes.querySelector('#compactconnectioninfo_table');if(compactEl){cbi_update_table(compactEl,compactconnectioninfo_table_entries,E('em',_('No data')));}let connCount = 0; let totalC = 0;
for(let mac in Clients){
    totalC++;
    const macn=mac.toUpperCase().replace(/:/g,'');
    let isConnected = false; let connectedBand = '';
    for(let wlan in Clients[mac]){
        if(Clients[mac][wlan]['connected'] === true){
            isConnected = true;
            const freqVal = parseInt(Localinfo[wlan]?.freq || Remoteinfo[wlan]?.freq) || 0;
            connectedBand = (freqVal >= 5000) ? '5 GHz' : '2.4 GHz';
        }
    }
    if(isConnected) connCount++;
    const card = nodes.querySelector('#hearing_card_' + macn);
    if(card){
        card.setAttribute('data-connected', isConnected ? '1' : '0');
        card.style.borderColor = isConnected ? 'rgba(46, 204, 113, 0.25)' : 'rgba(255, 255, 255, 0.07)';
        const badgeEl = card.querySelector('#hearing_badge_' + macn);
        if(badgeEl){
            badgeEl.innerHTML = isConnected
                ? '<span class="badge" style="background: #2ecc71; color: #fff; font-weight: 600; padding: 3px 10px; border-radius: 4px; font-size: 0.82em;">● Connected to ' + connectedBand + '</span>'
                : '<span class="badge" style="background: rgba(255, 255, 255, 0.06); color: #888; border: 1px solid rgba(255, 255, 255, 0.1); padding: 3px 8px; border-radius: 4px; font-size: 0.8em;">Probe Request Only</span>';
        }
    }
    const client_table_entries=[];
    collectHearingClient(client_table_entries,mac);
    const clientEl=nodes.querySelector('#client_table'+macn);
    if(clientEl){cbi_update_table(clientEl,client_table_entries,E('em',_('No data')));}
}
const connBadge = nodes.querySelector('#hearing-connected-badge');
if(connBadge) connBadge.textContent = connCount + ' Connected Clients';
const totalBadge = nodes.querySelector('#hearing-total-badge');
if(totalBadge) totalBadge.textContent = totalC + ' Total Heard Devices';
const btnConn = nodes.querySelector('#btn-hearing-connected');
if(btnConn) btnConn.textContent = '● Connected Clients Only (' + connCount + ')';
const btnAll = nodes.querySelector('#btn-hearing-all');
if(btnAll) btnAll.textContent = 'All Detected Devices (' + totalC + ')';
return;},render(data){if(!document.getElementById('usteer-fullwidth-style')){const css=document.createElement('style');css.id='usteer-fullwidth-style';css.textContent='[data-page="admin-network-usteer"] .cbi-map,[data-page="admin-network-usteer"] .cbi-section,[data-page="admin-network-usteer"] .cbi-tabcontainer,[data-page="admin-network-usteer"] .cbi-section-node{width:100% !important;max-width:100% !important;box-sizing:border-box !important;}[data-page="admin-network-usteer"] [data-tab="status"] > .cbi-value > .cbi-value-title,[data-page="admin-network-usteer"] [data-tab="hearingmap"] > .cbi-value > .cbi-value-title{display:none !important;}[data-page="admin-network-usteer"] [data-tab="status"] > .cbi-value,[data-page="admin-network-usteer"] [data-tab="hearingmap"] > .cbi-value{display:block !important;width:100% !important;padding:0 !important;background:transparent !important;}[data-page="admin-network-usteer"] [data-tab="status"] > .cbi-value > .cbi-value-field,[data-page="admin-network-usteer"] [data-tab="hearingmap"] > .cbi-value > .cbi-value-field{display:block !important;width:100% !important;max-width:100% !important;flex:1 1 100% !important;}[data-page="admin-network-usteer"] table.cbi-section-table{width:100% !important;display:table !important;margin:0 !important;}@media (max-width: 991px) { .usteer-settings-grid { grid-template-columns: 1fr !important; } }';document.head.appendChild(css);}let m,s,o;if(!('usteer'in data[0])){m=new form.Map('usteer',_('Usteer'),_('Usteer is not running. Make sure it is installed and running.')+' '+
_('An incorrect parameter can cause usteer to fail to start up.')+' '+
_('To start it running try %s').format('<code>/etc/init.d/usteer start</code>'));}
else{m=new form.Map('usteer',_('Usteer'));}
Hosts=data[1];Remotehosts=data[2];Remoteinfo=data[3];Localinfo=data[4];Clients=data[5];WifiNetworks=data[6];Initscript=data[7];getCipherAKM();s=m.section(form.TypedSection);s.anonymous=true;s.tab('status',_('Status'));s.tab('hearingmap',_('Hearing map'));s.tab('settings',_('Settings'));if(('usteer'in data[0])){o=s.taboption('status',Clientinfooverview);o.readonly=true;o=s.taboption('hearingmap',HearingMap);o.readonly=true;}
s.taboption('settings',Settingstitle);o=s.taboption('settings',form.Flag,'network','Usteer',_('Enable usteer service'));o.rmempty=false;o=s.taboption('settings',form.ListValue,'network_interface',_('Interface'),_('Network interface for remote exchange'));for(let network of WifiNetworks)
if(network&&typeof network==='object')
if(network.getName()&&(!o.keylist||o.keylist.indexOf(network.getName())===-1))
o.value(network.getName());o.rmempty=false;o=s.taboption('settings',form.Flag,'syslog',_('Log to syslog'),_('Write log messages to syslog')+' ('+_('default true')+')');o.default='1';o.rmempty=false;o=s.taboption('settings',form.Flag,'local_mode',_('Local mode'),_('Disable network communication')+' ('+_('default false')+')');o.rmempty=false;o=s.taboption('settings',form.Flag,'ipv6',_('IPv6 mode'),_('Use IPv6 for remote exchange')+' ('+_('default false')+')');o.rmempty=false;o=s.taboption('settings',form.ListValue,'debug_level',_('Debug level'));o.value('0',_('Fatal'));o.value('1',_('Info'));o.value('2',_('Verbose'));o.value('3',_('Some debug'));o.value('4',_('Network packet info'));o.value('5',_('All debug messages'));o.rmempty=false;o.editable=true;o=s.taboption('settings',form.Value,'max_neighbor_reports',_('Max neighbor reports'),_('Maximum number of neighbor reports set for a node'));o.optional=true;o.placeholder=8;o.datatype='uinteger';o=s.taboption('settings',form.Value,'sta_block_timeout',_('Sta block timeout'),_('Maximum amount of time (ms) a station may be blocked due to policy decisions'));o.optional=true;o.placeholder=30000;o.datatype='uinteger';o=s.taboption('settings',form.Value,'local_sta_timeout',_('Local sta timeout'),_('Maximum amount of time (ms) a local unconnected station is tracked'));o.optional=true;o.placeholder=120000;o.datatype='uinteger';o=s.taboption('settings',form.Value,'measurement_report_timeout',_('Measurement report timeout'),_('Maximum amount of time (ms) a measurement report is stored'));o.optional=true;o.placeholder=120000;o.datatype='uinteger';o=s.taboption('settings',form.Value,'local_sta_update',_('Local sta update'),_('Local station information update interval (ms)'));o.optional=true;o.placeholder=1000;o.datatype='uinteger';o=s.taboption('settings',form.Value,'max_retry_band',_('Max retry band'),_('Maximum number of consecutive times a station may be blocked by policy'));o.optional=true;o.placeholder=5;o.datatype='uinteger';o=s.taboption('settings',form.Value,'seen_policy_timeout',_('Seen policy timeout'),_('Maximum idle time of a station entry (ms) to be considered for policy decisions'));o.optional=true;o.placeholder=30000;o.datatype='uinteger';o=s.taboption('settings',form.Value,'load_balancing_threshold',_('Load balancing threshold'),_('Minimum number of stations delta between APs before load balancing policy is active'));o.optional=true;o.placeholder=0;o.datatype='uinteger';o=s.taboption('settings',form.Value,'band_steering_threshold',_('Band steering threshold'),_('Minimum number of stations delta between bands before band steering policy is active'));o.optional=true;o.placeholder=5;o.datatype='uinteger';o=s.taboption('settings',form.Value,'remote_update_interval',_('Remote update interval'),_('Interval (ms) between sending state updates to other APs'));o.optional=true;o.placeholder=1000;o.datatype='uinteger';o=s.taboption('settings',form.Value,'remote_node_timeout',_('Remote node timeout'),_('Number of remote update intervals after which a remote-node is deleted'));o.optional=true;o.placeholder=10;o.datatype='uinteger';o=s.taboption('settings',form.Flag,'assoc_steering',_('Assoc steering'),_('Allow rejecting assoc requests for steering purposes')+' ('+_('default false')+')');o.optional=true;o=s.taboption('settings',form.Flag,'probe_steering',_('Probe steering'),_('Allow ignoring probe requests for steering purposes')+' ('+_('default false')+')');o.optional=true;o=s.taboption('settings',form.Value,'min_connect_snr',_('Min connect SNR'),_('Minimum signal-to-noise ratio or signal level (dBm) to allow connections'));o.optional=true;o.placeholder=0;o.datatype='integer';o=s.taboption('settings',form.Value,'min_snr',_('Min SNR'),_('Minimum signal-to-noise ratio or signal level (dBm) to remain connected'));o.optional=true;o.placeholder=0;o.datatype='integer';o=s.taboption('settings',form.Value,'min_snr_kick_delay',_('Min SNR kick delay'),_('Timeout after which a station with SNR < min_SNR will be kicked'));o.optional=true;o.placeholder=5000;o.datatype='uinteger';o=s.taboption('settings',form.Value,'steer_reject_timeout',_('Steer reject timeout'),_('Timeout (ms) for which a client will not be steered after rejecting a BSS-transition-request'));o.optional=true;o.placeholder=60000;o.datatype='uinteger';o=s.taboption('settings',form.Value,'roam_process_timeout',_('Roam process timeout'),_('Timeout (in ms) after which a association following a disassociation is not seen as a roam'));o.optional=true;o.placeholder=5000;o.datatype='uinteger';o=s.taboption('settings',form.Value,'roam_scan_snr',_('Roam scan SNR'),_('Minimum signal-to-noise ratio or signal level (dBm) before attempting to trigger client scans for roam'));o.optional=true;o.placeholder=0;o.datatype='integer';o=s.taboption('settings',form.Value,'roam_scan_tries',_('Roam scan tries'),_('Maximum number of client roaming scan trigger attempts'));o.optional=true;o.placeholder=3;o.datatype='uinteger';o=s.taboption('settings',form.Value,'roam_scan_timeout',_('Roam scan timeout'),_('Retry scanning when roam_scan_tries is exceeded after this timeout (in ms).')+
' ('+_('default 120000')+')');o.optional=true;o.placeholder=120000;o.datatype='uinteger';o=s.taboption('settings',form.Value,'roam_scan_interval',_('Roam scan interval'),_('Minimum time (ms) between client roaming scan triggers'));o.optional=true;o.placeholder=10000;o.datatype='uinteger';o=s.taboption('settings',form.Value,'roam_trigger_snr',_('Roam trigger SNR'),_('Minimum signal-to-noise ratio or signal level (dBm) before attempting to trigger client roam'));o.optional=true;o.placeholder=0;o.datatype='integer';o=s.taboption('settings',form.Value,'roam_kick_delay',_('Roam kick delay'),_('Timeout after which a association following a disassociation is not seen as a roam'));o.optional=true;o.placeholder=10000;o.datatype='uinteger';o=s.taboption('settings',form.Value,'load_kick_threshold',_('Load kick threshold'),_('Minimum channel load (%) before kicking clients'));o.optional=true;o.placeholder=0;o.datatype='uinteger';o=s.taboption('settings',form.Value,'load_kick_delay',_('Load kick delay'),_('Minimum amount of time (ms) that channel load is above threshold before starting to kick clients'));o.optional=true;o.placeholder=10000;o.datatype='uinteger';o=s.taboption('settings',form.Value,'load_kick_min_clients',_('Load kick min clients'),_('Minimum number of connected clients before kicking based on channel load'));o.optional=true;o.placeholder=10;o.datatype='uinteger';o=s.taboption('settings',form.Value,'load_kick_reason_code',_('Load kick reason code'),_('Reason code on client kick based on channel load.')+' Default: WLAN_REASON_DISASSOC_AP_BUSY)');o.optional=true;o.placeholder=5;o.datatype='uinteger';o=s.taboption('settings',form.Value,'band_steering_interval',_('Band steering interval'),_('Attempting to steer clients to a higher frequency-band every n ms. A value of 0 disables band-steering.'));o.optional=true;o.placeholder=(Initscript.includes('aggressiveness'))?30000:120000;o.datatype='uinteger';o=s.taboption('settings',form.Value,'band_steering_min_snr',_('Band steering min SNR'),_('Minimal SNR or absolute signal a device has to maintain over band_steering_interval to be steered to a higher frequency band.'));o.optional=true;o.placeholder=-60;o.datatype='integer';o=s.taboption('settings',form.Value,'link_measurement_interval',_('Link measurement interval'),_('Interval (ms) the device is sent a link-measurement request to help assess the bi-directional link quality.')+
_('Setting the interval to 0 disables link-measurements.'));o.optional=true;o.placeholder=30000;o.datatype='uinteger';o=s.taboption('settings',form.Value,'node_up_script',_('Node up script'),_('Script to run after bringing up a node'));o.optional=true;o.datatype='string';o=s.taboption('settings',form.MultiValue,'event_log_types',_('Event log types'),_('Message types to include in log.'));o.value('probe_req_accept');o.value('probe_req_deny');o.value('auth_req_accept');o.value('auth_req_deny');o.value('assoc_req_accept');o.value('assoc_req_deny');o.value('load_kick_trigger');o.value('load_kick_reset');o.value('load_kick_min_clients');o.value('load_kick_no_client');o.value('load_kick_client');o.value('signal_kick');o.optional=true;o.datatype='list(string)';o=s.taboption('settings',form.DynamicList,'ssid_list',_('SSID list'),_('List of SSIDs to enable steering on')+' ('+_('empty means all')+')');WifiNetworks.forEach(function(wifiNetwork){if(wifiNetwork&&typeof wifiNetwork==='object')
if(wifiNetwork.getSSID()&&(!o.keylist||o.keylist.indexOf(wifiNetwork.getSSID())===-1)){o.value(wifiNetwork.getSSID())}});o.optional=true;o.datatype='list(string)';if(Initscript.includes('aggressiveness')){o=s.taboption('settings',form.ListValue,'aggressiveness',_('Aggressiveness'),_('Aggressiveness of BSS-transition-request to push a station to another node (AP or band).'));o.value('0',_('0 No active transition'));o.value('1',_('1 Passive BSS-transition-request'));o.value('2',_('2 BSS-transition-request with disassociation imminent'));o.value('3',_('3 BSS-transition-request with disassociation imminent and timer'));o.value('4',_('4 BSS-transition-request with disassociation imminent, timer and forced disassociation'));o.optional=true;o.datatype='uinteger';}
if(Initscript.includes('aggressiveness_mac_list')){o=s.taboption('settings',form.DynamicList,'aggressiveness_mac_list',_('Aggressiveness mac list'),_('List of MACs (lower case) to set aggressiveness per station, e.g. ff:ff:ff:ff:ff:ff,2')+' '+
_('See option above for a list of numberical values'));o.optional=true;o.datatype='list(string)';}
if(Initscript.includes('reassociation_delay')){o=s.taboption('settings',form.Value,'reassociation_delay',_('Reassociation delay'),_('Timeout (s in "1024ms") a station is requested to avoid reassociation after bss transition'));o.optional=true;o.placeholder=30;o.datatype='uinteger';}
if(Initscript.includes('band_steering_signal_threshold')){o=s.taboption('settings',form.Value,'band_steering_signal_threshold',_('Band steering signal threshold'),_('SNR difference that the signal must be better compared to signal was on connection to node.')+' '+
_('Avoids conflicts between roaming and band-steering policies.')+' '+
_('A value of 0 disables threshold.'));o.optional=true;o.placeholder=0;o.datatype='uinteger';}
footerdata=this.super('addFooter',[]);o=s.taboption('settings',Settingsfooter);o.readonly=true;return m.render().then(L.bind(function(m,nodes){reorganizeSettingsTab(nodes);poll.add(L.bind(function(){return Promise.all([rpc.list('usteer'),this.callHostHints().catch(function(){return null;}),this.callGetRemotehosts().catch(function(){return null;}),this.callGetRemoteinfo().catch(function(){return null;}),this.callGetLocalinfo().catch(function(){return null;}),this.callGetClients().catch(function(){return null;})]).then(L.bind(this.poll_status,this,nodes));},this),5);return nodes;},this,m));},handleReset(ev){footerdata=this.super('addFooter',[]);return this.super('handleReset',ev);},handleSave(ev){footerdata=this.super('addFooter',[]);return this.super('handleSave',ev);},addFooter(){return null;},});
