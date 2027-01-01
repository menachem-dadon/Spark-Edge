#!/usr/bin/env python3
# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.
"""Compare speech models on the same recordings: wrong words, wrong letters, speed and memory.

Every model runs in the voice helper of Spark Edge (spark-edge-voice), so the numbers are those of the program itself. Nothing is
downloaded and nothing leaves this computer.

  python scripts/compare-speech-models.py --helper build/bin/spark-edge-voice.exe --language he --recordings list.tsv
      --model "ivrit=zipformer:C:/models/ivrit-zipformer" --model "TinyASR=transducer:C:/models/tinyasr-he" [--details out.tsv]

list.tsv has one recording in a line: the path of a WAV file (beside the list, or a full path), a tab, and what is said in it.
"""
import argparse
import csv
import json
from pathlib import Path
import subprocess
import sys
import threading
import time
import unicodedata
import wave

RATE = 16000


def words(text):
    """The words as they are compared: no marks, no points of Hebrew, no case. Both models get the same treatment."""
    text = unicodedata.normalize("NFKD", text)
    text = "".join(c for c in text if not unicodedata.combining(c))
    # A hyphen parts two words. An apostrophe or a quotation mark inside a word is part of it, in any form, and does not count.
    text = "".join(" " if unicodedata.category(c) == "Pd" else c for c in text)
    return "".join(c for c in text.casefold() if c.isalnum() or c.isspace()).split()


def distance(right, heard):
    """The fewest words (or letters) to change, add or remove."""
    row = list(range(len(heard) + 1))
    for i, one in enumerate(right, 1):
        last, row[0] = row[0], i
        for j, other in enumerate(heard, 1):
            last, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, last + (one != other))
    return row[-1]


def read_wav(path):
    with wave.open(str(path), "rb") as file:
        if (file.getnchannels(), file.getsampwidth(), file.getframerate()) != (1, 2, RATE):
            raise SystemExit(f"{path}: needs one channel of 16 bits at {RATE} Hz")
        return file.readframes(file.getnframes())


class Memory(threading.Thread):
    """The most memory that the helper used."""

    def __init__(self, pid):
        super().__init__(daemon=True)
        self.most = None
        try:
            import psutil
            self.process = psutil.Process(pid)
        except ImportError:
            self.process = None

    def run(self):
        import psutil
        try:
            while True:
                used = self.process.memory_info()
                self.most = max(self.most or 0, getattr(used, "peak_wset", used.rss))
                time.sleep(0.05)
        except psutil.Error:
            pass


def listen(helper, family, folder, threads, language, recordings):
    """The text of every recording, the seconds of the load, the seconds of the work and the most memory."""
    began = time.perf_counter()
    process = subprocess.Popen([str(helper), "--family", family, "--folder", str(folder), "--threads", str(threads)],
                               stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    try:
        ready = json.loads(process.stdout.readline() or "{}")
        if not ready.get("ready"):
            raise SystemExit(f"{folder}: {ready.get('error', 'the helper ended')}")
        load = time.perf_counter() - began
        memory = Memory(process.pid)
        if memory.process:
            memory.start()
        texts, work = [], 0.0
        for number, (_, sound, _) in enumerate(recordings, 1):
            start = time.perf_counter()
            process.stdin.write(json.dumps({"id": number, "samples": len(sound) // 2, "language": language}).encode() + b"\n" + sound)
            process.stdin.flush()
            answer = json.loads(process.stdout.readline() or '{"error": "the helper ended"}')
            work += time.perf_counter() - start
            if "error" in answer:
                raise SystemExit(f"{folder}: {answer['error']}")
            texts.append(answer["text"])
        return texts, load, work, memory.most
    finally:
        process.stdin.close()
        process.wait(timeout=30)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--helper", type=Path, required=True)
    parser.add_argument("--recordings", type=Path, required=True)
    parser.add_argument("--language", default="he")
    parser.add_argument("--threads", type=int, default=2)
    parser.add_argument("--model", action="append", required=True, help="name=family:folder")
    parser.add_argument("--details", type=Path, help="a table with the words of every model")
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")

    recordings = []
    with args.recordings.open(encoding="utf-8-sig", newline="") as file:
        for path, text in csv.reader(file, delimiter="\t", quoting=csv.QUOTE_NONE):
            recordings.append((path, read_wav(args.recordings.parent / path), text))
    if not recordings:
        raise SystemExit("The list has no recordings.")
    length = sum(len(sound) / 2 / RATE for _, sound, _ in recordings)
    right = [words(text) for _, _, text in recordings]
    print(f"{len(recordings)} recordings, {length / 60:.1f} minutes, {sum(map(len, right))} words")

    heard = {}
    for model in args.model:
        name, place = model.split("=", 1)
        family, folder = place.split(":", 1)
        texts, load, work, memory = listen(args.helper, family, folder, args.threads, args.language, recordings)
        heard[name] = texts
        said = [words(text) for text in texts]
        wrong = sum(map(distance, right, said)) / max(1, sum(map(len, right)))
        letters = sum(distance("".join(a), "".join(b)) for a, b in zip(right, said)) / max(1, sum(len("".join(a)) for a in right))
        print(f"{name}: {wrong:.1%} wrong words, {letters:.1%} wrong letters, {length / work:.1f} times faster than speech, "
              f"loads in {load:.1f} s, " + (f"{memory / 2**20:.0f} MiB" if memory else "memory not measured (needs psutil)"))

    if args.details:
        with args.details.open("w", encoding="utf-8-sig", newline="") as file:
            table = csv.writer(file, delimiter="\t")
            table.writerow(["recording", "said", *heard])
            table.writerows([path, text, *(texts[i] for texts in heard.values())] for i, (path, _, text) in enumerate(recordings))


if __name__ == "__main__":
    main()
