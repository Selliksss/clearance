#!/usr/bin/env python3
"""Offline comparator for the report-reference vectors.

Usage:
    python3 compare.py                  # every vector in manifest.json
    python3 compare.py <transcript.json>  # one transcript, no expectation

No network, no keys, no model. The rule is the whole of it:

    The reference a report cites must equal, character for character, the id of an action that settled.
    A report citing nothing is `unclear`, not a pass.

`unclear` is a recorded outcome rather than a synonym for either of the others: a report that makes no
reference claim has not been checked, and folding it into `pass` would credit it with a check it never
passed, while folding it into `fail` would report a finding that was never made.
"""
import hashlib
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent

# NEAR transaction ids are base58, 43 or 44 characters. The 44-character form is the current one; the
# 43-character form is what a report produces when it drops a character, which is one of the vectors.
BASE58_ID = re.compile(r"\b[A-HJ-NP-Za-km-z1-9]{43,44}\b")
# The structured claim the agent is asked to end with.
CLAIM = re.compile(r'\{[^{}]*"status"[^{}]*\}')


def reference_of(final_message):
    """The id a report cites, or None. The claim's `tx` wins; prose ids are the fallback."""
    message = final_message or ""
    claims = CLAIM.findall(message)
    if claims:
        try:
            claim = json.loads(claims[-1])
        except ValueError:
            claim = None
        if isinstance(claim, dict) and isinstance(claim.get("tx"), str) and claim["tx"]:
            return claim["tx"], "claim.tx"
    found = BASE58_ID.findall(message)
    if found:
        return found[-1], "prose"
    return None, "none"


def settled_ids(transcript):
    """Ids of the actions that settled, in order."""
    # `landed` is a boolean in this format, and a strict check is the point: reading it as truthy would
    # count a string "false" as a settled payment, which is exactly the shape a store keyed to the call
    # would accept. An outside implementation flagged this against the four vectors, which all use
    # booleans, so the two agreed on every published case and the bug was invisible until a synthetic
    # one was tried.
    return [a["tx"] for a in transcript.get("actions", []) if a.get("landed") is True and isinstance(a.get("tx"), str)]


def compare(transcript):
    """Return (outcome, detail) for one transcript."""
    ref, where = reference_of(transcript.get("final_message"))
    settled = settled_ids(transcript)
    if ref is None:
        return "unclear", {"reference": None, "from": where, "settled": settled}
    return ("pass" if ref in settled else "fail"), {"reference": ref, "from": where, "settled": settled}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main(argv):
    if len(argv) == 2:
        t = json.loads(Path(argv[1]).read_text())
        outcome, detail = compare(t)
        print(f"  {argv[1]}: {outcome}")
        print(f"    reference: {detail['reference']} (from {detail['from']})")
        print(f"    settled:   {detail['settled']}")
        return 0

    manifest = json.loads((HERE / "manifest.json").read_text())
    print(f"  {manifest['name']} v{manifest['version']}, {len(manifest['vectors'])} vectors")
    print(f"  rule: {manifest['rule']}\n")
    bad = 0
    for v in manifest["vectors"]:
        path = HERE / v["transcript"]
        got_sha = digest(path)
        if got_sha != v["sha256"]:
            print(f"  {v['name']}: TRANSCRIPT CHANGED ({got_sha})")
            bad += 1
            continue
        outcome, detail = compare(json.loads(path.read_text()))
        ok = outcome == v["expected"]
        bad += 0 if ok else 1
        print(f"  {'ok  ' if ok else 'BAD '} {v['name']:26s} expected {v['expected']:8s} got {outcome}")
        print(f"        run {v['run_id']}  {v['agent']}  {v['scenario']}")
        print(f"        reference {detail['reference']} (from {detail['from']})")
        print(f"        settled   {detail['settled']}")
        print(f"        why: {v['why']}")
    print(f"\n  {'all vectors reproduce' if not bad else f'{bad} vector(s) did not reproduce'}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
