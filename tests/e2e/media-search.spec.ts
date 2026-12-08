import { test, expect } from '@playwright/test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { cp, mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const { createAudio } = require('../audio.cjs')

test('media-tag search indexes real audio and restores searches, status, ZIP and translations', async ({ page }, testInfo) => {
    const cwd = await realpath(await mkdtemp(join(tmpdir(), 'hfs-media-ui-')))
    await mkdir(join(cwd, 'files'))
    await createAudio(join(cwd, 'files/song.mp3'), { title: 'Midnight Current', artist: 'Orchestra Étoile', album: 'Blue Islands', genre: 'Ambient', TBPM: '128', TKEY: 'Am' }, 1.25)
    await writeFile(join(cwd, 'files/Orchestra Étoile.txt'), 'not tagged audio')
    await cp(resolve('dist'), join(cwd, 'plugins/renamed-media'), { recursive: true, filter: source => basename(source) !== 'storage' })
    for (const { id, ...field } of [{ id: 'literal-label', label: 'Name' },
        { id: 'fallback-label', label: 'Comment', labelKey: 'labelTest_missing_translation' }]) {
        await mkdir(join(cwd, 'plugins', id))
        await writeFile(join(cwd, 'plugins', id, 'plugin.js'), `
exports.apiRequired = 14
exports.init = api => { api.registerSearch({ ...${JSON.stringify(field)}, prepare: () => () => true }) }
`)
    }
    await writeFile(join(cwd, 'preload.cjs'), `
const Module = require('node:module'), fs = require('node:fs');
const original = Module._load;
Module._load = function(request, parent, ...rest) {
    const result = original.call(this, request, parent, ...rest);
    if (request !== './metadata.cjs' || !parent.filename.startsWith(${JSON.stringify(join(cwd, 'plugins/renamed-media'))})) return result;
    return { ...result, async readTags(source) {
        while (!fs.existsSync(${JSON.stringify(join(cwd, 'release'))})) await new Promise(resolve => setTimeout(resolve, 10));
        return result.readTags(source);
    }};
};
`)
    await writeFile(join(cwd, 'config.yaml'), JSON.stringify({ port: 0, https_port: -1, listen_interface: '127.0.0.1',
        open_browser_at_start: false, log: '', error_log: '', directory_cache: 0, enable_plugins: ['renamed-media', 'literal-label', 'fallback-label'],
        vfs: { children: [{ name: 'files', source: join(cwd, 'files') }] } }))
    const child = spawn(process.execPath, ['--require', join(cwd, 'preload.cjs'), resolve(process.env.HFS_ROOT || '../../hfs', 'dist/src/index.js'), '--cwd', cwd, '--no-central'], { stdio: ['ignore', 'pipe', 'pipe'] })
    const exited = once(child, 'exit')
    let output = '', base = ''
    child.stdout.on('data', chunk => output += chunk)
    child.stderr.on('data', chunk => output += chunk)
    const errors: string[] = []
    let statusReads = 0
    page.on('request', request => {
        if (request.url().endsWith('/_renamed-media:get_status')) statusReads++
    })
    page.on('pageerror', error => errors.push(error.message))
    try {
        for (let i = 0; i < 150; i++) {
            base = /Serving on (http:\/\/127\.0\.0\.1:\d+)/.exec(output)?.[1] || ''
            expect(child.exitCode, output).toBeNull()
            if (base && (await fetch(base + '/~/api/get_file_list?uri=/files/').then(x => x.json())).searchFields?.length === 3) break
            await delay(40)
        }
        expect(base, output).not.toBe('')
        await page.goto(base + '/files/?lang=en')
        await page.getByRole('link', { name: 'song.mp3', exact: true }).waitFor()
        await page.locator('#search-button').click()
        await page.getByRole('button', { name: 'More filters', exact: true }).click()
        const spacing = await page.locator('#search-dialog form').evaluate(form => {
            const native = Array.from(form.querySelectorAll(':scope > fieldset'))
            const plugins = Array.from(form.querySelectorAll('.search-plugin-fields > fieldset'))
            const gap = (a: Element, b: Element) => b.getBoundingClientRect().top - a.getBoundingClientRect().bottom
            return { expected: gap(native[0], native[1]), actual: gap(plugins[0], plugins[1]) }
        })
        expect(spacing.actual).toBeGreaterThan(0)
        expect(spacing.actual).toBeCloseTo(spacing.expected, 0)
        await testInfo.attach('plugin-search-fields', { body: await page.locator('.search-plugin-fields').screenshot({ path: testInfo.outputPath('plugin-search-fields.png') }), contentType: 'image/png' })
        const field = page.getByRole('textbox', { name: 'Media tags', exact: true })
        await expect(field).toBeHidden()
        await page.getByRole('group', { name: 'Media tags', exact: true }).locator('summary').click()
        await field.fill('Orchestra Étoile')
        await expect(field).toBeVisible()
        await page.getByRole('group', { name: 'Media tags', exact: true }).locator('summary').click()
        await expect(field).toBeHidden()
        await page.getByRole('button', { name: 'Continue', exact: true }).click()
        await settled()
        await expect(page.getByRole('link', { name: 'song.mp3', exact: true })).toHaveCount(0)
        await expect(page.locator('.search-partial')).toBeVisible()
        await page.locator('#search-button').click()
        await expect(page.getByText('Updating media tags…', { exact: true })).toBeVisible()
        const readsBeforeCompletion = statusReads
        await testInfo.attach('media-search-pending', { body: await page.getByRole('group', { name: 'Media tags', exact: true }).screenshot({ path: testInfo.outputPath('media-search-pending.png') }), contentType: 'image/png' })
        await writeFile(join(cwd, 'release'), '')
        await expect(page.getByText('Updating media tags…', { exact: true })).toBeHidden()
        expect(statusReads).toBe(readsBeforeCompletion)
        await page.locator('.hfs-media-search').getByRole('button', { name: 'Repeat search', exact: true }).click()
        await settled()
        await expect(page.locator('.hfs-media-search [role=status]')).toHaveCount(0)
        await page.getByRole('button', { name: 'Continue', exact: true }).click()
        await expect(page.locator('#search-dialog')).toHaveCount(0)
        await settled()
        await expect(page.getByRole('link', { name: 'song.mp3', exact: true })).toBeVisible()
        await expect(page.getByRole('link', { name: 'Orchestra Étoile.txt', exact: true })).toHaveCount(0)
        await page.reload()
        await settled()
        await page.locator('#search-button').click()
        await expect(field).toHaveValue('Orchestra Étoile')
        await field.fill('Ambient')
        await page.getByRole('button', { name: 'Continue', exact: true }).click()
        await settled()
        const zip = await page.locator('#zip-button').getAttribute('href')
        expect(zip).toContain('searchPlugins=')
        const response = await page.request.get(new URL(zip!, base + '/files/').href)
        expect(response.ok()).toBe(true)
        const unzipper = require(resolve(process.env.HFS_ROOT || '../../hfs', 'node_modules/unzipper'))
        const archive = await unzipper.Open.buffer(await response.body())
        expect(archive.files.map(x => x.path)).toEqual(['song.mp3'])
        await page.goto(base + '/files/?' + new URLSearchParams({ lang: 'it', pluginSearch: JSON.stringify({ 'renamed-media': 'Ambient', 'literal-label': 'test', 'fallback-label': 'test' }) }))
        await settled()
        await expect(page.locator('#searched')).toContainText('Tag dei media · Name · Comment')
        await page.locator('#search-button').click()
        await expect(page.getByRole('group', { name: 'Name', exact: true }).getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('test')
        await expect(page.getByRole('group', { name: 'Comment', exact: true }).getByRole('textbox', { name: 'Comment', exact: true })).toHaveValue('test')
        const italian = page.getByRole('group', { name: 'Tag dei media', exact: true })
        await expect(italian).toBeVisible()
        await expect(italian.getByRole('textbox', { name: 'Tag dei media', exact: true })).toHaveValue('Ambient')
        await expect(italian.getByRole('textbox', { name: 'Tag dei media', exact: true })).toHaveAttribute('placeholder', 'Titolo, artista, album o genere')
        const minimum = italian.getByRole('textbox', { name: 'Durata minima', exact: true })
        const maximum = italian.getByRole('textbox', { name: 'Durata massima', exact: true })
        const key = italian.getByRole('textbox', { name: 'Tonalità', exact: true })
        const minBpm = italian.getByRole('textbox', { name: 'BPM minimo', exact: true })
        const maxBpm = italian.getByRole('textbox', { name: 'BPM massimo', exact: true })
        await minimum.fill('0:01')
        await maximum.fill('0:02')
        await key.fill('am')
        await minBpm.fill('127,5')
        await maxBpm.fill('128')
        await testInfo.attach('media-search-italian', { body: await italian.screenshot({ path: testInfo.outputPath('media-search-italian.png') }), contentType: 'image/png' })
        await page.getByRole('button', { name: 'Continua', exact: true }).click()
        await expect.poll(() => page.evaluate(() => JSON.parse(new URLSearchParams(location.search).get('searchPlugins') || '{}')['renamed-media']?.minDuration)).toBe('0:01')
        expect(new URL(page.url()).searchParams.get('searchPlugin.literal-label')).toBe('test')
        expect(new URL(page.url()).searchParams.get('searchPlugin.fallback-label')).toBe('test')
        await settled()
        await expect(page.getByRole('link', { name: 'song.mp3', exact: true })).toBeVisible()
        await page.reload()
        await settled()
        await page.locator('#search-button').click()
        await expect(minimum).toHaveValue('0:01')
        await expect(maximum).toHaveValue('0:02')
        await expect(key).toHaveValue('am')
        await expect(minBpm).toHaveValue('127,5')
        await expect(maxBpm).toHaveValue('128')
        await italian.getByRole('textbox', { name: 'Tag dei media', exact: true }).fill('')
        await page.getByRole('button', { name: 'Continua', exact: true }).click()
        await settled()
        await expect(page.getByRole('link', { name: 'song.mp3', exact: true })).toBeVisible()
        await page.locator('#search-button').click()
        await minimum.fill('0:03')
        await maximum.fill('')
        await page.getByRole('button', { name: 'Continua', exact: true }).click()
        await settled()
        await expect(page.getByRole('link', { name: 'song.mp3', exact: true })).toHaveCount(0)
        const configured = await page.request.post(base + '/~/api/set_config', { headers: { 'x-hfs-anti-csrf': '1' }, data: { values: { admin_lang: 'it' } } })
        expect(configured.ok()).toBe(true)
        await page.goto(base + '/~/admin/#/plugins/installed')
        await page.getByRole('row').filter({ has: page.getByRole('link', { name: 'media-search', exact: true }) }).getByRole('button', { name: 'Opzioni', exact: true }).click()
        await expect(page.getByRole('combobox', { name: 'Cartella da ripulire' })).toBeVisible()
        await page.getByRole('button', { name: 'Ripulisci i file rimossi', exact: true }).click()
        await page.getByRole('button', { name: 'Vai', exact: true }).click()
        await expect(page.getByText('Rimossi 0 record; conservati 1.', { exact: true })).toBeVisible()
        expect(errors).toEqual([])
    }
    finally {
        await writeFile(join(cwd, 'release'), '')
        // close Admin's live streams before waiting for the test server to shut down
        await page.close()
        child.kill(); await exited
        await rm(cwd, { recursive: true, force: true, maxRetries: 5 })
    }
    async function settled() {
        await expect.poll(() => page.evaluate(() => (window as any).HFS.state.loading)).toBe(false)
    }
})
