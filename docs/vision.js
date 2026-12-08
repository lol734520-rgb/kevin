const MODEL = "HuggingFaceTB/SmolVLM-256M-Instruct";
const REVISION = "d039ab0d4b9311b617e8ffec1d06c8464364aeb3";
const RUNTIME = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/";
const LIBRARY = new URL("./transformers-runtime.js", import.meta.url);
const TYPES = {embed_tokens: "q8", vision_encoder: "q4", decoder_model_merged: "q4"};

export function createVision({AutoProcessor, AutoModelForVision2Seq, RawImage}, device) {
  let pipeline;
  return async (input, onAnalyzing = () => {}) => {
    if (!pipeline) {
      pipeline = Promise.all([
        AutoProcessor.from_pretrained(MODEL, {revision: REVISION}),
        AutoModelForVision2Seq.from_pretrained(MODEL, {revision: REVISION, device, dtype: TYPES}),
      ]).catch((error) => { pipeline = null; throw error; });
    }
    const [processor, model] = await pipeline;
    onAnalyzing();
    let image = input instanceof Blob ? await RawImage.fromBlob(input)
      : new RawImage(new Uint8ClampedArray(input.pixels), input.width, input.height, 4);
    const longest = Math.max(image.width, image.height);
    if (longest > 768) {
      image = await image.resize(Math.max(1, Math.round(image.width * 768 / longest)),
                                 Math.max(1, Math.round(image.height * 768 / longest)));
    }
    const prompt = processor.apply_chat_template([{role: "user", content: [
      {type: "image"},
      {type: "text", text: "Describe this image in English. Mention the visible objects, colors and where they are. Do not invent details."},
    ]}], {add_generation_prompt: true});
    const inputs = await processor(prompt, [image], {do_image_splitting: false});
    const tokens = await model.generate({...inputs, max_new_tokens: 90, do_sample: false});
    const answer = processor.batch_decode(tokens.slice(null, [inputs.input_ids.dims[1], null]),
                                          {skip_special_tokens: true})[0]?.trim();
    if (!answer) throw new Error("empty image description");
    return answer;
  };
}

if (typeof self !== "undefined" && typeof document === "undefined") {
  let analyze;
  self.onmessage = async ({data}) => {
    let stage = "runtime";
    try {
      if (!analyze) {
        const lib = await import(LIBRARY);
        lib.env.allowLocalModels = false;
        lib.env.backends.onnx.wasm.numThreads = 1;
        lib.env.backends.onnx.wasm.proxy = false;
        lib.env.backends.onnx.wasm.wasmPaths = {
          mjs: RUNTIME + "ort-wasm-simd-threaded.jsep.mjs",
          wasm: RUNTIME + "ort-wasm-simd-threaded.jsep.wasm",
        };
        analyze = createVision(lib, "wasm");
      }
      stage = "models";
      const description = await analyze(data, () => {
        stage = "inference";
        self.postMessage({status: "analyzing"});
      });
      self.postMessage({status: "done", description});
    } catch (error) {
      self.postMessage({status: "error", stage, detail: String(error?.message || error).slice(0, 300)});
    }
  };
}
