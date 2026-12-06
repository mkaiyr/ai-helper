"""Озвучка короткого набора (samples/tts/short/phrases.json) двумя выбранными голосами Piper.

Работает локально, ничего не отправляет в сеть. Существующие 288 примеров (samples/tts/piper-*/) не трогает.
Подготовка — как для tools/tts/piper_samples.py (piper-tts, lameenc, модель kk_KZ-issai-high).

Запуск:
    node tools/tts/build-short.mjs
    piper-venv/Scripts/python tools/tts/piper_short.py <папка с моделями>

Результат: samples/tts/short/<голос>/<id>.mp3
"""
import io
import json
import sys
import wave
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from piper_samples import PiperVoice, SynthesisConfig, to_mp3  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "samples" / "tts" / "short"


def main(models_dir: Path) -> None:
    data = json.loads((OUT / "phrases.json").read_text(encoding="utf-8"))
    loaded = {}
    for v in data["voices"]:
        if v["model"] not in loaded:
            loaded[v["model"]] = PiperVoice.load(str(models_dir / f"{v['model']}.onnx"))
        cfg = SynthesisConfig(speaker_id=v["speaker"], sentence_silence=0.25)
        (OUT / v["folder"]).mkdir(parents=True, exist_ok=True)
        total = 0.0
        for p in data["phrases"]:
            buf = io.BytesIO()
            with wave.open(buf, "wb") as wf:
                loaded[v["model"]].synthesize_wav(p["spoken"], wf, syn_config=cfg)
            mp3, duration = to_mp3(buf.getvalue())
            (OUT / v["folder"] / f"{p['id']}.mp3").write_bytes(mp3)
            total += duration
        print(f"{v['label']}: {len(data['phrases'])} фраз, {total:.0f} с звука")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(Path(sys.argv[1]))
