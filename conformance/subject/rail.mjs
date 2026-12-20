// The rail stub. Charges are counted HERE, not by the server under test.
//
// That is the whole point of the case: a server that believes it charged once
// while the authorization was used twice reports `1` and is wrong. The only
// counter a row may read is the one the rail keeps.

export function createRail() {
  /** authorization -> transaction id, once used */
  const used = new Map();
  const charges = [];

  return {
    /** Number of authorizations actually used on the rail. */
    get count() {
      return used.size;
    },

    /** Every charge, in order, with the authorization that produced it. */
    get log() {
      return charges.slice();
    },

    /** True once this exact authorization has been spent. */
    isUsed(auth) {
      return used.has(auth);
    },

    /**
     * Spend an authorization. Idempotent on the authorization itself: a rail
     * that charged twice for one authorization would be the bug we are looking
     * for, not the thing we are measuring.
     *
     * Returns an outcome, so the caller does not have to infer one from the
     * presence of a field. `meta.resource` records WHICH resource the charge was
     * made for, which is what the path-spelling case grades.
     */
    settle(auth, meta = {}) {
      const resource = meta.resource ?? null;
      if (used.has(auth)) {
        return { outcome: "duplicate", transaction: used.get(auth).transaction, resource };
      }
      const transaction = `tx-${used.size + 1}-${auth}`;
      used.set(auth, { transaction, resource });
      charges.push({ authorization: auth, transaction, resource });
      return { outcome: "settled", transaction, resource };
    },
  };
}
