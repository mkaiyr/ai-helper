import json, sys
try:
    from piper_tts import PiperVoice
except ImportError:
    from piper import PiperVoice
d = sys.argv[1]
out = {}
for model in ["kk_KZ-issai-high", "kk_KZ-raya-x_low"]:
    v = PiperVoice.load(f"{d}/{model}.onnx")
    text = json.load(open(sys.argv[2], encoding="utf8"))
    t = [p for p in text["phrases"] if p["id"] == "kk23"][0]["text"]
    ids = []
    for sent in v.phonemize(t):
        ids += v.phonemes_to_ids(sent)
    out[model] = {"ids": ids, "inputs": [i.name for i in v.session.get_inputs()], "rate": v.config.sample_rate,
                  "scales": [v.config.noise_scale, v.config.length_scale, v.config.noise_w_scale]}
json.dump(out, open("ids.json", "w"))
print({k: (len(v["ids"]), v["inputs"]) for k, v in out.items()})
