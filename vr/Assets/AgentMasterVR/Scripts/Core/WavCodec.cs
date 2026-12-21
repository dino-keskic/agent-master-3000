using System;
using System.Text;

namespace AgentMasterVR.Core
{
    /// <summary>
    /// Pure C# PCM16 WAV encoder and chunk-aware RIFF/WAV decoder.
    /// Walks RIFF subchunks by FourCC instead of assuming a 44-byte header,
    /// because macOS say / ffmpeg / Kokoro outputs may carry JUNK or LIST chunks.
    /// </summary>
    public static class WavCodec
    {
        public static byte[] EncodePcm16Mono(float[] samples, int sampleRate = 16000)
        {
            if (samples == null)
                throw new ArgumentNullException(nameof(samples));
            if (sampleRate <= 0)
                throw new ArgumentOutOfRangeException(nameof(sampleRate));

            var dataBytes = samples.Length * 2;
            var buffer = new byte[44 + dataBytes];

            WriteAscii(buffer, 0, "RIFF");
            WriteInt32LE(buffer, 4, 36 + dataBytes);
            WriteAscii(buffer, 8, "WAVE");
            WriteAscii(buffer, 12, "fmt ");
            WriteInt32LE(buffer, 16, 16); // PCM chunk size
            WriteInt16LE(buffer, 20, 1);  // AudioFormat = 1 (PCM)
            WriteInt16LE(buffer, 22, 1);  // NumChannels = 1
            WriteInt32LE(buffer, 24, sampleRate);
            WriteInt32LE(buffer, 28, sampleRate * 2); // ByteRate
            WriteInt16LE(buffer, 32, 2);  // BlockAlign
            WriteInt16LE(buffer, 34, 16); // BitsPerSample
            WriteAscii(buffer, 36, "data");
            WriteInt32LE(buffer, 40, dataBytes);

            var offset = 44;
            for (var i = 0; i < samples.Length; i++)
            {
                var clamped = Math.Max(-1f, Math.Min(1f, samples[i]));
                var pcm = (short)Math.Round(clamped * 32767f);
                buffer[offset++] = (byte)(pcm & 0xFF);
                buffer[offset++] = (byte)((pcm >> 8) & 0xFF);
            }

            return buffer;
        }

        /// <summary>
        /// Downsamples mono float audio by box-filter window averaging so higher hardware
        /// capture rates (e.g. 48 kHz on Quest) reduce cleanly to 16 kHz without aliasing.
        /// </summary>
        public static float[] DownsampleMono(float[] samples, int fromRate, int toRate)
        {
            if (samples == null)
                throw new ArgumentNullException(nameof(samples));
            if (toRate <= 0)
                throw new ArgumentOutOfRangeException(nameof(toRate));
            if (fromRate <= toRate || samples.Length == 0)
                return samples;

            var ratio = fromRate / (double)toRate;
            var length = (int)Math.Floor(samples.Length / ratio);
            if (length <= 0)
                return Array.Empty<float>();

            var output = new float[length];
            for (var i = 0; i < length; i++)
            {
                var start = (int)Math.Floor(i * ratio);
                var end = Math.Min(samples.Length, (int)Math.Floor((i + 1) * ratio));
                var sum = 0f;
                for (var j = start; j < end; j++)
                    sum += samples[j];
                output[i] = end > start ? sum / (end - start) : 0f;
            }
            return output;
        }

        public static bool TryDecodeWav(byte[] wav, out float[] samples, out int channels, out int sampleRate)
        {
            samples = null;
            channels = 0;
            sampleRate = 0;

            if (wav == null || wav.Length < 44)
                return false;
            if (!MatchAscii(wav, 0, "RIFF") || !MatchAscii(wav, 8, "WAVE"))
                return false;

            ushort format = 0;
            ushort bitsPerSample = 0;
            var hasFmt = false;
            var dataOffset = -1;
            var dataSize = 0;

            var pos = 12;
            while (pos + 8 <= wav.Length)
            {
                var chunkId = Encoding.ASCII.GetString(wav, pos, 4);
                var chunkSize = ReadInt32LE(wav, pos + 4);
                if (chunkSize < 0)
                    return false;

                var bodyStart = pos + 8;
                var available = Math.Max(0, wav.Length - bodyStart);
                var clampedSize = Math.Min(chunkSize, available);

                if (chunkId == "fmt " && clampedSize >= 16)
                {
                    format = ReadUInt16LE(wav, bodyStart);
                    channels = ReadUInt16LE(wav, bodyStart + 2);
                    sampleRate = ReadInt32LE(wav, bodyStart + 4);
                    bitsPerSample = ReadUInt16LE(wav, bodyStart + 14);
                    hasFmt = true;
                }
                else if (chunkId == "data")
                {
                    dataOffset = bodyStart;
                    dataSize = clampedSize;
                    break;
                }

                // RIFF chunks are word-aligned (padded to even byte boundaries).
                var advance = 8 + chunkSize + (chunkSize & 1);
                if (advance <= 8)
                    break;
                pos += advance;
            }

            if (!hasFmt || dataOffset < 0 || channels <= 0 || sampleRate <= 0 || dataSize <= 0)
                return false;

            if (format == 1 && bitsPerSample == 16)
            {
                var count = dataSize / 2;
                samples = new float[count];
                for (var i = 0; i < count; i++)
                {
                    var lo = wav[dataOffset + i * 2];
                    var hi = wav[dataOffset + i * 2 + 1];
                    var pcm = (short)(lo | (hi << 8));
                    samples[i] = pcm / 32768f;
                }
                return true;
            }

            if (format == 3 && bitsPerSample == 32)
            {
                var count = dataSize / 4;
                samples = new float[count];
                for (var i = 0; i < count; i++)
                    samples[i] = BitConverter.ToSingle(wav, dataOffset + i * 4);
                return true;
            }

            return false;
        }

        static void WriteAscii(byte[] dst, int offset, string s)
        {
            for (var i = 0; i < s.Length; i++)
                dst[offset + i] = (byte)s[i];
        }

        static bool MatchAscii(byte[] src, int offset, string expected)
        {
            if (offset + expected.Length > src.Length)
                return false;
            for (var i = 0; i < expected.Length; i++)
            {
                if (src[offset + i] != (byte)expected[i])
                    return false;
            }
            return true;
        }

        static void WriteInt32LE(byte[] dst, int offset, int val)
        {
            dst[offset] = (byte)(val & 0xFF);
            dst[offset + 1] = (byte)((val >> 8) & 0xFF);
            dst[offset + 2] = (byte)((val >> 16) & 0xFF);
            dst[offset + 3] = (byte)((val >> 24) & 0xFF);
        }

        static void WriteInt16LE(byte[] dst, int offset, short val)
        {
            dst[offset] = (byte)(val & 0xFF);
            dst[offset + 1] = (byte)((val >> 8) & 0xFF);
        }

        static int ReadInt32LE(byte[] src, int offset) =>
            src[offset] | (src[offset + 1] << 8) | (src[offset + 2] << 16) | (src[offset + 3] << 24);

        static ushort ReadUInt16LE(byte[] src, int offset) =>
            (ushort)(src[offset] | (src[offset + 1] << 8));
    }
}
