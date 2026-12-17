"""Small synchronous adapters. No provider SDK, shell tools, proxy fallback or redirects."""

from dataclasses import asdict, dataclass
import http.client
import ipaddress
import json
import os
import re
import socket
import ssl
from urllib.parse import urlsplit

from .rules import Refused, content, parse, require, shape

# Provider names identify the wire format and endpoint, never a paid default model.
CLOUDS = {
    "harness": ("", ""),
    "openai": ("https://api.openai.com/v1", "OPENAI_API_KEY"),
    "anthropic": ("https://api.anthropic.com/v1", "ANTHROPIC_API_KEY"),
    "gemini": ("https://generativelanguage.googleapis.com/v1beta/openai", "GEMINI_API_KEY"),
    "deepseek": ("https://api.deepseek.com", "DEEPSEEK_API_KEY"),
    "compatible": ("", "BATON_CLOUD_KEY"),
}
LOCAL = {"ollama": "http://127.0.0.1:11434/v1", "lmstudio": "http://127.0.0.1:1234/v1",
         "llamacpp": "http://127.0.0.1:8080/v1", "other": ""}
MODEL = re.compile(r"[A-Za-z0-9_][A-Za-z0-9._:@/+-]{0,159}")
KEY = re.compile(r"[A-Z][A-Z0-9_]{1,63}")
LIMIT = 1_500_000


def endpoint(url: str, local: bool):
    require(isinstance(url, str) and re.fullmatch(r"[a-zA-Z0-9.:\[\]/_-]{1,320}", url),
            "Enter a base URL without credentials, query parameters or fragments.")
    content(url)
    try:
        parts = urlsplit(url)
        host, port = parts.hostname, parts.port
    except ValueError:
        raise Refused("Invalid server URL or port.") from None
    require(host and port != 0 and parts.scheme in ("http", "https")
            and not any(s in (".", "..") for s in parts.path.split("/")), "Invalid server address.")
    if local:
        try:
            loopback = host == "localhost" or ipaddress.ip_address(host).is_loopback
        except ValueError:
            loopback = False
        require(loopback, "Use a loopback URL for the coder, such as http://127.0.0.1:11434/v1.")
        if host == "localhost":
            host = "127.0.0.1"
    else:
        require(parts.scheme == "https", "The cloud endpoint must use HTTPS.")
    return parts.scheme, host, port, parts.path.rstrip("/")


@dataclass(frozen=True)
class Model:
    provider: str
    url: str
    model: str
    key_env: str

    @property
    def local(self):
        return self.provider == "local"

    def validate(self):
        require(all(isinstance(v, str) for v in asdict(self).values()), "Invalid model profile.")
        require(self.local or self.provider in CLOUDS, "Unknown provider.")
        require(MODEL.fullmatch(self.model), "Enter the model ID shown by your provider.")
        content(self.model)
        if self.provider == "harness":
            require(not self.url and not self.key_env, "Harness mode does not take an API key.")
            return self
        endpoint(self.url, self.local)
        if self.provider in CLOUDS and self.provider != "compatible":
            require(self.url == CLOUDS[self.provider][0], "For a different base URL, select compatible.")
        require((not self.key_env and self.local) or KEY.fullmatch(self.key_env),
                "Provide the NAME of a key environment variable, never its value.")
        return self

    def key(self) -> str:
        if not self.key_env:
            return ""
        key = os.environ.get(self.key_env, "")
        require(re.fullmatch(r"[!-~]{1,4096}", key), f"Set {self.key_env} in this shell first.")
        return key


@dataclass(frozen=True)
class Profile:
    director: Model
    worker: Model

    def validate(self):
        require(not self.director.local and self.worker.local, "Only a local model may write.")
        self.director.validate()
        self.worker.validate()
        require(not self.worker.key_env or self.worker.key_env != self.director.key_env,
                "Keep the local server credential separate from the cloud credential.")
        return self

    @classmethod
    def decode(cls, data):
        shape(data, {"director", "worker"})
        for role in data.values():
            shape(role, {"provider", "url", "model", "key_env"})
        return cls(Model(**data["director"]), Model(**data["worker"])).validate()


def request(model: Model, suffix: str, payload=None, timeout: int = 300) -> dict:
    """Only administrator-entered endpoints. A redirection never receives a second request."""
    model.validate()
    scheme, host, port, path = endpoint(model.url, model.local)
    headers = {"Accept": "application/json", "Content-Type": "application/json"}
    key = model.key()
    if model.provider == "anthropic":
        headers.update({"x-api-key": key, "anthropic-version": "2023-06-01"})
    elif key:
        headers["Authorization"] = "Bearer " + key
    client = http.client.HTTPSConnection if scheme == "https" else http.client.HTTPConnection
    connection = client(host, port=port, timeout=timeout)
    label = "Local server" if model.local else "Cloud provider"
    try:
        body = json.dumps(payload, ensure_ascii=False).encode() if payload is not None else None
        connection.request("POST" if body else "GET", path + suffix, body, headers)
        response = connection.getresponse()
        require(response.status == 200,
                f"{label} returned HTTP {response.status}. Check the model ID, endpoint, permissions and quota.")
        raw = response.read(LIMIT + 1)
        require(len(raw) <= LIMIT, f"{label} response exceeds the size limit.")
        return parse(raw)
    except (http.client.HTTPException, OSError, ssl.SSLError, socket.timeout):
        raise Refused(f"{label} unavailable. Check the URL, connection and timeout.") from None
    finally:
        connection.close()


def discover(url: str, key_env: str = "") -> list[str]:
    data = request(Model("local", url, "discovery", key_env), "/models", timeout=4).get("data")
    require(isinstance(data, list), "Expected an OpenAI-compatible model list.")
    names = []
    for row in data:
        name = row.get("id") if isinstance(row, dict) else None
        if isinstance(name, str) and MODEL.fullmatch(name) and name not in names:
            names.append(content(name))
    return names


@dataclass
class Reply:
    text: str
    input_tokens: int | None = None
    output_tokens: int | None = None


def decode(data: dict, anthropic: bool = False) -> Reply:
    """A tool request, truncation or provider refusal is never an edit."""
    usage = data.get("usage") or {}
    require(isinstance(usage, dict), "Bad token receipt.")
    if anthropic:
        blocks = data.get("content")
        require(data.get("stop_reason") == "end_turn" and isinstance(blocks, list)
                and all(isinstance(b, dict) and b.get("type") in ("text", "thinking", "redacted_thinking")
                        for b in blocks), "Expected a completed, text-only director response.")
        parts = [b.get("text") for b in blocks if b["type"] == "text"]
        require(len(parts) == 1, "Expected a single text response.")
        text = parts[0]
        counts = (usage.get("input_tokens"), usage.get("output_tokens"))
    else:
        choices = data.get("choices")
        require(isinstance(choices, list) and len(choices) == 1 and isinstance(choices[0], dict),
                "Expected exactly one completion.")
        message = choices[0].get("message")
        require(choices[0].get("finish_reason") == "stop" and isinstance(message, dict)
                and not any(message.get(k) for k in ("tool_calls", "function_call", "refusal")),
                "Model refused, requested tools, or stopped early. Reduce scope and check model settings.")
        text = message.get("content")
        counts = (usage.get("prompt_tokens"), usage.get("completion_tokens"))
    require(isinstance(text, str) and text.strip(), "Empty model reply.")
    return Reply(text, *(n if type(n) is int and 0 <= n < 10**10 else None for n in counts))


def complete(model: Model, instructions: str, packet: dict) -> Reply:
    require(model.provider != "harness", "Use the external director for this step.")
    user = {"role": "user", "content": json.dumps(packet, ensure_ascii=False, indent=1)}
    if model.provider == "anthropic":
        return decode(request(model, "/messages", {
            "model": model.model, "system": instructions, "messages": [user], "max_tokens": 3072,
        }), anthropic=True)
    body = {"model": model.model, "messages": [{"role": "system", "content": instructions}, user],
            "stream": False}
    return decode(request(model, "/chat/completions", body))
