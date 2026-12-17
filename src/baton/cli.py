"""The command-line contract. Mutation is an explicit, separate subcommand."""

import argparse
from importlib.resources import files
from pathlib import Path
import shlex
import sys

from . import __version__, demo, models, relay, repository, setup, store, terminal
from .rules import Refused, require


def formats(parser):
    fmt = parser.add_mutually_exclusive_group()
    fmt.add_argument("--json", action="store_true", help="print a machine-readable receipt, including the diff")
    fmt.add_argument("--html", action="store_true", help="print an offline interactive review to stdout")
    fmt.add_argument("--dashboard", action="store_true", help="render a compact terminal dashboard")


def review_options(parser):
    formats(parser)
    parser.add_argument("--share-diff", action="store_true",
                        help="consent to sending task, paths, diff and check summaries to the selected cloud API")
    parser.add_argument("--check", metavar="COMMAND", help="explicit test command to run in a disposable copy")
    parser.add_argument("--trust-checks", action="store_true",
                        help="allow executing generated code with your privileges, without a sandbox")


def parser():
    p = argparse.ArgumentParser(prog="baton", description="Cloud direction. Local code. You decide what lands.")
    p.add_argument("--version", action="version", version="Baton " + __version__)
    commands = p.add_subparsers(dest="action", metavar="command")
    formats(commands.add_parser("demo", help="try a disposable offline handoff, no API keys"))
    sample = commands.add_parser("example", help="create a new practice Git repository for your own models")
    sample.add_argument("directory", type=Path, help="new folder to create, with an existing parent")
    init = commands.add_parser("init", help="choose your director, then your local coder")
    init.add_argument("--provider", choices=models.CLOUDS)
    init.add_argument("--cloud-model", help="cloud model ID or external harness name")
    init.add_argument("--cloud-url", help="HTTPS base URL for the compatible provider")
    init.add_argument("--cloud-key-env", help="name of the cloud key variable, never its value")
    init.add_argument("--server", choices=models.LOCAL)
    init.add_argument("--local-url", help="loopback API base URL, including /v1")
    init.add_argument("--local-model", help="local model ID")
    init.add_argument("--local-key-env", help="name of a local token environment variable, if required")
    init.add_argument("--replace", action="store_true", help="replace the saved per-user profile")
    commands.add_parser("doctor", help="check configuration and local model discovery, without paid calls")
    commands.add_parser("agent", help="print instructions for your existing coding assistant")
    commands.add_parser("status", help="see the active profile and most recent handoff")
    commands.add_parser("on", help="allow new handoffs in this project")
    commands.add_parser("off", help="block new handoffs and decisions here, preserving past work")
    run = commands.add_parser("run", help="plan, generate, check and review a scoped change")
    run.add_argument("task", help="a short behavioral request")
    run.add_argument("-f", "--file", action="append", default=[], metavar="PATH", help="writable tracked file, repeatable")
    run.add_argument("--new", action="append", default=[], metavar="PATH", help="exact new source path, repeatable")
    run.add_argument("-c", "--context", action="append", default=[], metavar="PATH", help="read-only file, repeatable")
    run.add_argument("--expect", action="append", default=[], help="an observable acceptance criterion")
    run.add_argument("--rounds", type=int, default=3, help="maximum local replies, 1–5 (default 3)")
    review_options(run)
    revise = commands.add_parser("revise", help="return plain-language findings to the same local coder")
    revise.add_argument("id")
    revise.add_argument("finding", nargs="+")
    review_options(revise)
    for name, description in (("approve", "record external review without writing code"),
                              ("apply", "apply one approved patch to your working tree")):
        decide = commands.add_parser(name, help=description)
        decide.add_argument("id")
        decide.add_argument("--confirm", required=True, metavar="FINGERPRINT")
    commands.add_parser("list", help="list recent handoffs for this project")
    for name, description in (("show", "inspect a diff, checks and review"),
                              ("watch", "follow progress live in a second terminal")):
        inspect = commands.add_parser(name, help=description)
        inspect.add_argument("id", default="latest", nargs="?")
        if name == "show":
            formats(inspect)
    return p


def mode(root, value=None):
    path = store.directory(root) / "mode"
    if value is not None:
        store.save(path, {"enabled": value})
    if not path.exists():
        return True
    return store.read(path).get("enabled") is True


def status(root):
    root = repository.project(root)
    if root:
        enabled = mode(root)
        print(terminal.paint("operator" if enabled else "fail", f"  BATON  /  {'ON' if enabled else 'OFF'}"))
    else:
        print("  BATON  /  Outside a Git project")
    if (store.home() / "config.json").exists():
        profile = store.config()
        print(f"  Director   {profile.director.model}  ({profile.director.provider})")
        print(f"  Local      {profile.worker.model}  ({profile.worker.url})")
    else:
        print("  No profile. Run baton init to connect models.")
    if not root:
        return
    names = store.recent(root)
    if names:
        run = store.load(root, names[0])
        print("  Latest     " + run["id"] + "  " + run["phase"])
    print("  Applies only to Baton commands in this repository.")


def example(directory):
    folder = directory.expanduser().absolute()
    require(not folder.exists() and not folder.is_symlink() and folder.parent.is_dir(),
            "Choose a new directory under an existing folder. Baton will not replace files.")
    require(repository.project(folder.parent) is None, "Create the example outside existing Git projects.")
    folder.mkdir(mode=0o700)
    demo.seed(folder)
    command = terminal.executable()
    print("  Created a practice repository. No model has been called.")
    print("  cd " + shlex.quote(str(folder.resolve())))
    print(f'  {command} run "{demo.TASK}" -f progress.py -c check.py --expect "{demo.CRITERIA[0]}"')
    print("  For cloud API mode, append --share-diff only if you consent to sharing the patch.")
    print(f"  Inspect with {command} show. After applying, run python3 check.py.")


def submit(root, args):
    check = args.check
    require((check is None and not args.trust_checks) or (check and args.trust_checks),
            "Use --check together with --trust-checks only for code you trust. This executes unsandboxed.")
    show_steps = not (args.json or args.html or args.dashboard)
    if args.action == "run":
        run = relay.new(root, store.config(), args.task, args.file, args.context, args.new,
                        args.rounds, check, args.expect)
    else:
        run = store.load(root, args.id)
        require(run["id"] == args.id, "Use the explicit run ID for a revision.")
    live = args.dashboard and sys.stdout.isatty()
    notify = terminal.refresh if live else terminal.event if show_steps else None
    runner = relay.Relay(root, run, share=args.share_diff, check=check, notify=notify)
    if show_steps:
        print(terminal.paint("operator", f"\n  BATON ON   {run['id']}   ") + terminal.summary(run), flush=True)
    runner.drive(args.finding if args.action == "revise" else None)
    if not live:
        terminal.emit(run, args, log=False)
    return 0 if run["phase"] in ("review", "approved") else 1


def dispatch(args):
    action = args.action
    root = Path.cwd().resolve()
    if action == "demo":
        run = demo.play()
        terminal.emit(run, args)
    elif action == "example":
        example(args.directory)
    elif action == "init":
        setup.initialize(args)
    elif action == "agent":
        print(files("baton").joinpath("assets", "agent.md").read_text(encoding="utf-8"))
    elif action == "doctor":
        return setup.doctor()
    elif action == "status":
        status(root)
    elif action == "show":
        terminal.emit(store.load(root, args.id), args)
    elif action == "watch":
        terminal.watch(root, args.id)
    elif action == "list":
        for name in store.recent(root)[:25]:
            run = store.load(root, name)
            print(terminal.clean(f"{name}   {run['phase']:10}   {run['created'][:16]}Z   {run['task'][:70]}"))
    else:
        if action in ("on", "off"):
            root = repository.project(root)
            require(root is not None, "Open a Git project before changing its Baton mode.")
        with store.owner(root):
            if action in ("on", "off"):
                mode(root, action == "on")
                status(root)
                return 0
            require(mode(root), "Baton is off here. Use baton on to allow operations.")
            if action in ("approve", "apply"):
                run = relay.transition(root, args.id, action, args.confirm)
                terminal.event(run)
                print("  " + terminal.next_action(run, terminal.executable()))
            else:
                return submit(root, args)
    return 0


def main(argv=None) -> int:
    if sys.platform == "win32":
        print("Baton requires a POSIX environment. Use Linux, WSL or macOS.", file=sys.stderr)
        return 2
    cli = parser()
    try:
        args = cli.parse_args(argv)
        if args.action is None:
            if sys.stdin.isatty() and not (store.home() / "config.json").exists():
                return dispatch(cli.parse_args(["init"]))
            if sys.stdin.isatty():
                status(Path.cwd().resolve())
            cli.print_help()
            return 0
        return dispatch(args)
    except KeyboardInterrupt:
        print("\nBaton interrupted.", file=sys.stderr)
        return 130
    except Refused as error:
        print("Baton · " + terminal.clean(error), file=sys.stderr)
    except (UnicodeError, OSError, EOFError, ValueError, KeyError, TypeError, RuntimeError) as error:
        print(f"Baton · {type(error).__name__}. Check the inputs, run record and filesystem.", file=sys.stderr)
    return 2
