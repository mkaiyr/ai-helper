"""Как Piper (через eSpeak NG) переводит казахский текст в звуки (МФА).
Объективная проверка без прослушивания: различаются ли ә/а, қ/к, ғ/г, ң/н, ө/о, ұ/у, ү/у, і/и,
и как читаются цифры и знаки (₸, %, °C, сокращения).

Запуск: piper-venv/Scripts/python tools/tts/piper_phonemes.py <папка с моделями>
"""
import json
import sys
from pathlib import Path

try:
    from piper_tts import PiperVoice
except ImportError:
    from piper import PiperVoice

ROOT = Path(__file__).resolve().parents[2]
CHECKS = [
    ("ә / а", "әке ана"), ("қ / к", "қала кеме"), ("ғ / г", "ғалым гүл"), ("ң / н", "таң тан"),
    ("ө / о", "өрік орын"), ("ұ / у", "ұл ул"), ("ү / у", "үй уақыт"), ("і / и", "інім игі"), ("һ", "қаһарман"),
    ("цифры", "5000"), ("сумма ₸", "12 500 ₸"), ("время", "14:05"), ("дата", "15.01.2027"),
    ("минус и градусы", "−12 °C"), ("проценты", "87%"), ("десятичная", "2,5"),
    ("сокращение т.б.", "нан, сүт, т.б."), ("сокращение км", "1,2 км"), ("латиница", "Wi-Fi SMS"),
]

voice = PiperVoice.load(str(Path(sys.argv[1]) / "kk_KZ-issai-high.onnx"))
rows = []
for label, text in CHECKS:
    ph = " | ".join("".join(s) for s in voice.phonemize(text))
    rows.append({"check": label, "text": text, "ipa": ph})
    print(f"{label:18} {text:16} → {ph}")
(ROOT / "samples" / "tts" / "piper-phonemes.json").write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf-8")
