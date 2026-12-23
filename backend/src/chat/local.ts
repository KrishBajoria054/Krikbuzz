import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Tokenizer } from "@huggingface/tokenizers";
import { InferenceSession, Tensor } from "onnxruntime-node";

const directory = new URL("../../.models/toxic-bert/", import.meta.url);

async function load() {
  const json = async (name: string) => JSON.parse(await readFile(new URL(name, directory), "utf8"));
  const tokenizer = new Tokenizer(await json("tokenizer.json"), await json("tokenizer_config.json"));
  const session = await InferenceSession.create(
    fileURLToPath(new URL("onnx/model_quantized.onnx", directory)),
    { intraOpNumThreads: 1, interOpNumThreads: 1 },
  );
  return { tokenizer, session };
}

let ready: ReturnType<typeof load> | undefined;

function tensor(values: number[]) {
  return new Tensor("int64", BigInt64Array.from(values, BigInt), [1, values.length]);
}

export async function classify(text: string) {
  ready ??= load().catch(error => {
    ready = undefined; // Allow recovery after setup without restarting the API.
    throw error;
  });
  const { tokenizer, session } = await ready;
  const { ids } = tokenizer.encode(text);
  if (ids.length > 512) return false;
  const { logits } = await session.run({
    input_ids: tensor(ids),
    attention_mask: tensor(ids.map(() => 1)),
    token_type_ids: tensor(ids.map(() => 0)),
  });
  // These are six independent labels. A logit of zero means probability 0.5.
  const scores = logits.data;
  if (!(scores instanceof Float32Array) || scores.length !== 6 || !scores.every(Number.isFinite)) {
    throw new Error("Unexpected classifier response");
  }
  return scores.every(score => score < 0);
}
