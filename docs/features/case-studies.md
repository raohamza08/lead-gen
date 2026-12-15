# Case Studies

`apps/api/src/case-studies/` — operators submit real client results, reviewed
by the `case_study_review` agent for niche fit and email-ready wording before
being usable as outreach "Proof."

**Why it matters to outreach:** email #3 of the 5-email sequence ("Proof") is
the first email allowed to name the company as the "who" behind a result —
if no `CaseStudy` rows exist for a niche, the drafting prompt is instructed
to write an observational pattern instead of inventing a number, never to
fabricate a result.

**Status:** live, triggered from Settings when an operator adds one.
