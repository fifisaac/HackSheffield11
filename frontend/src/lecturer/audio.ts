/**
 * Sound for the live socket: 16 kHz mono 16-bit PCM in 0.1 s frames, from the microphone or from
 * a recorded lecture played at real speed (demo mode). Browser audio only, no library.
 * Nothing is saved here: frames go straight to the socket. A recording never leaves this browser
 * except as those frames, and is never uploaded as a file.
 */

const RATE = 16000;
const FRAME = RATE / 10; // 0.1 s

// Runs on the audio thread: averages the input down to 16 kHz and posts the samples.
const WORKLET = `
class Pcm16k extends AudioWorkletProcessor {
  constructor() { super(); this.ratio = sampleRate / ${RATE}; this.pos = 0; this.sum = 0; this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    const out = [];
    for (let i = 0; i < ch.length; i++) {
      this.sum += ch[i]; this.n++; this.pos += 1;
      if (this.pos >= this.ratio) { this.pos -= this.ratio; out.push(this.sum / this.n); this.sum = 0; this.n = 0; }
    }
    if (out.length) this.port.postMessage(Float32Array.from(out));
    return true;
  }
}
registerProcessor("pcm-16k", Pcm16k);
`;

export type AudioSource = {
  stop: () => void;
  /** Resolves when the sound ends by itself (the recording finished). */
  ended: Promise<void>;
  /** Seconds, for a recording. */
  duration: number | null;
  /** Seconds played so far. */
  position: () => number;
};

async function pipeline(onFrame: (pcm: ArrayBuffer) => void) {
  const ctx = new AudioContext();
  const url = URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" }));
  try {
    await ctx.audioWorklet.addModule(url);
  } finally {
    URL.revokeObjectURL(url);
  }
  const node = new AudioWorkletNode(ctx, "pcm-16k", {
    channelCount: 1,
    channelCountMode: "explicit", // stereo is mixed down to mono
    channelInterpretation: "speakers",
  });
  let buffered: number[] = [];
  node.port.onmessage = (e: MessageEvent<Float32Array>) => {
    for (const v of e.data) buffered.push(v);
    while (buffered.length >= FRAME) {
      const pcm = new Int16Array(FRAME);
      for (let i = 0; i < FRAME; i++) {
        const v = Math.max(-1, Math.min(1, buffered[i]));
        pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
      }
      buffered = buffered.slice(FRAME);
      onFrame(pcm.buffer);
    }
  };
  // Keeps the node running without it being heard.
  const silent = ctx.createGain();
  silent.gain.value = 0;
  node.connect(silent).connect(ctx.destination);
  await ctx.resume();
  return { ctx, node };
}

/** The microphone. The browser asks the lecturer for permission the first time. */
export async function startMicrophone(onFrame: (pcm: ArrayBuffer) => void): Promise<AudioSource> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  let ctx: AudioContext;
  try {
    const p = await pipeline(onFrame);
    p.ctx.createMediaStreamSource(stream).connect(p.node);
    ctx = p.ctx;
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop());
    throw e;
  }
  const start = ctx.currentTime;
  let finish: () => void = () => {};
  const ended = new Promise<void>((r) => (finish = r));
  return {
    stop: () => {
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
      finish();
    },
    ended,
    duration: null,
    position: () => ctx.currentTime - start,
  };
}

/** Demo mode: plays a recorded lecture out loud and sends it as if it were the microphone. */
export async function startRecording(file: File, onFrame: (pcm: ArrayBuffer) => void): Promise<AudioSource> {
  const { ctx, node } = await pipeline(onFrame);
  let buffer: AudioBuffer;
  try {
    buffer = await ctx.decodeAudioData(await file.arrayBuffer());
  } catch {
    void ctx.close();
    throw new Error("unreadable");
  }
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination); // heard in the room
  source.connect(node); // and sent for captions
  const start = ctx.currentTime;
  const ended = new Promise<void>((resolve) => {
    source.onended = () => {
      void ctx.close();
      resolve();
    };
  });
  source.start();
  return {
    stop: () => {
      try {
        source.stop();
      } catch {
        // Already stopped.
      }
    },
    ended,
    duration: buffer.duration,
    position: () => Math.min(buffer.duration, ctx.currentTime - start),
  };
}
