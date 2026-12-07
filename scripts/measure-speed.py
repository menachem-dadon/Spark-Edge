#!/usr/bin/env python3
# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.
"""Measure the speed of a model through the running Spark Edge API (backlog P-01, basic).

Scenarios, each repeated (default 5 times) and reported as median and interquartile range:
  ppN    prompt processing of N new tokens; every run uses other words, so nothing comes from the cache
  tgN    generation of N tokens after a short prompt
  warm   the pp prompt again: what the prompt cache saves for a repeated prompt
  agent  an agent turn after a background request: a long prefix, a request with another prompt (like a
         title), then the prefix with a new message. The second turn should read the prefix from the cache.
Results go to a JSON file with provenance (Spark Edge version, engine commit, applied settings, computer),
so runs on two versions can be compared. Close other heavy programs, and keep the computer on power.
"""
import argparse
import ctypes
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import platform
import random
import statistics
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

SCHEMA = "spark-edge-speed/1"
WORDS = ("time year people way day man thing woman life child world school state family student group country "
         "problem hand part place case week company system program question work government number night point "
         "home water room mother area money story fact month lot right study book eye job word business issue "
         "side kind head house service friend father power hour game line end member law car city community name").split()


def call(base, method, route, body=None, timeout=3600):
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(base + route, data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.loads(response.read().decode() or "{}")
    except urllib.error.HTTPError as error:
        raise RuntimeError(f"{method} {route}: HTTP {error.code}: {error.read().decode(errors='replace')[:500]}") from None


def text(tokens, seed):
    """About one token per word. A new seed gives other words, so no 256-token chunk repeats between runs."""
    rng = random.Random(repr(seed))
    return " ".join(rng.choice(WORDS) for _ in range(tokens))


def complete(base, model, prompt, max_tokens):
    body = {"model": model, "prompt": prompt, "max_tokens": max_tokens, "temperature": 0, "ignore_eos": True, "cache_prompt": True}
    started = time.perf_counter()
    response = call(base, "POST", "/v1/completions", body)
    timings = response.get("timings") or {}
    return {
        "prompt_tokens": timings.get("prompt_n"),
        "cached_tokens": timings.get("cache_n"),
        "prompt_ms": timings.get("prompt_ms"),
        "generated_tokens": timings.get("predicted_n"),
        "generation_ms": timings.get("predicted_ms"),
        "wall_ms": round((time.perf_counter() - started) * 1000, 1),
        "text": response["choices"][0]["text"],
    }


def per_second(tokens, ms):
    return tokens * 1000.0 / ms if tokens and ms else None


def summary(values):
    values = [value for value in values if value is not None]
    if not values:
        return None
    quartiles = statistics.quantiles(values, n=4, method="inclusive") if len(values) > 1 else [values[0]] * 3
    return {"median": round(statistics.median(values), 2), "iqr": round(quartiles[2] - quartiles[0], 2),
            "values": [round(value, 2) for value in values]}


def scenario_pp(base, model, tokens, repeat, seed):
    runs = [complete(base, model, text(tokens, (seed, "pp", tokens, run)), 1) for run in range(repeat)]
    return runs, {"prompt_per_second": summary(per_second(run["prompt_tokens"], run["prompt_ms"]) for run in runs)}


def scenario_warm(base, model, tokens, repeat, seed):
    prompt = text(tokens, (seed, "warm", tokens))
    complete(base, model, prompt, 1)
    runs = [complete(base, model, prompt, 1) for _ in range(repeat)]
    return runs, {"time_to_first_token_ms": summary(run["wall_ms"] for run in runs),
                  "cached_ratio": summary(cached_ratio(run) for run in runs)}


def scenario_tg(base, model, tokens, repeat, seed):
    runs = [complete(base, model, text(16, (seed, "tg", run)), tokens) for run in range(repeat)]
    return runs, {"generation_per_second": summary(per_second(run["generated_tokens"], run["generation_ms"]) for run in runs)}


def cached_ratio(run):
    total = (run["cached_tokens"] or 0) + (run["prompt_tokens"] or 0)
    return (run["cached_tokens"] or 0) / total if total else None


def scenario_agent(base, model, tokens, repeat, seed):
    runs = []
    for run in range(repeat):
        prefix = "System: you are a coding agent.\n" + text(tokens, (seed, "agent", run)) + "\nUser: first task.\nAssistant:"
        first = complete(base, model, prefix, 16)
        complete(base, model, "Write a short title for this chat: " + text(min(32, tokens), (seed, "title", run)), 8)
        second = complete(base, model, prefix + first["text"] + "\nUser: second task.\nAssistant:", 16)
        runs.append({"first": first, "after_background": second})
    return runs, {"first_turn_ms": summary(run["first"]["wall_ms"] for run in runs),
                  "after_background_ms": summary(run["after_background"]["wall_ms"] for run in runs),
                  "after_background_cached_ratio": summary(cached_ratio(run["after_background"]) for run in runs)}


def total_ram_mib():
    if os.name == "nt":
        sizes = ("total", "available", "page_total", "page_available", "virtual_total", "virtual_available", "extended")

        class Status(ctypes.Structure):
            _fields_ = [("length", ctypes.c_ulong), ("load", ctypes.c_ulong)] + [(name, ctypes.c_ulonglong) for name in sizes]
        status = Status()
        status.length = ctypes.sizeof(status)
        return status.total // 2**20 if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)) else None
    try:
        return os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") // 2**20
    except (ValueError, OSError, AttributeError):
        return None


def provenance(base, model):
    query = "?" + urllib.parse.urlencode({"model": model})
    status = call(base, "GET", "/api/status", timeout=30)
    profile = call(base, "GET", "/api/model-profile" + query, timeout=30)
    return {
        "spark_edge_version": call(base, "GET", "/api/engines", timeout=30).get("application_version"),
        "engine": status.get("engine") or "bundled",
        "upstream_commit": status.get("upstream_commit"),
        "power": status.get("power"),
        "model": model,
        "engine_settings": call(base, "GET", "/sparkmoe/v1/config" + query, timeout=30),
        "applied_profile": profile.get("applied_profile"),
        "memory_plan": profile.get("recommendation"),
        "computer": {"platform": platform.platform(), "processor": platform.processor(), "cpu_count": os.cpu_count(),
                     "total_ram_mib": total_ram_mib()},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--base-url", default="http://127.0.0.1:18080", help="Spark Edge manager address")
    parser.add_argument("--model", required=True, help="model id as listed by GET /v1/models")
    parser.add_argument("--repeat", type=int, default=5)
    parser.add_argument("--pp", default="512,2048,8192", help="prompt sizes in tokens, comma separated")
    parser.add_argument("--tg", type=int, default=128, help="tokens to generate")
    parser.add_argument("--agent-prefix", type=int, default=20000, help="tokens in the agent prefix")
    parser.add_argument("--scenarios", default="pp,warm,tg,agent")
    parser.add_argument("--seed", type=int, default=int(time.time()))
    parser.add_argument("--output", type=Path, help="JSON file (default: speed-<model>-<time>.json)")
    args = parser.parse_args()
    if args.repeat < 1:
        parser.error("--repeat must be at least 1")
    base = args.base_url.rstrip("/")
    started = datetime.now(timezone.utc)
    print(f"loading {args.model} ...", file=sys.stderr)
    complete(base, args.model, "Hello", 1)
    info = provenance(base, args.model)
    context = info["engine_settings"].get("context_size_per_slot") or info["engine_settings"].get("context_size") or 0
    sizes = [int(size) for size in args.pp.split(",") if size.strip()]
    wanted = set(args.scenarios.split(","))
    plan = []
    if "pp" in wanted:
        plan += [(f"pp{size}", scenario_pp, size) for size in sizes]
    if "warm" in wanted and sizes:
        plan.append((f"warm{min(sizes)}", scenario_warm, min(sizes)))
    if "tg" in wanted:
        plan.append((f"tg{args.tg}", scenario_tg, args.tg))
    if "agent" in wanted:
        plan.append(("agent", scenario_agent, args.agent_prefix))
    results = {}
    for name, scenario, tokens in plan:
        # leave room for the template words and the generated tokens
        if tokens + 64 + (args.tg if scenario is scenario_tg else 32) > context:
            results[name] = {"skipped": f"needs more than the loaded context of {context} tokens"}
            print(f"{name}: skipped, context {context}", file=sys.stderr)
            continue
        print(f"{name} ...", file=sys.stderr)
        runs, metrics = scenario(base, args.model, tokens, args.repeat, args.seed)
        for run in runs:
            for turn in (run.values() if "first" in run else [run]):
                turn.pop("text", None)
        results[name] = {"tokens": tokens, **metrics, "runs": runs}
        print(f"{name}: " + ", ".join(f"{key} {value['median']}" for key, value in metrics.items() if value), file=sys.stderr)
    report = {"schema": SCHEMA, "started": started.isoformat(), "finished": datetime.now(timezone.utc).isoformat(),
              "settings": {"repeat": args.repeat, "seed": args.seed, "pp": sizes, "tg": args.tg, "agent_prefix": args.agent_prefix},
              "provenance": info, "results": results}
    output = args.output or Path(f"speed-{args.model}-{started.strftime('%Y%m%d-%H%M%S')}.json")
    output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"saved {output}", file=sys.stderr)


if __name__ == "__main__":
    main()
