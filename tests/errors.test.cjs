const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { runInNewContext } = require('node:vm')
const { setImmediate } = require('node:timers/promises')
const { createAudio } = require('./audio.cjs')
const { readTags } = require('../dist/metadata.cjs')

test('MP3 keeps ID3v2 tags when a trailing APEv2 item is damaged', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'media-tags-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const path = join(dir, 'sample.mp3')
    await createAudio(path, { title: 'From ID3' })
    const mp3 = await readFile(path)

    // FFmpeg's MP3 muxer cannot write APEv2, so append a single album item and footer
    const album = 'From APE'
    const item = Buffer.concat([Buffer.alloc(8), Buffer.from('Album\0' + album)])
    item.writeUInt32LE(album.length)
    const footer = Buffer.alloc(32)
    footer.write('APETAGEX')
    footer.writeUInt32LE(2000, 8)
    footer.writeUInt32LE(item.length + footer.length, 12)
    footer.writeUInt32LE(1, 16)
    await writeFile(path, Buffer.concat([mp3, item, footer]))
    const valid = await readTags(path)
    assert.equal(valid.tags.album, album)

    item.writeUInt32LE(12857)
    await writeFile(path, Buffer.concat([mp3, item, footer]))
    const recovered = await readTags(path)
    assert.equal(recovered.tags.title, 'From ID3')
    assert.equal(recovered.tags.album, '')
    assert.ok(recovered.duration > 0)
})

for (const code of ['ENOENT', 'EACCES'])
    test(`${code} keeps indexing retryable${code === 'ENOENT' ? ' without reporting an error' : ' and reports the error'}`, async t => {
        const logs = [], exports = {}
        let directory
        const stats = { isFile: () => true, mtimeMs: 1, size: 1 }
        runInNewContext(readFileSync(require.resolve('../dist/plugin.js'), 'utf8'), {
            exports, process, setTimeout, clearTimeout,
            require(id) {
                if (id === 'node:fs/promises') return { realpath: async path => path, stat: async () => stats }
                if (id === './metadata.cjs') return { readTags: async () => { throw Object.assign(Error(code), { code }) } }
                return require(id)
            },
        })
        const plugin = await exports.init({
            storageDir: '/storage', registerSearch() {},
            onDirectoryCache(cb) { directory = cb },
            openDb: async () => ({ get: async () => undefined }),
            require: () => ({}), log: (...args) => logs.push(args), notifyClient() {},
        })
        t.after(() => plugin.unload())
        directory({ path: '/music', entries: [{ name: 'track.mp3', stats }] })
        await setImmediate()
        assert.equal(plugin.customRest.get_status().busy, false)
        assert.equal(plugin.customRest.get_status().errors, code !== 'ENOENT')
        assert.equal(logs.length, code === 'ENOENT' ? 0 : 1)
        if (logs.length) assert.equal(logs[0][2], code)
        directory({ path: '/music', entries: [{ name: 'track.mp3', stats }] })
        assert.equal(plugin.customRest.get_status().busy, true)
        await setImmediate()
    })
