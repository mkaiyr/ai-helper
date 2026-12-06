"""Заранее записанные казахские фразы интерфейса (voices/clips.json) голосами Piper ISSAI high.

Локально, без сети. Запуск:
    node tools/tts/build-clips.mjs
    piper-venv/Scripts/python tools/tts/piper_clips.py <папка с моделями>
Результат: voices/<голос>/<id>.mp3 (лишние старые файлы удаляются).
"""
import io
import json
import sys
import wave
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from piper_samples import PiperVoice, SynthesisConfig, to_mp3  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "voices"


def main(models_dir: Path) -> None:
    data = json.loads((OUT / "clips.json").read_text(encoding="utf-8"))
    loaded = {}
    for v in data["voices"]:
        if v["model"] not in loaded:
            loaded[v["model"]] = PiperVoice.load(str(models_dir / f"{v['model']}.onnx"))
        cfg = SynthesisConfig(speaker_id=v["speaker"], sentence_silence=0.2)
        folder = OUT / v["folder"]
        folder.mkdir(parents=True, exist_ok=True)
        keep = set()
        for cid, c in data["clips"].items():
            target = folder / f"{cid}.mp3"
            keep.add(target.name)
            if target.exists():
                continue
            buf = io.BytesIO()
            with wave.open(buf, "wb") as wf:
                loaded[v["model"]].synthesize_wav(c["spoken"], wf, syn_config=cfg)
            mp3, _ = to_mp3(buf.getvalue())
            target.write_bytes(mp3)
        for old in folder.glob("*.mp3"):
            if old.name not in keep:
                old.unlink()
        print(v["label"], len(keep))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(Path(sys.argv[1]))
