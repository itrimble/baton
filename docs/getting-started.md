# From download to your first handoff

Baton runs in a POSIX terminal on macOS or Linux. Start with a trusted repository, Python 3.11 or newer, and Git. For real work, load a local coding model with an OpenAI-compatible Chat Completions endpoint. There’s no model bundled in the download.

## Pick an installation

| Method | Command |
| --- | --- |
| [Single file](https://baton.remnantsecurity.com/baton.pyz) | `python3 -I baton.pyz demo` from the download directory |
| uv | `uv tool install git+https://github.com/itrimble/baton.git` |
| pipx | `pipx install git+https://github.com/itrimble/baton.git` |
| From Git | Clone, then run `python3 -I scripts/try.py demo` from the checkout |

Here’s the plain Python route if you prefer to keep an environment yourself.

```sh
git clone https://github.com/itrimble/baton.git
cd baton
python3 -m venv .venv
. .venv/bin/activate
python -m pip install .
baton --version
baton demo --dashboard
cd ..
```

The downloadable archive uses the standard library. Compare its hash with the [published checksum](https://baton.remnantsecurity.com/baton.pyz.sha256) using `shasum -a 256 -c baton.pyz.sha256` or `sha256sum -c baton.pyz.sha256` in that folder. For a single terminal session, a shell function lets you use the shorter commands below.

```sh
# Run from the folder containing the verified download.
BATON_FILE="$PWD/baton.pyz"
baton() { python3 -I "$BATON_FILE" "$@"; }
```

A separate agent shell may not inherit that function. Install the command with uv or pipx for cross-terminal use. Upgrade with `uv tool upgrade baton-agent-harness`, `pipx upgrade baton-agent-harness` or a newly verified archive. A source checkout can use a reviewed Git tag or commit.

## Pick the director first

Run `baton init`, or just `baton` in a new interactive terminal. You choose the cloud side first. Baton never asks you to paste a key.

| Selection | Model field | Key variable |
| --- | --- | --- |
| Existing assistant or manual review | Label for your assistant, such as `codex` | None |
| [OpenAI](https://platform.openai.com/docs/api-reference/chat/create) | A Chat Completions model ID you can use | `OPENAI_API_KEY` |
| [Anthropic](https://platform.claude.com/docs/en/api/messages/create) | A Messages model ID | `ANTHROPIC_API_KEY` |
| [Gemini](https://ai.google.dev/gemini-api/docs/openai) | A model available through the OpenAI-compatible API | `GEMINI_API_KEY` |
| [DeepSeek](https://api-docs.deepseek.com/) | A Chat Completions model ID | `DEEPSEEK_API_KEY` |
| Other compatible API | A model ID and your provider’s HTTPS API base | `BATON_CLOUD_KEY` or your chosen variable name |

An assistant label identifies who directs the work. It does not log into, launch or change the permissions of a host application. [Connect your harness here.](harnesses.md)

For an API director, set the variable in your shell with your normal secret manager. The variable name is the only credential information stored in the profile. You control provider selection and billing. Use a model that can return strict JSON. Built-in providers use fixed base URLs. Compatible mode takes an HTTPS base including any version segment, without `/chat/completions`, embedded credentials or query parameters.

## Then pick the local coder

| Local server | Suggested API base |
| --- | --- |
| [Ollama](https://docs.ollama.com/api/openai-compatibility) | `http://127.0.0.1:11434/v1` |
| [LM Studio](https://lmstudio.ai/docs/developer/openai-compat) | `http://127.0.0.1:1234/v1` |
| llama.cpp | `http://127.0.0.1:8080/v1` |
| Other | Your loopback Chat Completions base |

Start the server and load a model before discovery. The wizard requests `GET /models` and offers the returned IDs. Choose the number for your coding model. You can also type the ID if discovery fails. For generation Baton uses `POST /chat/completions`, a system message and one user message, without streaming or tools. Use a separate environment variable for a local token if required.

`baton doctor` lists the configured pair, confirms required variables exist and looks up the selected local ID. It makes no cloud API request and does not prove inference works. A server may support generation without listing its models. In that case, use the explicit ID and expect the discovery warning.

Noninteractive examples follow. Replace model IDs with IDs from the servers you control.

```sh
baton init --provider harness --cloud-model codex \
  --server ollama --local-model "$LOCAL_MODEL"
```

```sh
baton init --provider compatible --cloud-url "$DIRECTOR_HTTPS_BASE" \
  --cloud-model "$DIRECTOR_MODEL" --cloud-key-env BATON_CLOUD_KEY \
  --server other --local-url http://127.0.0.1:8080/v1 --local-model "$LOCAL_MODEL"
```

Existing profiles need interactive confirmation or `--replace`. A profile applies across projects. To isolate profiles, set `BATON_HOME` to a dedicated absolute directory outside the checkout. Keep it consistent in every shell using that run. Your key values belong outside the profile.

## Run in a practice repository

Start in a writable directory outside Git. `example` creates one new directory, initializes a local repository with a single starter commit and prints the exact handoff command. It never calls a model. Use a new folder for another attempt.

```sh
baton example baton-sample
cd baton-sample
baton status
python3 -B check.py
```

The example starts with a divide-by-zero error. In external mode, run

```sh
baton run "Handle an empty queue without changing rounding." \
  --file progress.py --context check.py \
  --expect "Return zero when the total is zero." --dashboard
```

For an API director, append `--share-diff` to the run command. **This shares the task, criteria, file paths, patch and check summaries.** Diffs can reveal private code and surrounding lines. Review the [data boundaries](../SECURITY.md) first. Each revision requires the same explicit consent.

Another terminal in the same repository can run `baton watch`. A finished run is available in several formats.

```sh
baton list
baton show
baton show --json > ../handoff.json
baton show --html > ../handoff.html
```

Keep reports private. The HTML file opens offline in a browser. Use Replay, step through events, inspect the diff, read the check results or switch to model calls. Check results show exactly what Baton ran.

## Review, revise and apply

A manual handoff pauses at `review`. If something is wrong, use `baton revise RUN_ID "The empty queue still raises an error. Keep all other rounding behavior."` with the actual ID. A revision counts against the same budget of three replies by default. Change the budget with `--rounds` from 1 to 5 at the start.

If the patch is correct, use the command printed by `baton show`. The command shapes are below. Replace the example fields with the actual values.

```text
baton approve RUN_ID --confirm FINGERPRINT
baton apply RUN_ID --confirm FINGERPRINT
```

An automated director can move a passing patch to `approved`. You still run `apply` yourself. The 12-character fingerprint is a confirmation aid for one proposal. It is not a password. Check the result with `git diff`, `git status --short` and `python3 -B check.py`. New files appear as untracked. Baton never commits an applied change.

## Add an optional test

By default Baton verifies the Git patch and checks supported syntax. For code you trust, add `--check "python3 check.py" --trust-checks`. This runs your command on the patched tracked files before review, with your user privileges. Baton can retry after a failure. Repeat the exact command and both flags on revisions. If the code is unfamiliar, inspect it first and run tests independently in a sandbox.

## When something stops

| Symptom | What to check |
| --- | --- |
| Model list empty | Confirm the server is running, the API version is in the base URL and the correct model is loaded. |
| HTTP 401 or 403 | Check the variable name and account permissions. Never paste the value into a report. |
| HTTP 429 or 503 | Check provider quota or local capacity. Baton leaves your working files alone on a failed call. |
| Truncated reply or invalid edit | Narrow the task, include a smaller file or try a coder that reliably returns JSON. |
| Patch no longer matches | Review your own changes first. Start another handoff against the new commit. |
| Profile or command changed | Restore the original configuration and check command or start another run. |
| No history | Use the same checkout root and `BATON_HOME`. A moved project has a different history key. |
| Off | `baton status` shows the repository setting. Only switch it on when you intend to resume. |
| Need to stop | Interrupt the foreground run. Review saved state with `baton list` and `baton show`. An interrupted draft cannot apply itself. |
