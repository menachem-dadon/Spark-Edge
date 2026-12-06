#!/usr/bin/env python3
# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.
"""Build a small test GGUF from a published GGUF without downloading it.

Reads the header of every shard with HTTP range requests, keeps the chosen
layers and the first N routed experts, and streams only those tensor bytes.
Optionally shrinks the qwen4exp n-gram (PLE) table to a few rows per head.

The result is a structurally valid model of the same architecture and
quantization. Its weights are a slice, so its text output is not meaningful.
Use it for load, paging, PLE, MTP and parity tests only.

Example:
    python scripts/slice-gguf-remote.py \\
        --src https://huggingface.co/ORG/REPO/resolve/main/model-00001-of-00002.gguf \\
        --src https://huggingface.co/ORG/REPO/resolve/main/model-00002-of-00002.gguf \\
        --layers 0-3 --experts 16 --out C:/models/tiny/model-slice.gguf
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import json
import os
import re
import struct
import sys
import time
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "gguf-py"))
from gguf.constants import GGML_QUANT_SIZES, GGMLQuantizationType  # noqa: E402

SCALAR = {0: "<B", 1: "<b", 2: "<H", 3: "<h", 4: "<I", 5: "<i", 6: "<f", 7: "<?", 10: "<Q", 11: "<q", 12: "<d"}
T_STR, T_ARR, T_U32, T_U64 = 8, 9, 4, 10
EXPERT_TENSOR = re.compile(r"(_exps\.|\.ffn_gate_inp\.(weight|bias)$|\.exp_probs_b(\.bias)?$)")
LAYER_TENSOR = re.compile(r"^blk\.(\d+)\.(.+)$")
CHUNK = 16 << 20


class Remote:
    def __init__(self, url: str):
        self.url, self.data, self.pos = url, b"", 0
        self.session = requests.Session()

    def get(self, start: int, length: int, strict: bool = True) -> bytes:
        for attempt in range(6):
            try:
                r = self.session.get(self.url, headers={"Range": f"bytes={start}-{start + length - 1}"}, timeout=180)
                r.raise_for_status()
                if len(r.content) != length and (strict or not r.content):
                    raise IOError(f"short read {len(r.content)} != {length}")
                return r.content
            except (requests.RequestException, IOError) as error:
                if attempt == 5:
                    raise
                print(f"  retry {attempt + 1}: {error}", flush=True)
                time.sleep(2 * (attempt + 1))
        raise AssertionError("unreachable")

    def read(self, n: int) -> bytes:
        while len(self.data) < self.pos + n:
            self.data += self.get(len(self.data), max(8 << 20, self.pos + n - len(self.data)), strict=False)
        b = self.data[self.pos:self.pos + n]
        self.pos += n
        return b

    def scalar(self, t: int):
        fmt = SCALAR[t]
        return struct.unpack(fmt, self.read(struct.calcsize(fmt)))[0]

    def string(self) -> str:
        return self.read(self.scalar(T_U64)).decode("utf-8")

    def value(self, t: int):
        if t == T_STR:
            return self.string()
        if t == T_ARR:
            et, n = self.scalar(T_U32), self.scalar(T_U64)
            return (et, [self.value(et) for _ in range(n)])
        return self.scalar(t)


def read_header(url: str) -> dict:
    r = Remote(url)
    if r.read(4) != b"GGUF":
        raise ValueError(f"{url}: not a GGUF file")
    version, n_tensors, n_kv = r.scalar(T_U32), r.scalar(T_U64), r.scalar(T_U64)
    if version != 3:
        raise ValueError(f"{url}: GGUF version {version} is not supported")
    kv = {}
    for _ in range(n_kv):
        key = r.string()
        t = r.scalar(T_U32)
        kv[key] = (t, r.value(t))
    tensors = []
    for _ in range(n_tensors):
        name = r.string()
        shape = [r.scalar(T_U64) for _ in range(r.scalar(T_U32))]
        tensors.append({"name": name, "shape": shape, "type": r.scalar(T_U32), "offset": r.scalar(T_U64)})
    align = kv.get("general.alignment", (T_U32, 32))[1]
    data_start = (r.pos + align - 1) // align * align
    for t in tensors:
        t["start"] = data_start + t["offset"]
        t["remote"] = r
    return {"kv": kv, "tensors": tensors}


def nbytes(ttype: int, shape: list[int]) -> int:
    block, size = GGML_QUANT_SIZES[GGMLQuantizationType(ttype)]
    if shape[0] % block:
        raise ValueError(f"row of {shape[0]} is not a multiple of block {block}")
    n = shape[0] // block * size
    for d in shape[1:]:
        n *= d
    return n


def parse_layers(spec: str) -> list[int]:
    out: list[int] = []
    for part in spec.split(","):
        a, _, b = part.partition("-")
        out.extend(range(int(a), int(b or a) + 1))
    return sorted(set(out))


def is_prime(n: int) -> bool:
    if n < 2:
        return False
    i = 2
    while i * i <= n:
        if n % i == 0:
            return False
        i += 1
    return True


def encode_value(t: int, v) -> bytes:
    if t == T_STR:
        b = v.encode("utf-8")
        return struct.pack("<Q", len(b)) + b
    if t == T_ARR:
        et, items = v
        return struct.pack("<IQ", et, len(items)) + b"".join(encode_value(et, x) for x in items)
    return struct.pack(SCALAR[t], v)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--src", action="append", required=True, help="URL of a GGUF file or shard, in shard order")
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--layers", required=True, help="layers to keep, e.g. 0-3 or 0-3,40; renumbered from 0")
    ap.add_argument("--experts", type=int, default=0, help="keep the first N routed experts (0 = all)")
    ap.add_argument("--ple-rows", type=int, default=0, help="qwen4exp: keep about N rows per n-gram head")
    ap.add_argument("--workers", type=int, default=6)
    args = ap.parse_args()

    headers = [read_header(u) for u in args.src]
    kv = {k: v for k, v in headers[0]["kv"].items() if not k.startswith("split.")}
    tensors = [t for h in headers for t in h["tensors"]]
    arch = kv["general.architecture"][1]
    p = arch + "."
    n_layer = kv[p + "block_count"][1]
    keep = parse_layers(args.layers)
    if any(i >= n_layer for i in keep):
        raise SystemExit(f"layer outside 0..{n_layer - 1}")
    remap = {old: new for new, old in enumerate(keep)}
    n_expert = kv.get(p + "expert_count", (T_U32, 0))[1]
    n_keep_expert = args.experts or n_expert
    if n_keep_expert > n_expert:
        raise SystemExit("--experts is larger than the model expert count")

    if keep != list(range(n_layer)):
        for key in (p + "loop.start", p + "loop.end"):
            if key in kv:
                raise SystemExit(f"{key} is present: keep every layer of a looped model")
    kv[p + "block_count"] = (kv[p + "block_count"][0], len(keep))
    if n_expert:
        kv[p + "expert_count"] = (kv[p + "expert_count"][0], n_keep_expert)
        used = kv[p + "expert_used_count"]
        kv[p + "expert_used_count"] = (used[0], min(used[1], n_keep_expert))
    if p + "leading_dense_block_count" in kv:
        t, v = kv[p + "leading_dense_block_count"]
        if keep[:min(v, len(keep))] != list(range(min(v, len(keep)))):
            raise SystemExit("keep the leading dense layers as a prefix")
        kv[p + "leading_dense_block_count"] = (t, sum(1 for i in keep if i < v))
    for key, (t, v) in list(kv.items()):
        if t == T_ARR and key.startswith(p) and len(v[1]) == n_layer:
            kv[key] = (t, (v[0], [v[1][i] for i in keep]))
    if p + "ple.layers" in kv:
        t, (et, ids) = kv[p + "ple.layers"]
        kv[p + "ple.layers"] = (t, (et, [remap[i] for i in ids if i in remap]))

    ple_ranges = None
    if args.ple_rows and p + "ple.head_vocab_sizes" in kv:
        t_sizes, (et_s, sizes) = kv[p + "ple.head_vocab_sizes"]
        t_offs, (et_o, offsets) = kv[p + "ple.head_offsets"]
        new_sizes, n = [], args.ple_rows
        for _ in sizes:
            while not is_prime(n) or n in new_sizes:
                n += 1
            new_sizes.append(n)
            n += 1
        new_offsets = [sum(new_sizes[:i]) for i in range(len(new_sizes))]
        kv[p + "ple.head_vocab_sizes"] = (t_sizes, (et_s, new_sizes))
        kv[p + "ple.head_offsets"] = (t_offs, (et_o, new_offsets))
        ple_ranges = list(zip(offsets, new_sizes))
    kv["general.name"] = (T_STR, kv.get("general.name", (T_STR, arch))[1] + " (Spark Edge test slice)")

    plan = []  # (name, type, shape, [(remote, start, length)])
    for t in tensors:
        name, shape = t["name"], list(t["shape"])
        full = nbytes(t["type"], shape)
        m = LAYER_TENSOR.match(name)
        if m:
            layer = int(m.group(1))
            if layer not in remap:
                continue
            name = f"blk.{remap[layer]}.{m.group(2)}"
        if n_expert and EXPERT_TENSOR.search(name) and shape[-1] == n_expert:
            shape[-1] = n_keep_expert
            plan.append((name, t["type"], shape, [(t["remote"], t["start"], nbytes(t["type"], shape))]))
            continue
        if name == "per_layer_token_embd.weight" and ple_ranges:
            row = nbytes(t["type"], shape[:1])
            shape[1] = sum(size for _, size in ple_ranges)
            plan.append((name, t["type"], shape, [(t["remote"], t["start"] + off * row, size * row) for off, size in ple_ranges]))
            continue
        plan.append((name, t["type"], shape, [(t["remote"], t["start"], full)]))

    align = kv.get("general.alignment", (T_U32, 32))[1]
    head = bytearray(b"GGUF" + struct.pack("<IQQ", 3, len(plan), len(kv)))
    for key, (t, v) in kv.items():
        head += encode_value(T_STR, key) + struct.pack("<I", t) + encode_value(t, v)
    offset, layout = 0, []
    for name, ttype, shape, ranges in plan:
        size = sum(length for _, _, length in ranges)
        if size != nbytes(ttype, shape):
            raise AssertionError(f"{name}: planned {size} bytes, shape needs {nbytes(ttype, shape)}")
        head += encode_value(T_STR, name) + struct.pack("<I", len(shape)) + b"".join(struct.pack("<Q", d) for d in shape)
        head += struct.pack("<IQ", ttype, offset)
        layout.append((offset, ranges))
        offset = (offset + size + align - 1) // align * align
    data_start = (len(head) + align - 1) // align * align
    total = data_start + offset
    print(f"{arch}: {len(plan)} tensors, {len(keep)} layers, {n_keep_expert} experts, {total / 1e9:.2f} GB", flush=True)

    args.out.parent.mkdir(parents=True, exist_ok=True)
    tmp = args.out.with_suffix(args.out.suffix + ".part")
    with open(tmp, "wb") as f:
        f.write(head)
        f.truncate(total)

    jobs = []
    for base, ranges in layout:
        pos = data_start + base
        for remote, start, length in ranges:
            for i in range(0, length, CHUNK):
                n = min(CHUNK, length - i)
                jobs.append((remote.url, start + i, n, pos + i))
            pos += length

    def fetch(job):
        url, start, n, dst = job
        data = Remote(url).get(start, n)
        with open(tmp, "r+b") as f:
            f.seek(dst)
            f.write(data)
        return n

    done = 0
    with cf.ThreadPoolExecutor(args.workers) as pool:
        for n in pool.map(fetch, jobs):
            done += n
            print(f"\r  {done / 1e6:.0f} / {offset / 1e6:.0f} MB", end="", flush=True)
    print()
    os.replace(tmp, args.out)
    meta = {"sources": args.src, "layers": keep, "experts": n_keep_expert, "ple_rows": args.ple_rows, "bytes": total}
    args.out.with_suffix(".slice.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
