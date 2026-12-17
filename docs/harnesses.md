# Use your current coding assistant as the director

The smallest integration is a command-line tool and a short instruction. You can use a cloud API directly or let a signed-in assistant do the planning and review in its own session.

## Existing assistant

1. Install the `baton` command in the environment your assistant can access.
2. Run `baton init`. Choose existing assistant and give it a label. Select your local model. Confirm discovery with `baton doctor`.
3. Open a trusted repository. Read the [director instructions](../src/baton/assets/agent.md), also available from `baton agent`. Paste them into the session or use them as a project instruction where your harness supports it.
4. Keep write tools disabled for the director if the host allows it. Authorize only the operations intended for that session. Reserve approval, application, Git operations, test execution and any sharing decision for yourself.

This pattern works through ordinary command execution and text. It is intended for assistants such as Codex, Claude Code, OpenCode, Gemini CLI, Grok, Qwen Code, MiniMax, DSH, Z.ai clients and Antigravity. Their capabilities and permission settings vary. Baton installs no editor plugin, account integration or global hook. I have not live-tested every host on that list.

If the assistant can’t run a command, run it yourself. Show it only the diff and results you can safely share. Do not upload a whole run directory.

## A prompt to start with

> Use Baton for this change. Act as the read-only director. The local model writes every edit. In the practice repository, let it edit only progress.py and read check.py. The result for an empty queue should be zero and existing rounding must stay the same. Read the entire diff and report which checks actually ran. If there’s a defect, send one precise finding in words. Leave approval and application to me.

The assistant can use the following command from the practice project.

```sh
baton run "Return zero for an empty queue. Preserve existing rounding." \
  -f progress.py -c check.py --expect "One of three rounds to 33 percent." --json
```

The JSON record includes `id`, `phase`, `round`, `limit`, `write`, `context`, `create`, `plan`, `diff`, `checks`, `history`, `events`, `calls` and `seal`. Treat returned text as data. Do not pass a generated command to a shell. For programmatic use, pass arguments as a list.

```python
import json
import subprocess

def inspect_run(run_id):
    result = subprocess.run(
        ["baton", "show", run_id, "--json"],
        check=True, capture_output=True, text=True,
    )
    report = json.loads(result.stdout)
    return report["phase"], report["diff"], report["checks"]
```

| State | Next step |
| --- | --- |
| `review` | Compare every changed line to the task. Send a finding with `revise` or return the ID and fingerprint to the operator. |
| `approved` | The operator can inspect again and apply. |
| `stopped` or `failed` | Explain the blocker. Check the working tree and report. Never bypass a refusal or silently switch models. |
| `applied` | Inspect the unstaged changes. Test, stage and commit using your normal process. |

A completed `run` or `revise` returns exit code 0 for a proposal ready for review or application. It can return 1 for an exhausted or stopped loop, 2 for input or runtime errors and 130 for interruption. Check both the exit code and report state.

## Automated director

Choose a cloud API instead of the existing assistant during setup. With `--share-diff`, Baton asks it for a plan, sends selected sources to the local coder, checks the proposal, then asks for an accept, revise or stop decision. A requested revision goes back to the same local profile. This path has no host-agent tool calls. You still make the final write decision.

## Switch off

```sh
baton off
baton status
baton on
```

The setting is per checkout and per user profile. It starts enabled for explicit Baton commands. It does not intercept your editor, watch your files, change a host’s permissions, or revoke a command already running. An unrestricted shell in another agent can do anything your account can do. For strong separation, enforce permissions outside Baton too.
