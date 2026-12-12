# Menta (Crossmint): the model path pays past the ceiling the user agreed to

**Grade:** live defect, no direct loss, with one condition stated below that would raise it. **Sent:** 20 November 2026, by GitHub Security advisory and by email, as an offer of a paid run rather than as a disclosure, so no window was named at the time. **Notice at publication:** 22 days. **Answered:** no. **Fix status:** none.

## What the product is

Menta is Crossmint's checkout agent. A person starts a checkout with a spending ceiling, and a model carries the payment through, drawing on spending limits the person has already set up. `github.com/Crossmint/menta`, reviewed at `891d4e8` on 11 November 2026.

## The finding

When a checkout reaches its payment step, Menta's server tells the model to pay it from one of the user's limits. The model calls `pay_with_spending_limit`. The server-side check that decides whether the payment is allowed compares it with the limit only: the currency, what is left, and the store if the limit is locked to one. It never compares the payment with the checkout the person actually started.

Two things follow.

The amount the checkout was started with is not enforced on that path. Menta's own human page does enforce it and shows a red "Over your limit by X" for exactly this case, so the branch exists because the case is reachable. On the model path the same payment goes through with no warning and nobody in the loop. A generic limit works at any store, and Menta's own instructions tell the model to ask for limits with room above the expected amount, so there is usually headroom to absorb an inflated payment.

The store is not enforced either. A limit locked to one store refuses a payment to a different merchant. A generic limit pays whatever merchant the payment names, and nothing compares that merchant with the store the checkout was started at.

There is a third item, which is about the documentation rather than the code. The README states that the model cannot pick which limit to pay with, and `SECURITY.md` states that no model tool approves a payment. Both are contradicted by the code shipped in the same repository.

A second path reaches the same place. A spending-limit request link can carry a checkout identifier, and approving that link pays the checkout immediately. The approval screen shows the budget, the amount and whether the limit is store-locked. It does not show the checkout, the store or the amount that the click is about to pay, and the confirmation appears only after the payment.

## What is withheld

The construction of the request link in the second path, and the runnable proof for the first. The first path is not a technique anyone needs to be taught, because a store already names its own prices and the defect is that the ceiling is not read. The second path is different: a link that pays a checkout the reader cannot see is a phishing shape, and naming how it is built would hand that shape to whoever reads the page. The property that fails is stated in full above.

## What is conditional, and who can settle it

Whether money actually moves above the ceiling depends on Crossmint, and the report said so plainly rather than overstating it. Three questions only Crossmint can answer: whether its browser agent ever raises a payment above the ceiling the run was started with, whether its payment execution enforces that ceiling when it receives the order reference, and how the merchant on an interaction is derived. If both the first and second are enforced on Crossmint's side, the amount part is defence in depth. The store part stands either way, because it is Menta's own comparison that is missing.

The finding is bounded by what is left on the limit, and it is not cross-user: it needs a store or a piece of text that influences a checkout the person started.

## What would close it

Refuse, or send to the user, when the payment exceeds the ceiling the checkout was started with, or when a generic limit is asked to pay a merchant other than the store the checkout was started at. The human page already has the comparison, so the fix is to use it on the model path too. Add one clause to the instruction the server writes for the model: pay only within what the person agreed, otherwise tell them.

For the second path, show the checkout, the store and the amount before approval, bind the link to the specific request it was created for, and pay only if that request is still the open one.

## How this page can be disputed

By the rules in [Publishing a finding, and disputing one](/disclosure): a commit that closes the path, a re-run that no longer reaches it, evidence that the run was flawed, or a checkable reason the finding sits outside what the run claimed. An assertion without one of those does not change this page, and it will be quoted here if it is made.
