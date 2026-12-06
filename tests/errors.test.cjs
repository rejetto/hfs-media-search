const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { runInNewContext } = require('node:vm')
const { setImmediate } = require('node:timers/promises')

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
