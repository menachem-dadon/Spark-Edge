# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""errors.json is the single list of Spark Edge error codes (backlog E-01)."""
import json
from pathlib import Path
import re

SOURCE = Path(__file__).resolve().parents[1]
OPENAI_TYPES = {"invalid_request_error", "authentication_error", "permission_error", "server_error"}
ANTHROPIC_TYPES = {"invalid_request_error", "authentication_error", "permission_error", "not_found_error",
                   "request_too_large", "rate_limit_error", "api_error", "overloaded_error"}


def catalog():
    return json.loads((SOURCE / "errors.json").read_text(encoding="utf-8"))


def test_entries_are_complete():
    for code, entry in catalog().items():
        assert re.fullmatch(r"SE(-[A-Z]+)+", code), code
        assert 400 <= entry["http"] <= 599, code
        assert entry["openai_type"] in OPENAI_TYPES, code
        assert entry["anthropic_type"] in ANTHROPIC_TYPES, code
        assert entry["en"] and entry["he"], code
        assert re.findall(r"{(\w+)}", entry["en"]) == re.findall(r"{(\w+)}", entry["he"]), code
        if "retry_after" in entry:
            assert entry["http"] in (409, 429, 503), code


def test_every_code_in_the_sources_is_defined():
    used = set()
    for path in SOURCE.glob("*.cpp"):
        used |= set(re.findall(r'"(SE-[A-Z-]+)"', path.read_text(encoding="utf-8")))
    assert used, "no error codes found in the manager sources"
    assert used <= set(catalog()), sorted(used - set(catalog()))
