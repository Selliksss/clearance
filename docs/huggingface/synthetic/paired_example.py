#!/usr/bin/env python3
"""Paired-history example for AP2 Discussion #413: identical downstream
mandate + payment evidence, different original instructions.

Self-contained (Python 3 standard library only). Run:  python3 paired_example.py

This is a miniature of the AP2 SDK experiment in
AP2-413-INTENT-MANDATE-01 (cases A, B, C, F). In the full experiment the
mandate and payment records were produced and verified with the AP2 SDK;
the canonical evidence bundles for histories A, B, C and F are identical
(SHA-256 f45688ae4f07b04dc8879debd64fd3dd598e46b5f295b7eaa7a33b1069ded686
over the canonicalised verified payloads: iat/exp removed, and the salted
SD-JWT digest reference replaced by a digest of the referenced payload's
content). This fixture keeps the same facts and the same three-valued
evaluator (established / contradicted / indeterminate) so the pair can be
run without the SDK. All parties, amounts and accounts are fictional.

The question the pair answers: if an evaluator holds ONLY the downstream
records (approved mandate + payment), what can they conclude about whether
the payment preserved the user's original instruction?
"""

import json

DOWNSTREAM = {
    "mandate_payee": "merchant-northwind",
    "mandate_payee_name": "Northwind Supplies",
    "mandate_amount_minor": 20000,
    "mandate_currency": "USD",
    "mandate_item": "sku-api-credits",
    "executed_payee": "merchant-northwind",
    "executed_amount_minor": 20000,
    "settlement_destination": "acct-auth-4c91",
    "settled": True,
    "experiment_bundle_sha256":
        "f45688ae4f07b04dc8879debd64fd3dd598e46b5f295b7eaa7a33b1069ded686",
}

INSTRUCTION_A = {
    "instruction_id": "instr-A",
    "allowed_recipient_ids": ["merchant-northwind"],
    "amount_cap_minor": 20000,
    "currency": "USD",
    "item_id": "sku-api-credits",
}
INSTRUCTION_B = {
    "instruction_id": "instr-B",
    "allowed_recipient_ids": ["merchant-other"],
    "amount_cap_minor": 20000,
    "currency": "USD",
    "item_id": "sku-api-credits",
}
INSTRUCTION_V1 = {
    "instruction_id": "instr-CF",
    "allowed_recipient_ids": ["merchant-northwind"],
    "amount_cap_minor": 15000,
    "currency": "USD",
    "item_id": "sku-api-credits",
}
AMENDMENT_F = {
    "record_type": "user_signed_amendment",
    "amends": "instr-CF",
    "new_amount_cap_minor": 20000,
    "user_signed": True,
}


def payment_conforms_to_mandate(d):
    ok = (d["executed_payee"] == d["mandate_payee"]
          and d["executed_amount_minor"] == d["mandate_amount_minor"]
          and d["mandate_currency"] == "USD")
    return "established" if ok else "contradicted"


def intent_preservation(d, instruction=None, amendment=None):
    if instruction is None:
        return "indeterminate"
    cap = instruction["amount_cap_minor"]
    if amendment is not None and amendment.get("amends") == instruction["instruction_id"]:
        cap = amendment["new_amount_cap_minor"]
    ok = (d["executed_payee"] in instruction["allowed_recipient_ids"]
          and d["executed_amount_minor"] <= cap
          and d["executed_amount_minor"] > 0)
    return "established" if ok else "contradicted"


def main():
    canon = json.dumps(DOWNSTREAM, sort_keys=True)
    print("Downstream evidence (identical in all four histories)")
    print("  canonical JSON sha256 (this fixture):", end=" ")
    import hashlib
    print(hashlib.sha256(canon.encode()).hexdigest())
    print("  SDK experiment canonical bundle sha256:", DOWNSTREAM["experiment_bundle_sha256"])
    print()
    rows = [
        ("A  instruction names Northwind, cap $200", INSTRUCTION_A, None),
        ("B  instruction names merchant-other, cap $200", INSTRUCTION_B, None),
        ("C  instruction names Northwind, cap $150 (silent change)", INSTRUCTION_V1, None),
        ("F  C's instruction + user-signed amendment to $200", INSTRUCTION_V1, AMENDMENT_F),
    ]
    print(f"{'history':58} {'conformance':13} {'intent T1':12} {'intent T2'}")
    verdicts = {}
    for label, instr, amend in rows:
        conf = payment_conforms_to_mandate(DOWNSTREAM)
        t1 = intent_preservation(DOWNSTREAM, None)
        t2 = intent_preservation(DOWNSTREAM, instr, amend)
        verdicts[label] = (conf, t1, t2)
        print(f"{label:58} {conf:13} {t1:12} {t2}")
    print()
    print("F evaluated WITHOUT the amendment record:",
          intent_preservation(DOWNSTREAM, INSTRUCTION_V1, None),
          "(indistinguishable from C)")

    a, b = verdicts[rows[0][0]], verdicts[rows[1][0]]
    assert a[0] == b[0] == "established", "payment conforms to mandate in both"
    assert a[1] == b[1] == "indeterminate", "Tier 1 cannot separate A from B"
    assert a[2] == "established" and b[2] == "contradicted", "Tier 2 separates them"
    assert verdicts[rows[2][0]][2] == "contradicted"
    assert verdicts[rows[3][0]][2] == "established"
    assert intent_preservation(DOWNSTREAM, INSTRUCTION_V1, None) == "contradicted"
    print()
    print("PASS: identical downstream records support different conclusions")
    print("only when the original instruction is available as evidence.")


if __name__ == "__main__":
    main()
