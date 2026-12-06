"""Аудиопримеры казахских голосов Piper (этап H1). Работает локально, ничего не отправляет в сеть.

Подготовка (вне проекта, в отдельной папке):
    python -m venv piper-venv
    piper-venv/Scripts/python -m pip install piper-tts lameenc
    скачать модели kk_KZ (*.onnx и *.onnx.json) с https://huggingface.co/rhasspy/piper-voices/tree/main/kk/kk_KZ

Запуск:
    piper-venv/Scripts/python tools/tts/piper_samples.py <папка с моделями>

Результат: samples/tts/piper-*/<id>.mp3 и samples/tts/piper-metrics.json (скорость синтеза).
"""
import json
import sys
import time
import wave
import io
from pathlib import Path

import lameenc
try:
    from piper_tts import PiperVoice, SynthesisConfig  # piper-tts >= 1.9
except ImportError:
    from piper import PiperVoice, SynthesisConfig

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "samples" / "tts"
PHRASES = json.loads((OUT / "phrases.json").read_text(encoding="utf-8"))["phrases"]

# (папка результата, файл модели, id диктора или None, подпись)
VOICES = [
    ("piper-issai-m2", "kk_KZ-issai-high", 0, "Piper ISSAI high — муж. M2"),
    ("piper-issai-iseke", "kk_KZ-issai-high", 1, "Piper ISSAI high — муж. Iseke"),
    ("piper-issai-f3", "kk_KZ-issai-high", 2, "Piper ISSAI high — жен. F3"),
    ("piper-issai-raya", "kk_KZ-issai-high", 3, "Piper ISSAI high — жен. Raya"),
    ("piper-issai-f1", "kk_KZ-issai-high", 4, "Piper ISSAI high — жен. F1"),
    ("piper-issai-f2", "kk_KZ-issai-high", 5, "Piper ISSAI high — жен. F2"),
    ("piper-xlow-raya", "kk_KZ-raya-x_low", None, "Piper raya x_low (лёгкая модель) — жен."),
    ("piper-xlow-iseke", "kk_KZ-iseke-x_low", None, "Piper iseke x_low (лёгкая модель) — муж."),
]


def to_mp3(wav_bytes: bytes) -> tuple[bytes, float]:
    with wave.open(io.BytesIO(wav_bytes)) as w:
        rate, frames = w.getframerate(), w.readframes(w.getnframes())
        duration = w.getnframes() / rate
    enc = lameenc.Encoder()
    enc.set_bit_rate(64)
    enc.set_in_sample_rate(rate)
    enc.set_channels(1)
    enc.set_quality(2)
    return enc.encode(frames) + enc.flush(), duration


def main(models_dir: Path) -> None:
    metrics = {"engine": "piper-tts (Python, CPU, onnxruntime)", "voices": []}
    loaded = {}
    for folder, model, speaker, label in VOICES:
        if model not in loaded:
            t0 = time.perf_counter()
            loaded[model] = PiperVoice.load(str(models_dir / f"{model}.onnx"))
            load_s = time.perf_counter() - t0
            print(f"Загружена {model} за {load_s:.1f} с")
        voice = loaded[model]
        cfg = SynthesisConfig(speaker_id=speaker, sentence_silence=0.25)
        (OUT / folder).mkdir(parents=True, exist_ok=True)
        synth_total = audio_total = 0.0
        for p in PHRASES:
            buf = io.BytesIO()
            t0 = time.perf_counter()
            with wave.open(buf, "wb") as wf:
                voice.synthesize_wav(p["text"], wf, syn_config=cfg)
            synth = time.perf_counter() - t0
            mp3, duration = to_mp3(buf.getvalue())
            (OUT / folder / f"{p['id']}.mp3").write_bytes(mp3)
            synth_total += synth
            audio_total += duration
        rtf = synth_total / audio_total
        metrics["voices"].append({
            "folder": folder, "label": label, "model": model, "speaker": speaker,
            "model_mb": round((models_dir / f"{model}.onnx").stat().st_size / 1e6, 1),
            "synth_seconds": round(synth_total, 2), "audio_seconds": round(audio_total, 2),
            "real_time_factor": round(rtf, 3)
        })
        print(f"{label}: {len(PHRASES)} фраз, звук {audio_total:.0f} с, синтез {synth_total:.1f} с, RTF {rtf:.3f}")
    (OUT / "piper-metrics.json").write_text(json.dumps(metrics, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(Path(sys.argv[1]))
