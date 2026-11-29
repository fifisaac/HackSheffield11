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
  /** The player, for a recording: pause, play and seek. */
  media: HTMLAudioElement | null;
};

/** How loud the sound reaching the app is, 0 to 1, about ten times a second. */
export type OnLevel = (level: number) => void;

/**
 * Create the AudioContext inside the lecturer's click (see LiveSection.start) and pass it in:
 * browsers, Safari above all, only let sound start from a click, and a context made later can
 * stay silent.
 */
export const newAudioContext = () => {
  const ctx = new AudioContext();
  void ctx.resume();
  return ctx;
};

async function pipeline(ctx: AudioContext, onFrame: (pcm: ArrayBuffer) => void, onLevel?: OnLevel) {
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
      let energy = 0;
      for (let i = 0; i < FRAME; i++) {
        const v = Math.max(-1, Math.min(1, buffered[i]));
        energy += v * v;
        pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
      }
      buffered = buffered.slice(FRAME);
      onFrame(pcm.buffer);
      onLevel?.(Math.min(1, Math.sqrt(energy / FRAME) * 4)); // speech sits around 0.2 to 0.8
    }
  };
  // Keeps the node running without it being heard.
  const silent = ctx.createGain();
  silent.gain.value = 0;
  node.connect(silent).connect(ctx.destination);
  await ctx.resume();
  return node;
}

/** The microphone. The browser asks the lecturer for permission the first time. */
export async function startMicrophone(ctx: AudioContext, onFrame: (pcm: ArrayBuffer) => void, onLevel?: OnLevel): Promise<AudioSource> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });
  } catch (e) {
    void ctx.close();
    throw e;
  }
  try {
    const node = await pipeline(ctx, onFrame, onLevel);
    ctx.createMediaStreamSource(stream).connect(node);
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close();
    throw e;
  }
  let finish: () => void = () => {};
  const ended = new Promise<void>((r) => (finish = r));
  return {
    stop: () => {
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
      finish();
    },
    ended,
    media: null,
  };
}

/**
 * Demo mode: plays a recorded lecture out loud and sends it as if it were the microphone.
 * The file is streamed by the browser's own player, so a long recording (a whole lecture) starts
 * at once and never has to fit in memory, and the lecturer can pause or skip ahead.
 * Any format the browser plays: MP3, M4A, WAV, and the sound of an MP4 video.
 */
export async function startRecording(ctx: AudioContext, file: File, onFrame: (pcm: ArrayBuffer) => void, onLevel?: OnLevel): Promise<AudioSource> {
  const url = URL.createObjectURL(file);
  const media = new Audio(url);
  // play() first, while the lecturer's click still counts; the rest is wired up as it starts.
  try {
    await media.play();
  } catch {
    URL.revokeObjectURL(url);
    void ctx.close();
    throw new Error("unreadable");
  }
  const node = await pipeline(ctx, onFrame, onLevel);
  const source = ctx.createMediaElementSource(media);
  source.connect(ctx.destination); // heard in the room
  source.connect(node); // and sent for captions
  let finish: () => void = () => {};
  const ended = new Promise<void>((r) => (finish = r));
  const close = () => {
    media.pause();
    void ctx.close();
    URL.revokeObjectURL(url);
    finish();
  };
  media.onended = close;
  return { stop: close, ended, media };
}

/** Whether this browser can listen to another tab (Chrome and Edge can; Safari and Firefox cannot). */
export const canListenToTab = () => typeof navigator !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia;

/**
 * Demo mode, second way: listen to another browser tab that is playing a lecture (for example a
 * recording on a lecture-capture site). The browser asks which tab to share; "Also share tab
 * audio" must be ticked. The tab keeps playing out loud as normal. Only its sound is used.
 */
export async function startTabAudio(ctx: AudioContext, onFrame: (pcm: ArrayBuffer) => void, onLevel?: OnLevel): Promise<AudioSource> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: true, // browsers only offer tabs with video; it is stopped straight away
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      // Chrome: offer tabs first, and keep the tab audible.
      ...({ preferCurrentTab: false, selfBrowserSurface: "exclude", systemAudio: "include", suppressLocalAudioPlayback: false } as object),
    });
  } catch (e) {
    void ctx.close();
    throw e;
  }
  stream.getVideoTracks().forEach((t) => t.stop());
  const [track] = stream.getAudioTracks();
  if (!track) {
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close();
    throw new Error("no-tab-audio");
  }
  try {
    const node = await pipeline(ctx, onFrame, onLevel);
    ctx.createMediaStreamSource(new MediaStream([track])).connect(node);
  } catch (e) {
    track.stop();
    void ctx.close();
    throw e;
  }
  let finish: () => void = () => {};
  const ended = new Promise<void>((r) => (finish = r));
  const stop = () => {
    track.stop();
    void ctx.close();
    finish();
  };
  track.onended = stop; // the lecturer pressed "Stop sharing"
  return { stop, ended, media: null };
}
