"""One process per active voice engine, with an in-memory text/MP3 channel only."""
import asyncio
import base64
import contextlib
import json
import re
import sys
from pathlib import Path

engine, directory = sys.argv[1:3]
model = None


async def online(item):
    import edge_tts

    pitch = {"playful": "+5Hz", "bedtime": "-4Hz"}.get(item["style"], "+0Hz")
    rate = f"{round((item['speed'] - 1) * 100):+d}%"
    reader = edge_tts.Communicate(item["text"], item["voice"], rate=rate, pitch=pitch)
    output = bytearray()
    async for event in reader.stream():
        if event["type"] == "audio":
            output.extend(event["data"])
    return output


def offline(item):
    global model
    import lameenc
    import mlx.core as mx
    import numpy as np
    from mlx_audio.tts.utils import load_model

    if model is None:
        model = load_model(Path(directory))
    encoder = lameenc.Encoder()
    encoder.set_bit_rate(96)
    encoder.set_in_sample_rate(model.sample_rate)
    encoder.set_channels(1)
    encoder.set_quality(2)
    output = bytearray()
    zh = item["lang"].startswith("zh")
    style = item["style"]
    # Bound long manually edited passages, preserving punctuation and complete words.
    text = item["text"]
    length = 95 if zh else 260
    while text:
        end = len(text)
        if end > length:
            breaks = list(re.finditer(r"[。！？；，、\n]|[.?!,;]\s", text[:length]))
            end = breaks[-1].end() if breaks else text.rfind(" ", 0, length)
            if end < 1:
                end = length
        phrase, text = text[:end].strip(), text[end:].strip()
        if not phrase:
            continue
        # Short exclamations can loop on a vowel. Never cache a generation that
        # hit its token cap, and retry it with explicit language conditioning.
        words = len(re.findall(r"[a-zA-Z0-9]+(?:['’][a-zA-Z]+)*", phrase))
        han = len(re.findall(r"[\u3400-\u9fff]", phrase))
        limit = min(1152, max(35, round((1.8 + .78 * words + .47 * han) * 12.5)))
        duration_min = max(.22, .14 * words + .08 * han)
        spoken = phrase.replace("’", "'")
        if words == 1 and not han and spoken[-1].isalnum():
            spoken += "."
        temperature = {"playful": .94, "bedtime": .84, "repeat": .8}.get(style, .9)
        for attempt in range(3):
            lang = ("chinese" if zh else "english") if attempt == 1 else "auto"
            result = next(model.generate(
                text=spoken, voice=item["voice"], lang_code=lang, max_tokens=limit,
                temperature=temperature if not attempt else .9, top_k=50, top_p=1.,
                repetition_penalty=1.05, verbose=False))
            wave = np.asarray(result.audio).reshape(-1)
            if (result.token_count < limit and wave.size >= duration_min * model.sample_rate and
                    np.isfinite(wave).all() and np.max(np.abs(wave)) > .001):
                break
        else:
            raise ValueError("incomplete")
        output.extend(encoder.encode((np.clip(wave, -1, 1) * 32767).astype("<i2").tobytes()))
        if text:
            output.extend(encoder.encode(bytes(int(model.sample_rate * .36))))
    output.extend(encoder.flush())
    mx.clear_cache()
    return output


if __name__ == "__main__":
    if engine == "check":
        import edge_tts
    elif engine == "check-mlx":
        import lameenc
        from mlx_audio.tts.models.qwen3_tts import Model
    else:
        for line in sys.stdin.buffer:
            try:
                request = json.loads(line)
                with contextlib.redirect_stdout(sys.stderr):
                    audio = offline(request) if engine == "qwen" else asyncio.run(online(request))
                if len(audio) < 512:
                    raise ValueError("short")
                print(base64.b64encode(audio).decode("ascii"), flush=True)
            except Exception as error:
                # Never print request bodies, HTTP headers, text or signed media URLs.
                print("!" + type(error).__name__, flush=True)
