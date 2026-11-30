const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { tmpdir } = require('node:os')
const { join, resolve, parse } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { createAudio } = require('./audio.cjs')
const hfs = process.env.HFS_ROOT || resolve(__dirname, '../../../hfs')
const id = 'renamed-media-search'

test('real HFS searches existing media tags with a persistent, permission-aware background index', { timeout: 60000 }, async t => {
    const cwd = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'hfs-media-search-')))
    const shared = join(cwd, 'files'), drive = join(cwd, 'external')
    await fs.mkdir(join(shared, 'sub'), { recursive: true })
    await fs.mkdir(drive)
    await createAudio(join(shared, 'a.mp3'), { title: 'Midnight Current', artist: 'Orchestra Étoile', album: 'Blue Islands', genre: 'Ambient', TBPM: '128', TKEY: 'Am' }, 1.25)
    await createAudio(join(shared, 'b.flac'), { title: 'Morning Tide', artist: 'River Quartet', album: 'Blue Islands', genre: 'Jazz', BPM: '128.5', INITIALKEY: '8A' }, 3)
    await createAudio(join(cwd, 'wav-tags.mp3'), { TBPM: '130', TKEY: 'Am' })
    await createAudio(join(shared, 'f.wav'))
    await embedWavId3(join(shared, 'f.wav'), join(cwd, 'wav-tags.mp3'))
    await createAudio(join(shared, 'sub/c.ogg'), { title: 'City Lights', artist: 'Circuit', album: 'Night Roads', genre: 'Electronic' })
    await createAudio(join(shared, 'd.opus'), { title: 'Opus Night', artist: 'Night Choir', album: 'Star Maps', genre: 'Choral' })
    await createAudio(join(shared, 'e.m4a'), { title: 'Glass Sky', artist: 'North Band', album: 'Star Maps', genre: 'Pop' })
    await createAudio(join(shared, 'linked.mp3'), { title: 'Linked Audio' })
    await fs.rename(join(shared, 'linked.mp3'), join(shared, 'target.bin'))
    await fs.symlink(join(shared, 'target.bin'), join(shared, 'linked.mp3'))
    await createAudio(join(shared, 'untagged.mp3'), {}, 1.25)
    await createAudio(join(shared, 'secret.mp3'), { title: 'Private Sonnet' })
    await createAudio(join(shared, 'hidden.mp3'), { title: 'Hidden Sonnet' })
    await createAudio(join(drive, 'keep.mp3'), { title: 'Offline Keepsake' })
    await fs.writeFile(join(shared, 'notes.txt'), 'Midnight Current')
    await fs.cp(resolve(__dirname, '../dist'), join(cwd, 'plugins', id), { recursive: true, filter: source => !source.includes('/storage') })
    await fs.cp(resolve(__dirname, '../../hfs-hash-search/dist'), join(cwd, 'plugins/hash-index'), { recursive: true, filter: source => !source.includes('/storage') })
    await fs.appendFile(join(cwd, 'plugins', id, 'plugin.js'), `
const initialize = exports.init;
exports.init = async api => {
    const data = await initialize(api), unload = data.unload;
    data.unload = () => { require('node:fs').writeFileSync(${JSON.stringify(join(cwd, 'unloading'))}, ''); return unload(); };
    return data;
};
`)
    await fs.writeFile(join(cwd, 'preload.cjs'), `
const Module = require('node:module'), fs = require('node:fs');
const original = Module._load;
Module._load = function(request, parent, ...rest) {
    const result = original.call(this, request, parent, ...rest);
    if (request !== './metadata.cjs' || !parent.filename.startsWith(${JSON.stringify(join(cwd, 'plugins', id))})) return result;
    return { ...result, async readTags(source) {
        fs.appendFileSync(${JSON.stringify(join(cwd, 'reads'))}, source + '\\n');
        while (!fs.existsSync(${JSON.stringify(join(cwd, 'release'))})) await new Promise(resolve => setTimeout(resolve, 10));
        const tags = await result.readTags(source);
        if (fs.existsSync(${JSON.stringify(join(cwd, 'legacy-records'))})) delete tags.duration;
        if (fs.existsSync(${JSON.stringify(join(cwd, 'legacy-key-bpm'))})) {
            delete tags.key;
            delete tags.bpm;
        }
        if (fs.existsSync(${JSON.stringify(join(cwd, 'hold-after'))})) {
            fs.writeFileSync(${JSON.stringify(join(cwd, 'parsed'))}, '');
            while (!fs.existsSync(${JSON.stringify(join(cwd, 'release-after'))})) await new Promise(resolve => setTimeout(resolve, 10));
        }
        return tags;
    }};
};
`)
    const masks = { 'secret.mp3': { can_read: false }, 'hidden.mp3': { can_see: false } }
    await fs.writeFile(join(cwd, 'legacy-records'), '')
    await fs.writeFile(join(cwd, 'legacy-key-bpm'), '')
    await fs.writeFile(join(cwd, 'config.yaml'), JSON.stringify({ port: 0, https_port: -1, listen_interface: '127.0.0.1',
        open_browser_at_start: false, log: '', error_log: '', directory_cache: 0, enable_plugins: [id, 'hash-index'],
        vfs: { children: [{ name: 'files', source: shared, masks }, { name: 'alias', source: shared, masks }, { name: 'drive', source: drive }] } }))
    const child = spawn(process.execPath, ['--require', join(cwd, 'preload.cjs'), join(hfs, 'dist/src/index.js'), '--cwd', cwd, '--no-central'], { stdio: ['ignore', 'pipe', 'pipe'] })
    const exited = once(child, 'exit')
    let output = '', base = ''
    child.stdout.on('data', chunk => output += chunk)
    child.stderr.on('data', chunk => output += chunk)
    t.after(async () => { await fs.writeFile(join(cwd, 'release'), ''); await fs.writeFile(join(cwd, 'release-after'), ''); child.kill(); await exited; await fs.rm(cwd, { recursive: true, force: true, maxRetries: 5 }) })
    await until(async () => {
        base = /Serving on (http:\/\/127\.0\.0\.1:\d+)/.exec(output)?.[1] || ''
        assert.equal(child.exitCode, null, output)
        return base && (await list()).searchFields?.some(x => x.id === id)
    })
    await t.test('name-only searches do not parse media and missing tags return immediately as partial results', async () => {
        assert.deepEqual((await list({ search: 'a.mp3' })).list.map(x => x.n), ['a.mp3'])
        assert.equal(await reads(), '')
        assert.deepEqual((await search('midnight')).searchIncomplete, [id])
        await until(async () => (await reads()).includes('a.mp3'))
        assert.equal((await api('_' + id + ':get_status')).busy, true)
        await fs.writeFile(join(cwd, 'release'), '')
        await idle()
        assert.ok(!(await reads()).includes('secret.mp3'))
        assert.ok(!(await reads()).includes('hidden.mp3'))
        assert.ok(!(await reads()).includes('notes.txt'))
    })
    await t.test('persisted records without duration refresh once after restart', async () => {
        await fs.unlink(join(cwd, 'legacy-records'))
        await api('stop_plugin', { id }); await api('start_plugin', { id })
        const before = await reads()
        assert.deepEqual((await search({ minDuration: '1', maxDuration: '2' })).searchIncomplete, [id])
        await idle()
        assert.notEqual(await reads(), before)
        assert.deepEqual((await search({ minDuration: '1', maxDuration: '2' })).searchIncomplete, [])
        const indexed = await reads()
        await search('Midnight')
        assert.equal(await reads(), indexed)
    })
    await t.test('MP3, FLAC, Ogg, Opus and M4A match title, artist, album and genre case-insensitively', async () => {
        for (const [query, expected] of [['MIDNIGHT', ['a.mp3']], ['éTOILE', ['a.mp3']], ['Blue Islands', ['a.mp3', 'b.flac']],
            ['Jazz', ['b.flac']], ['City Lights', ['sub/c.ogg']], ['Opus Night', ['d.opus']], ['Glass Sky', ['e.m4a']], ['Linked Audio', ['linked.mp3']]]) {
            const result = await search(query)
            assert.deepEqual(result.list.map(x => x.n).sort(), expected)
            assert.deepEqual(result.searchIncomplete, [])
        }
        const noTags = await search('untagged')
        assert.deepEqual(noTags.list, [])
        assert.deepEqual(noTags.searchIncomplete, [])
        assert.deepEqual((await search('Sonnet')).list, [])
        const before = await reads()
        assert.deepEqual((await search('Midnight', { uri: '/alias/' })).list.map(x => x.n), ['a.mp3'])
        assert.equal(await reads(), before)
    })
    await t.test('duration-only and combined criteria filter actual audio, including files without tags', async () => {
        const before = await reads()
        assert.deepEqual((await search({ minDuration: '0:01', maxDuration: '0:02' })).list.map(x => x.n).sort(), ['a.mp3', 'untagged.mp3'])
        assert.deepEqual((await search({ text: 'Blue Islands', minDuration: '0:03', maxDuration: '0:04' })).list.map(x => x.n), ['b.flac'])
        assert.deepEqual((await search({ minDuration: '00:00:03' })).list.map(x => x.n), ['b.flac'])
        assert.deepEqual((await search({ minDuration: '3', maxDuration: '3' })).list.map(x => x.n), ['b.flac'])
        assert.deepEqual((await search({ maxDuration: '0' })).list, [])
        assert.equal(await reads(), before)
    })
    await t.test('existing indexes refresh once for BPM and exact key searches across MP3, FLAC and WAV', async () => {
        await fs.unlink(join(cwd, 'legacy-key-bpm'))
        const before = await reads()
        assert.deepEqual((await search('Midnight')).list.map(x => x.n), ['a.mp3'])
        assert.equal(await reads(), before)
        assert.deepEqual((await search({ key: 'Am' })).searchIncomplete, [id])
        await idle()
        assert.notEqual(await reads(), before)
        const indexed = await reads()
        for (const [criteria, expected] of [
            [{ key: ' AM ' }, ['a.mp3', 'f.wav']],
            [{ key: 'A' }, []],
            [{ minBpm: 128, maxBpm: '128,5' }, ['a.mp3', 'b.flac']],
            [{ key: 'am', minBpm: '130' }, ['f.wav']],
            [{ text: 'Jazz', key: '8a', minBpm: '128.5', maxBpm: '128.5', minDuration: '3' }, ['b.flac']],
        ]) {
            const result = await search(criteria)
            assert.deepEqual(result.list.map(x => x.n).sort(), expected)
            assert.deepEqual(result.searchIncomplete, [])
        }
        assert.equal(await reads(), indexed)
    })
    await t.test('criteria validation, ordinary name filters, ZIP and SSE preserve search semantics', async () => {
        for (const value of ['', '   ', 42, {}, null, [], { text: 1 }, { minDuration: -1 }, { minDuration: '1:60' },
            { minDuration: 'bad' }, { minDuration: '1:2' }, { minDuration: '999999999999999999' },
            { minDuration: '2:00', maxDuration: '1:00' }, { key: 8 }, { minBpm: false }, { minBpm: -1 },
            { minBpm: '128bpm' }, { minBpm: '130', maxBpm: '128' }]) await list({ pluginSearch: JSON.stringify({ [id]: value }) }, 400)
        assert.deepEqual((await search('Blue Islands', { search: 'b.flac' })).list.map(x => x.n), ['b.flac'])
        const pluginSearch = JSON.stringify({ [id]: 'Blue Islands' })
        const response = await fetch(base + '/files/?' + new URLSearchParams({ get: 'zip', pluginSearch }))
        assert.equal(response.status, 200)
        const unzipper = require(join(hfs, 'node_modules/unzipper'))
        const zip = await unzipper.Open.buffer(Buffer.from(await response.arrayBuffer()))
        assert.deepEqual(zip.files.map(x => x.path).sort(), ['a.mp3', 'b.flac'])
        const sse = await fetch(base + '/~/api/get_file_list?' + new URLSearchParams({ uri: '/files/', pluginSearch }), { headers: { accept: 'text/event-stream' } })
        const text = await sse.text()
        assert.match(text, /a\.mp3/)
        assert.match(text, /"searchIncomplete":\[\]/)
    })
    await t.test('restart reuses the index and changed files get fresh tags', async () => {
        const before = await reads()
        await api('stop_plugin', { id }); await api('start_plugin', { id })
        assert.deepEqual((await search('Midnight')).list.map(x => x.n), ['a.mp3'])
        assert.equal(await reads(), before)
        await createAudio(join(shared, 'a.mp3'), { title: 'Fresh Start', artist: 'New Artist' })
        assert.deepEqual((await search('Midnight')).searchIncomplete, [id])
        await idle()
        assert.deepEqual((await search('Midnight')).list, [])
        assert.deepEqual((await search('Fresh Start')).list.map(x => x.n), ['a.mp3'])
    })
    await t.test('a write during parsing cannot publish obsolete tags', async () => {
        await fs.writeFile(join(cwd, 'hold-after'), '')
        await createAudio(join(shared, 'a.mp3'), { title: 'Transient Title' })
        await search('Transient Title')
        await until(async () => fs.access(join(cwd, 'parsed')).then(() => true, () => false))
        await createAudio(join(shared, 'a.mp3'), { title: 'Final Title' })
        await fs.writeFile(join(cwd, 'release-after'), '')
        await idle()
        assert.deepEqual((await search('Transient Title')).list, [])
        assert.deepEqual((await search('Final Title')).list.map(x => x.n), ['a.mp3'])
        await fs.unlink(join(cwd, 'hold-after'))
    })
    await t.test('media and hash criteria compose on the same HFS instance', async () => {
        const prefix = require('node:crypto').createHash('sha512').update(await fs.readFile(join(shared, 'a.mp3'))).digest('hex')
        const criteria = { [id]: 'Final Title', 'hash-index': { algorithm: 'sha512', prefix } }
        const params = { search: 'a.mp3', pluginSearch: JSON.stringify(criteria) }
        assert.deepEqual((await list(params)).searchIncomplete, ['hash-index'])
        await until(async () => !(await api('_hash-index:get_status')).busy)
        const result = await list(params)
        assert.deepEqual(result.list.map(x => x.n), ['a.mp3'])
        assert.deepEqual(result.searchIncomplete, [])
        criteria['hash-index'].prefix = '00000'
        assert.deepEqual((await list({ ...params, pluginSearch: JSON.stringify(criteria) })).list, [])
    })
    await t.test('directory-cache replay and watcher changes feed indexing without searches', async () => {
        await api('set_config', { values: { directory_cache: -1 } })
        await until(async () => (await api('get_directory_cache_status')).directories >= 3)
        await idle()
        await api('stop_plugin', { id })
        await createAudio(join(shared, 'replayed.mp3'), { title: 'Cached Before Start' })
        await until(async () => (await list()).list.some(x => x.n === 'replayed.mp3'))
        await api('start_plugin', { id })
        await until(async () => (await reads()).includes('replayed.mp3'))
        await idle()
        await createAudio(join(shared, 'watched.mp3'), { title: 'Watcher Discovery' })
        await until(async () => (await reads()).includes('watched.mp3'))
        await idle()
        const before = await reads()
        assert.deepEqual((await search('Watcher Discovery')).list.map(x => x.n), ['watched.mp3'])
        assert.equal(await reads(), before)
        await api('set_config', { values: { directory_cache: 0 } })
    })
    await t.test('corrupt files stay partial, report an error and can recover after replacement', async () => {
        await fs.writeFile(join(shared, 'broken.mp3'), 'this is not audio')
        assert.deepEqual((await search('Final Title')).searchIncomplete, [id])
        await idle()
        assert.equal((await api('_' + id + ':get_status')).errors, true)
        await createAudio(join(shared, 'broken.mp3'), { title: 'Recovered Audio' })
        await search('Recovered Audio'); await idle()
        assert.deepEqual((await search('Recovered Audio')).list.map(x => x.n), ['broken.mp3'])
        assert.equal((await api('_' + id + ':get_status')).errors, false)
    })
    await t.test('stopping an active parser discards its result', async () => {
        await fs.unlink(join(cwd, 'release'))
        await createAudio(join(shared, 'stopping.mp3'), { title: 'Interrupted Parse' })
        await search('Interrupted Parse')
        await until(async () => (await reads()).includes('stopping.mp3'))
        await fs.unlink(join(cwd, 'unloading')).catch(error => { if (error.code !== 'ENOENT') throw error })
        const stopping = api('stop_plugin', { id })
        await until(async () => fs.access(join(cwd, 'unloading')).then(() => true, () => false))
        await fs.writeFile(join(cwd, 'release'), '')
        await stopping
        await api('start_plugin', { id })
        assert.deepEqual((await search('Interrupted Parse')).searchIncomplete, [id])
        await idle()
        assert.deepEqual((await search('Interrupted Parse')).list.map(x => x.n), ['stopping.mp3'])
    })
    await t.test('cleanup retains offline drives and removes confirmed zombies including filesystem-root descendants', async () => {
        await search('Keepsake', { uri: '/drive/' }); await idle()
        await fs.rename(drive, drive + '-offline')
        await api('_' + id + ':clean', { root: drive }, 409)
        await fs.rename(drive + '-offline', drive)
        const before = await reads()
        assert.deepEqual((await search('Keepsake', { uri: '/drive/' })).list.map(x => x.n), ['keep.mp3'])
        assert.equal(await reads(), before)
        await fs.unlink(join(shared, 'watched.mp3'))
        assert.equal((await api('_' + id + ':clean', { root: shared })).removed, 1)
        await fs.unlink(join(shared, 'stopping.mp3'))
        const root = parse(shared).root
        await api('add_vfs', { parent: '/', name: 'filesystem-root', source: root, can_see: false, can_read: false })
        assert.equal((await api('_' + id + ':clean', { root })).removed, 1)
    })
    await t.test('public status has no metadata and cleanup requires Admin access', async () => {
        assert.deepEqual(Object.keys(await api('_' + id + ':get_status')).sort(), ['busy', 'errors'])
        await api('set_config', { values: { localhost_admin: false } })
        for (const name of ['get_roots', 'clean']) await api('_' + id + ':' + name, { root: shared }, 403)
    })
    function reads() { return fs.readFile(join(cwd, 'reads'), 'utf8').catch(() => '') }
    function search(query, params = {}) { return list({ pluginSearch: JSON.stringify({ [id]: query }), ...params }) }
    async function list(params = {}, status = 200) {
        const response = await fetch(base + '/~/api/get_file_list?' + new URLSearchParams({ uri: '/files/', ...params }), { signal: AbortSignal.timeout(5000) })
        assert.equal(response.status, status, await response.clone().text())
        return status === 200 ? response.json() : response.text()
    }
    async function api(name, data = {}, status = 200) {
        const response = await fetch(base + '/~/api/' + name, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hfs-anti-csrf': '1' }, body: JSON.stringify(data) })
        assert.equal(response.status, status, await response.clone().text())
        return status === 200 ? response.json() : response.text()
    }
    async function idle() { await until(async () => !(await api('_' + id + ':get_status')).busy) }
    async function until(check) {
        for (let i = 0; i < 200; i++) { if (await check()) return; await delay(40) }
        assert.fail('Timed out\n' + output)
    }
})

async function embedWavId3(wavPath, mp3Path) {
    const wav = await fs.readFile(wavPath)
    const mp3 = await fs.readFile(mp3Path)
    // reuse FFmpeg's ID3 tag because its WAV writer has no ID3 option
    assert.equal(mp3.toString('ascii', 0, 3), 'ID3')
    const length = 10 + mp3.subarray(6, 10).reduce((size, byte) => size * 128 + byte, 0)
    const chunk = Buffer.alloc(8 + length + length % 2)
    chunk.write('id3 ')
    chunk.writeUInt32LE(length, 4)
    mp3.copy(chunk, 8, 0, length)
    wav.writeUInt32LE(wav.length + chunk.length - 8, 4)
    await fs.writeFile(wavPath, Buffer.concat([wav, chunk]))
}
