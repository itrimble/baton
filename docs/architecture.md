# How a handoff works

```mermaid
sequenceDiagram
    actor You
    participant D as Director
    participant B as Baton
    participant L as Local model
    You->>B: Task, write scope, read-only context and optional checks
    B->>B: Pin a clean Git commit
    B->>D: Goal, criteria and paths
    D-->>B: Plain-language plan
    loop Within the selected round limit
        B->>L: Plan, scoped text and previous findings
        L-->>B: Exact replacements
        B->>B: Rebuild the patch and verify
        B->>D: Proposed diff and check summaries
        D-->>B: Accept, revise or stop
    end
    B-->>You: Diff, checks, run ID and fingerprint
    You->>B: Apply this approved proposal
    B->>B: Recheck the commit and working files
    B-->>You: Unstaged working tree change
```

In API mode the director receives the task and filenames for planning. During review it also sees the plan, full diff and check summaries. It has no file tools. Sharing requires `--share-diff` each time. In external mode the harness supplies the task and criteria directly, reads the report and decides whether to ask for revisions. The operator records approval separately.

## The boundaries in code

| Module | What to inspect |
| --- | --- |
| [setup.py](../src/baton/setup.py) and [models.py](../src/baton/models.py) | Provider selection, local discovery, credentials by environment variable name, transport and completion validation |
| [relay.py](../src/baton/relay.py) | Director and coder prompts, bounded review rounds, history and explicit decisions |
| [rules.py](../src/baton/rules.py) | Exact response shapes, allowed paths, duplicate fields, ambiguous edits, content limits |
| [repository.py](../src/baton/repository.py) and [checks.py](../src/baton/checks.py) | Compare committed bytes, generate patches, validate syntax and optionally execute one user-supplied check |
| [store.py](../src/baton/store.py) | Per-repository lock, private profile, atomic journal writes |
| [terminal.py](../src/baton/terminal.py) and [report.py](../src/baton/report.py) | Terminal, JSON and standalone HTML views |

The relay accepts text edits only from the local role. Each edit names a writable file and gives exact old and new text. It must match once, including overlapping occurrences. The existing candidate stays intact when an edit fails. Later edits in one response see earlier ones in that response. A revision sees the current candidate. The patch always compares the result against the original commit.

Baton sends failing diagnostics back to the local worker. The API director sees a patch only after the requested checks pass. A malformed answer can consume a round. A connection failure stops the run. A failed or exhausted proposal cannot be applied.

The approval fingerprint covers the project, base, run, task, scope, selected models, plan, candidate text, diff, checks, check command hash and round. A revision invalidates a previous approval. On apply, Baton checks the base and working tree and reconstructs the diff from the allowed file map. It neither executes a model-provided patch command nor commits the result.

## What a replay contains

The offline report embeds the original timeline, final diff, checks, token counts when available and a digest of each completed reply. It does not record a stream of internal model reasoning. It cannot execute a handoff or approve it. Intermediate rejected responses are summarized. The final patch appears when the timeline reaches its own round. Read [SECURITY.md](../SECURITY.md) before sharing any report.
