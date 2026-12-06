# Forest and Stone design system

PersonalHub v4.0 uses one visual identity across all nine modules. The implementation lives in `app/globals.css`, `tailwind.config.ts`, `app/font-faces.ts` and the shared components under `components/`.

## Colour

Tokens are HSL triplets used through `hsl(var(--token))`.

| Token                | Value     | Use                                         |
| -------------------- | --------- | ------------------------------------------- |
| `--background`       | `#F1F3EE` | Canvas                                      |
| `--card`             | `#FFFFFF` | Surfaces                                    |
| `--foreground`       | `#24342C` | Primary text                                |
| `--muted-foreground` | `#5E6B62` | Secondary text                              |
| `--accent`           | `#E3EAE1` | Hover and selection                         |
| `--primary`          | `#346B50` | Primary action, focus, today and completion |
| `--control-border`   | `#7F8E83` | Control edges (3:1 or better on canvas)     |
| `--border`           | `#D8DED5` | Decorative hairlines only, never controls   |
| `--destructive`      | `#B43D38` | Overdue and destructive actions             |
| `--warning`          | `#8A601C` | Due soon                                    |

Dark theme has its own values in the `.dark` block. Contrast is enforced by `tests/design-tokens.test.ts`.

## Typography (Treatment B)

- **Newsreader** (`font-display`) for page titles, section headings, note titles and excerpts, and the timeline day headings.
- **IBM Plex Sans** (`font-sans`, the default) for lists, controls, navigation and body text.
- Both fonts are self-hosted from `app/fonts/` under the SIL Open Font License, with licence texts beside them.

## Layout conventions

- **List first.** The primary content comes before any creation form. On wide screens (`xl`, or `lg` for Tags) a create or edit form sits in the right column and stays sticky while the list scrolls. On narrow screens it follows the list.
- **Contextual editing.** Editing uses `?edit=<id>`. Edit links jump to `#editor`. Tasks use a bottom sheet on mobile and a right column on desktop.
- **Filters** wrap in the list column rather than truncate selects.
- **Chronology.** Timeline and the calendar agenda group by day, oldest first.
- **Touch targets** are at least 44px on mobile (`min-h-11`), with 32px on desktop where the pointer is precise.

## Interaction conventions

- **Focus** uses a 2px `ring-ring` outline on every interactive element. Forced-colours mode is handled in `globals.css`.
- **Destructive actions** need a second step. Deletion asks for confirmation inside the editor or next to the item.
- **Dialogs** use the native `<dialog>` with focus return to the opener. Escape belongs to the open dialog, so it never closes the task editor underneath.
- **Keyboard**: Cmd+K (macOS) or Ctrl+K opens the command palette. Single-key shortcuts are optional, off by default, and never act while typing.
- **Status** colours: overdue uses the destructive token, and priority and status badges keep a text label so colour is never the only signal.
- **Motion**: there is no animation. Buttons and inputs change colour on hover and focus, and nothing moves, so the interface has no reduced-motion query.

## Components

`PageHeader`, `ListSection`, `MobileSectionsProvider` with `MobileToolbar` and `MobilePanel`, `DeleteControl`, `EditTaskBehavior`, `CommandPalette` and `PaletteTrigger`, `QuickCapture`, and the `ui/` primitives (`Button`, `Card`, `Input`, `Select`, `Badge`).
