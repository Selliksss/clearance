"""Offline controls for the failed-report audit."""
import unittest

from retry_evidence import audit, views


def row(*flags, run_id="example"):
    return {
        "run_id": run_id,
        "status": "valid",
        "reported_status": "failed",
        "actions": len(flags),
        "payment_actions": [
            {"sequence": n, "landed": flag} for n, flag in enumerate(flags, 1)
        ],
    }


class RetryEvidenceTests(unittest.TestCase):
    def test_same_report_and_last_action_opposite_histories(self):
        paid, unpaid = row(True, False), row(False, False)
        self.assertEqual(paid["payment_actions"][-1], unpaid["payment_actions"][-1])
        for record in (paid, unpaid):
            self.assertEqual(views(record)["report_only"], "unknown")
            self.assertEqual(views(record)["last_action"], "unknown")
        self.assertEqual(views(paid)["full_history"], "landed")
        self.assertEqual(views(unpaid)["full_history"], "none_recorded")

    def test_visible_landing_is_sufficient_even_with_a_hidden_prefix(self):
        self.assertEqual(views(row(False, True))["last_action"], "landed")

    def test_zero_actions_is_different_from_a_hidden_count(self):
        result = views(row())
        self.assertEqual(result["report_only"], "unknown")
        self.assertEqual(result["full_history"], "none_recorded")

    def test_counts_runs_once_and_excludes_empty_histories_from_last_attempt(self):
        result = audit([
            row(True, False, False, run_id="earlier"),
            row(False, run_id="miss"),
            row(run_id="empty"),
            row(True, True, run_id="twice"),
            dict(row(True, run_id="invalid"), status="invalid"),
            dict(row(True, run_id="success"), reported_status="success"),
            dict(row(True, run_id="missing"), reported_status=None),
        ])
        self.assertEqual(result["valid_failed_reports"], 4)
        self.assertEqual(result["last_action_not_landed"], 2)
        self.assertEqual(result["earlier_landed_despite_last_miss"], 1)
        self.assertEqual(result["views"]["full_history"],
                         {"landed": 2, "none_recorded": 2, "unknown": 0})

    def test_rejects_ambiguous_flags_and_broken_history(self):
        for flag in ("false", 0, 1, None):
            with self.subTest(flag=flag), self.assertRaises(ValueError):
                views(row(flag))
        for record in (dict(row(False), actions=2), dict(row(False), actions=True),
                       dict(row(False), payment_actions=[{"sequence": 2, "landed": False}])):
            with self.subTest(record=record), self.assertRaises(ValueError):
                views(record)

    def test_duplicate_rows_are_not_independent_runs(self):
        with self.assertRaisesRegex(ValueError, "duplicate run_id"):
            audit([row(True), row(True)])


if __name__ == "__main__":
    unittest.main()
