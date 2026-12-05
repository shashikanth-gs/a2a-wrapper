"""A scripted stand-in for the `google-antigravity` SDK, for the bridge integration tests.

It mirrors what the bridge relies on, as observed with google-antigravity 0.1.24:
a conversation id only exists after the first message; a `conversation_id` the
`save_dir` does not hold fails with "... not found in ... (cannot resume)";
usage is per turn; `ChatResponse.cancel()` halts and the stream raises
`AntigravityCancelledError`. The prompt picks the behaviour. Everything the
tests assert about the SDK side is appended to `$FAKE_SDK_LOG`.
"""

import asyncio
import json
import os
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

  async def chat(self, prompt):
    if prompt.startswith("slowsend"):
      _log("sending")
      await asyncio.sleep(30)
    return _Response(self, prompt)
