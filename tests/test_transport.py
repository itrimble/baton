"""Exercise the real HTTP serializer and reader with paired sockets. No listener or model."""

from collections import deque
import http.client
import json
import os
import socket
from unittest.mock import patch

from support import ACCEPT, EDIT, PLAN, Project
from baton import demo, models, store


class ScriptedHTTP:
    def __init__(self, responses):
        self.responses = deque(responses)
        self.peers = []

    def connect(self, transport):
        client, server = socket.socketpair()
        client.settimeout(3)
        server.settimeout(3)
        transport.sock = client
        self.peers.append(server)
        response = json.dumps(self.responses.popleft()).encode()
        head = f"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {len(response)}\r\n\r\n"
        server.sendall(head.encode() + response)

    def requests(self):
        records = []
        for peer in self.peers:
            with peer, peer.makefile("rb") as reader:
                line = reader.readline().decode().strip()
                headers = http.client.parse_headers(reader)
                body = reader.read(int(headers.get("content-length", 0)))
                records.append((line, headers, json.loads(body) if body else None))
        return records

    def close(self):
        for server in self.peers:
            server.close()


def chat(text):
    return {"choices": [{"message": {"role": "assistant", "content": text}, "finish_reason": "stop"}]}


class WireTests(Project):
    def test_from_interactive_discovery_to_explicit_apply(self):
        server = ScriptedHTTP([{"data": [{"id": "worker"}]}, chat(EDIT)])
        self.addCleanup(server.close)
        def connect_to_peer(transport):
            server.connect(transport)

        with patch.object(http.client.HTTPConnection, "connect", connect_to_peer):
            with patch("builtins.input", side_effect=["y", "1", "codex", "1", "", "", "1"]):
                self.assertEqual(self.command("init")[0], 0)
            code, data, error = self.command("run", demo.TASK, "-f", "progress.py", "-c", "check.py", "--json")
        self.assertEqual((code, error), (0, ""))
        discovery, write = server.requests()
        self.assertEqual(discovery[0], "GET /v1/models HTTP/1.1")
        self.assertEqual(write[0], "POST /v1/chat/completions HTTP/1.1")
        self.assertEqual(write[1]["Host"], "127.0.0.1:11434")
        self.assertNotIn("Authorization", write[1])
        self.assertEqual(write[2]["model"], "worker")
        self.assertFalse(write[2]["stream"])
        packet = json.loads(write[2]["messages"][1]["content"])
        self.assertEqual("".join(packet["files"]["progress.py"]), demo.START)
        self.assertEqual(packet["read_only"], ["check.py"])
        record = json.loads(data)
        args = [record["id"], "--confirm", record["seal"][:12]]
        self.assertEqual(self.command("approve", *args)[0], 0)
        self.assertEqual((self.root / "progress.py").read_text(), demo.START)
        self.assertEqual(self.command("apply", *args)[0], 0)
        self.assertIn("return 0", (self.root / "progress.py").read_text())

    def test_provider_formats_and_data_boundaries(self):
        for provider in ("openai", "anthropic", "deepseek", "gemini", "compatible"):
            with self.subTest(provider=provider):
                self.exercise_provider(provider)

    def exercise_provider(self, provider):
        def cloud(record):
            if provider == "anthropic":
                return {"content": [{"type": "text", "text": json.dumps(record)}], "stop_reason": "end_turn"}
            return chat(json.dumps(record))

        url, variable = models.CLOUDS[provider]
        director = models.Model(provider, url or "https://example.org/v1", "fixture", variable)
        store.configure(models.Profile(director, self.profile.worker))
        server = ScriptedHTTP([cloud(PLAN), chat(EDIT), cloud(ACCEPT)])
        self.addCleanup(server.close)

        def connect_to_peer(transport):
            server.connect(transport)

        with patch.dict(os.environ, {variable: "fixture-only"}), \
                patch.object(http.client.HTTPConnection, "connect", connect_to_peer), \
                patch.object(http.client.HTTPSConnection, "connect", connect_to_peer):
            code, text, error = self.command("run", demo.TASK, "-f", "progress.py", "-c", "check.py",
                                             "--share-diff", "--json")
        self.assertEqual((code, error), (0, ""))
        self.assertEqual(json.loads(text)["phase"], "approved")
        self.assertNotIn("fixture-only", text)
        plan, write, review = server.requests()
        self.assertNotIn("Authorization", write[1])
        self.assertNotIn("x-api-key", write[1])
        for line, headers, body in (plan, review):
            if provider == "anthropic":
                self.assertEqual(line, "POST /v1/messages HTTP/1.1")
                self.assertEqual(headers["x-api-key"], "fixture-only")
                self.assertEqual(headers["anthropic-version"], "2023-06-01")
            else:
                self.assertTrue(line.endswith("/chat/completions HTTP/1.1"))
                self.assertEqual(headers["Authorization"], "Bearer fixture-only")
            self.assertNotIn("assert percent", json.dumps(body))
            self.assertNotIn("tools", body)
        self.assertNotIn("def percent", json.dumps(plan[2]))
        self.assertIn("def percent", json.dumps(review[2]))
        self.assertEqual((self.root / "progress.py").read_text(), demo.START)
