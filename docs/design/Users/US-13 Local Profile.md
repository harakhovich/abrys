---
title: "US-13 Local Profile"
tags: [abrys, story, profile, onboarding]
status: accepted
related: ["[[Onboarding Screen]]", "[[Schema — Profile and Settings]]", "[[ADR-013 Local Profile in MVP, Accounts in 2.0]]"]
updated: 2026-10-30
---
# US-13 Local Profile

**As** a new user, **I** create a local profile on first launch (name and language) without a password or server **so that** I can start learning right away.

**Acceptance criteria**
- AC1: first launch → [[Onboarding Screen]], name is required and language defaults from the system (ru/en/cs, otherwise English).
- AC2: profile is a single `learner_profile` row in local SQLite; no passwords, emails, or network calls.
- AC3: `remote_account_id` = NULL — hook for linking to a future account ([[Roadmap]]).
- AC4: the name is editable in Settings → Profile; "Delete account" asks for confirmation, removes local data, and returns to onboarding.
- AC5: relaunch opens the last chat without any sign-in screens.

---
Related: [[Onboarding Screen]] · [[Schema — Profile and Settings]] · [[ADR-013 Local Profile in MVP, Accounts in 2.0]] · ↑ [[Home]]
