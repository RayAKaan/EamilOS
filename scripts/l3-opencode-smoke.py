"""POSIX smoke test for the built CLI with real OpenCode and a local model fixture."""
import http.server
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import tempfile
import threading

REPO = Path(__file__).resolve().parents[1]
AGENT = REPO / "node_modules/.bin/opencode"
GOAL = "Write L3-proof to proof.txt"


class Model(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.path != "/v1/chat/completions":
            return self.send_error(404)
        messages = body["messages"]
        finished = any(m["role"] == "tool" for m in messages)
        delta = {"role": "assistant", "content": "done"}
        reason = "stop"
        if GOAL in str(messages) and not finished and any(
            tool.get("function", {}).get("name") == "write" for tool in body.get("tools", [])
        ):
            reason = "tool_calls"
            self.server.requested.set()
            delta = {"role": "assistant", "tool_calls": [{
                "index": 0, "id": "call_probe", "type": "function",
                "function": {"name": "write", "arguments": json.dumps({
                    "filePath": str(self.server.proof), "content": "L3-proof",
                })},
            }]}
        if finished:
            self.server.tool_result.set()
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        for chunk, end in [(delta, None), ({}, reason)]:
            payload = {
                "id": "chatcmpl-123", "object": "chat.completion.chunk",
                "created": 1234567890, "model": "test",
                "choices": [{"index": 0, "delta": chunk, "finish_reason": end}],
            }
            self.wfile.write(("data: " + json.dumps(payload) + "\n\n").encode())
        self.wfile.write(b"data: [DONE]\n\n")


def run(root, server):
    project = root / "work"
    project.mkdir()
    server.proof = project / "proof.txt"
    server.requested = threading.Event()
    server.tool_result = threading.Event()
    config = {
        "model": "local/test", "small_model": "local/test", "enabled_providers": ["local"],
        "provider": {"local": {
            "npm": "@ai-sdk/openai-compatible", "name": "local",
            "options": {"baseURL": f"http://127.0.0.1:{server.server_port}/v1", "apiKey": "fixture"},
            "models": {"test": {"name": "test", "tool_call": True}},
        }},
        "permission": {"write": "allow", "edit": "allow"}, "autoupdate": False,
    }
    (project / "opencode.json").write_text(json.dumps(config))
    # Supply only offline startup flags. The installed executable handles all turns.
    launcher = root / "opencode"
    launcher.write_text(
        "#!/bin/sh\nexport OPENCODE_DISABLE_MODELS_FETCH=1 OPENCODE_DISABLE_AUTOUPDATE=1 "
        "OPENCODE_DISABLE_DEFAULT_PLUGINS=1 OPENCODE_DISABLE_LSP_DOWNLOAD=1 "
        "OPENCODE_DISABLE_GITHUB_COPILOT=1\n"
        f'exec {shlex.quote(str(AGENT))} "$@"\n'
    )
    launcher.chmod(0o700)
    node = Path(shutil.which("node")).resolve()
    env = {"PATH": os.pathsep.join([str(root), str(node.parent), "/usr/bin", "/bin"]),
           "HOME": str(root), "EAMILOS_STATE_DIR": str(root / "state"), "NO_COLOR": "1"}
    (project/'eamilos.yaml').write_text("""version: 1
providers:
  - id: fixture
    type: custom
    models:
      - id: fixture-model
        tier: cheap
        context_window: 8192
routing:
  mode: auto
  default_tier: cheap
  fallback_order: [fixture]
  default_model: fixture-model
  default_provider: fixture
""")
    result = subprocess.run([
        node, REPO / "packages/cli/bin/eamilos", "run", GOAL, "--mission",
        "--agent", "opencode", "--accept", "file_exists:proof.txt",
    ], cwd=project, env=env, capture_output=True, timeout=120)
    if (result.returncode or not server.requested.is_set() or not server.tool_result.is_set()
            or server.proof.read_text() != "L3-proof" or b"VERIFIED_COMPLETE" not in result.stdout):
        raise RuntimeError(f"OpenCode verification failed (exit {result.returncode})")
    print("PASS: OpenCode received the goal, wrote proof.txt and returned verified completion")


if __name__ == "__main__":
    if not AGENT.is_file():
        raise SystemExit("Install the optional OpenCode dependency first.")
    with tempfile.TemporaryDirectory() as directory, http.server.ThreadingHTTPServer(("127.0.0.1", 0), Model) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            run(Path(directory), server)
        finally:
            server.shutdown()
