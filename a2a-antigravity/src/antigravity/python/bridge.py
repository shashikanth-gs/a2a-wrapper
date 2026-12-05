#!/usr/bin/env python3
"""Private JSONL bridge for a2a-antigravity.

The bridge is deliberately small:
- stdin receives JSON commands from Node.
- stdout emits JSON events only.
- stderr receives logs.

It imports google-antigravity lazily so Node builds/tests do not require the
Python SDK. A missing SDK becomes a structured SDK_NOT_INSTALLED bridge error.

Protocol version 2 (Node and this file ship in one package; a custom
`antigravity.bridgePath` must speak the same version):
- `open_session` may carry `conversationId`: the SDK conversation to RESUME
  (needs the same `antigravity.saveDir` the conversation was created with).
  A conversation the SDK does not have is a `SESSION_NOT_FOUND` ack error.
- `conversation` events announce the SDK conversation id of a turn as soon as the
  SDK assigns it (it exists only after the first message of a new session).
- stdout carries the protocol only: the protocol uses a private duplicate of the
  original stdout, and file descriptor 1 points at stderr, so that anything else
  written to stdout (print, native code, child processes) goes to stderr.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
import re
import sys
import time
from typing import Any


PROTOCOL_VERSION = 2

sessions: dict[str, dict[str, Any]] = {}
active_tasks: dict[str, dict[str, Any]] = {}
stdout_lock = asyncio.Lock()
# The protocol channel. main() moves it to a private file descriptor.
_protocol_out = sys.stdout


def _setup_logging(level: str | None = None) -> None:
  logging.basicConfig(
      level=getattr(logging, (level or "INFO").upper(), logging.INFO),
      stream=sys.stderr,
      format="[a2a-antigravity-bridge] %(levelname)s %(message)s",
  )


async def emit(event: dict[str, Any]) -> None:
  async with stdout_lock:
    _protocol_out.write(json.dumps(event, separators=(",", ":"), default=str) + "\n")
    _protocol_out.flush()


async def ack(request_id: str, ok: bool = True, **kwargs: Any) -> None:
  payload = {"kind": "ack", "requestId": request_id, "ok": ok}
  payload.update(kwargs)
  await emit(payload)


def _sdk():
  try:
    from google.antigravity import Agent
    from google.antigravity.connections.local.local_connection_config import (
        LocalAgentConfig,
    )
    from google.antigravity import types
    from google.antigravity.hooks import policy
  except Exception as exc:  # pragma: no cover - depends on host Python env
    raise RuntimeError(
        "SDK_NOT_INSTALLED: Install google-antigravity in the Python environment "
        "used by antigravity.pythonPath."
    ) from exc
  return Agent, LocalAgentConfig, types, policy


def _omit_none(data: dict[str, Any]) -> dict[str, Any]:
  return {k: v for k, v in data.items() if v is not None}


def _dump(obj: Any) -> Any:
  if obj is None or isinstance(obj, (str, int, float, bool)):
    return obj
  if isinstance(obj, bytes):
    return obj.decode("utf-8", errors="replace")
  if isinstance(obj, (list, tuple, set)):
    return [_dump(v) for v in obj]
  if isinstance(obj, dict):
    return {str(k): _dump(v) for k, v in obj.items()}
  if hasattr(obj, "model_dump"):
    return _dump(obj.model_dump(mode="json", exclude_none=True))
  if hasattr(obj, "value"):
    return getattr(obj, "value")
  return str(obj)


def _build_capabilities(types: Any, cfg: dict[str, Any] | None) -> Any | None:
  if not cfg:
    return None
  payload = _omit_none({
      "enable_subagents": cfg.get("enableSubagents"),
      "enabled_tools": cfg.get("enabledTools"),
      "disabled_tools": cfg.get("disabledTools"),
  })
  return types.CapabilitiesConfig(**payload) if payload else None


def _build_policies(policy: Any, cfg: dict[str, Any] | None) -> list[Any] | None:
  mode = (cfg or {}).get("mode", "sdkDefault")
  if mode == "sdkDefault" or mode is None:
    return None
  if mode == "allowAll":
    return [policy.allow_all()]
  if mode == "denyAll":
    return [policy.deny_all()]
  if mode == "custom":
    result = []
    for rule in (cfg or {}).get("rules") or []:
      decision = rule.get("decision")
      tool = rule.get("tool")
      if not tool:
        continue
      if decision == "allow":
        result.append(policy.allow(tool))
      elif decision == "deny":
        result.append(policy.deny(tool))
    return result
  raise ValueError(f"Unsupported antigravity.policies.mode: {mode}")


def _build_mcp_servers(types: Any, mcp: dict[str, Any] | None) -> list[Any] | None:
  if not mcp:
    return None
  servers = []
  for name, cfg in mcp.items():
    if cfg.get("enabled") is False:
      continue
    server_type = cfg.get("type")
    common = _omit_none({
        "name": name,
        "timeout_seconds": cfg.get("timeoutSeconds"),
        "enabled_tools": cfg.get("enabledTools"),
        "disabled_tools": cfg.get("disabledTools"),
    })
    if server_type == "stdio":
      servers.append(types.McpStdioServer(**_omit_none({
          **common,
          "command": cfg.get("command"),
          "args": cfg.get("args") or [],
          "env": cfg.get("env"),
      })))
    elif server_type == "http":
      servers.append(types.McpStreamableHttpServer(**_omit_none({
          **common,
          "url": cfg.get("url"),
          "headers": cfg.get("headers"),
          "timeout": cfg.get("timeoutSeconds"),
          "sse_read_timeout": cfg.get("sseReadTimeoutSeconds"),
          "terminate_on_close": cfg.get("terminateOnClose"),
      })))
    else:
      raise ValueError(f"Unsupported MCP transport type for {name}: {server_type}")
  return servers or None


def _build_local_config(bridge_config: dict[str, Any], conversation_id: str | None = None) -> Any:
  Agent, LocalAgentConfig, types, policy = _sdk()
  ag = bridge_config.get("antigravity") or {}
  provider = ag.get("provider") or {}
  auth_mode = provider.get("authMode") or "sdkDefault"

  workspaces = ag.get("workspaces")
  if not workspaces and ag.get("workingDirectory"):
    workspaces = [ag.get("workingDirectory")]

  # CapabilitiesConfig.compaction_threshold is deprecated since google-antigravity 0.1.2x;
  # the threshold now lives on CompactionConfig at the agent-config level.
  compaction = None
  threshold = (ag.get("capabilities") or {}).get("compactionThreshold")
  if threshold:
    compaction = types.CompactionConfig(token_threshold=threshold)

  payload = _omit_none({
      "system_instructions": ag.get("systemInstructions"),
      "capabilities": _build_capabilities(types, ag.get("capabilities")),
      "policies": _build_policies(policy, ag.get("policies")),
      "mcp_servers": _build_mcp_servers(types, bridge_config.get("mcp")),
      "workspaces": workspaces,
      "conversation_id": ag.get("conversationId"),
      "save_dir": ag.get("saveDir"),
      "app_data_dir": ag.get("appDataDir"),
      "response_schema": ag.get("responseSchema"),
      "skills_paths": ag.get("skillsPaths"),
      "compaction_config": compaction,
      "model": ag.get("model"),
  })

  if conversation_id:
    # Resume exactly this conversation; the SDK fails if it does not have it.
    payload["conversation_id"] = conversation_id
    payload["session_continuation_mode"] = types.SessionContinuationMode.RESUME

  if auth_mode == "apiKey":
    if provider.get("apiKey"):
      payload["api_key"] = provider.get("apiKey")
  elif auth_mode == "adc":
    payload["vertex"] = True
    payload["project"] = provider.get("project")
    payload["location"] = provider.get("location")
  elif auth_mode == "sdkDefault":
    pass
  else:
    raise ValueError(f"Unsupported antigravity.provider.authMode: {auth_mode}")

  return Agent, LocalAgentConfig(**payload)


async def handle_initialize(msg: dict[str, Any]) -> None:
  _setup_logging(((msg.get("config") or {}).get("logLevel")))
  _sdk()
  await ack(msg["id"])


async def handle_open_session(msg: dict[str, Any]) -> None:
  request_id = msg["id"]
  session_id = msg["sessionId"]
  conversation_id = msg.get("conversationId") or None
  try:
    Agent, config = _build_local_config(msg.get("config") or {}, conversation_id)
    agent = Agent(config)
    await agent.__aenter__()
    sessions[session_id] = {
        "agent": agent,
        "config": config,
        "lock": asyncio.Lock(),
    }
    # The conversation id is None until the first message of a new session.
    await ack(request_id, conversationId=agent.conversation_id)
  except Exception as exc:
    code = "SESSION_NOT_FOUND" if conversation_id and _is_conversation_not_found(exc) else _error_code(exc)
    await ack(
        request_id,
        False,
        code=code,
        message=_error_message(exc),
        details=_error_details(exc),
    )


async def handle_run(msg: dict[str, Any]) -> None:
  task_id = msg["taskId"]
  session_id = msg["sessionId"]
  await ack(msg["id"])

  state: dict[str, Any] = {
      "task": None,
      "response": None,
      "sessionId": session_id,
      "in_chat": False,
      "was_in_chat": False,
      "announced": False,
  }
  active_tasks[task_id] = state
  state["task"] = asyncio.create_task(_run_task(task_id, session_id, msg.get("prompt") or "", state))
  # Let the task reach its `try` before the next command is read: a task cancelled before it ever ran would end without a
  # terminal event.
  await asyncio.sleep(0)


async def _announce_conversation(session: dict[str, Any], task_id: str, session_id: str, state: dict[str, Any]) -> None:
  """Tell Node the SDK conversation id of this session as soon as the SDK has one."""
  if state["announced"]:
    return
  conversation_id = None
  with contextlib.suppress(Exception):
    conversation_id = session["agent"].conversation_id
  if conversation_id:
    state["announced"] = True
    await emit({
        "kind": "conversation",
        "taskId": task_id,
        "sessionId": session_id,
        "conversationId": conversation_id,
    })


async def _run_task(task_id: str, session_id: str, prompt: str, state: dict[str, Any]) -> None:
  session = sessions.get(session_id)
  if not session:
    await emit({
        "kind": "failed",
        "taskId": task_id,
        "code": "SESSION_NOT_FOUND",
        "message": f"Unknown Antigravity session: {session_id}",
    })
    active_tasks.pop(task_id, None)
    return

  started = time.monotonic()
  response = None
  text_parts: list[str] = []

  try:
    async with session["lock"]:
      state["in_chat"] = True
      try:
        response = await session["agent"].chat(prompt)
      finally:
        state["in_chat"] = False
      state["response"] = response
      await _announce_conversation(session, task_id, session_id, state)

      async for chunk in response.chunks:
        await _announce_conversation(session, task_id, session_id, state)
        cls_name = chunk.__class__.__name__
        if cls_name == "Text":
          text = getattr(chunk, "text", "")
          if text:
            text_parts.append(text)
            await emit({"kind": "text_delta", "taskId": task_id, "text": text})
        elif cls_name == "Thought":
          text = getattr(chunk, "text", "")
          if text:
            await emit({"kind": "thought_delta", "taskId": task_id, "text": text})
        elif hasattr(chunk, "name") and hasattr(chunk, "args"):
          await emit({
              "kind": "tool_call_start",
              "taskId": task_id,
              "toolName": str(getattr(chunk, "name", "unknown")),
              "toolId": getattr(chunk, "id", None),
              "args": _dump(getattr(chunk, "args", {})),
          })

      await _announce_conversation(session, task_id, session_id, state)

      # `usage_metadata` of a ChatResponse is the usage of THIS turn only (the SDK
      # computes it as the connection's cumulative usage minus the usage at the
      # start of the turn): a per-call delta, not a running total.
      usage = _usage_payload(response.usage_metadata, started)
      if usage is not None:
        await emit({"kind": "usage", "taskId": task_id, "usage": usage})

      structured = await response.structured_output()
      if structured is not None:
        await emit({
            "kind": "structured_output",
            "taskId": task_id,
            "output": _dump(structured),
        })

      final_text = "".join(text_parts)
      if not final_text:
        final_text = await response.text()
      await emit({
          "kind": "completed",
          "taskId": task_id,
          "text": final_text,
          "usage": usage,
          "structuredOutput": _dump(structured) if structured is not None else None,
      })
  except asyncio.CancelledError:
    if response is None and state.get("was_in_chat"):
      # Cancelled while `chat()` was sending: the prompt may already be at the
      # harness, which would keep generating with nobody reading. Halt it. (Only
      # here: the session lock guarantees no other turn of this session runs.)
      with contextlib.suppress(Exception):
        await session["agent"].conversation.cancel()
    await emit({"kind": "canceled", "taskId": task_id, "message": "Canceled"})
  except Exception as exc:
    with contextlib.suppress(Exception):
      await _announce_conversation(session, task_id, session_id, state)
    await emit({
        "kind": "failed",
        "taskId": task_id,
        "code": _error_code(exc),
        "message": _error_message(exc),
        "details": _error_details(exc),
    })
  finally:
    active_tasks.pop(task_id, None)


def _usage_payload(usage: Any, started: float) -> dict[str, Any] | None:
  if usage is None:
    return None
  data = _dump(usage)
  if not isinstance(data, dict):
    return None
  return {
      "inputTokens": data.get("prompt_token_count") or 0,
      "outputTokens": data.get("candidates_token_count") or 0,
      "cacheReadTokens": data.get("cached_content_token_count") or 0,
      "cacheWriteTokens": 0,
      "reasoningTokens": data.get("thoughts_token_count") or 0,
      "totalTokens": data.get("total_token_count") or 0,
      "durationMs": int((time.monotonic() - started) * 1000),
  }


async def handle_cancel(msg: dict[str, Any]) -> None:
  """Halt a turn: the SDK's halt request, then stop the task. Idempotent; an unknown task is a no-op."""
  task_id = msg["taskId"]
  active = active_tasks.get(task_id)
  if active:
    # Cancelling the task clears `in_chat`; remember where it was.
    active["was_in_chat"] = bool(active.get("in_chat"))
    response = active.get("response")
    if response is not None:
      with contextlib.suppress(Exception):
        await response.cancel()
    task = active.get("task")
    if task is not None:
      task.cancel()
  await ack(msg["id"])


async def _close_session(session_id: str) -> None:
  session = sessions.pop(session_id, None)
  for active in list(active_tasks.values()):
    if active.get("sessionId") == session_id and active.get("task") is not None:
      active["task"].cancel()
  if session:
    with contextlib.suppress(Exception):
      await session["agent"].__aexit__(None, None, None)


async def handle_close_session(msg: dict[str, Any]) -> None:
  await _close_session(msg["sessionId"])
  await ack(msg["id"])


async def _close_all() -> None:
  for session_id in list(sessions.keys()):
    await _close_session(session_id)


async def handle_shutdown(msg: dict[str, Any]) -> None:
  await _close_all()
  await ack(msg["id"])


def _error_code(exc: BaseException) -> str:
  text = str(exc)
  if text.startswith("SDK_NOT_INSTALLED"):
    return "SDK_NOT_INSTALLED"
  if "API key" in text or "Unauthenticated" in text or "401" in text:
    return "AUTH_ERROR"
  if "ValidationError" in exc.__class__.__name__ or "validation" in text.lower():
    return "CONFIG_VALIDATION_ERROR"
  if isinstance(exc, asyncio.CancelledError):
    return "CANCELED"
  return exc.__class__.__name__.upper()


# The SDK's answer to a `conversation_id` of a conversation it does not have:
#   Failed to create agent: conversation "<id>" not found in "<dir>" (cannot resume)
_CONVERSATION_NOT_FOUND = re.compile(r"conversation\b.*\bnot found\b.*cannot resume", re.IGNORECASE | re.DOTALL)


def _is_conversation_not_found(exc: BaseException) -> bool:
  return bool(_CONVERSATION_NOT_FOUND.search(str(exc)))


def _error_message(exc: BaseException) -> str:
  text = str(exc) or exc.__class__.__name__
  if text.startswith("SDK_NOT_INSTALLED: "):
    return text.split(": ", 1)[1]
  return text


def _error_details(exc: BaseException) -> Any:
  errors = getattr(exc, "errors", None)
  if callable(errors):
    with contextlib.suppress(Exception):
      return errors()
  return None


async def dispatch(msg: dict[str, Any]) -> None:
  if msg.get("protocolVersion") != PROTOCOL_VERSION:
    await ack(
        msg.get("id", ""),
        False,
        code="BRIDGE_PROTOCOL_ERROR",
        message=f"Unsupported protocolVersion: {msg.get('protocolVersion')}",
    )
    return

  command = msg.get("command")
  if command == "initialize":
    await handle_initialize(msg)
  elif command == "open_session":
    await handle_open_session(msg)
  elif command == "run":
    await handle_run(msg)
  elif command == "cancel":
    await handle_cancel(msg)
  elif command == "close_session":
    await handle_close_session(msg)
  elif command == "shutdown":
    await handle_shutdown(msg)
  else:
    await ack(
        msg.get("id", ""),
        False,
        code="BRIDGE_PROTOCOL_ERROR",
        message=f"Unknown command: {command}",
    )


async def read_stdin() -> None:
  loop = asyncio.get_running_loop()
  while True:
    line = await loop.run_in_executor(None, sys.stdin.readline)
    if not line:
      break
    if not line.strip():
      continue
    try:
      msg = json.loads(line)
    except Exception as exc:
      await emit({
          "kind": "failed",
          "code": "BRIDGE_PROTOCOL_ERROR",
          "message": f"invalid JSON on stdin: {exc}",
      })
      continue
    try:
      if not isinstance(msg, dict):
        raise ValueError("message must be a JSON object")
      await dispatch(msg)
    except Exception as exc:
      request_id = msg.get("id") if isinstance(msg, dict) else None
      if request_id:
        # The request that failed gets its answer: Node must not wait for a timeout.
        await ack(
            request_id,
            False,
            code=_error_code(exc),
            message=_error_message(exc),
            details=_error_details(exc),
        )
      else:
        await emit({
            "kind": "failed",
            "code": _error_code(exc),
            "message": _error_message(exc),
            "details": _error_details(exc),
        })
  # stdin closed (Node went away): do not leave harness processes behind.
  await _close_all()


def main() -> None:
  global _protocol_out
  # os.dup gives a descriptor that child processes do not inherit; fd 1 then
  # becomes stderr for everything that is not the protocol.
  _protocol_out = os.fdopen(os.dup(sys.stdout.fileno()), "w", encoding="utf-8", newline="\n")
  os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
  sys.stdout = sys.stderr
  _setup_logging()
  asyncio.run(read_stdin())


if __name__ == "__main__":
  main()
