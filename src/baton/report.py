"""A portable, network-free, read-only view. No filesystem paths or full input files."""

from importlib.resources import files
import json


def render(data: dict) -> str:
    assets = files("baton").joinpath("assets")

    def resource(name):
        return assets.joinpath(name).read_text(encoding="utf-8")

    payload = json.dumps(data, ensure_ascii=True, allow_nan=False).replace("<", "\\u003c")
    page = resource("review.html")
    for key, name in (("STYLE", "review.css"), ("ICON", "mark.svg"), ("WORDMARK", "wordmark.svg"),
                      ("SCRIPT", "review.js")):
        page = page.replace("%%" + key + "%%", resource(name))
    return page.replace("%%DATA%%", payload)
