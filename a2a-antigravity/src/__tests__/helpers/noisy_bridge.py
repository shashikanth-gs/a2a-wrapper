"""A bridge that pollutes its stdout with lines that are not protocol (tests only)."""

import json
import sys


def out(line):
  sys.stdout.write(line + "\n")
  sys.stdout.flush()


def emit(event):
  out(json.dumps(event))


def garbage():
  out("this is not json")
  out('{"no_kind": true}')
  out('{"kind":"text_delta","taskId":"nobody","text":"for no run"}')
  out('{"kind":"failed","code":"BRIDGE_PROTOCOL_ERROR","message":"not for any task"}')
  out('{"kind":"ack","requestId":"unknown","ok":true}')
  out("")
  out("{truncated")


for raw in sys.stdin:
  msg = json.loads(raw)
  command = msg["command"]
  garbage()
  emit({"kind": "ack", "requestId": msg["id"], "ok": True})
  if command == "run":
    task = msg["taskId"]
    emit({"kind": "conversation", "taskId": task, "conversationId": "f" * 32})
    garbage()
    emit({"kind": "text_delta", "taskId": task, "text": "survived"})
    garbage()
    emit({"kind": "completed", "taskId": task, "text": "survived"})
  if command == "shutdown":
    break
