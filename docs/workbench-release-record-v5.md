# Workbench v5.0 release record

Status: **automated qualification complete; manual acceptance not performed.**

This record is for the local v5.0 qualification sprint. It does not authorise a main merge, production deployment or production configuration change.

## Repository state

- Branch: `claude/v5-integration`
- Verified integration SHA: `3134b8490e175b0bd37e42773f68cc0f2719e863`
- Branch protection (GitHub, verified by read-back): requires the `Workbench release gate` check from GitHub Actions (app 15368). Strict up-to-date checks, required reviews, admin enforcement, force pushes and deletions are off. `main` has no classic protection; its ruleset targets only the default branch.
- PR 38 (`Implement v5.0 Workbench shell`): still an open draft.

Merged this sprint, in order:

| PR  | Change                                                                                                |
| --- | ----------------------------------------------------------------------------------------------------- |
| 40  | Calendar day-prefill check no longer depends on the weekday (the test assumed one Sunday-start week). |
| 41  | Planning check reports server responses and console errors when a create is lost. Test-only.          |
| 42  | Contrast fixes: light-theme due-count text, dark-theme destructive text, phone inspector sheet role.  |
| 43  | Phone touch targets: 44px minimum on Workbench row links, calendar chips and tag checkboxes.          |

## Automated verification at 3134b84

- Workbench release gate, run locally on a fresh disposable database, twice: 91 passed, 0 failed each time.
- Typecheck, lint and Prettier: pass on the changed files.
- Unit tests (vitest): 43 files, 401 tests passed.
- Accessibility audit (axe-core, WCAG 2.2 AA tags and best practice, plus layout measurements), six pages x two themes x two viewports:
  - Axe violations: 0 across 24 runs (8 runs had violations before the contrast fixes).
  - Visible phone targets below 44 css px: 0. The unfocused skip link is clipped and off-screen, and it is 44px when focused.
  - Horizontal overflow at 390 px and at a 720 px (200% zoom) viewport: 0.
  - Keyboard Tab walk on desktop: no focus lost on Today, Plan, Tasks, Inspector and Calendar. On Notes, the one "lost" step is the end of the page: the next Tab returns to "Skip to content".
- Page errors during the audit: 0.

## Known open item

- **Planning check, intermittent.** The planning create check failed once in four local gate runs, with a timeout waiting for a saved task's title. The server logged no error, and the task was not saved. Repeated targeted reproduction did not reproduce it (unthrottled 20/20, 4x CPU throttling 15/15 and 6/6 early-submit, 8x throttling 3/3). The diagnostics in PR 41 are merged, so a recurrence will record the server response and console errors. **The root cause is not established.**

## Manual acceptance (owner only, not run)

Nothing in `docs/workbench-manual-acceptance.md` has been performed. Still open:

- Keyboard K1–K10 and screen reader S1–S9 (NVDA or VoiceOver).
- Motion M1–M5 with the operating-system reduced-motion setting on real devices.
- Contrast C1 checked with a contrast tool on the owner's displays (the automated axe contrast check passed).
- Touch on a phone (C2) and zoom (C3) on a real device.
- Android testing: deferred. No firewall change or LAN exposure was made.
- Orca: installed locally, not run.

## Release decision

**NO-GO for production.** Automated qualification passes at this SHA. The manual checklist is not performed, and the planning-check root cause is open. A production release needs explicit owner authorisation after the owner's manual checks.
