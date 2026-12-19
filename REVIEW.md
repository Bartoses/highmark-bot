# Review instructions

A merge to `main` goes straight to production (Railway), where real guests, staff and money are involved. Failure in this repo
means one of these, and each is always Important:

- A real guest or staff member gets an email or text they shouldn't (wrong person, duplicate, test copy, ignored unsubscribe or STOP).
- Contact consent is set without a real choice (`opted_in` / `email_marketing_consent` default to TRUE in the schema).
- A guide or a location-scoped phone sees another person's phone number, or money / booking source / discounts that are managers only.
- Guest personal data shows on a public page, a log line or a committed file (this repo is public).
- Booking, revenue or payment numbers come out wrong (double-counted rows, cancelled/rebooked rows counted, cents vs dollars).
- Test code that writes to the live databases or queues outbound messages without the `TEST_MODE` guard.
- A secret or key printed, logged or committed.

How to report:
- A claim about behavior needs a file and line as evidence.
- If a bug is part of a pattern, say so, so every case gets fixed.
- When booking data is parsed from FareHarbor, check both the wrapped (`raw_payload.booking`) and unwrapped shapes.
- When the morning text or Guide app changes, check managers-only fields stay hidden for guides and scoped phones.
- Skip lockfiles, snapshots and anything CI already checks.
- Style and naming are a Nit. Report five of those at most.
