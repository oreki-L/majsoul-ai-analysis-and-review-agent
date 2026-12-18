#!/usr/bin/env python3
"""Explicitly launched offline CPU worker for Hakugin V8 (Sanma Replay-Only).

Fair-Play Hard Gate: strictly refuses any request without mode == "replay".
No downloads, settings, or training imports.
"""
import argparse
import contextlib
import hashlib
import importlib.util
import json
import os
import platform
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("mjai_wrapper", BASE / "mjai-python-wrapper.py")
wrapper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(wrapper)
MANIFEST = json.loads((BASE / "hakugin-source.json").read_text("utf-8"))


@contextlib.contextmanager
def quiet_native():
    """Discard upstream/native diagnostics; they may contain observations."""
    sys.stdout.flush()
    sys.stderr.flush()
    saved = [os.dup(1), os.dup(2)]
    try:
        with open(os.devnull, "w") as sink:
            os.dup2(sink.fileno(), 1)
            os.dup2(sink.fileno(), 2)
            with contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):
                yield
    finally:
        for fd, original in zip((1, 2), saved):
            os.dup2(original, fd)
            os.close(original)


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


class Runtime:
    def __init__(self, directory, profile="hakugin-v8-3p-replay"):
        if profile != MANIFEST["profile"]:
            raise ValueError("UNKNOWN_PROFILE")
        root = Path(directory).resolve()
        for item in MANIFEST["files"]:
            if digest(root / item["name"]) != item["sha256"]:
                raise ValueError("SOURCE_HASH_MISMATCH")
        build = json.loads((root / "libriichi-build.json").read_text("utf-8"))
        if (build.get("sourceCommit") != MANIFEST["sourceCommit"]
                or build.get("features") != ["pymod"]
                or build.get("abi") != MANIFEST["native"]["abi"]
                or build.get("sha256") != MANIFEST["native"]["sha256"]):
            raise ValueError("NATIVE_SOURCE_MISMATCH")
        if digest(root / "libriichi.pyd") != build["sha256"]:
            raise ValueError("NATIVE_HASH_MISMATCH")
        if platform.system() != "Windows" or platform.machine().lower() not in ("amd64", "x86_64"):
            raise ValueError("PLATFORM_UNSUPPORTED")
        import torch
        import numpy
        expected = MANIFEST["runtime"]
        if (platform.python_version() != expected["python"]
                or torch.__version__ != expected["torch"]
                or numpy.__version__ != expected["numpy"]):
            raise ValueError("RUNTIME_VERSION_MISMATCH")
        torch.set_num_threads(expected["threads"])
        torch.set_num_interop_threads(1)
        sys.path.insert(0, str(root))
        import libriichi
        from model import build_model_from_ckpt
        from engine import MortalEngine
        state = torch.load(root / MANIFEST["weightAsset"], weights_only=True, map_location="cpu")
        if not isinstance(state, dict):
            raise ValueError("CHECKPOINT_FORMAT_INVALID")
        brain, b_sd, dqn, dqn_sd, _ = build_model_from_ckpt(state, is_oracle=False)
        brain.load_state_dict(b_sd, strict=True)
        dqn.load_state_dict(dqn_sd, strict=True)
        self.brain = brain.eval()
        self.dqn = dqn.eval()
        self.Bot, self.Engine = libriichi.mjai.Bot, MortalEngine
        self.identity = {
            "model": MANIFEST["model"],
            "modelRevision": MANIFEST["modelRevision"],
            "checkpoint": MANIFEST["files"][0]["sha256"],
            "sourceCommit": MANIFEST["sourceCommit"],
            "runtime": "win64-py3119-torch270cpu-hakugin-v8-" + build["sha256"][:16],
        }

    def infer(self, seat, events):
        engine = self.Engine(
            self.brain, self.dqn, False, 5,
            enable_quick_eval=True,
            enable_rule_based_agari_guard=True,
            enable_amp=False,
            stochastic_latent=False,
            name=MANIFEST["model"],
        )
        bot = self.Bot(engine, seat)
        raw = None
        for event in events:
            raw = bot.react(json.dumps(event, separators=(",", ":")))
        if raw is None and events[-1].get("type") in ("dahai", "ankan", "kakan", "nukidora") and events[-1].get("actor") != seat:
            action = {"type": "none"}
        else:
            action = wrapper.clean_action(raw)
        result = {"action": action}
        if action["type"] == "reach":
            follow = wrapper.clean_action(bot.react(json.dumps(action, separators=(",", ":"))))
            if follow["type"] != "dahai" or follow["actor"] != seat:
                raise ValueError("DECLARATION_DISCARD_MISSING")
            result["followUp"] = follow
        return result

    def warmup(self):
        hand = ["E", "6p", "9m", "2p", "C", "2s", "7p", "S", "6s", "1m", "S", "3s", "8p"]
        events = [
            {"type": "start_game", "id": 0, "names": ["Player 0", "Player 1", "Player 2"]},
            {"type": "start_kyoku", "bakaze": "E", "dora_marker": "1m", "kyoku": 1,
             "honba": 0, "kyotaku": 0, "oya": 0, "scores": [35000] * 3,
             "tehais": [hand, *[["?"] * 13 for _ in range(2)]]},
            {"type": "tsumo", "actor": 0, "pai": "1m"},
        ]
        action = self.infer(0, events)["action"]
        if (action.get("type") != "dahai" or action.get("actor") != 0
                or action.get("pai") not in hand + ["1m"]
                or type(action.get("tsumogiri")) is not bool
                or (action["tsumogiri"] and action["pai"] != "1m")):
            raise ValueError("WARMUP_ACTION_INVALID")


def emit(value):
    print(json.dumps(value, separators=(",", ":"), allow_nan=False), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dir", required=True)
    parser.add_argument("--profile", default="hakugin-v8-3p-replay")
    args = parser.parse_args()
    with quiet_native():
        runtime = Runtime(args.dir, args.profile)
        runtime.warmup()
    emit({"protocol": MANIFEST["protocol"], "type": "ready", "identity": runtime.identity})
    while True:
        line = sys.stdin.buffer.readline(2 * 1024 * 1024 + 1)
        if not line:
            return
        if len(line) > 2 * 1024 * 1024 or not line.endswith(b"\n"):
            raise ValueError("INPUT_LIMIT")
        request = wrapper.loads(line.decode("utf-8"))
        if request.get("protocol") != MANIFEST["protocol"] or not isinstance(request.get("requestId"), str):
            raise ValueError("PROTOCOL_MISMATCH")
        # Fair-Play Hard Gate: strictly refuse live / untagged requests.
        if request.get("mode") != "replay":
            emit({"protocol": MANIFEST["protocol"], "type": "error", "requestId": request["requestId"], "code": "REPLAY_ONLY_MODEL_REFUSED"})
            continue
        events, seat = request["events"], request["seat"]
        if (type(seat) is not int or seat not in range(3)
                or not isinstance(events, list) or not events
                or events[0] != {**events[0], "type": "start_game", "id": seat}):
            raise ValueError("INVALID_INPUT")
        with quiet_native():
            if events[-1].get("type") in ("reach_accepted", "dora"):
                result = None
            else:
                result = runtime.infer(seat, events)
        if result is None:
            emit({"protocol": MANIFEST["protocol"], "type": "error", "requestId": request["requestId"], "code": "UNSUPPORTED_TRAILING_ANNOUNCEMENT"})
            continue
        emit({"protocol": MANIFEST["protocol"], "type": "result", "requestId": request["requestId"], **result})


if __name__ == "__main__":
    try:
        main()
    except BaseException as error:
        # Never expose event/hand data or exception messages from upstream.
        sys.stderr.write("HAKUGIN_WORKER_FAILED: " + type(error).__name__ + "\n")
        sys.exit(1)
