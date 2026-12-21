---
title: "Onboarding Screen"
tags: [abrys, ux, onboarding]
status: accepted
related: ["[[US-13 Local Profile]]", "[[Model Settings (UX)]]"]
updated: 2026-12-21
---
# Onboarding Screen

On first launch there is no sign-in ([[US-13 Local Profile]]). The flow has two screens:
```
┌──────────────────────────────────────────────┐
│                   [ app icon ]                │
│                                               │
│                  Abrys                   │
│       Get unstuck on what you’re reading.     │
│  Ask questions, jump to the source, and       │
│  explore side questions without losing place. │
│                                               │
│  [               Get started                ] │
└──────────────────────────────────────────────┘
                    ↓ Get started
┌──────────────────────────────────────────────┐
│  ← Back                                       │
│                                               │
│                 Your profile                  │
│     All your data is stored on this computer. │
│                                               │
│       What’s your name?                       │
│       [ Your name                         ]   │
│       Interface language                      │
│       [ English                           ▾ ] │
│                                               │
│  [                Continue                  ] │
└──────────────────────────────────────────────┘
```
The welcome screen uses a fixed dark full-window layout, the product icon, a serif title, and a full-width pill button at the bottom. Get started opens the profile screen; Back returns. The profile screen is the future home for sign-up. The interface language starts from the system language when it is ru, en, or cs, otherwise English. Changing the picker updates both screens immediately.

Model connection and project creation are not part of the current onboarding. Delivery style and direction remain stored profile defaults, but onboarding does not collect them and the tutor prompt does not use them. `socraticLevel` is an inactive legacy field. Its stored value is not a user selection, it has no UI behavior, and the tutor prompt does not use it.

---
Related: [[US-13 Local Profile]] · [[Model Settings (UX)]] · ↑ [[Home]]
