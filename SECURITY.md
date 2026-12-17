# Trust boundaries and reporting

Baton is designed for trusted local Git repositories on a single-user machine. Review code before executing it. A local model, a remote director, a project file or a test can all produce misleading output.

## What is sent

| Destination | Data |
| --- | --- |
| Existing assistant | Baton does not call a cloud API in this mode. Anything the assistant reads, including the task and reports, is subject to its own tools and policies. |
| API director | With `--share-diff`, planning receives the task, criteria and path lists. Review receives the task, plan, **full diff** and check summaries. Patches can include unchanged context and private source. Raw check logs are omitted from the API review packet. |
| Local coder | Task, plan, allowed file contents, file roles, current proposed edits and feedback. Failing checks can include a short log excerpt. A loopback server can forward requests elsewhere. Verify who operates it. |
| Local disk | The private profile holds model IDs, endpoints and variable names. Run files can contain full writable file contents, patches, test output, task text and local paths. Treat them as source code. |

Baton has no usage telemetry. The website hosts its own scripts, fonts and videos. GitHub Pages handles normal web requests. Provider usage, data retention and charges are controlled by your provider.

## Before using private code

- Keep keys in environment variables set by a trusted process. Never put credentials in prompts, model IDs, URLs, filenames or check arguments. Use separate local and cloud variables. Only connect to endpoints you trust.
- Keep `~/.baton` or your absolute `BATON_HOME` outside project folders. Give it mode 700. Run files are written with private permissions. Baton leaves them there for review. Remove sensitive reports and obsolete profiles according to your own retention rules.
- Inspect JSON and HTML exports before sharing. They omit the profile URLs and absolute checkout field but still include code, diffs, model names, check output and text you provided. Local paths may appear within that content.
- Detection of likely secrets and code-like director replies is heuristic. It cannot prove authorship, prevent every disclosure or stop prompt injection. The local model is the only role with an edit response schema. Independently inspect what it returns.
- Use a trusted checkout, Git configuration, PATH and toolchain. Do not run against a repository that another process can modify concurrently. Baton checks the commit and selected bytes again at application, but cannot lock out arbitrary changes by other programs.
- The printed fingerprint guards against accidental approval of a different proposal. Anyone with the ability to edit private state or run arbitrary commands as your user can bypass the operator boundary. Restrict your host assistant’s permissions independently.

## Tests can execute arbitrary code

The default checks are Git patch validation and syntax checks for Python, JSON and TOML. The offline demo runs the bundled example locally. An operator check is opt-in through `--check` and `--trust-checks`. It executes the named program directly with split arguments, in a temporary snapshot of tracked files and the proposal. It does not copy Git metadata, untracked files or local dependency folders unless tracked.

The check inherits a limited environment and uses temporary home and scratch directories. It still has your account’s filesystem and network access. Imported modules, build scripts, subprocesses and the generated program can read or change files outside that directory. Use an isolated VM or sandbox for untrusted workloads. Never treat a green check or model approval as evidence that code is safe.

## Report a vulnerability privately

Email [iantrimble@remnantsecurity.com](mailto:iantrimble@remnantsecurity.com) with the version, platform and a minimal sanitized reproduction. Keep private code, tokens, raw reports and details of unpatched issues out of public issues.
