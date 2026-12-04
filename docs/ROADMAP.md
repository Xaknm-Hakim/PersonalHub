# Roadmap

> Current baseline: authenticated single-owner application, PostgreSQL-backed domain services, versioned scoped API, project and tag workflows, one-way Google Calendar projection (manual and, from v3.3, automatic), and documented deployment/backup operations. The v3 platform and Calendar boundaries are described in [PLATFORM-V3.md](./PLATFORM-V3.md).

## Implemented product foundation

- Dashboard
- Tasks
- Assignments
- Notes
- Projects
- Timeline
- Calendar
- Docker support for daily local usage
- Local backup/export scripts
- Calendar month navigation
- Assignment categories
- Project filters and sorting
- Project Dashboard summary
- Basic Project Timeline and Calendar milestones
- Owner authentication and scoped API tokens
- Versioned planning, capture, and task API operations
- Manual one-way Google Calendar projection for eligible dated tasks and assignments
- Automatic one-way Google Calendar synchronization after relevant task and assignment changes (v3.3)
- Containerized PostgreSQL runtime and documented backup/restore workflows

## Remaining and future work

- Improve inline action feedback and deliberate delete confirmations
- Expand browser integration coverage
- Recurring tasks
- Weekly report
- Search improvements
- Project search
- Project export
- Inbound (Google-to-PersonalHub) Calendar synchronization only after its semantics and operational requirements are designed
