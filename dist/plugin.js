exports.description = "Search audio files by tags, duration, key and BPM"
exports.version = 1.1
exports.versionRequired = "3.5.0-alpha2"
exports.repo = "rejetto/hfs-media-search"
exports.changelog = [
    { "version": 1.1, "message": "MP3 files with a damaged APEv2 tag are now searchable by their ID3v2 tags." }
]
exports.frontend_js = "main.js"
exports.admin_js = "admin.js"
exports.config = {}

const EXTENSIONS = new Set(['.mp3', '.flac', '.ogg', '.oga', '.opus', '.m4a', '.m4b', '.aac', '.wav', '.aif', '.aiff', '.wma'])

exports.init = async api => {
    if (!api.registerSearch || !api.onDirectoryCache)
        throw Error("This plugin requires an HFS build with plugin search and directory-cache subscriptions")
    const fs = require('node:fs/promises')
    if (Number(process.versions.node.split('.')[0]) < 22)
        throw Error("Media search requires Node.js 22 or newer")
    const { readTags } = require('./metadata.cjs')
    const { join, resolve, dirname, relative, sep, isAbsolute, extname } = require('node:path')
    const { hasPermission, nodeStats, nodeIsFolder } = api.require('./vfs')
    const { ApiError } = api.require('./apiMiddleware')
    const db = await api.openDb('tags')
    const storage = await fs.realpath(api.storageDir)
    const pending = new Set()
    const failures = new Set()
    let stopped = false
    let busy = false
    let running = Promise.resolve()
    let notification

    const offDirectories = api.onDirectoryCache(({ path, entries }) => {
        for (const entry of entries)
            if (entry.stats.isFile()) enqueue(join(path, entry.name))
    })
    api.registerSearch({
        label: "Media tags",
        labelKey: 'mediaTags_label',
        async prepare(value, ctx) {
            const { t } = await api.i18n(ctx)
            const criteria = typeof value === 'string' ? { text: value } : value
            if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria)
                || criteria.text !== undefined && typeof criteria.text !== 'string'
                || criteria.key !== undefined && typeof criteria.key !== 'string') invalid()
            const wanted = (criteria.text || '').trim().toLowerCase()
            const key = (criteria.key || '').trim().toLowerCase()
            const minDuration = duration(criteria.minDuration), maxDuration = duration(criteria.maxDuration)
            const minBpm = bpm(criteria.minBpm), maxBpm = bpm(criteria.maxBpm)
            const filterBpm = minBpm !== undefined || maxBpm !== undefined
            const filterDuration = minDuration !== undefined || maxDuration !== undefined
            if (!wanted && !key && !filterBpm && !filterDuration
                || minDuration !== undefined && maxDuration !== undefined && minDuration > maxDuration) invalid()
            if (minBpm !== undefined && maxBpm !== undefined && minBpm > maxBpm) invalidBpm()
            return async node => {
                if (!node.source || !supported(node.source) || nodeIsFolder(node) || !hasPermission(node, 'can_read', ctx)) return false
                let source, stats
                try {
                    source = await fs.realpath(node.source)
                    if (isStorageFile(source)) return false
                    stats = await nodeStats(node)
                }
                catch { return undefined }
                if (!stats?.isFile()) return false
                const record = await db.get(source)
                if (sameVersion(record, stats) && 'duration' in record) {
                    if (wanted && !Object.values(record.tags).some(text => text.toLowerCase().includes(wanted))) return false
                    // old records still answer existing filters while the new fields are indexed
                    if ((key || filterBpm) && !('bpm' in record)) {
                        enqueue(node.source)
                        return undefined
                    }
                    if (key && record.key.toLowerCase() !== key) return false
                    if (filterBpm && (record.bpm === null
                        || minBpm !== undefined && record.bpm < minBpm
                        || maxBpm !== undefined && record.bpm > maxBpm)) return false
                    if (!filterDuration) return true
                    if (record.duration === null) return undefined
                    return (minDuration === undefined || record.duration >= minDuration)
                        && (maxDuration === undefined || record.duration <= maxDuration)
                }
                // retain the recognized filename when a symlink target has a different extension
                enqueue(node.source)
                return undefined
            }

            function duration(value) {
                if (value === undefined || value === '') return undefined
                if (typeof value !== 'string' || !/^\d+(?::[0-5]\d){0,2}$/.test(value)) invalid()
                const seconds = value.split(':').reduce((total, part) => total * 60 + Number(part), 0)
                if (!Number.isSafeInteger(seconds)) invalid()
                return seconds
            }

            function bpm(value) {
                if (value === undefined || value === '') return undefined
                if (typeof value === 'string' && /^\d+([.,]\d+)?$/.test(value))
                    value = Number(value.replace(',', '.'))
                if (!Number.isFinite(value) || value <= 0) invalidBpm()
                return value
            }

            function invalid() {
                throw new ApiError(400, t("mediaTags_invalid_search", "Enter a tag, key, BPM range or valid duration range (m:ss)"))
            }

            function invalidBpm() {
                throw new ApiError(400, t("mediaTags_invalid_bpm", "Enter a valid BPM range using positive numbers"))
            }
        }
    })

    return {
        customRest: {
            get_status: getStatus,
            async clean({ root }, ctx) {
                if (!api.ctxAdminAccess(ctx)) throw new ApiError(403)
                const { t } = await api.i18n(ctx)
                const roots = await getRoots()
                if (typeof root !== 'string' || !roots.includes(resolve(root)))
                    throw new ApiError(400, t("mediaTags_invalid_root", "Choose a configured filesystem root"))
                try {
                    root = await fs.realpath(root)
                    await fs.readdir(root)
                }
                catch { throw new ApiError(409, t("mediaTags_offline_root", "Root is offline or unreadable; no records were removed")) }
                // only an explicit successful directory read proves absence; offline and unreadable trees retain their records
                const directories = new Map()
                let removed = 0, retained = 0
                for (const source of Array.from(db.keys())) {
                    const rel = relative(root, source)
                    if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) continue
                    let parent = dirname(source)
                    let missing = false
                    while (true) {
                        let names = directories.get(parent)
                        if (!names) {
                            try { names = new Set(await fs.readdir(parent)) }
                            catch {
                                if (parent === root) break
                                parent = dirname(parent)
                                continue
                            }
                            directories.set(parent, names)
                        }
                        const child = relative(parent, source).split(sep)[0]
                        missing = !names.has(child)
                        break
                    }
                    if (missing) {
                        await db.del(source)
                        removed++
                    }
                    else retained++
                }
                return { removed, retained }
            },
            async get_roots(_, ctx) {
                if (!api.ctxAdminAccess(ctx)) throw new ApiError(403)
                return { roots: await getRoots() }
            }
        },
        async unload() {
            stopped = true
            offDirectories?.()
            clearTimeout(notification)
            pending.clear()
            await running
        }
    }

    function sameVersion(record, stats) {
        return record && record.mtimeMs === stats.mtimeMs && record.size === stats.size
    }

    function enqueue(source) {
        if (stopped || !supported(source) || isStorageFile(source)) return
        pending.add(source)
        if (busy) return
        busy = true
        changed()
        // start after callbacks finish so a directory publication never waits for content reads
        running = Promise.resolve().then(async () => {
            while (!stopped && pending.size) {
                const source = pending.values().next().value
                pending.delete(source)
                try {
                    await update(source)
                    failures.delete(source)
                }
                catch (error) {
                    // a file removed while it was waiting in the queue is not a failure: there's nothing left to index
                    if (error.code === 'ENOENT')
                        failures.delete(source)
                    else if (!stopped) {
                        failures.add(source)
                        api.log("Cannot read media tags:", source, error.message)
                    }
                }
            }
            busy = false
            changed()
        })
    }

    async function update(path) {
        const source = await fs.realpath(path)
        if (isStorageFile(source)) return
        const before = await fs.stat(source)
        if (!before.isFile()) return
        const previous = await db.get(source)
        // refresh older records once without discarding the persistent index
        if (sameVersion(previous, before) && 'duration' in previous && 'bpm' in previous || stopped) return
        const metadata = await readTags(source)
        const after = await fs.stat(source)
        // a replacement or write during parsing must not publish tags for a different file version
        if (!sameVersion(before, after) || before.dev !== after.dev || before.ino !== after.ino) {
            enqueue(path)
            return
        }
        if (!stopped)
            await db.put(source, { mtimeMs: before.mtimeMs, size: before.size, ...metadata })
    }

    function supported(source) {
        return EXTENSIONS.has(extname(source).toLowerCase())
    }

    function changed() {
        if (notification || stopped) return
        notification = setTimeout(() => {
            notification = undefined
            const status = getStatus()
            api.notifyClient('hfs-media-search', 'changed', status)
        }, 500)
        notification.unref?.()
    }

    function getStatus() {
        // notification channels are public; expose no paths, tags or file counts here
        return { busy, errors: Boolean(failures.size) }
    }

    function isStorageFile(source) {
        // indexing our own changing database would feed an endless watcher/parse/write loop
        const rel = relative(storage, resolve(source))
        return rel === '' || rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
    }

    async function getRoots() {
        const sources = new Set()
        collect(api.getHfsConfig('vfs'))
        const roots = []
        for (const source of sources) {
            try { if ((await fs.stat(source)).isDirectory()) roots.push(source) }
            catch { roots.push(source) }
        }
        return roots

        function collect(node) {
            if (!node) return
            if (node.source) sources.add(resolve(node.source))
            node.children?.forEach(collect)
        }
    }
}
