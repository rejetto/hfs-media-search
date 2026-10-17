const { build } = require('esbuild')
const fs = require('node:fs/promises')
const path = require('node:path')

async function main() {
    const result = await build({
        entryPoints: ['src/read-tags.mjs'], outfile: 'dist/metadata.cjs',
        platform: 'node', target: 'node22', format: 'cjs', bundle: true, minify: true,
        metafile: true, legalComments: 'eof',
    })
    const packages = new Set()
    for (const input of Object.keys(result.metafile.inputs)) {
        const at = input.lastIndexOf('node_modules/')
        if (at < 0) continue
        const name = input.slice(at + 13).split('/')
        packages.add(input.slice(0, at + 13) + name.slice(0, name[0].startsWith('@') ? 2 : 1).join('/'))
    }
    const notices = []
    for (const folder of [...packages].sort()) {
        const info = JSON.parse(await fs.readFile(path.join(folder, 'package.json'), 'utf8'))
        const licenses = (await fs.readdir(folder)).filter(name => /^(license|copying|notice)([.-]|$)/i.test(name))
        if (!licenses.length) throw Error(`Missing license for ${info.name}`)
        notices.push(`${info.name}@${info.version}\n` + (await Promise.all(licenses.map(name => fs.readFile(path.join(folder, name), 'utf8')))).join('\n'))
    }
    await fs.copyFile('LICENSE', 'dist/LICENSE')
    await fs.writeFile('dist/THIRD_PARTY_LICENSES.txt', notices.join('\n\n--------------------\n\n'))
}
main().catch(error => { console.error(error); process.exitCode = 1 })
