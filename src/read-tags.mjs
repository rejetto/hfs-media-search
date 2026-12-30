import { parseFile, UnexpectedFileContentError } from 'music-metadata'

export async function readTags(source) {
    const options = { skipCovers: true, duration: true }
    const { common, format, native } = await parseFile(source, options).catch(error => {
        if (!(error instanceof UnexpectedFileContentError) || error.fileType !== 'APEv2') throw error
        // a damaged trailing APEv2 tag can hide valid ID3v2 tags at the start of the file
        return parseFile(source, { ...options, skipPostHeaders: true })
    })
    if (!format.codec) throw Error("Audio format could not be recognized")
    // preserve fractional BPM from Vorbis comments because the common metadata rounds it down
    const bpm = Number(vorbis('BPM') ?? common.bpm)
    // accept Mp3tag's INITIALKEY when it appears verbatim in Vorbis comments
    const key = common.key ?? vorbis('INITIALKEY')
    return {
        tags: {
            title: common.title || '',
            artist: common.artists?.join('; ') || common.artist || '',
            album: common.album || '',
            genre: common.genre?.join('; ') || '',
        },
        bpm: Number.isFinite(bpm) && bpm > 0 ? bpm : null,
        key: typeof key === 'string' ? key.trim() : '',
        duration: Number.isFinite(format.duration) ? format.duration : null,
    }

    function vorbis(name) {
        return native.vorbis?.find(({ id }) => id.toUpperCase() === name)?.value
    }
}
