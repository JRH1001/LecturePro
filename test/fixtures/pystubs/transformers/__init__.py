"""Test stub for transformers: echoes the input and encodes the generation parameters in the output."""
import os
import time


class _Tensor(list):
    def to(self, device):
        return self


class AutoTokenizer:
    @classmethod
    def from_pretrained(cls, name):
        if os.environ.get("STUB_FAIL_LOAD"):
            raise OSError(f"{name} is not a local folder and is not a valid model identifier")
        time.sleep(float(os.environ.get("STUB_LOAD_DELAY", "0")))
        return cls()

    def __call__(self, texts, return_tensors, padding, truncation, max_length):
        return {"input_ids": _Tensor(texts)}

    def batch_decode(self, out, skip_special_tokens):
        return list(out)


class AutoModelForSeq2SeqLM:
    @classmethod
    def from_pretrained(cls, name):
        return cls()

    def to(self, device):
        return self

    def eval(self):
        return self

    def generate(self, input_ids, max_new_tokens, num_beams, do_sample, early_stopping=False, temperature=None, top_p=None):
        assert early_stopping == (num_beams > 1 and not do_sample)  # early stopping only makes sense with beam search
        mode = f"s{temperature}" if do_sample else ""
        return [f"[{max_new_tokens}/{num_beams}{mode}] {t}" for t in input_ids]
