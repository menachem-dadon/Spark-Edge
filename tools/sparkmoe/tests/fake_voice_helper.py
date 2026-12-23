# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""Stands in for spark-edge-voice in test_voice.py. It says what it got, and the first sample chooses a failure."""
import json
import os
import sys

arguments = dict(zip(sys.argv[1::2], sys.argv[2::2]))


def answer(value):
    sys.stdout.buffer.write((json.dumps(value, ensure_ascii=False) + "\n").encode("utf-8"))
    sys.stdout.buffer.flush()


if os.path.exists(os.path.join(arguments["--folder"], "broken")):
    answer({"error": "The speech model did not load."})
    sys.exit(1)
answer({"ready": True})
while line := sys.stdin.buffer.readline():
    request = json.loads(line)
    sound = sys.stdin.buffer.read(request["samples"] * 2)
    first = int.from_bytes(sound[:2], "little", signed=True)
    if first == 13:
        os._exit(3)
    if first == 14:
        answer({"id": request["id"], "error": "out of memory"})
        continue
    text = f"שמעתי {request['samples']} {arguments['--family']} {os.path.basename(arguments['--folder'])} {os.getpid()}"
    answer({"id": request["id"], "text": text, "language": request["language"] or "xx"})
