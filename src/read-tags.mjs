import { parseFile } from 'music-metadata'

export async function readTags(source) {
    const { common, format } = await parseFile(source, { skipCovers: true, duration: true })
    if (!format.codec) throw Error("Audio format could not be recognized")
    return {
        tags: {
            title: common.title || '',
            artist: common.artists?.join('; ') || common.artist || '',
            album: common.album || '',
            genre: common.genre?.join('; ') || '',
        },
        duration: Number.isFinite(format.duration) ? format.duration : null,
    }
}
