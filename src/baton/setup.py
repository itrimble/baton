"""First launch starts with the director. Never ask for a key value."""

import os
import sys

from . import models, store
from .rules import Refused, require
from .terminal import executable

LABELS = {
    "harness": "Existing assistant or manual review   No cloud key required",
    "openai": "OpenAI", "anthropic": "Anthropic", "gemini": "Gemini", "deepseek": "DeepSeek",
    "compatible": "Other OpenAI-compatible API",
    "ollama": "Ollama", "lmstudio": "LM Studio", "llamacpp": "llama.cpp", "other": "Other local server",
}


def ask(label: str, default: str = "") -> str:
    suffix = f" [{default}]" if default else ""
    value = input(f"  {label}{suffix}  › ").strip()
    return value or default


def choose(options):
    for i, name in enumerate(options, 1):
        print(f"   {i:>2}  {LABELS.get(name, name)}")
    while True:
        reply = ask("Select a number", "1")
        if reply in options:
            return reply
        if reply.isdecimal() and len(reply) < 6 and 1 <= int(reply) <= len(options):
            return list(options)[int(reply) - 1]
        print("  Enter a listed number.")


def initialize(args) -> None:
    target = store.home() / "config.json"
    guided = not args.provider
    if target.exists() and not args.replace:
        require(guided and ask("Replace your saved profile? [y/N]").casefold() == "y",
                "Existing profile unchanged. Use --replace to change it.")
    if guided:
        print("\n  BATON   /   1 of 2    Who will plan and review?\n")
    provider = args.provider or choose(models.CLOUDS)
    url, key = models.CLOUDS[provider]
    if provider == "harness":
        require(not any((args.cloud_url, args.cloud_key_env)), "Harness mode does not use cloud credentials.")
        name = args.cloud_model or (ask("Assistant name, e.g. codex, claude, opencode", "external")
                                    if guided else "external")
    else:
        if args.cloud_url:
            url = args.cloud_url
        if guided and not url:
            url = ask("HTTPS base URL, including the API version")
        name = args.cloud_model or (ask("Cloud model ID") if guided else "")
        key = args.cloud_key_env or (ask("Environment variable name only, never paste a key", key)
                                     if guided else key)
    director = models.Model(provider, url, name, key).validate()
    if guided:
        print("\n  BATON   /   2 of 2    Where does the local coder run?\n")
    server = args.server or (choose(models.LOCAL) if guided else "ollama")
    url = args.local_url or models.LOCAL[server]
    if guided:
        url = ask("Loopback API base URL", url)
    models.endpoint(url, True)
    local_key = args.local_key_env or (ask("Local key variable name, Enter for none") if guided else "")
    require(not local_key or local_key != director.key_env, "Use separate key variables for cloud and local.")
    local_id = args.local_model
    if not local_id:
        try:
            ids = models.discover(url, local_key)
        except Refused as error:
            if not guided:
                raise
            print(f"  {error}\n  You can still enter a model ID and start the server later.")
            ids = []
        if guided:
            local_id = choose(ids) if ids else ask("Local model ID")
        else:
            require(len(ids) == 1, "Specify --local-model or run baton init interactively.")
            local_id = ids[0]
    worker = models.Model("local", url, local_id, local_key)
    profile = models.Profile(director, worker).validate()
    store.configure(profile)
    print(f"\n  Saved   {director.model}  →  {worker.model}")
    if key and not os.environ.get(key):
        print(f"  Set {key} in your shell before a run.")
    print(f"  Next    {executable()} doctor\n  Try     {executable()} example baton-sample\n")


def doctor() -> int:
    profile = store.config()
    d, w = profile.director, profile.worker
    print(f"  Director  {d.model} ({d.provider})")
    print(f"  Local     {w.model} at {w.url}")
    ok = True
    try:
        d.key()
        print("  Cloud     No API call made. Credentials not tested.")
    except Refused as error:
        print(f"  Cloud     {error}")
        ok = False
    try:
        names = models.discover(w.url, w.key_env)
        print(f"  Models    {len(names)} advertised")
        if w.model not in names:
            print("  Missing   Selected local model was not listed. Check its ID and server.")
            ok = False
        else:
            print("  Found     Local model listed. Inference not tested.")
    except Refused as error:
        print(f"  Local     {error}", file=sys.stderr)
        ok = False
    return 0 if ok else 1
