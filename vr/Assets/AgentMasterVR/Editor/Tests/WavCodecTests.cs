using System;
using System.IO;
using System.Text;
using AgentMasterVR.Core;
using NUnit.Framework;

namespace AgentMasterVR.Tests
{
    public class WavCodecTests
    {
        [Test]
        public void EncodesAndDecodesPcm16MonoRoundTrip()
        {
            var input = new float[] { 0f, 0.5f, -0.5f, 1f, -1f };
            var wav = WavCodec.EncodePcm16Mono(input, 16000);

            Assert.That(WavCodec.TryDecodeWav(wav, out var decoded, out var channels, out var sr), Is.True);
            Assert.That(channels, Is.EqualTo(1));
            Assert.That(sr, Is.EqualTo(16000));
            Assert.That(decoded.Length, Is.EqualTo(input.Length));
            for (var i = 0; i < input.Length; i++)
                Assert.That(decoded[i], Is.EqualTo(input[i]).Within(0.001f));
        }

        [Test]
        public void WalksExtraRiffChunksBeforeDataChunk()
        {
            var baseWav = WavCodec.EncodePcm16Mono(new[] { 0.25f, -0.25f }, 24000);
            using var ms = new MemoryStream();
            ms.Write(baseWav, 0, 36); // RIFF..fmt chunk
            // Insert an 8-byte JUNK chunk before data
            ms.Write(Encoding.ASCII.GetBytes("JUNK"), 0, 4);
            ms.Write(BitConverter.GetBytes(4), 0, 4);
            ms.Write(new byte[] { 1, 2, 3, 4 }, 0, 4);
            ms.Write(baseWav, 36, baseWav.Length - 36);

            var withJunk = ms.ToArray();
            var totalSize = withJunk.Length - 8;
            Array.Copy(BitConverter.GetBytes(totalSize), 0, withJunk, 4, 4);

            Assert.That(WavCodec.TryDecodeWav(withJunk, out var samples, out var channels, out var sr), Is.True);
            Assert.That(channels, Is.EqualTo(1));
            Assert.That(sr, Is.EqualTo(24000));
            Assert.That(samples.Length, Is.EqualTo(2));
            Assert.That(samples[0], Is.EqualTo(0.25f).Within(0.001f));
        }

        [Test]
        public void Downsamples48kHzTo16kHzAndLeaves16kHzUntouched()
        {
            var fortyEight = new[] { 0.3f, 0.3f, 0.3f, 0.6f, 0.6f, 0.6f };
            var down = WavCodec.DownsampleMono(fortyEight, 48000, 16000);
            Assert.That(down.Length, Is.EqualTo(2));
            Assert.That(down[0], Is.EqualTo(0.3f).Within(0.0001f));
            Assert.That(down[1], Is.EqualTo(0.6f).Within(0.0001f));

            var alreadySixteen = new[] { 0.1f, -0.2f, 0.4f };
            var unchanged = WavCodec.DownsampleMono(alreadySixteen, 16000, 16000);
            Assert.That(unchanged, Is.SameAs(alreadySixteen));
        }
    }
}
