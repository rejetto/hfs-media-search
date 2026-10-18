'use strict';{
    const { h, React, t } = HFS
    const pluginId = HFS.getPluginKey(true)
    HFS.onEvent('searchFields:', ({ value, onChange }) => h(MediaSearch, { value, onChange }))

    function MediaSearch({ value, onChange }) {
        const criteria = typeof value === 'string' ? { text: value } : value || {}
        const [status, setStatus] = React.useState({})
        const [error, setError] = React.useState('')
        const incomplete = HFS.useSnapState().props?.searchIncomplete?.includes(pluginId)
        React.useEffect(() => {
            let disposed = false, events, request = 0
            async function refresh() {
                const current = ++request
                try {
                    const next = await HFS.customRestCall(pluginId + ':get_status')
                    // initial and reconnect requests may finish out of order
                    if (!disposed && current === request) { setStatus(next); setError('') }
                }
                catch (error) { if (!disposed && current === request) setError(t(error.message || String(error))) }
            }
            // subscribe before the initial read and resync after reconnecting to cover missed events
            HFS.getNotifications('hfs-media-search', receive).then(source => {
                if (disposed) return source.close()
                events = source
                events.addEventListener('open', refresh)
                void refresh()
            })
            return () => { disposed = true; events?.close() }

            function receive(name, next) {
                if (disposed || name !== 'changed') return
                // a pushed snapshot supersedes any HTTP response already in flight
                request++
                setStatus(next)
                setError('')
            }
        }, [])
        return h('div', { className: 'hfs-media-search', style: { width: '100%' } },
            h('input', { 'aria-label': t("mediaTags_label", "Media tags"), value: criteria.text || '',
                placeholder: t("mediaTags_placeholder", "Title, artist, album or genre"),
                onChange(event) { change('text', event.target.value) } }),
            h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '.5em', marginTop: '.5em' } },
                ...['minDuration', 'maxDuration'].map(key => h('label', { style: { flex: '1 1 8em', minWidth: 0 } },
                    t(key === 'minDuration' ? "mediaTags_duration_min" : "mediaTags_duration_max",
                        key === 'minDuration' ? "Minimum duration" : "Maximum duration"),
                    h('input', { value: criteria[key] || '', placeholder: 'm:ss', pattern: '[0-9]+(:[0-5][0-9]){0,2}',
                        style: { width: '100%', boxSizing: 'border-box' },
                        onChange(event) { change(key, event.target.value) } })))),
            (status.busy || status.errors || incomplete) && h('div', { role: 'status', style: { marginTop: '.5em', fontSize: '.9em' } },
                status.busy && h('span', {}, t("mediaTags_updating", "Updating media tags…")),
                status.errors && h('div', {}, t("mediaTags_index_errors", "Some media files could not be indexed.")),
                incomplete && h('button', { type: 'button', onClick: HFS.reloadList }, t("mediaTags_repeat", "Repeat search"))),
            error && h('div', { role: 'alert' }, error),
        )

        function change(key, text) {
            const next = { ...criteria, [key]: text }
            if (!text) delete next[key]
            onChange(Object.values(next).some(Boolean) ? next : undefined)
        }
    }
}
