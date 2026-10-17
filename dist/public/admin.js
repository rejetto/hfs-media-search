'use strict';{
    const { h, React, t } = HFS
    const { Btn, SelectField, Box } = HFS.admin.components
    const pluginId = HFS.getPluginKey(true)
    HFS.onEvent('pluginBeforeOptions:', () => h(Cleanup))

    function Cleanup() {
        const [roots, setRoots] = React.useState([])
        const [root, setRoot] = React.useState('')
        const [result, setResult] = React.useState('')
        React.useEffect(() => {
            let disposed = false
            HFS.customRestCall(pluginId + ':get_roots').then(data => {
                if (disposed) return
                setRoots(data.roots)
                setRoot(data.roots[0] || '')
            }).catch(error => { if (!disposed) setResult(t(error.message || String(error))) })
            return () => { disposed = true }
        }, [])
        return h(Box, { sx: { m: 2 } },
            h(SelectField, { label: t("mediaTags_root", "Filesystem root to clean"), options: roots, value: root, onChange: setRoot }),
            h(Btn, { disabled: !root, onClick: async () => {
                if (!await HFS.dialogLib.confirmDialog(t("mediaTags_clean_confirm", "Remove saved tags for files confirmed absent under this root? Unreadable directories are retained."))) return
                const data = await HFS.customRestCall(pluginId + ':clean', { root }).catch(error => {
                    throw Error(t(error.message || String(error)))
                })
                setResult(t("mediaTags_clean_result", data, "Removed {removed} records; retained {retained}."))
            } }, t("mediaTags_clean", "Clean removed files")),
            h('div', { role: 'status' }, result),
        )
    }
}
