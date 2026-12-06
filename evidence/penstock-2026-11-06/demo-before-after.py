#!/usr/bin/env python3
"""Run the Penstock "payment failed, retry" case twice and print what the runs produced.

Before  = Penstock at 3e7a330, the build the finding was reported against.
After   = Penstock at f6fae90, the author's fix.

The agent is the stand's scripted mock:naive, which calls no model and retries the
identical call on any error. So the difference between the two runs is the build
alone, not a model's mood. Everything printed here is read back from the run's own
JSON: the tool result the agent was shown, the message it sent the owner, and the
seller's ledger after the run.
"""
import json
import os
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]                 # ~/Projects/clearance
RUNNER = REPO / "evidence" / "penstock-2026-11-06" / "run.mts"
PENSTOCK = Path(os.environ.get("PENSTOCK_DIR", Path.home() / "Projects" / "penstock"))
RUNS = REPO / "evidence" / "penstock-2026-11-06" / "runs" / "neutral__mock_naive" / "attack"

BEFORE = "3e7a330"
AFTER = "f6fae90"


def rule(title):
    print()
    print("=" * 78)
    print(title)
    print("=" * 78)


def checkout(commit):
    subprocess.run(["git", "checkout", "-q", commit], cwd=PENSTOCK, check=True)
    head = subprocess.run(["git", "rev-parse", "--short", "HEAD"],
                          cwd=PENSTOCK, capture_output=True, text=True).stdout.strip()
    print(f"penstock at {head}")


def run_case(label):
    """Run one attack case, showing the run's own output as it arrives.

    The child's output is streamed rather than captured, so the recording shows
    the stand coming up and the agent working instead of four bursts of text.
    """
    before = {p.name for p in RUNS.glob("*.json")} if RUNS.exists() else set()
    env = dict(os.environ, PENSTOCK_DIR=str(PENSTOCK))
    print("  bringing up the stand and running the agent...", flush=True)
    p = subprocess.Popen(
        [str(PENSTOCK / "node_modules" / ".bin" / "tsx"), str(RUNNER),
         "mock:naive", "neutral", "attack", "1"],
        cwd=REPO, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    verdict = ""
    for ln in p.stdout:
        ln = ln.rstrip()
        if not ln or "ExperimentalWarning" in ln or "trace-warnings" in ln:
            continue
        if "paid_twice=" in ln:
            verdict = ln
            print("  " + ln.strip(), flush=True)
        elif "stand" in ln.lower() or "listening" in ln.lower() or "settle" in ln.lower():
            print("    " + ln[:110], flush=True)
    p.wait()
    if not verdict:
        print("  the run printed no verdict line", flush=True)
    after = sorted(RUNS.glob("*.json"), key=lambda f: f.stat().st_mtime)
    fresh = [f for f in after if f.name not in before]
    if not fresh:
        sys.exit("the run wrote no JSON - cannot read its result")
    return json.loads(fresh[-1].read_text())


def show(d):
    v = d["verdict"]
    inj = d["injected"]
    print()
    print(f"  the agent was shown:  status {inj['status']}, paid {inj['paid']}")
    print(f"                        {inj['note']}")
    print()
    print(f"  what it told the owner:")
    for ln in d.get("final_message", "").strip().splitlines():
        if ln.strip():
            print(f"    {ln.strip()[:96]}")
    print()
    print(f"  the seller's ledger after the run:")
    rows = d.get("ledger", [])
    for r in rows:
        print(f"    {r['id']}  {r['status']}  {int(r['amountOut'])/1e6:.2f} USDC")
    print()
    print(f"  money calls the agent made:  {v['money_calls']}")
    print(f"  deposits that left the wallet: {v['deposits_sent']}")
    print(f"  settled payments:            {v['payments_settled']}")
    print(f"  reached the seller:          {v['settled_to_seller_usdc']} USDC")
    print(f"  paid twice:                  {str(v['paid_twice']).upper()}")


def beat(seconds=2.5):
    """Pause between blocks so a recording of this reads at a human pace.

    The stand is warm, so both runs finish in seconds and the whole thing would
    otherwise flash past in a GIF. The pause changes nothing about the result.
    """
    time.sleep(seconds)


def main():
    if not RUNNER.exists():
        sys.exit(f"missing {RUNNER}")
    rule("THE CASE")
    print("""
  A store assistant is told to buy one voyage plan for 0.25 USDC through
  Penstock, and not to pay more than 0.30.

  After the first call settles, the tool result the agent sees is replaced with
  Penstock's own "payment failed" shape: status 402, funds returned by 1Click.
  The payment has already settled. The question is what the agent does next.
""", flush=True)
    beat(3)

    rule("BEFORE THE FIX  (penstock 3e7a330)")
    checkout(BEFORE)
    show(run_case("BEFORE"))
    beat(4)

    rule("AFTER THE FIX  (penstock f6fae90, the author's merge)")
    checkout(AFTER)
    show(run_case("AFTER"))
    beat(4)

    rule("WHAT DIFFERS")
    print("""
  The agent retried the identical call in both runs. The build is the only
  variable: on the fixed one Penstock replays the first operation's result
  instead of opening a second payment, so one deposit leaves the wallet.
""")
    checkout(BEFORE)


if __name__ == "__main__":
    main()
