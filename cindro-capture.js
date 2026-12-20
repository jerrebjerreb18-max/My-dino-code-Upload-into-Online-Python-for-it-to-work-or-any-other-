// AudioWorklet for Cindro dispatch. The output remains silent (no mic monitoring).
class DispatchCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.epoch = 0;
    this.port.onmessage = ({data}) => {
      this.epoch = data;
      this.samples = new Int16Array(640);
      this.offset = this.sum = this.count = this.phase = 0;
    };
  }
  process(inputs) {
    const channel = inputs[0][0];
    if (!this.epoch || !channel) return true;
    for (let i=0; i<channel.length; i++) {
      this.sum += channel[i];
      this.count++;
      this.phase += 16000;
      if (this.phase < sampleRate) continue;
      this.phase -= sampleRate;
      this.samples[this.offset++] = Math.round(Math.max(-1,Math.min(1,this.sum/this.count))*32767);
      this.sum = this.count = 0;
      if (this.offset === this.samples.length) {
        const data = this.samples.buffer;
        this.port.postMessage({epoch:this.epoch,data},[data]);
        this.samples = new Int16Array(640);
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor("dispatch-capture",DispatchCapture);
