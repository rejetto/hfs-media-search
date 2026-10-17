const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const run = promisify(execFile)

async function createAudio(path, tags = {}, duration = 0.1) {
    const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=22050:cl=mono', '-t', String(duration)]
    if (path.endsWith('.ogg')) args.push('-c:a', 'vorbis', '-strict', 'experimental', '-ac', '2')
    for (const [key, value] of Object.entries(tags)) args.push('-metadata', `${key}=${value}`)
    await run(process.env.FFMPEG || 'ffmpeg', [...args, path])
}
module.exports = { createAudio }
