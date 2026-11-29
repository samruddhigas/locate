#!/usr/bin/env python3
"""Syntax-check every inline JavaScript block in the supplied HTML pages."""
from html.parser import HTMLParser
from pathlib import Path
import subprocess
import sys
import tempfile

class Scripts(HTMLParser):
    def __init__(self):
        super().__init__()
        self.active = False
        self.attrs = {}
        self.parts = []
        self.blocks = []

    def handle_starttag(self, tag, attrs):
        if tag.lower() == "script":
            self.active = True
            self.attrs = dict(attrs)
            self.parts = []

    def handle_data(self, data):
        if self.active:
            self.parts.append(data)

    def handle_endtag(self, tag):
        if tag.lower() == "script" and self.active:
            kind = (self.attrs.get("type") or "").lower()
            if not self.attrs.get("src") and kind not in ("application/json", "application/ld+json", "importmap"):
                code = "".join(self.parts)
                if code.strip():
                    self.blocks.append(code)
            self.active = False
            self.attrs = {}
            self.parts = []

def main():
    for page in sys.argv[1:]:
        parser = Scripts()
        parser.feed(Path(page).read_text(encoding="utf-8"))
        for index, code in enumerate(parser.blocks, 1):
            with tempfile.NamedTemporaryFile("w", suffix=".js", encoding="utf-8") as tmp:
                tmp.write(code)
                tmp.flush()
                result = subprocess.run(["node", "--check", tmp.name], text=True, capture_output=True)
            if result.returncode:
                print(f"JavaScript syntax error: {page} inline script #{index}")
                print(result.stderr)
                return result.returncode
        print(f"PASS {page}: {len(parser.blocks)} inline JavaScript block(s)")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
