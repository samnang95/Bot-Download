import { runProcess } from './process.js';
import { DownloadError, DownloadTimeoutError } from '../errors/index.js';

/** Read codec, size and duration of the first video stream. Returns null if there is none. */
export async function probeVideo(file, { ffprobePath = 'ffprobe', timeoutMs = 20_000 } = {}) {
  const { stdout } = await runProcess(
    ffprobePath,
    ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,width,height:format=duration', '-of', 'json', '--', file],
    { timeoutMs },
  );
  const data = JSON.parse(stdout);
  const stream = data.streams?.[0];
  if (!stream) return null;
  return {
    codec: stream.codec_name,
    width: stream.width,
    height: stream.height,
    duration: Math.round(Number(data.format?.duration) || 0),
  };
}

/**
 * Re-encode to H.264/AAC MP4 (max 1280px on the long side), which every Telegram client plays.
 * `-movflags +faststart` lets the video start playing before it is fully downloaded.
 */
/**
 * Re-encode to H.264/AAC MP4 (plays everywhere in Telegram).
 * maxKbps: cap the video bitrate, so re-encoding can't push the file over the size limit.
 */
export async function transcodeToH264(input, output, { ffmpegPath = 'ffmpeg', timeoutMs, maxKbps } = {}) {
  try {
    await runProcess(
      ffmpegPath,
      [
        '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
        '-i', input,
        '-map', '0:v:0', '-map', '0:a:0?',
        // Up to 1080p (1920 on the long side), so a chosen 1080p quality is kept; the bitrate cap keeps the size.
        '-vf', "scale='min(1920,iw)':'min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
        ...(maxKbps ? ['-maxrate', `${maxKbps}k`, '-bufsize', `${maxKbps * 2}k`] : []),
        '-c:a', 'aac', '-b:a', '128k',
        '-movflags', '+faststart',
        output,
      ],
      { timeoutMs },
    );
  } catch (err) {
    if (err.timedOut) throw new DownloadTimeoutError();
    throw new DownloadError('transcode failed', { cause: err });
  }
}

/** Convert an image (e.g. WebP) to JPEG. */
export async function convertToJpeg(input, output, { ffmpegPath = 'ffmpeg', timeoutMs = 30_000 } = {}) {
  await runProcess(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', input, '-q:v', '2', output], { timeoutMs });
}
