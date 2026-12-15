# Social Media & LinkedIn Outreach

Unified inbox and outreach automation across Facebook/Instagram/WhatsApp
(`apps/api/src/social-media/`) and LinkedIn (`apps/api/src/
linkedin-outreach/`), each a separate connection/OAuth grant from Meta Ads.

**Social inbox:** `SocialConversation`/`SocialMessage` power per-conversation
assignment and response-time tracking. There is deliberately **no link from
a social conversation/comment to a `Lead`** yet — the message→lead→client
funnel renders as "unavailable" rather than a guessed number until that
linkage is built.

**WhatsApp:** QR-session-based connection (`whatsapp-qr/`). `@lid`-style JIDs
(WhatsApp's newer identifier format) broke name/avatar lookups until
`resolveRealJid` was added — if a contact's name/avatar looks wrong again,
check whether the JID is an `@lid` first.

**LinkedIn Outreach:** multi-account, each account with its own
Playwright-driven input queue (keyboard/mouse-level automation, not an API —
LinkedIn has no outreach API). **Sending is the fragile part** — real browser
automation, ToS/ban risk — this is distinct from the `linkedin` drafting
agent in the core pipeline, which only writes copy and never sends.

**Social Engagement Sync** (`social-engagement-sync.queue.ts`): exists but is
**deliberately unregistered** — the feature is intentionally hidden pending a
documented re-enable decision, not dead code. Do not delete or "clean up" as
orphaned without checking that decision first.

**Status note:** the LinkedIn multi-account input-queue fix is verified live;
a real first login through it has not yet been done.
