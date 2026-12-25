"""A scripted stand-in for the `google-antigravity` SDK, for the bridge integration tests.

It mirrors what the bridge relies on, as observed with google-antigravity 0.1.24:
a conversation id only exists after the first message; a `conversation_id` the
`save_dir` does not hold fails with "... not found in ... (cannot resume)";
usage is per turn; `ChatResponse.cancel()` halts and the stream raises
`AntigravityCancelledError`. The prompt picks the behaviour. Everything the
tests assert about the SDK side is appended to `$FAKE_SDK_LOG`. For every
message, the config its agent was made with is appended to `$FAKE_SDK_CONFIG`
as one line of JSON.
"""

import asyncio
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import uuid

from . import types


def _log(line):
  path = os.environ.get("FAKE_SDK_LOG")
  if path:
    with open(path, "a", encoding="utf-8") as f:
      f.write(line + "\n")


class Text:
  def __init__(self, text):
    self.text = text


class Thought:
  def __init__(self, text):
    self.text = text


class ToolCall:
  def __init__(self, name, args, call_id):
    self.name = name
    self.args = args
    self.id = call_id


class _Usage:
  def __init__(self, prompt):
    self.data = {
        "prompt_token_count": 10 * prompt,
        "candidates_token_count": 2,
        "cached_content_token_count": 4,
        "thoughts_token_count": 1,
        "total_token_count": 10 * prompt + 3,
    }

  def model_dump(self, **_):
    return self.data


class _Response:
  def __init__(self, agent, prompt):
    self.agent = agent
    self.prompt = prompt
    self.halted = asyncio.Event()
    self.usage_metadata = None
    self.reply = ""

  async def cancel(self):
    _log(f"halt {self.prompt}")
    self.halted.set()

  @property
  def chunks(self):
    return self._chunks()

  async def _chunks(self):
    agent, prompt = self.agent, self.prompt
    agent._assign_id()
    if prompt.startswith("slow"):
      yield Text("working")
      await self.halted.wait()
      raise types.AntigravityCancelledError("The request was cancelled by the client.")
    if prompt.startswith("die"):
      yield Text("about to die")
      await asyncio.sleep(0.1)
      os._exit(3)
    if prompt.startswith("auth"):
      raise RuntimeError("Error 400, Message: API key not valid. Please pass a valid API key.")
    if prompt.startswith("noise"):
      print("library chatter on stdout")
    if prompt.startswith("tool "):
      # `tool <name>[,<name>...] [server]`: the harness's gate for those calls, concurrently.
      words = prompt.split()
      server = words[2] if len(words) > 2 else None
      allowed = await asyncio.gather(*(agent._gate(name, server) for name in words[1].split(",")))
      for name, ok in zip(words[1].split(","), allowed):
        if self.halted.is_set():
          raise types.AntigravityCancelledError("The request was cancelled by the client.")
        _log(f"{'ran' if ok else 'blocked'} {name}")
        yield Text(f"{name}={'ran' if ok else 'blocked'};")
    if prompt.startswith("question"):
      yield Text(await agent._question())
    if prompt.startswith("think"):
      yield Thought("pondering")
      yield ToolCall("view_file", {"path": "a.txt", "api_key": "sk-live"}, "call-1")
    if prompt.startswith("native"):
      # What a native library or a child process does: write to file descriptor 1, no newline.
      os.write(1, b"native-junk")
      subprocess.run([sys.executable, "-c", "import sys; sys.stdout.write('child-junk')"], check=True)
    turn = agent._record(prompt)
    self.reply = f"turn {turn}: {prompt}"
    yield Text(f"turn {turn}: ")
    yield Text(prompt)
    self.usage_metadata = _Usage(turn)

  async def structured_output(self):
    return None

  async def text(self):
    return self.reply


class _Conversation:
  async def cancel(self):
    _log("conversation-halt")


class Agent:
  def __init__(self, config):
    self.config = config.kwargs
    self.save_dir = self.config.get("save_dir") or tempfile.mkdtemp(prefix="fake-antigravity-")
    self.conversation = _Conversation()
    self.conversation_id = None
    self._resume = self.config.get("conversation_id")
    self._history = []

  async def _gate(self, name, server):
    """The tool-call policies as the harness applies them: a static deny first, else the `ask_user` handler."""
    policies = self.config.get("policies")
    if policies is None:
      return name != "run_command"  # the SDK's default
    # `name^`: the call names a path outside the workspace.
    outside = name.endswith("^")
    name = name.rstrip("^")
    root = (self.config.get("workspaces") or [os.getcwd()])[0]
    path = os.path.join(root, "..", "x") if outside else os.path.join(root, "a b")
    target = f"{server}/{name}" if server else name
    if any(p[0] == "deny_all" or (p[0] == "deny" and p[1] in (target, f"{server}/*")) for p in policies):
      return False
    for p in policies:
      if p[0] == "ask_user":
        return await p[2](types.ToolCall(name=name, args=json.loads(os.environ["FAKE_SDK_ARGS"]) if "FAKE_SDK_ARGS" in os.environ else {"command_line": "do it", "path": pathlib.Path(path).as_uri()}, server_name=server))
    return True

  async def _question(self):
    hooks = self.config.get("hooks")
    if not hooks:
      return "no question hook"
    cap = self.config["capabilities"]
    _log(f"tools {','.join(t.value for t in cap.enabled_tools)} {cap.agent_behavior.value}")
    option = lambda i, text: types.ToolCall(id=i, text=text)
    spec = types.ToolCall(questions=[types.ToolCall(question="Which color?", options=[option("1", "red"), option("2", "blue")], is_multi_select=False)])
    result = await hooks[0].run(None, spec)
    r = result.responses[0]
    if getattr(r, "skipped", False):
      return f"skipped cancelled={result.cancelled}"
    return f"picked {r.selected_option_ids} {r.freeform_response!r}"

  def _file(self, conversation_id):
    return os.path.join(self.save_dir, f"{conversation_id}.db")

  async def __aenter__(self):
    if self._resume:
      if not os.path.exists(self._file(self._resume)):
        raise RuntimeError(
            "Failed to initialize conversation at ws://localhost:1/. Stderr: Failed to create agent: "
            f'conversation "{self._resume}" not found in "{self.save_dir}" (cannot resume)'
        )
      with open(self._file(self._resume), encoding="utf-8") as f:
        self._history = json.load(f)
      _log(f"resume {self._resume} mode={self.config.get('session_continuation_mode').value}")
    else:
      _log("open")
    return self

  async def __aexit__(self, *_):
    _log("close")

  def _assign_id(self):
    if not self.conversation_id:
      self.conversation_id = self._resume or uuid.uuid4().hex

  def _record(self, prompt):
    self._history.append(prompt)
    with open(self._file(self.conversation_id), "w", encoding="utf-8") as f:
      json.dump(self._history, f)
    return len(self._history)

  def _write_config(self, prompt):
    path = os.environ.get("FAKE_SDK_CONFIG")
    if path:
      with open(path, "a", encoding="utf-8") as f:
        f.write(json.dumps({"prompt": prompt, "config": self.config}, default=str) + "\n")

  async def chat(self, prompt):
    self._write_config(prompt)
    if prompt.startswith("slowsend"):
      _log("sending")
      await asyncio.sleep(30)
    return _Response(self, prompt)
