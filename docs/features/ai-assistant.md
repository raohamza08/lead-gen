# AI Assistant

A Gemini-powered in-dashboard chat assistant (`apps/api/src/ai-assistant/`)
that can search and answer across other modules' live data — Email Hub,
Social Media, global `search`, and Upwork Proposal Writing — by importing
those modules directly rather than duplicating their logic.

Shares the same key-rotation/cooldown-aware Gemini client as Upwork Proposal
Writing (`UpworkProposalWritingModule`'s exported `GeminiClient`) instead of
instantiating a second one.

**Status:** live as of 2026-10-21.
