from dataclasses import replace
import json
import os
import unittest
from unittest.mock import patch

from support import CLOUD, HARNESS, LOCAL
from baton import models
from baton.rules import Refused


def reply(text="{}"):
    return {"choices": [{"message": {"content": text}, "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 5, "completion_tokens": 2}}


class ModelTests(unittest.TestCase):
    def test_worker_rejects_nonlocal_or_ambiguous_addresses(self):
        for url in ["https://example.org", "http://localhost.example.org", "http://127.0.0.1@example.org",
                    "http://127.1", "file:///tmp/a", "http://localhost:0", "http://[::1]:65536/",
                    "http://127.0.0.1/?key=value", "http://localhost/path%2f", "http://localhost/v1/../v2"]:
            with self.subTest(url=url), self.assertRaises(Refused):
                replace(LOCAL, url=url).validate()
        for url in ("http://localhost:11434/v1", "http://[::1]/v1", "https://127.0.0.1"):
            replace(LOCAL, url=url).validate()

    def test_profile_forbids_role_swap_and_key_reuse(self):
        for profile in [models.Profile(CLOUD, CLOUD), models.Profile(LOCAL, LOCAL),
                        models.Profile(CLOUD, replace(LOCAL, key_env=CLOUD.key_env))]:
            with self.assertRaises(Refused):
                profile.validate()

    def test_provider_endpoints_and_key_names(self):
        for model in [replace(CLOUD, key_env="an actual value"), replace(CLOUD, url="https://example.org"),
                      replace(CLOUD, provider="compatible", url="http://example.org"),
                      replace(LOCAL, model="x\n"), replace(HARNESS, key_env="ENV")]:
            with self.assertRaises(Refused):
                model.validate()

    def test_no_key_values_in_config(self):
        unsafe = {"url": LOCAL.url, "provider": "local", "model": "local", "api_key": "do not store"}
        with self.assertRaises(Refused):
            models.Profile.decode({"director": unsafe, "worker": unsafe})

    def test_no_tools_refusals_or_truncated_replies(self):
        for stop in ["length", "tool_calls", "content_filter", None]:
            answer = reply()
            answer["choices"][0]["finish_reason"] = stop
            with self.assertRaises(Refused):
                models.decode(answer)
        for key in ("tool_calls", "function_call", "refusal"):
            answer = reply()
            answer["choices"][0]["message"][key] = "unexpected"
            with self.assertRaises(Refused):
                models.decode(answer)

    def test_claude_messages(self):
        model = models.Model("anthropic", models.CLOUDS["anthropic"][0], "test", "EXAMPLE_VAR")
        data = {"stop_reason": "end_turn", "content": [{"type": "thinking"}, {"type": "text", "text": "{}"}]}
        with patch("baton.models.request", return_value=data) as req:
            self.assertEqual(models.complete(model, "system", {"goal": "task"}).text, "{}")
        args = req.call_args.args
        self.assertEqual(args[1], "/messages")
        self.assertEqual(args[2]["system"], "system")
        self.assertEqual(args[2]["messages"][0]["role"], "user")
        for value in ["tool_use", "max_tokens", "pause_turn"]:
            with self.assertRaises(Refused):
                models.decode(dict(data, stop_reason=value), True)
        data["content"].append({"type": "tool_use"})
        with self.assertRaises(Refused):
            models.decode(data, True)

    def test_chat_transport_and_listing(self):
        with patch("baton.models.http.client.HTTPConnection") as conn:
            response = conn.return_value.getresponse.return_value
            response.status = 200
            response.read.side_effect = [b'{"data":[{"id":"one"},{"id":"one"},{"id":"two"}]}',
                                         json.dumps(reply()).encode()]
            self.assertEqual(models.discover(LOCAL.url), ["one", "two"])
            result = models.complete(LOCAL, "instructions", {"task": "A"})
            calls = conn.return_value.request.call_args_list
            self.assertEqual(calls[0].args[:2], ("GET", "/v1/models"))
            self.assertEqual(calls[1].args[:2], ("POST", "/v1/chat/completions"))
            body = json.loads(calls[1].args[2])
            self.assertEqual(body["model"], LOCAL.model)
            self.assertNotIn("tools", body)
            self.assertNotIn("Authorization", calls[1].args[3])
            self.assertEqual((result.input_tokens, result.output_tokens), (5, 2))

    def test_failed_http_does_not_echo_body_or_follow_redirects(self):
        with patch.dict(os.environ, {CLOUD.key_env: "canary"}), patch("baton.models.http.client.HTTPSConnection") as c:
            response = c.return_value.getresponse.return_value
            response.status = 302
            with self.assertRaisesRegex(Refused, "302") as err:
                models.complete(CLOUD, "test", {})
            self.assertNotIn("canary", str(err.exception))
            response.read.assert_not_called()
            self.assertEqual(c.call_count, 1)

    def test_missing_local_credential(self):
        with patch.dict(os.environ, {}, clear=True), self.assertRaises(Refused):
            replace(LOCAL, key_env="EMPTY_KEY").key()
