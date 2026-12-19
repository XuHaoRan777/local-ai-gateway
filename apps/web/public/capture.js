// Runs at the AudioContext rate requested by the gateway. Each block is 40 ms of mono s16le.
class GatewayCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Int16Array(Math.round(sampleRate * 0.04));
    this.offset = 0;
    this.port.onmessage = () => {
      if (this.offset) this.port.postMessage(this.block.slice(0, this.offset));
      this.port.postMessage(null);
      this.done = true;
    };
  }
  process(inputs) {
    if (this.done) return false;
    for (const n of inputs[0]?.[0] || []) {
      this.block[this.offset++] = Math.round(Math.max(-1, Math.min(1, n)) * 32767);
      if (this.offset === this.block.length) {
        this.port.postMessage(this.block);
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('gateway-capture', GatewayCapture);
