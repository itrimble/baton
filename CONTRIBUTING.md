# Contributing to Baton

Open an issue first. State the intended behavior, a way to reproduce the problem, and the narrowest test that proves it. Keep real credentials, private model endpoints and personal workspace paths out of issues and fixtures. Use the [private reporting instructions](SECURITY.md) for vulnerabilities.

## Test a trusted checkout

Use Python 3.11+ and Git. The test suite uses scripted model exchanges. The installation check creates a temporary environment and may download build dependencies.

```sh
python3 -IB -m unittest discover -s tests -v
python3 -IB scripts/evidence.py --exercise
python3 -IB scripts/check-package.py
```

The archive builder writes `dist/baton.pyz` and its SHA-256 file. The distribution test packages twice on the same interpreter, compares the bytes, and tries both the archive and a clean installation from another directory.

## Work on the site

Use Node.js 24 and npm with the committed lockfile. From `site/`, run

```sh
npm ci --ignore-scripts
npm run lint
npm run build
npm audit --audit-level=high
npm run preview -- --host 127.0.0.1
```

The React site prerenders the main page, renders offline reports from the checked records, copies local font licenses and builds the CLI download. Use the built preview when checking links to generated files. Verify 390 px and 1440 px, keyboard navigation, reduced motion and media. Use only real screenshots with italic captions saying what they show and when they were captured.

## Open a pull request

Include verification commands, limitations, UI evidence, changes to config or assets and a link to the issue. Keep credentials out of the repository. Preserve the model boundaries, explicit file scope and separate apply decision. Add a regression test for a bug. **Baton CI** requires both the CLI matrix and site job.

Pages publication is a separate maintainer action. The manual workflow retrieves the checked site from a successful push to the current main commit. It checks the digest and rechecks the branch before deployment. If the artifact expired, build a fresh main commit through a reviewed change. To roll back, revert the offending change on a new branch, pass the same review and test gates, then publish the verified replacement.
