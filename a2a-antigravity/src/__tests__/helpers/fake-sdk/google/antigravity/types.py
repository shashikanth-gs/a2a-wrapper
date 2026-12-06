"""The few `google.antigravity.types` the bridge uses (tests only)."""

import asyncio
import enum


class _Kwargs:
  def __init__(self, **kwargs):
    self.__dict__.update(kwargs)


class CapabilitiesConfig(_Kwargs):
  pass


class CompactionConfig(_Kwargs):
  pass


class McpStdioServer(_Kwargs):
  pass


class McpStreamableHttpServer(_Kwargs):
  pass


class BuiltinTools(str, enum.Enum):
  VIEW_FILE = "view_file"
  CREATE_FILE = "create_file"
  RUN_COMMAND = "run_command"
  ASK_QUESTION = "ask_question"

  @classmethod
  def default(cls):
    return [cls.VIEW_FILE, cls.CREATE_FILE, cls.RUN_COMMAND]


class AgentBehavior(str, enum.Enum):
  INTERACTIVE = "interactive"


class ToolCall(_Kwargs):
  pass


class QuestionResponse(_Kwargs):
  pass


class QuestionHookResult(_Kwargs):
  pass


class SessionContinuationMode(str, enum.Enum):
  RESUME = "resume"


class AntigravityCancelledError(asyncio.CancelledError):
  pass
