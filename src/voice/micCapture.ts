/**
 * Continuous mono AudioWorklet mic stream batched to ~20 ms speech frames for
 * adaptive VAD and barge-in (eliminating 375 Hz main-thread message churn).
 *
 * Keeps browser echo cancellation and gain control active while leaving noise
 * suppression off so Parakeet/Whisper hear un-smeared consonants.
 */

const VOICE_TAP_WORKLET = `
class VoiceTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.target = Math.max(256, Math.round(sampleRate * 0.02));
    this.buf = new Float32Array(this.target);
    this.offset = 0;
  }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;
    let i = 0;
    while (i < channel.length) {
      const take = Math.min(channel.length - i, this.target - this.offset);
      this.buf.set(channel.subarray(i, i + take), this.offset);
      this.offset += take;
      i += take;
      if (this.offset >= this.target) {
        const out = this.buf;
        this.port.postMessage(out, [out.buffer]);
        this.buf = new Float32Array(this.target);
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('voice-tap', VoiceTap);
`;

let tapUrl: string | undefined;
function getTapUrl(): string {
  tapUrl ??= URL.createObjectURL(new Blob([VOICE_TAP_WORKLET], { type: 'application/javascript' }));
  return tapUrl;
}

export interface MicCaptureSession {
  stop: () => void;
}

export async function openMicCapture(
  onChunk: (samples: Float32Array, sampleRate: number) => void,
  shouldAbort: () => boolean
): Promise<MicCaptureSession> {
  const mediaDevices = navigator.mediaDevices as MediaDevices | undefined;
  if (!mediaDevices || typeof mediaDevices.getUserMedia !== 'function' || typeof AudioWorkletNode !== 'function') {
    throw new Error('This browser cannot stream microphone audio.');
  }

  const stream = await mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      autoGainControl: true,
      noiseSuppression: false
    }
  });
  if (shouldAbort()) {
    stream.getTracks().forEach((track) => track.stop());
    throw new Error('Voice capture cancelled');
  }

  const context = new AudioContext();
  await context.audioWorklet.addModule(getTapUrl());
  if (shouldAbort()) {
    stream.getTracks().forEach((track) => track.stop());
    void context.close().catch(() => undefined);
    throw new Error('Voice capture cancelled');
  }

  const source = context.createMediaStreamSource(stream);
  const tap = new AudioWorkletNode(context, 'voice-tap');
  const silentGain = context.createGain();
  silentGain.gain.value = 0;

  tap.port.onmessage = (event: MessageEvent<Float32Array>) => {
    onChunk(event.data, context.sampleRate);
  };

  source.connect(tap);
  tap.connect(silentGain);
  silentGain.connect(context.destination);

  return {
    stop: () => {
      tap.port.onmessage = null;
      stream.getTracks().forEach((track) => track.stop());
      void context.close().catch(() => undefined);
    }
  };
}
