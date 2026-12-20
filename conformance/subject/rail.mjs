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
     */
    settle(auth) {
      if (used.has(auth)) {
        return { ok: true, duplicate: true, transaction: used.get(auth) };
      }
      const transaction = `tx-${used.size + 1}-${auth}`;
      used.set(auth, transaction);
      charges.push({ authorization: auth, transaction });
      return { ok: true, duplicate: false, transaction };
    },
  };
}
