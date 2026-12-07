# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""Agent readiness checks for one model (backlog Q-03, plan section 9.9).

Runs tool calling, multi-turn tool history and prompt cache checks through the OpenAI and
Anthropic endpoints of a running Spark Edge, or of an isolated manager started with --spawn.
It needs a real model: the tiny test fixtures cannot call tools.

  python tools/sparkmoe/tests/agent_suite.py --base-url http://127.0.0.1:18080 --model <id>
  python tools/sparkmoe/tests/agent_suite.py --spawn C:/models/x/model.gguf --bin-dir <build>/bin
"""
import argparse
import json
from pathlib import Path
import sys
import tempfile
import time

import requests

sys.path.insert(0, str(Path(__file__).parent))
from harness import Manager  # noqa: E402

RULES = "\n".join(f"Rule {n}: keep answers short, cite tool results exactly, and never invent data for case {n}." for n in range(1, 41))
SYSTEM = "You are a coding agent that answers with tools. Call get_weather once for every city the user names.\n" + RULES
OTHER_SYSTEM = "Write a title of at most five words for the conversation."
WEATHER = {"name": "get_weather", "description": "Current weather for one city.",
           "schema": {"type": "object", "properties": {"city": {"type": "string"}}, "required": ["city"]}}
FORECASTS = {"paris": "Paris: 18 C, cloudy", "tokyo": "Tokyo: 11 C, rain", "rome": "Rome: 24 C, sunny"}


def city_key(arguments):
    city = str(arguments.get("city", "")).strip().lower()
    return next((key for key in FORECASTS if key in city), city)


class Turn:
    def __init__(self, calls, text, prompt_tokens, cached_tokens, seconds, raw):
        self.calls, self.text, self.raw = calls, text, raw
        self.prompt_tokens, self.cached_tokens, self.seconds = prompt_tokens, cached_tokens, seconds

    def cities(self):
        return sorted(city_key(arguments) for _, name, arguments in self.calls if name == WEATHER["name"])


class OpenAIProtocol:
    name = "openai"

    def __init__(self, base, model, extra, timeout):
        self.base, self.model, self.extra, self.timeout = base, model, extra, timeout

    def send(self, history, system=SYSTEM, tools=True):
        body = {"model": self.model, "messages": [{"role": "system", "content": system}] + history,
                "temperature": 0, "max_tokens": 1024, **self.extra}
        if tools:
            function = {"name": WEATHER["name"], "description": WEATHER["description"], "parameters": WEATHER["schema"]}
            body["tools"] = [{"type": "function", "function": function}]
            body["parallel_tool_calls"] = True
        started = time.monotonic()
        response = requests.post(self.base + "/v1/chat/completions", json=body, timeout=self.timeout)
        response.raise_for_status()
        result = response.json()
        message = result["choices"][0]["message"]
        calls = []
        for call in message.get("tool_calls") or []:
            try:
                arguments = json.loads(call["function"]["arguments"] or "{}")
            except ValueError:
                arguments = {"unparsed": call["function"]["arguments"]}
            calls.append((call["id"], call["function"]["name"], arguments))
        usage = result["usage"]
        cached = usage.get("prompt_tokens_details", {}).get("cached_tokens", 0)
        return Turn(calls, message.get("content") or "", usage["prompt_tokens"], cached, time.monotonic() - started, message)

    def user(self, text):
        return [{"role": "user", "content": text}]

    def answer(self, turn, results):
        message = {key: turn.raw[key] for key in ("role", "content", "tool_calls") if key in turn.raw}
        return [message] + [{"role": "tool", "tool_call_id": call_id, "content": results[call_id]} for call_id, _, _ in turn.calls]

    def assistant_text(self, turn):
        return [{"role": "assistant", "content": turn.text}]


class AnthropicProtocol:
    name = "anthropic"

    def __init__(self, base, model, extra, timeout):
        self.base, self.model, self.extra, self.timeout = base, model, extra, timeout

    def send(self, history, system=SYSTEM, tools=True):
        body = {"model": self.model, "system": system, "messages": history, "temperature": 0, "max_tokens": 1024, **self.extra}
        if tools:
            body["tools"] = [{"name": WEATHER["name"], "description": WEATHER["description"], "input_schema": WEATHER["schema"]}]
        headers = {"x-api-key": "sparkmoe-local", "anthropic-version": "2023-06-01"}
        started = time.monotonic()
        response = requests.post(self.base + "/v1/messages", json=body, headers=headers, timeout=self.timeout)
        response.raise_for_status()
        result = response.json()
        calls = [(block["id"], block["name"], block.get("input") or {}) for block in result["content"] if block["type"] == "tool_use"]
        text = "".join(block["text"] for block in result["content"] if block["type"] == "text")
        usage = result["usage"]
        cached = usage.get("cache_read_input_tokens", 0)
        return Turn(calls, text, usage["input_tokens"] + cached, cached, time.monotonic() - started, result["content"])

    def user(self, text):
        return [{"role": "user", "content": text}]

    def answer(self, turn, results):
        blocks = [{"type": "tool_result", "tool_use_id": call_id, "content": results[call_id]} for call_id, _, _ in turn.calls]
        return [{"role": "assistant", "content": turn.raw}, {"role": "user", "content": blocks}]

    def assistant_text(self, turn):
        return [{"role": "assistant", "content": turn.text}]


def tool_results(turn):
    return {call_id: FORECASTS.get(city_key(arguments), "unknown city") for call_id, _, arguments in turn.calls}


def check_single_call(protocol):
    turn = protocol.send(protocol.user("What is the weather in Paris right now?"))
    return turn.cities() == ["paris"], f"cities={turn.cities()} text={turn.text[:80]!r}", turn.seconds


def check_parallel_calls(protocol):
    turn = protocol.send(protocol.user("Compare the weather in Paris and Tokyo right now."))
    return turn.cities() == ["paris", "tokyo"], f"cities={turn.cities()}", turn.seconds


def check_multi_turn(protocol):
    seconds = 0.0
    history = protocol.user("What is the weather in Paris right now?")
    first = protocol.send(history)
    seconds += first.seconds
    if first.cities() != ["paris"]:
        return False, f"round 1: cities={first.cities()}", seconds
    history += protocol.answer(first, tool_results(first))
    second = protocol.send(history)
    seconds += second.seconds
    if second.calls or "18" not in second.text:
        return False, f"round 2: expected an answer with 18 C, got calls={second.cities()} text={second.text[:80]!r}", seconds
    history += protocol.assistant_text(second) + protocol.user("And in Rome?")
    third = protocol.send(history)
    seconds += third.seconds
    if third.cities() != ["rome"]:
        return False, f"round 3: cities={third.cities()}", seconds
    history += protocol.answer(third, tool_results(third))
    fourth = protocol.send(history)
    seconds += fourth.seconds
    return not fourth.calls and "24" in fourth.text, f"round 4: text={fourth.text[:80]!r}", seconds


def check_cache_repeat(protocol):
    history = protocol.user("What is the weather in Paris right now?")
    protocol.send(history)
    turn = protocol.send(history)
    ratio = turn.cached_tokens / turn.prompt_tokens
    return ratio >= 0.9, f"cached {turn.cached_tokens}/{turn.prompt_tokens} prompt tokens", turn.seconds


def check_cache_after_background(protocol):
    history = protocol.user("What is the weather in Paris right now?")
    protocol.send(history)
    protocol.send(protocol.user("Summarize: the user asked about the weather."), system=OTHER_SYSTEM, tools=False)
    turn = protocol.send(history)
    ratio = turn.cached_tokens / turn.prompt_tokens
    return ratio >= 0.9, f"cached {turn.cached_tokens}/{turn.prompt_tokens} prompt tokens after a background request", turn.seconds


CHECKS = [check_single_call, check_parallel_calls, check_multi_turn, check_cache_repeat, check_cache_after_background]


def run(base, model, protocols, thinking, timeout):
    extra = {} if thinking else {"chat_template_kwargs": {"enable_thinking": False}}
    report = {"base_url": base, "model": model, "results": []}
    for protocol_class in (OpenAIProtocol, AnthropicProtocol):
        if protocol_class.name not in protocols:
            continue
        protocol = protocol_class(base, model, extra, timeout)
        for check in CHECKS:
            name = check.__name__.removeprefix("check_")
            try:
                passed, detail, seconds = check(protocol)
            except (requests.RequestException, KeyError, ValueError) as error:
                passed, detail, seconds = False, f"request failed: {error!r}", 0.0
            report["results"].append({"protocol": protocol.name, "check": name, "passed": passed,
                                      "seconds": round(seconds, 2), "detail": detail})
            print(f"{'PASS' if passed else 'FAIL'} {protocol.name:9} {name:26} {seconds:7.1f} s  {detail}", flush=True)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--base-url", default="http://127.0.0.1:18080")
    parser.add_argument("--model", help="model ID; required without --spawn")
    parser.add_argument("--spawn", type=Path, help="GGUF file: start an isolated manager with this model")
    parser.add_argument("--bin-dir", type=Path, help="build folder with SparkMoE, required with --spawn")
    parser.add_argument("--ctx-size", type=int, default=16384, help="context for --spawn")
    parser.add_argument("--protocol", choices=["openai", "anthropic", "both"], default="both")
    parser.add_argument("--thinking", action="store_true", help="leave the template's thinking mode on")
    parser.add_argument("--timeout", type=float, default=1800, help="seconds per request")
    parser.add_argument("--report", type=Path, help="write the JSON report here")
    args = parser.parse_args()
    protocols = {"openai", "anthropic"} if args.protocol == "both" else {args.protocol}

    if args.spawn:
        if not args.bin_dir:
            parser.error("--spawn needs --bin-dir")
        with tempfile.TemporaryDirectory(prefix="spark-edge-agents-", ignore_cleanup_errors=True) as folder:
            manager = Manager(args.bin_dir.resolve(), Path(folder) / "manager-state", Path(folder) / "manager.log")
            try:
                manager.start(args.spawn.resolve().parent, models_max=1)
                model = manager.model_id_for(args.spawn.resolve())
                manager.configure(model, context_mode="manual", ctx_size=args.ctx_size)
                manager.load(model, seconds=600)
                report = run(manager.base, model, protocols, args.thinking, args.timeout)
            finally:
                manager.stop()
    else:
        if not args.model:
            parser.error("--model is required without --spawn")
        report = run(args.base_url.rstrip("/"), args.model, protocols, args.thinking, args.timeout)

    if args.report:
        args.report.write_text(json.dumps(report, indent=2), encoding="utf-8")
    failed = [result for result in report["results"] if not result["passed"]]
    print(f"{len(report['results']) - len(failed)} passed, {len(failed)} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
