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
                // older HFS builds expose an EventSource instead of a WebSocket subscription
                events.addEventListener?.('open', refresh)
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
        const filterRow = { display: 'flex', flexWrap: 'wrap', gap: '.5em', marginTop: '.5em' }
        const durationInput = { placeholder: 'm:ss', pattern: '[0-9]+(:[0-5][0-9]){0,2}' }
        const bpmInput = { inputMode: 'decimal', pattern: '[0-9]+([.,][0-9]+)?' }
        return h('div', { className: 'hfs-media-search', style: { width: '100%' } },
            h('input', { 'aria-label': t("mediaTags_label", "Media tags"), value: criteria.text || '',
                placeholder: t("mediaTags_placeholder", "Title, artist, album or genre"),
                onChange(event) { change('text', event.target.value) } }),
            h('div', { style: filterRow },
                field('minDuration', t("mediaTags_duration_min", "Minimum duration"), durationInput),
                field('maxDuration', t("mediaTags_duration_max", "Maximum duration"), durationInput)),
            h('div', { style: filterRow },
                field('key', t("mediaTags_key", "Musical key")),
                field('minBpm', t("mediaTags_bpm_min", "Minimum BPM"), bpmInput),
                field('maxBpm', t("mediaTags_bpm_max", "Maximum BPM"), bpmInput)),
            (status.busy || status.errors || incomplete) && h('div', { role: 'status', style: { marginTop: '.5em', fontSize: '.9em' } },
                status.busy && h('span', {}, t("mediaTags_updating", "Updating media tags…")),
                status.errors && h('div', {}, t("mediaTags_index_errors", "Some media files could not be indexed.")),
                incomplete && h('button', { type: 'button', onClick: HFS.reloadList }, t("mediaTags_repeat", "Repeat search"))),
            error && h('div', { role: 'alert' }, error),
        )

        function field(name, label, attributes) {
            return h('label', { style: { flex: '1 1 8em', minWidth: 0 } }, label,
                h('input', { ...attributes, value: criteria[name] ?? '',
                    style: { width: '100%', boxSizing: 'border-box' },
                    onChange(event) { change(name, event.target.value) } }))
        }

        function change(key, text) {
            const next = { ...criteria, [key]: text }
            if (!text) delete next[key]
            onChange(Object.values(next).some(Boolean) ? next : undefined)
        }
    }
}
