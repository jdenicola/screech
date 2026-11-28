class Gate extends AudioWorkletProcessor {
  constructor() {
    super();
    this.s = {
      muted: true,
      mode: "voice",
      threshold: -40,
      pressed: false,
      visible: true,
    };
    this.ring = new Float32Array(Math.ceil(sampleRate * 0.1));
    this.index = 0;
    this.hold = 0;
    this.frames = 0;
    this.port.onmessage = (e) => (this.s = e.data);
  }
  process(inputs, outputs) {
    const input = inputs[0]?.[0],
      out = outputs[0]?.[0];
    if (!out) return true;
    let sum = 0;
    if (input) for (const v of input) sum += v * v;
    const db = 20 * Math.log10(Math.sqrt(sum / (input?.length || 1)) + 1e-9);
    const s = this.s;
    if (db > s.threshold - (this.hold > 0 ? 6 : 0))
      this.hold = sampleRate * 0.3;
    else this.hold = Math.max(0, this.hold - out.length);
    const open =
      !s.muted && s.visible && (s.mode === "ptt" ? s.pressed : this.hold > 0);
    for (let i = 0; i < out.length; i++) {
      const old = this.ring[this.index];
      this.ring[this.index] = input?.[i] ?? 0;
      this.index = (this.index + 1) % this.ring.length;
      out[i] = open ? (s.mode === "ptt" ? (input?.[i] ?? 0) : old) : 0;
    }
    if (++this.frames % 8 === 0) this.port.postMessage(db);
    return true;
  }
}
registerProcessor("gate", Gate);
