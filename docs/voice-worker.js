import {env} from "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/ort.wasm.min.mjs";
import {loadTextToSpeech, loadVoiceStyle} from "./voice-runtime.js";
import {speechPhrases} from "./voice-text.js";

const MODEL = "https://huggingface.co/Supertone/supertonic-3/resolve/3cadd1ee6394adea1bd021217a0e650ede09a323";
const DICTIONARY = "https://huggingface.co/ruaccent/accentuator/resolve/d7dee9e0261be2e2588830c8dd3810a9442db01c/dictionary";
env.wasm.numThreads = 1;
env.wasm.proxy = false;
env.wasm.wasmPaths = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/";

let engine;
let dictionary;

async function loadDictionary(name) {
  const response = await fetch(DICTIONARY + "/" + name + ".json.gz");
  if (!response.ok || !response.body) throw new Error("Словарь недоступен.");
  return new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).json();
}

function dictionaryForSpeech() {
  dictionary ??= Promise.all(["accents_nn", "yo_words", "omographs", "yo_homographs"].map(loadDictionary))
    .catch(() => []);
  return dictionary;
}

self.onmessage = async ({data}) => {
  try {
    if (!engine) self.postMessage({type: "status", text: "Загружаю нейроголос. Это происходит при первом использовании…"});
    engine ??= Promise.all([
      loadTextToSpeech(MODEL + "/onnx", {executionProviders: ["wasm"]}),
      loadVoiceStyle([MODEL + "/voice_styles/M1.json"]),
    ]);
    const [[{textToSpeech}, style], dictionaries] = await Promise.all([engine, dictionaryForSpeech()]);
    self.postMessage({type: "status", text: "Готовлю озвучку…"});
    for (const {text, pause} of speechPhrases(data.text, dictionaries)) {
      const {wav, duration} = await textToSpeech.call(text, "ru", style, 8, data.rate);
      const sampleRate = textToSpeech.sampleRate;
      const frames = Math.min(wav.length, Math.round(duration[0] * sampleRate));
      const samples = Float32Array.from(wav.slice(0, frames));
      if (samples.length) self.postMessage({type: "audio", samples, sampleRate, pause}, [samples.buffer]);
    }
    self.postMessage({type: "done"});
  } catch (error) {
    engine = null;
    console.warn("Kevin speech:", error);
    self.postMessage({type: "error"});
  }
};
