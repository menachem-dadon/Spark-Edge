"""Run the Wave C cache comparison with exactly two small, synthetic GGUFs."""
import argparse
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import re
import socket
import subprocess
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


def free_port():
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


@contextmanager
def running_server(server, model, output, template):
    port = free_port()
    log_path = output / "engine.log"
    with log_path.open("wb") as log:
        process = subprocess.Popen(
            [str(server), "-m", str(model), "--host", "127.0.0.1", "--port", str(port),
             "--threads", "1", "--threads-batch", "1", "--parallel", "1", "-ngl", "0",
             "-c", "4096", "--ctx-checkpoints", "16", "--checkpoint-min-step", "32",
             "--chat-template-file", str(template), "--slot-save-path", str(output),
             "--cache-ram", "32", "--no-warmup", "--verbosity", "5"],
            stdout=log, stderr=subprocess.STDOUT,
            creationflags=getattr(subprocess, "BELOW_NORMAL_PRIORITY_CLASS", 0),
        )

        def request(route, body=None):
            data = json.dumps(body).encode() if body is not None else None
            req = Request(f"http://127.0.0.1:{port}{route}", data, {"Content-Type": "application/json"})
            try:
                with urlopen(req, timeout=20) as response:
                    return json.load(response)
            except HTTPError as error:
                if route == "/health":
                    raise
                raise RuntimeError(f"{route}: {error.read().decode(errors='replace')}") from error

        try:
            for _ in range(150):
                if process.poll() is not None:
                    raise RuntimeError(log_path.read_text(encoding="utf-8", errors="replace")[-4000:])
                try:
                    request("/health")
                    break
                except (OSError, URLError):
                    time.sleep(0.1)
            else:
                raise RuntimeError("The engine did not start.")
            yield request
        finally:
            process.terminate()
            process.wait(timeout=15)


def run(server, model, output):
    assert model.stat().st_size <= 50_000_000, model
    output.mkdir()
    template = output / "cache.jinja"
    template.write_text(
        "{% for message in messages %}{{ message.role + ': ' + message.content + '\\\\n' }}"
        "{% endfor %}{% if add_generation_prompt %}{{ 'assistant: ' }}{% endif %}",
        encoding="utf-8",
    )
    with running_server(server, model, output, template) as request:
        variants = {}
        start = datetime(2026, 12, 21, 23, 57, tzinfo=timezone(timedelta(hours=2)))
        for name in ("no_clock", "message_clock"):
            history = [{"role": "system", "content": "Spark Edge synthetic cache check. " * 20}]
            rows = []
            for turn in range(20):
                stamp = start + timedelta(minutes=turn)
                metadata = (f"<meta>\nLocal time: {stamp:%A %Y-%m-%d %H:%M %z}\n</meta>\n"
                            if name == "message_clock" else "")
                history.append(
                    {"role": "user", "content": metadata + "hello world " * (24 if turn == 0 else 1) + str(turn)}
                )
                result = request("/v1/chat/completions",
                                 {"messages": history, "cache_prompt": True, "temperature": 0,
                                  "max_tokens": 6, "chat_template_kwargs": {"spark_message_metadata": True}})
                stats = result["timings"]
                rows.append(dict(turn=turn + 1, cache_n=stats["cache_n"], prompt_n=stats["prompt_n"],
                                 prompt_ms=stats["prompt_ms"]))
                history.append(result["choices"][0]["message"])
            assert all(row["cache_n"] > 0 for row in rows[1:]), rows
            variants[name] = rows

        saved = request("/slots/0?action=save", {"filename": "wave-c.slot"})
        restore = request("/slots/0?action=restore", {"filename": "wave-c.slot"})
        branch = history[:25] + [{"role": "user", "content": "return to an earlier branch"}]
        branch_result = request("/v1/chat/completions", {"messages": branch, "max_tokens": 4})
        evidence = {"model": model.name, "bytes": model.stat().st_size, "runs": variants,
                    "saved": saved, "restored": restore, "earlier_branch": branch_result["timings"]}
    log = (output / "engine.log").read_text(encoding="utf-8", errors="replace")
    evidence["prefix_diagnostics"] = [
        dict(zip(("common_prefix", "matched", "reused", "checkpoint_rewind"), map(int, fields)))
        for fields in re.findall(r"prompt cache: common_prefix=(\d+) matched=(\d+) reused=(\d+) checkpoint_rewind=(-?\d+)", log)
    ]
    assert len(evidence["prefix_diagnostics"]) == 41, output
    assert evidence["saved"]["n_saved"] == evidence["restored"]["n_restored"] > 0
    (output / "evidence.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
    print(f"{model.name}: {evidence['bytes']} bytes, 20 turns per variant, "
          f"{len(evidence['prefix_diagnostics'])} prefix measurements", flush=True)


def test_harmony(server, model, template, output):
    # The fixture uses synthetic weights. A grammar specifies the final text so this checks server
    # control flow independently of learned behavior or a large model.
    output.mkdir()
    with running_server(server, model, output, template) as request:
        messages = [{"role": "user", "content": "Reply ok"}]
        prompt = request("/apply-template", {
            "messages": messages, "chat_template_kwargs": {"spark_message_metadata": True}
        })["prompt"]
        assert "see user message metadata" in prompt, prompt
        external = request("/apply-template", {"messages": messages})["prompt"]
        assert "see user message metadata" not in external
        assert re.search(r"Current date: \d{4}-\d{2}-\d{2}", external), external

        def pattern(text):
            tokens = request("/tokenize", {"content": text, "add_special": False, "parse_special": True})["tokens"]
            return " ".join(f"<[{token}]>" for token in tokens)

        thought_token = 3 + ord("x")  # The fixture vocabulary starts with three control tokens, then the bytes.
        analysis = pattern("<|channel|>analysis<|message|>")
        final = pattern("<|end|><|start|>assistant<|channel|>final<|message|>ok")
        grammar = f"root ::= {analysis} <[{thought_token}]>{{0,4}} {final}"
        answers = {}
        for budget in (-1, 0):
            result = request("/v1/chat/completions", {
                "messages": messages, "reasoning_control": True, "thinking_budget_tokens": budget,
                "reasoning_budget_message": "", "temperature": 0, "max_tokens": 160, "grammar": grammar,
                "logit_bias": [[thought_token, 80]]
            })
            answer = result["choices"][0]["message"]
            assert answer.get("reasoning_content", "") == ("xxxx" if budget == -1 else ""), answer
            assert answer.get("content") == "ok", answer
            answers[str(budget)] = answer
        (output / "evidence.json").write_text(json.dumps(answers, indent=2), encoding="utf-8")
        print("gpt-oss template: budget zero ended analysis and the server returned final content", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bin-dir", type=Path, required=True)
    parser.add_argument("--work", type=Path, required=True)
    parser.add_argument("--harmony-template", type=Path)
    args = parser.parse_args()
    directory = args.work.resolve()
    directory.mkdir(exist_ok=False, parents=True)
    suffix = ".exe" if hasattr(subprocess, "BELOW_NORMAL_PRIORITY_CLASS") else ""
    server = args.bin_dir.resolve() / ("llama-server" + suffix)
    generator = args.bin_dir.resolve() / ("test-moe-regression" + suffix)
    subprocess.run([str(generator), "--wave-c-fixtures-only"], cwd=directory, check=True)
    models = ["test-dense-regression.gguf", "test-qwen38.gguf"]
    assert {path.name for path in directory.glob("*.gguf")} == set(models)
    for name in models:
        run(server, directory / name, directory / Path(name).stem)
    if args.harmony_template:
        test_harmony(server, directory / models[0], args.harmony_template.resolve(), directory / "gpt-oss")


if __name__ == "__main__":
    main()
