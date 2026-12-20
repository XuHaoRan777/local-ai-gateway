// Split local PCM at fixed 20 ms boundaries, independent of WebSocket packet sizes.
// A short lookback preserves initial consonants. Quiet input never starts a model turn.
export class VoiceActivity {
  private readonly frameBytes: number;
  private pending: Buffer = Buffer.alloc(0);
  private lead: Buffer[] = [];
  private loud = 0;
  private quiet = 0;
  private count = 0;

  constructor(
    rate: number,
    private readonly output: {
      start: () => void;
      audio: (pcm: Buffer) => void;
      commit: () => void;
    },
  ) {
    this.frameBytes = (rate / 50) * 2;
  }

  feed(data: Buffer) {
    const bytes = this.pending.length ? Buffer.concat([this.pending, data]) : data;
    let pos = 0;
    for (; pos + this.frameBytes <= bytes.length; pos += this.frameBytes) {
      const frame = bytes.subarray(pos, pos + this.frameBytes);
      let energy = 0;
      for (let i = 0; i < frame.length; i += 2) energy += frame.readInt16LE(i) ** 2;
      const voiced = energy >= 450 ** 2 * (frame.length / 2);
      if (!this.count) {
        this.lead.push(frame);
        if (this.lead.length > 12) this.lead.shift();
        this.loud = voiced ? this.loud + 1 : 0;
        if (this.loud < 5) continue;
        this.output.start();
        this.output.audio(Buffer.concat(this.lead));
        this.count = this.lead.length;
        this.lead = [];
      } else {
        this.output.audio(frame);
        this.count++;
        this.quiet = voiced ? 0 : this.quiet + 1;
        if (this.quiet >= 30 || this.count >= 3000) this.commit();
      }
    }
    this.pending = bytes.subarray(pos);
  }

  finish() {
    if (this.count) {
      if (this.pending.length) this.output.audio(this.pending);
      this.commit();
    }
    this.pending = Buffer.alloc(0);
    this.lead = [];
    this.loud = 0;
  }

  private commit() {
    this.count = this.quiet = this.loud = 0;
    this.output.commit();
  }
}
