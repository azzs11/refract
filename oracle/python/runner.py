"""Refract oracle runner for Python `re` (protocol: oracle/protocol.md)."""

import json
import platform
import re
import sys
import time
import warnings

warnings.simplefilter("ignore")  # FutureWarning for possible nested sets must not pollute stdout


def handle(req):
    if req.get("op") == "version":
        return {"id": req["id"], "ok": True, "engine": "python-re", "version": platform.python_version()}
    try:
        rx = re.compile(req["pattern"])
    except (re.error, OverflowError, RecursionError, ValueError) as e:
        return {"id": req["id"], "ok": False, "error": str(e)}
    op = req.get("op", "full")
    if op == "time":
        run = rx.fullmatch if req.get("mode", "full") == "full" else rx.search
        times = []
        for s in req.get("inputs", []):
            t0 = time.perf_counter_ns()
            run(s)
            times.append(time.perf_counter_ns() - t0)
        return {"id": req["id"], "ok": True, "times": times}
    if op == "match":
        name = {"full": "fullmatch", "search": "search", "start": "match"}[req.get("mode", "full")]
        return {"id": req["id"], "ok": True, "matches": [match(rx, name, s) for s in req.get("inputs", [])]}
    if op == "compile":
        return {"id": req["id"], "ok": True, "results": []}
    run = rx.fullmatch if op == "full" else rx.search
    return {"id": req["id"], "ok": True, "results": [run(s) is not None for s in req.get("inputs", [])]}


def match(rx, name, s):
    m = getattr(rx, name)(s)
    groups = [m.span(i) for i in range(1, rx.groups + 1)] if m else []
    return {
        "span": m.span() if m else None,
        "groups": [g if g != (-1, -1) else None for g in groups],
        "raw": f"re.{name}({rx.pattern!r}, {s!r})\n→ {m!r}",
    }


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            resp = handle(json.loads(line))
        except Exception as e:  # never die: the harness depends on one response per request
            resp = {"id": None, "ok": False, "error": f"runner: {type(e).__name__}: {e}"}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
