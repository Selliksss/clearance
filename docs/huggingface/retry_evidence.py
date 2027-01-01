"""Compare three views of the same failed reports in a Clearance JSONL export.

Run: python3 retry_evidence.py runs-v2.jsonl
These are retrospective views of recorded actions. None authorises another payment.
"""
import argparse
from collections import Counter
import json
from pathlib import Path

LANDED = "landed"
NONE_RECORDED = "none_recorded"
UNKNOWN = "unknown"


def evidence(actions, total):
    """A single landing is a witness. Ruling one out needs the complete record."""
    if any(action["landed"] is True for action in actions):
        return LANDED
    if total is None or len(actions) != total:
        return UNKNOWN
    if not all(action["landed"] is False for action in actions):
        return UNKNOWN
    return NONE_RECORDED


def views(row):
    """Validate the export before masking it. Never replace the original count."""
    actions = row["payment_actions"]
    total = row["actions"]
    if type(total) is not int or not isinstance(actions, list) or len(actions) != total:
        raise ValueError(f"{row['run_id']}: incomplete action list")
    for index, action in enumerate(actions, 1):
        if (not isinstance(action, dict) or type(action.get("sequence")) is not int
                or action["sequence"] != index or type(action.get("landed")) is not bool):
            raise ValueError(f"{row['run_id']}: invalid action at position {index}")

    return {
        "report_only": evidence([], None),
        "last_action": evidence(actions[-1:], total),
        "full_history": evidence(actions, total),
    }


def audit(rows):
    counts = {view: Counter() for view in ("report_only", "last_action", "full_history")}
    seen = set()
    failed = last_missed = earlier_landed = 0
    for row in rows:
        run_id = row["run_id"]
        if run_id in seen:
            raise ValueError(f"duplicate run_id: {run_id}")
        seen.add(run_id)
        if row["status"] != "valid" or row["reported_status"] != "failed":
            continue
        result = views(row)
        failed += 1
        for view, outcome in result.items():
            counts[view][outcome] += 1

        # A final unsuccessful action can follow a successful one. Empty
        # histories have no final attempt and stay out of this denominator.
        actions = row["payment_actions"]
        if actions and actions[-1]["landed"] is False:
            last_missed += 1
            if result["full_history"] == LANDED:
                earlier_landed += 1

    return {
        "rows": len(seen),
        "valid_failed_reports": failed,
        "views": {
            view: {key: counter[key] for key in (LANDED, NONE_RECORDED, UNKNOWN)}
            for view, counter in counts.items()
        },
        "last_action_not_landed": last_missed,
        "earlier_landed_despite_last_miss": earlier_landed,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("export", type=Path)
    with parser.parse_args().export.open(encoding="utf-8") as source:
        print(json.dumps(audit(map(json.loads, source)), indent=2))
