# inventory-api

## Agent skills

### Issue tracker

Issues are tracked as local markdown files under `.scratch/<feature>/`. See `docs/agents/issue-tracker.md`.

### Completed features

A spec or ticket with `Status: done` is history. Read it only when the user asks for it; take the current behavior from the code, `README.md`, `GLOSSARY.md` and `docs/adr/`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Ticket workflow

After you implement a ticket, it waits for the user's review. Do not mark it done or close it, even if a skill (for example `/implement-spec`) says to resolve it. Do not commit the ticket's changes until the user confirms the review passed, even if a skill (for example `/implement`) says to commit.

Mark a ticket done only when the user says the review passed. Then:

1. Commit all uncommitted changes for the ticket.
2. Local markdown tracker: set `Status: done` in the ticket file, commit that change, then push the commits.
3. GitHub Issues: push the commits first, then close the issue.

Commit messages: English, Conventional Commits. Name the ticket in each of its commits: for a local ticket, its number and slug (for example `01-register`); for a GitHub issue, its issue number (for example `#12`).
