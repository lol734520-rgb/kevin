"use strict";

window.createKevinVoice = function createKevinVoice(onState) {
  const AudioEngine = window.AudioContext || window.webkitAudioContext;
  const sources = new Set();
  let audio;
  let worker;
  let generating = false;
  let nextStart = 0;
  let generation = 0;

  function stop() {
    generation += 1;
    if (generating) {
      worker?.terminate();
      worker = undefined;
      generating = false;
    }
    for (const source of sources) {
      source.onended = null;
      source.stop();
    }
    sources.clear();
    nextStart = 0;
    onState("", false);
  }

  function unlock() {
    if (!AudioEngine) return;
    audio ??= new AudioEngine();
    if (audio.state === "suspended") audio.resume().catch(() => {});
  }

  function release() {
    stop();
    worker?.terminate();
    worker = undefined;
  }

  function play(text, rate, volume) {
    stop();
    const request = generation;
    const fail = () => {
      stop();
      onState("Не удалось запустить нейроголос. Попробуй снова или выбери системный голос.", false);
    };
    try {
      unlock();
      if (!audio) return fail();
      worker ??= new Worker("voice-worker.js", {type: "module"});
      generating = true;
      onState("Готовлю озвучку…", true);
      worker.onerror = fail;
      worker.onmessage = ({data}) => {
        if (request !== generation) return;
        if (data.type === "error") return fail();
        if (data.type === "status") return onState(data.text, true);
        if (data.type === "done") {
          generating = false;
          if (!sources.size) onState("", false);
          return;
        }
        try {
          const buffer = audio.createBuffer(1, data.samples.length, data.sampleRate);
          buffer.copyToChannel(data.samples, 0);
          const source = audio.createBufferSource();
          const gain = audio.createGain();
          gain.gain.value = volume;
          source.buffer = buffer;
          source.connect(gain).connect(audio.destination);
          source.onended = () => {
            sources.delete(source);
            source.disconnect();
            gain.disconnect();
            if (!sources.size && !generating) onState("", false);
          };
          const start = Math.max(audio.currentTime + 0.025, nextStart);
          source.start(start);
          sources.add(source);
          nextStart = start + buffer.duration + data.pause / 1000;
          onState("", true);
        } catch {
          fail();
        }
      };
      worker.postMessage({text, rate});
    } catch {
      fail();
    }
  }

  return {available: Boolean(AudioEngine && window.Worker), play, stop, unlock, release};
};
