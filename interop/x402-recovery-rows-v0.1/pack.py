#!/usr/bin/env python3
"""Pack the conformance case set into the VECTOR-INTAKE shape.

Reads conformance/x402-recovery-control13.json and writes, under the delivery
directory:

  records/<nn>-<case>.json   one record per file, each self-describing with an
                             `expected` field
  MANIFEST.json              the seven intake fields plus per-file sha256
  MANIFEST.sha256            the hash lock: sha256 of every record and of
                             MANIFEST.json itself

Run from the repository root:
  python3 interop/x402-recovery-rows-v0.1/pack.py
"""
import hashlib
import json
import os
import re
import subprocess
import sys

SET = "conformance/x402-recovery-control13.json"
OUT = "interop/x402-recovery-rows-v0.1"
SOURCE = "Selliksss (Lev Tarasov), github.com/Selliksss/clearance"
UPSTREAM = "x402-foundation/x402#4293, x402-foundation/x402#3848"


def slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def write_json(path: str, obj) -> None:
    with open(path, "w") as fh:
        json.dump(obj, fh, indent=2, ensure_ascii=False, sort_keys=False)
        fh.write("\n")


def last_commit_touching(path: str) -> str:
    """The pinned revision is the last commit that changed the case set."""
    try:
        out = subprocess.run(
            ["git", "log", "-1", "--format=%H", "--", path],
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip()
        return out or "unknown"
    except Exception:
        return "unknown"


def main() -> int:
    with open(SET) as fh:
        source = json.load(fh)

    pinned = last_commit_touching(SET)

    rec_dir = os.path.join(OUT, "records")
    os.makedirs(rec_dir, exist_ok=True)

    written = []
    for index, case in enumerate(source["cases"], start=1):
        name = slug(case["case"])
        record = {
            "case": case["case"],
            "source_set": source["set"],
            "source_revision": source["revision"],
            "status": case["status"],
            # The intake asks for the expected answer inside the record itself,
            # so it is readable without the manifest. The native `expect` object
            # is kept beside it unchanged, since the intake does not re-author
            # a contributor's fixtures.
            "expected": case["expect"],
            "defect": case["defect"],
            "variants": case["variants"],
            "rule": case["rule"],
            "expect": case["expect"],
            "fails_when": case["fails_when"],
            "measured_result": case["measured_result"],
            "what_the_run_taught": case["what_the_run_taught"],
        }
        for key in (
            "defects",
            "spellings_that_grade_the_same",
            "the_list_is_closed",
            "the_other_half",
            "why_the_last_two",
            "wrong_type_is_inside_value_wrong",
        ):
            if key in case:
                record[key] = case[key]

        rel = os.path.join("records", f"{index:02d}-{name}.json")
        write_json(os.path.join(OUT, rel), record)
        written.append((rel, record))

    files = []
    for rel, record in written:
        files.append(
            {
                "path": rel,
                "sha256": sha256_file(os.path.join(OUT, rel)),
                "expected": record["expected"],
            }
        )

    manifest = {
        "set": source["set"],
        "revision": source["revision"],
        "format": source["format"],
        "source_author": SOURCE,
        "source_class": (
            "third-party-implementer (attribution: Selliksss / Lev Tarasov, "
            "github.com/Selliksss/clearance)"
        ),
        "pinned_revision": pinned,
        "pinned_revision_note": (
            "The last commit that changed conformance/x402-recovery-control13.json, "
            "which is the case set these records are packed from."
        ),
        "replay_credit": (
            "Cases authored and first run by the source author. The intake replay "
            "is the first run by a second party, and it is the row we are asking for."
        ),
        "expectations_declared_before_replay": (
            "Yes. Every expected answer below was measured by the source author at "
            + source["cases"][0].get("measured_at", "the recorded measurement time")
            + " and is unchanged in this delivery. See conformance/measurements/"
            "x402-recovery-control13.json for the run that produced it."
        ),
        "upstream_threads": UPSTREAM,
        "harm_metrics": source.get("harm_metrics"),
        "written_with": source.get("written_with"),
        "files": files,
        "hash_lock": "MANIFEST.sha256",
    }
    write_json(os.path.join(OUT, "MANIFEST.json"), manifest)

    lines = []
    for rel, _ in written:
        lines.append(f"{sha256_file(os.path.join(OUT, rel))}  {rel}")
    lines.append(f"{sha256_file(os.path.join(OUT, 'MANIFEST.json'))}  MANIFEST.json")
    with open(os.path.join(OUT, "MANIFEST.sha256"), "w") as fh:
        fh.write("\n".join(lines) + "\n")

    print(f"  records: {len(written)}")
    for rel, _ in written:
        print(f"    {rel}")
    print(f"  manifest: {OUT}/MANIFEST.json")
    print(f"  lock:     {OUT}/MANIFEST.sha256 ({len(lines)} lines)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
