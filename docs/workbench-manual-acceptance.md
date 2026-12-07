# Workbench manual keyboard and screen reader acceptance

Status: **not performed.** No manual keyboard or screen reader check has been run for the v5.0 Workbench. The automated checks in `scripts/workbench-browser.mjs` cover focus, names and motion in a browser. They do not replace the checks below.

Record each item as Pass, Fail or Not run, with the browser, screen reader and version used. Use a light and a dark theme, and a desktop width (1440 px) and a phone width (390 px) where the item asks.

## Setup

- Use the disposable visual dataset (`scripts/seed-visual-dataset.ts` on `personalhub_visual`), not production data.
- Screen readers to use: NVDA with Firefox or Chrome on Windows, and VoiceOver with Safari on macOS and iOS. Record which one.
- Keyboard only: unplug or ignore the pointer for the keyboard items.

## Keyboard

| #   | Check                                      | Pass when                                                                                                                                         |
| --- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| K1  | Tab order on Today, Plan, Tasks and Notes  | Focus moves in visual order. Every control is reachable. No focus is lost.                                                                        |
| K2  | Command palette (shortcut shown in the UI) | Opens focused on the search field. Up and Down choose, Right reaches a task's actions, Enter runs, Escape closes and returns focus to its opener. |
| K3  | Global capture                             | Opens with the title focused. Escape closes it unless a save is in flight. Focus returns to its opener.                                           |
| K4  | Inspector on desktop                       | Opens from a row with Enter. Focus moves to its heading. Escape closes it and focus returns to the row.                                           |
| K5  | Inspector on phone (modal sheet)           | Focus stays inside the sheet. Tab does not reach the page behind it. Escape closes it and focus returns to the row.                               |
| K6  | More sheet and mobile navigation           | All modules are reachable. Escape closes the sheet.                                                                                               |
| K7  | Undo toast                                 | Reachable by Tab after the action that created it. Undo activates by Enter. The toast does not trap focus.                                        |
| K8  | Planning Desk                              | Plan, Unplan, Day before, Day after and Other day work by keyboard only. The date field accepts typed dates.                                      |
| K9  | Single-key shortcuts                       | Ignored while typing in any field, select or editor. Work when no field has focus.                                                                |
| K10 | Browser back and forward                   | Move between closed and open inspector states and between days on the Plan page.                                                                  |

## Screen reader

| #   | Check                       | Pass when                                                                                                                   |
| --- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| S1  | Page titles and landmarks   | Each workspace announces a meaningful title. The main region, navigation and dialogs are announced.                         |
| S2  | Inspector and sheet names   | The dialog announces the item it shows (for example "Task: …").                                                             |
| S3  | Buttons and links           | Every control has a name that says what it does and which item it acts on (for example "Plan Draft essay for Tue 8 Dec").   |
| S4  | Status announcements        | Saved changes, failed saves and undo results are announced once, in a polite live region. Errors are announced assertively. |
| S5  | Palette results             | The result count and the selected result are announced. Result type and context are read.                                   |
| S6  | Planning Desk               | Each day's planned and due counts are read. Overdue rows are announced as overdue, not by colour alone.                     |
| S7  | Forms                       | Labels are read for every field. Required fields and validation messages are read on submit.                                |
| S8  | Mobile background isolation | With the sheet open, the screen reader does not read the page behind it.                                                    |
| S9  | Tables and lists            | Rows are announced as list items with their status and dates.                                                               |

## Motion and preferences

| #   | Check                            | Pass when                                                                     |
| --- | -------------------------------- | ----------------------------------------------------------------------------- |
| M1  | Motion setting: System           | Follows the operating system's reduced-motion setting.                        |
| M2  | Motion setting: Standard         | Transitions play. Reduced motion does not override Standard.                  |
| M3  | Motion setting: Off              | Transitions are instant, and the setting survives a reload.                   |
| M4  | Reduced motion from first render | With the operating setting on, no transition plays on first paint.            |
| M5  | Interrupted transitions          | Opening and closing the inspector quickly leaves no stuck or half-open state. |

## Contrast and touch

| #   | Check                                      | Pass when                                                                                        |
| --- | ------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| C1  | Text and controls in light and dark themes | Meet WCAG 2.2 AA contrast for text and focus indicators. Check with a contrast tool, not by eye. |
| C2  | Touch targets on phone                     | Interactive controls are at least 44 by 44 CSS pixels.                                           |
| C3  | Zoom to 200 percent                        | No loss of content or horizontal scrolling in the main workspaces.                               |

## Sign-off

| Reviewer | Browser and screen reader | Date | Items failed | Notes |
| -------- | ------------------------- | ---- | ------------ | ----- |
|          |                           |      |              |       |
