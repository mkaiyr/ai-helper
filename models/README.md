# Казахские голоса Piper (x_low, 16 кГц)

| Файл | Голос | Источник |
|---|---|---|
| kk-raya.onnx / .json | Raya | rhasspy/piper-voices, kk/kk_KZ/raya/x_low |
| kk-iseke.onnx / .json | Iseke | rhasspy/piper-voices, kk/kk_KZ/iseke/x_low |

Модели обучены на корпусе ISSAI Kazakh TTS (https://github.com/IS2AI/Kazakh_TTS), лицензия
**CC BY 4.0** — при публикации приложения нужна ссылка на ISSAI (она есть в справке «О голосах» в docs и в README).

Модель скачивается приложением только по запросу пользователя (около 28 МБ + 15 МБ движка onnxruntime-web)
и хранится в кэше браузера `aliya-media`. Фонемы для модели строит свой модуль `lib/g2p-kk.mjs`
(без eSpeak NG, который распространяется под GPL).
