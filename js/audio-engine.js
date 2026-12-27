window.CW_ENGINE = (() => {
  async function decodeFile(file) {
    const buf = await file.arrayBuffer();
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const decoded = await ctx.decodeAudioData(buf);
    await ctx.close();
    return decoded;
  }

  function applyMidSide(buffer, mode, strength) {
    const out = new AudioBuffer({
      numberOfChannels: buffer.numberOfChannels,
      length: buffer.length,
      sampleRate: buffer.sampleRate
    });
    const L = buffer.getChannelData(0);
    const R = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : L;
    const oL = out.getChannelData(0);
    const oR = buffer.numberOfChannels > 1 ? out.getChannelData(1) : null;
    const s = Math.max(0, Math.min(1, strength));

    for (let i = 0; i < buffer.length; i++) {
      const mid = (L[i] + R[i]) * 0.5;
      const side = (L[i] - R[i]) * 0.5;
      let nl = L[i], nr = R[i];
      if (mode === 'vocal-remove') {
        // Reduce center-panned vocals, preserve stereo sides
        nl = side + mid * (1 - s);
        nr = -side + mid * (1 - s);
      } else if (mode === 'vocal-extract' || mode === 'music-remove') {
        // Keep center speech/vocals, attenuate stereo music bed
        nl = mid + side * (1 - s);
        nr = mid - side * (1 - s);
      }
      oL[i] = Math.max(-1, Math.min(1, nl));
      if (oR) oR[i] = Math.max(-1, Math.min(1, nr));
    }
    return out;
  }

  function applyNoiseGate(buffer, thresholdDb) {
    const thresh = Math.pow(10, thresholdDb / 20);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const data = buffer.getChannelData(c);
      let env = 0;
      for (let i = 0; i < data.length; i++) {
        const a = Math.abs(data[i]);
        env = a > env ? env * 0.9 + a * 0.1 : env * 0.9992;
        if (env < thresh) data[i] *= Math.max(0.05, env / thresh);
      }
    }
  }

  function trimBuffer(buffer, startSec, endSec) {
    const s = Math.max(0, Math.floor(startSec * buffer.sampleRate));
    const e = Math.min(buffer.length, Math.floor(endSec * buffer.sampleRate));
    const len = Math.max(1, e - s);
    const out = new AudioBuffer({
      numberOfChannels: buffer.numberOfChannels,
      length: len,
      sampleRate: buffer.sampleRate
    });
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      out.getChannelData(c).set(buffer.getChannelData(c).subarray(s, e));
    }
    return out;
  }

  function applyFadesAndNormalize(buffer, fadeInSec, fadeOutSec, normalize, gainDb) {
    const sr = buffer.sampleRate;
    const fIn = Math.floor(fadeInSec * sr);
    const fOut = Math.floor(fadeOutSec * sr);
    let peak = 0;

    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const d = buffer.getChannelData(c);
      for (let i = 0; i < d.length; i++) {
        if (i < fIn) d[i] *= i / fIn;
        if (i > d.length - fOut) d[i] *= Math.max(0, (d.length - i) / fOut);
        peak = Math.max(peak, Math.abs(d[i]));
      }
    }
    const gain = Math.pow(10, gainDb / 20) * (normalize && peak > 0.001 ? 0.92 / peak : 1);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const d = buffer.getChannelData(c);
      for (let i = 0; i < d.length; i++) d[i] = Math.max(-1, Math.min(1, d[i] * gain));
    }
  }

  async function process(sourceBuffer, opts, onStage) {
    onStage('Analyzing Audio');
    const start = opts.trimStart || 0;
    const end = opts.trimEnd > start ? opts.trimEnd : sourceBuffer.duration;
    let working = (start > 0 || end < sourceBuffer.duration)
      ? trimBuffer(sourceBuffer, start, end)
      : sourceBuffer;

    onStage('Processing');
    const mult = opts.qualityMode === 'Maximum Removal' ? 0.98 : (opts.qualityMode === 'High Quality' ? 0.85 : 0.65);

    if (opts.tool === 'Vocal Remover') working = applyMidSide(working, 'vocal-remove', mult);
    else if (opts.tool === 'Vocal Extractor') working = applyMidSide(working, 'vocal-extract', mult);
    else if (opts.tool === 'Music Remover') working = applyMidSide(working, 'music-remove', mult);
    else if (opts.tool === 'Instrument Remover') working = applyMidSide(working, 'vocal-extract', mult * 0.8);

    const offline = new OfflineAudioContext(working.numberOfChannels, working.length, working.sampleRate);
    const src = offline.createBufferSource();
    src.buffer = working;

    // Filters: Hum/Wind + Smart Speech Protection + 3-Band EQ
    const hp = offline.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = opts.speechProtect ? 95 : (opts.tool === 'Noise Reduction' ? 110 : 25);

    const lp = offline.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = opts.speechProtect ? 7800 : 18500;

    const eqLow = offline.createBiquadFilter();
    eqLow.type = 'lowshelf'; eqLow.frequency.value = 180; eqLow.gain.value = Number(opts.eqBass || 0);

    const eqMid = offline.createBiquadFilter();
    eqMid.type = 'peaking'; eqMid.frequency.value = 1500; eqMid.Q.value = 1; eqMid.gain.value = Number(opts.eqMid || 0);

    const eqHigh = offline.createBiquadFilter();
    eqHigh.type = 'highshelf'; eqHigh.frequency.value = 6500; eqHigh.gain.value = Number(opts.eqTreble || 0);

    const comp = offline.createDynamicsCompressor();
    comp.threshold.value = opts.compress ? -20 : 0;
    comp.ratio.value = opts.compress ? 4 : 1;

    src.connect(hp); hp.connect(lp); lp.connect(eqLow); eqLow.connect(eqMid);
    eqMid.connect(eqHigh); eqHigh.connect(comp); comp.connect(offline.destination);
    src.start(0);

    const rendered = await offline.startRendering();

    onStage('Additional Cleanup');
    if (opts.tool === 'Noise Reduction' || opts.qualityMode === 'Maximum Removal' || opts.noiseStrength > 0) {
      const threshDb = -52 + (Number(opts.noiseStrength || 35) * 0.25);
      applyNoiseGate(rendered, threshDb);
    }

    onStage('Verifying Output');
    applyFadesAndNormalize(rendered, Number(opts.fadeIn || 0), Number(opts.fadeOut || 0), Boolean(opts.normalize), Number(opts.gainDb || 0));

    return rendered;
  }

  function encodeWAV(buffer, sampleRateOverride, mono) {
    const numCh = mono ? 1 : buffer.numberOfChannels;
    const sr = Number(sampleRateOverride || buffer.sampleRate);
    const ratio = sr / buffer.sampleRate;
    const samples = Math.floor(buffer.length * ratio);
    const outBuf = new ArrayBuffer(44 + samples * numCh * 2);
    const view = new DataView(outBuf);

    const writeStr = (off, str) => { for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i)); };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + samples * numCh * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numCh, true);
    view.setUint32(24, sr, true);
    view.setUint32(28, sr * numCh * 2, true);
    view.setUint16(32, numCh * 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, samples * numCh * 2, true);

    let offset = 44;
    for (let i = 0; i < samples; i++) {
      const srcIdx = Math.min(buffer.length - 1, Math.floor(i / ratio));
      for (let c = 0; c < numCh; c++) {
        const s = Math.max(-1, Math.min(1, buffer.getChannelData(c)[srcIdx]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        offset += 2;
      }
    }
    return new Blob([outBuf], { type: 'audio/wav' });
  }

  function drawWaveform(canvas, buffer, color) {
    if (!canvas || !buffer) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width = canvas.clientWidth || 600;
    const h = canvas.height = canvas.clientHeight || 110;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = color || '#38bdf8';
    const d = buffer.getChannelData(0);
    const step = Math.ceil(d.length / w);
    const mid = h / 2;
    for (let x = 0; x < w; x++) {
      let min = 1, max = -1;
      for (let j = 0; j < step; j++) {
        const v = d[x * step + j] || 0;
        if (v < min) min = v;
        if (v > max) max = v;
      }
      ctx.fillRect(x, mid + min * mid, 1, Math.max(1, (max - min) * mid));
    }
  }

  return { decodeFile, process, encodeWAV, drawWaveform };
})();
