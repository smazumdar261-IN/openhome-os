'use strict';
'require baseclass';
'require rpc';

var callSystemInfo = rpc.declare({
	object: 'system',
	method: 'info'
});

function progressbar(value, max, byte) {
	var vn = parseInt(value) || 0,
	    mn = parseInt(max) || 100,
	    fv = byte ? String.format('%1000.2mB', value) : value,
	    fm = byte ? String.format('%1000.2mB', max) : max,
	    pc = Math.min(100, Math.floor((100 / mn) * vn));

	var label = '%s / %s (%d%%)'.format(fv, fm, pc);

	// Zero-overlap layout: bar on left, text on right in dedicated flex container
	return E('div', { 'class': 'tplink-bar-cell' }, [
		E('div', {
			'class': 'cbi-progressbar',
			'title': label
		}, E('div', { 'style': 'width:%.2f%%'.format(pc) })),
		E('span', { 'class': 'tplink-bar-val' }, label)
	]);
}

return baseclass.extend({
	title: _('Memory'),

	load: function() {
		return L.resolveDefault(callSystemInfo(), {});
	},

	render: function(systeminfo) {
		var mem = L.isObject(systeminfo.memory) ? systeminfo.memory : {},
		    swap = L.isObject(systeminfo.swap) ? systeminfo.swap : {};

		var available = (mem.available != null) ? mem.available : ((mem.free || 0) + (mem.buffered || 0) + (mem.cached || 0));
		var cacheBuffer = (mem.cached || 0) + (mem.buffered || 0);
		// Honest used memory: Total - Available
		var activeUsed = (mem.total && available) ? Math.max(0, mem.total - available) : (mem.total - (mem.free || 0));

		var fields = [
			_('Total Available'), available, mem.total,
			_('Used (Active)'), activeUsed, mem.total,
		];

		if (cacheBuffer > 0)
			fields.push(_('Buffers / Cache (Reclaimable)'), cacheBuffer, mem.total);

		if (mem.free)
			fields.push(_('Free (Unused)'), mem.free, mem.total);

		if (swap.total > 0)
			fields.push(_('Swap used'), (swap.total - swap.free), swap.total);

		var table = E('table', { 'class': 'table' });

		for (var i = 0; i < fields.length; i += 3) {
			table.appendChild(E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td left', 'width': '33%' }, [ fields[i] ]),
				E('td', { 'class': 'td left' }, [
					(fields[i + 1] != null) ? progressbar(fields[i + 1], fields[i + 2], true) : '?'
				])
			]));
		}

		return table;
	}
});
