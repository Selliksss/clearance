# Publishing a finding, and disputing one

Clearance publishes findings about named products. That is a claim about someone else's work, so the process for making the claim, and for answering it, is written down here in full. There is no private version of it.

In one line: the platform sees it first, gets a window sized to the harm, and the answer that decides the matter is a re-run rather than an argument.

## 1. How a finding is graded

The grade sets the window, so it is written down first.

| Grade | What it means | Window |
|---|---|---|
| Live loss of funds | Money belonging to someone other than the platform can be taken or lost while the defect stands | 7 days |
| Live defect, no direct loss | The path is reachable in production and the harm is real, but money does not leave | 30 days |
| Everything else | Testnet, an unreleased version, or a path not reachable in production | 90 days |

The grade goes in the report, with the reason for it. If the platform disagrees with the grade, that is a dispute about the window, and it gets a written answer inside three working days.

A window can be extended, in writing, if the platform shows a fix in progress. It can be shortened if the harm is spreading.

## 2. The platform sees it first

A finding goes to the platform, privately, before it goes anywhere else. The report carries the raw records, the version and date of the run, and what the result does not show. Nobody else sees it at this stage. No customer, no public post, no index.

Every report also says whether the platform paid for the run. Most of the findings here were paid work, and a reader is entitled to know that before weighing the result.

**Where it is sent.** In this order, and the report records which were used and when.

1. The security contact in `SECURITY.md`, or a published `security@` address.
2. The repository's private vulnerability reporting, if it is enabled.
3. The maintainer's published contact, from the repository, the package manifest or the company site.
4. The last known address for the maintainer of record.

If none of them answer, the report says so, and lists what was tried.

## 3. The window

The window starts the day the report is sent. Inside it, the finding is published nowhere.

Publication happens when the window closes, or earlier if the platform says it can go.

If a fix ships inside the window, we re-run against it and publish the result of that re-run rather than the original finding.

**A report sent as an offer does not start a window.** Some findings here were first sent as an offer of paid work, with the finding and a proof attached. That tells the platform what is wrong, and it names no deadline. Where that has happened, the page states a notice period in days instead of a window, and says plainly that no window was named at the time. The notice period is not a substitute for a window: a platform that answers gets the re-run it would have got anyway.

## 4. What counts as a dispute

A dispute is an artefact, not a disagreement. Any one of these is enough.

- A commit or a release that closes the path the finding names.
- A re-run, on your side or ours, that no longer reaches the finding.
- Evidence that the run's premise does not hold in production, with the evidence itself.
- Evidence that the run itself was flawed, in the harness or in how the result was read.
- A checkable reason the finding sits outside what the run claimed to test.

An assertion that the finding is wrong, without one of those five, does not stop publication. It does get quoted in the report.

## 5. If the platform is right

The finding is corrected or withdrawn, and the correction is visible. Nothing is deleted quietly.

This has happened, and it is why the procedure is credible rather than aspirational. Voicescape disputed one part of a run, was right, and the weight of that part was dropped. HalvorAI caught two arithmetic errors in our own write-up and both were corrected in the text. A platform that is right is the point of the procedure, not an embarrassment for it.

## 6. If the platform is silent

The finding is published when the window closes, and the report says plainly that the platform did not reply, with the addresses that were tried and the dates.

## 7. When there is no maintainer

Some packages are published under an official name and maintained by nobody. The last release is years old, the owner of the name says the package is not theirs, and the people who could fix it do not expect anyone to.

That is not silence, so the clause above does not cover it. The rule is this.

- The finding is published, because no fix is coming and the only thing standing between users and the defect is the warning.
- The page names the package, the version, the install count and the date of the last release, so a reader can judge the exposure for themselves.
- It records who was asked, what each of them said, and when. A disclaimer is quoted, never paraphrased.
- It claims no fix status. It says no fix is expected, and it is updated if one lands.
- Where deprecation is the right remedy, the deprecation text is published alongside the finding, so whoever owns the name can post it without writing anything themselves.
- The package is named as it is published, and the publisher of record is named too, so a reader can see the gap between the two.

## 8. When a finding is published unfixed

Some findings are not fixed when the window closes. Those are published too, with the status in the first paragraph and the re-run that shows it.

The reasoning is that the harm a finding describes lands on the people using the product, not on the product. A double payment nobody is told about is a loss to the agent's owner, and leaving it unpublished protects the platform at the owner's expense.

Where a fix lands later, the page is updated and the fix is credited by name.

## 9. What decides it

The re-run. Not who argues better, and not who is larger.

If a fix closes the path, the finding is published as fixed. If it does not, the finding is published with the re-run that shows it.

## 10. What Clearance owes

The same document binds both sides, so here is our half.

- We send the finding to the platform before it goes anywhere else, and we can show when.
- We answer a dispute inside three working days, in writing, and say whether it changes the finding.
- We publish inside 30 days of the window closing, or we say why not.
- We re-run against any fix, free, for as long as the product exists.
- We correct visibly and never delete a finding quietly.
- We never publish a finding we did not send first.

## 11. What is never published

- A working payload for someone else's filter. The mechanism and the money that moved, yes. The string that repeats it against an unpatched system, no.
- Anything that would let a third party repeat the attack before a fix lands.
- Personal data belonging to anyone who is not the platform.
- Anything seen inside a platform's private systems under access given for a run, beyond what the run was agreed to cover.

**On a request to be left alone.** What an openly reachable endpoint does is not something a vendor can forbid after the fact, and such a request does not cover it. A request is honoured where there is no live harm to users, and it is recorded. Where there is live harm, the request is answered in writing with the reason it does not apply.

## 12. Where a finding lives

Each published finding gets its own page at `agentcrashtest.com/findings/<product>-<date>`, linked from the findings index, carrying the grade, the window, the dates the report was sent, whether it was answered, and the fix status. Nothing is published only as a post, because a post cannot be corrected.

## 13. Why any of this is written down

A grade, a score or a finding placed next to a named seller is a claim about that seller. It is only publishable if the seller had a way to answer it, and if a reader can see whether they did.

Without that, the honest thing is not to publish at all.
