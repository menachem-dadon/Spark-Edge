# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""Write what failed in a build log as GitHub annotations. The log needs a login, the annotations do not."""
from pathlib import Path
import re
import sys

ERROR = re.compile(r": (fatal )?error\b|\berror (C|LNK|TS)\d+|undefined reference|CMake Error|\*\*\*(Failed|Timeout|Exception|Not Run)|^\s*\d+ - \S+ \((Failed|Timeout|SEGFAULT)"
                   r"|^(FAILED|ERROR) |^\s*failed: |^\s*FAIL |^\s*(Exception|\w*Error): | failed with exit code |^== ")
STYLE = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")
# Playwright gives each failed test a number, and what it expected and got comes right after its name
BROWSER_TEST = re.compile(r"^\s+\d+\) \S+\.spec\.ts:\d+")
MOST = 40
LAST = 30
DETAILS = 22


def read(path):
    data = path.read_bytes()
    encoding = "utf-16" if data[:2] in (b"\xff\xfe", b"\xfe\xff") else "utf-8-sig"
    return [STYLE.sub("", line).rstrip() for line in data.decode(encoding, errors="replace").splitlines()]


def annotation(title, lines):
    text = "\n".join(line[:300] for line in lines)
    return f"::error title={title}::" + text.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")


def browser_tests(lines):
    starts = [index for index, line in enumerate(lines) if BROWSER_TEST.match(line)]
    ends = [*starts[1:], len(lines)]
    return [line for start, end in zip(starts, ends) for line in lines[start:min(end, start + DETAILS)]]


def main():
    path = Path(sys.argv[1])
    if not path.is_file():
        print(annotation("What failed", ["The step wrote no log."]))
        return
    lines = [line for line in read(path) if line.strip()]
    # the same error can come many times, and the last ones are the ones that stopped the run
    errors = list(dict.fromkeys(line for line in lines if ERROR.search(line)))
    print(annotation("What failed", errors[-MOST:] or ["No line looks like an error. See the last lines."]))
    print(annotation("Last lines of the log", lines[-LAST:]))
    details = browser_tests(lines)
    if details:
        print(annotation("Browser tests that failed", details))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", newline="\n")
    main()
