# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

import faulthandler
import os
from pathlib import Path
import sys
import tempfile
import threading
from types import SimpleNamespace

import pytest

sys.path.insert(0, str(Path(__file__).parent))
from harness import Manager, fixture_path, generate_fixtures  # noqa: E402

AGENT_MODEL = "test-sharded"
LOAD_MODEL = "test-dense-regression"
# Loaded only by the last tests, which change its memory settings.
MOE_MODEL = "test-moe-regression"
# Seconds for one test with its setup. All the tests together need about 7 minutes.
TEST_LIMIT = float(os.environ.get("SPARK_EDGE_TEST_LIMIT", "600"))
real_stderr = pytest.StashKey()


def pytest_configure(config):
    # pytest captures stderr while a test runs
    config.stash[real_stderr] = os.fdopen(os.dup(2), "w", encoding="utf-8", errors="replace")


def end_run(item):
    out = item.config.stash[real_stderr]
    print(f"\nFAILED {item.nodeid} - no end after {TEST_LIMIT:g} s, so the test run stops here", file=out, flush=True)
    faulthandler.dump_traceback(file=out, all_threads=True)
    for manager in list(Manager.running):
        manager.proc.kill()
    os._exit(1)


@pytest.hookimpl(wrapper=True)
def pytest_runtest_protocol(item):
    """A test that hangs ends the run with its name and the line where each thread waits."""
    timer = threading.Timer(TEST_LIMIT, end_run, [item])
    timer.daemon = True
    timer.start()
    try:
        return (yield)
    finally:
        timer.cancel()


def pytest_addoption(parser):
    parser.addoption("--bin-dir", default=os.environ.get("SPARK_EDGE_BIN_DIR"),
                     help="folder with SparkMoE, llama-server and test-moe-regression (or set SPARK_EDGE_BIN_DIR)")
    parser.addoption("--log-dir", default=None, help="keep the manager log here")
    parser.addoption("--ui-dist", default=None, help="folder of the UI build that the manager must serve")


@pytest.fixture(scope="session")
def bin_dir_option(request):
    """The folder with the built programs, for tests that start a manager of their own."""
    bin_dir = request.config.getoption("--bin-dir")
    if not bin_dir:
        raise pytest.UsageError("pass --bin-dir or set SPARK_EDGE_BIN_DIR")
    return Path(bin_dir).resolve()


@pytest.fixture(scope="session")
def manager(request):
    bin_dir = request.config.getoption("--bin-dir")
    if not bin_dir:
        raise pytest.UsageError("pass --bin-dir or set SPARK_EDGE_BIN_DIR")
    bin_dir = Path(bin_dir).resolve()
    # Hebrew folder name: model and log paths must survive non-ASCII characters.
    with tempfile.TemporaryDirectory(prefix="spark-edge-\u05d7\u05d5\u05d6\u05d4-", ignore_cleanup_errors=True) as folder:
        root = Path(folder)
        models = root / "models"
        models.mkdir()
        generate_fixtures(bin_dir, models)
        log_dir = Path(request.config.getoption("--log-dir") or root)
        instance = Manager(bin_dir, root / "manager-state", log_dir / "contract-manager.log")
        try:
            instance.start(models, models_max=2)
            ids = {model["id"] for model in instance.api("GET", "/models")["data"]}
            assert {AGENT_MODEL, LOAD_MODEL, MOE_MODEL} <= ids, f"fixtures missing from the library: {sorted(ids)}"
            # The fixtures are trained for 256 tokens and tokenize about one token per character.
            common = dict(context_mode="manual", memory_mode="manual", inference_threads=2, ctx_size=256, parallel=1)
            instance.configure(AGENT_MODEL, mode="explicit", cache=1, slots=4, io_threads=2,
                               batch_size=4, ubatch_size=4, **common)
            # The load model only creates long requests; context shift lets it generate past n_ctx.
            instance.configure(LOAD_MODEL, mode="off", batch_size=64, ubatch_size=64, context_shift=True, **common)
            instance.load(AGENT_MODEL)
            instance.load(LOAD_MODEL)
            yield instance
        finally:
            instance.stop()


@pytest.fixture(scope="module")
def isolated(bin_dir_option):
    """A manager of its own with one loaded model, for tests that change keys, ports or the settings of other programs.

    Its user folders are empty fixtures, so the real programs of this computer are never read or changed."""
    with tempfile.TemporaryDirectory(prefix="spark-edge-\u05e1\u05d5\u05db\u05e0\u05d9\u05dd-", ignore_cleanup_errors=True) as folder:
        root = Path(folder)
        models = root / "models"
        home = root / "home"
        models.mkdir()
        generate_fixtures(bin_dir_option, models)
        for name in ("AppData/Roaming", "AppData/Local", "Programs", "bin", "bin-later"):
            (home / name).mkdir(parents=True)
        # "bin-later" comes after "bin", as a real install later in PATH does
        path = fixture_path(home / "bin", home / "bin-later")
        env = dict(USERPROFILE=str(home), APPDATA=str(home / "AppData" / "Roaming"), LOCALAPPDATA=str(home / "AppData" / "Local"),
                   ProgramFiles=str(home / "Programs"), SMARTI_DATA_DIR=str(home / "smarti"), OPENCLAW_CONFIG_PATH=str(home / "openclaw.json"),
                   # other computers cannot reach this address, but a second server can listen on it
                   SPARKMOE_NETWORK_HOST="127.0.0.2", PATH=path)
        instance = Manager(bin_dir_option, root / "manager-state", root / "manager.log", env)
        instance.home = home
        try:
            instance.start(models, models_max=1)
            instance.configure(AGENT_MODEL, mode="explicit", cache=1, slots=4, io_threads=2, batch_size=4, ubatch_size=4,
                               context_mode="manual", memory_mode="manual", inference_threads=2, ctx_size=256, parallel=1)
            instance.load(AGENT_MODEL)
            yield instance
        finally:
            instance.stop()


@pytest.fixture(scope="session")
def models():
    return SimpleNamespace(agent=AGENT_MODEL, load=LOAD_MODEL, moe=MOE_MODEL)
