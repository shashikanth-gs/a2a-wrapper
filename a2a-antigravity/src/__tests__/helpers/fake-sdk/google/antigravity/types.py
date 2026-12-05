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


class SessionContinuationMode(str, enum.Enum):
  RESUME = "resume"


class AntigravityCancelledError(asyncio.CancelledError):
  pass
