// Turns the microphone's sound into the 16,000 samples a second TinyASR hears, the way its own demo
// page does, and hands them on in pieces of 40 ms.
const SAMPLE_RATE = 16_000;
const PIECE = 640;

class Microphone extends AudioWorkletProcessor {
  step = sampleRate / SAMPLE_RATE;
  at = 0;
  lastInput = 0;
  lastSmooth = 0;
  piece = [];

  process([[input]]) {
    if (!input) return true;
    const { length } = input;
    const smooth =
      this.step < 2
        ? input
        : input.map(
            (sample, i) =>
              ((input[i - 1] ?? this.lastInput) + sample + (input[i + 1] ?? sample)) / 3
          );
    for (; this.at < length - 1; this.at += this.step) {
      const i = Math.floor(this.at);
      const before = i < 0 ? this.lastSmooth : smooth[i];
      this.piece.push(before + (smooth[i + 1] - before) * (this.at - i));
    }
    this.at -= length;
    this.lastInput = input[length - 1];
    this.lastSmooth = smooth[length - 1];

    if (this.piece.length >= PIECE) {
      const samples = Float32Array.from(this.piece);
      this.piece = [];
      this.port.postMessage(samples, [samples.buffer]);
    }
    return true;
  }
}

registerProcessor('microphone', Microphone);
