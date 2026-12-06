"""Interoperability check with the official A2A Python SDK client (a2a-sdk, ClientFactory).

    pip install -r scripts/interop/requirements.txt
    python scripts/interop/py_client.py http://127.0.0.1:3101

Against one running wrapper it creates a client for every combination of transport (JSON-RPC, REST)
and protocol version (1.0, 0.3), and with each one sends a message without streaming and with streaming.
Every call must end in a completed task whose answer contains the expected text.

Run through examples/mock-ollama/smoke.mjs (see scripts/interop/README.md), which starts the wrapper.
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
import uuid

import httpx

from a2a.client import A2ACardResolver, ClientConfig, ClientFactory
from a2a.helpers import new_text_message
from a2a.types import Role, SendMessageRequest, TaskState
from google.protobuf.json_format import MessageToDict

EXPECTED = os.environ.get("INTEROP_EXPECT", "pong-from-mock-ollama")


class CheckFailed(Exception):
    def __init__(self, message: str, detail: object = None):
        super().__init__(message)
        self.detail = detail


def texts(node: object, out: list[str] | None = None) -> list[str]:
    """The text of every text part, leaving out the user's own message (it is echoed in task.history)."""
    out = [] if out is None else out
    if isinstance(node, list):
        for item in node:
            texts(item, out)
    elif isinstance(node, dict):
        if node.get("role") == "ROLE_USER":
            return out
        for key, value in node.items():
            if key == "text" and isinstance(value, str):
                out.append(value)
            else:
                texts(value, out)
    return out


def last_state(events: list[dict]) -> str | None:
    states = []
    for event in events:
        for kind in ("task", "statusUpdate"):
            state = event.get(kind, {}).get("status", {}).get("state")
            if state:
                states.append(state)
    return states[-1] if states else None


async def run(base_url: str, binding: str, version: str) -> tuple[int, list[str]]:
    wire: list[str] = []

    async def record(request: httpx.Request) -> None:
        rpc = ""
        try:
            rpc = json.loads(request.content or b"{}").get("method", "")
        except (ValueError, AttributeError):
            pass
        entry = f"{request.method} {request.url.path}{' ' + rpc if rpc else ''}"
        if entry not in wire:
            wire.append(entry)

    # A 1.0 client announces its version when it fetches the card and gets the 1.0 card. A 0.3 client sends no
    # version header and gets the 0.3 card, which the SDK's compatibility layer converts.
    headers = {"A2A-Version": "1.0"} if version == "1.0" else {}
    async with httpx.AsyncClient(timeout=120, headers=headers, event_hooks={"request": [record]}) as http:
        card = await A2ACardResolver(http, base_url).get_agent_card()
        # The card lists every interface the server has. Keep the one under test so the factory cannot pick another.
        chosen = [
            i
            for i in card.supported_interfaces
            if i.protocol_binding == binding and i.protocol_version.split(".")[:2] == version.split(".")
        ][:1]
        if not chosen:
            raise CheckFailed(f"the agent card lists no {binding} {version} interface", MessageToDict(card))
        del card.supported_interfaces[:]
        card.supported_interfaces.extend(chosen)
        wire.clear()

        total = 0
        for streaming in (False, True):
            label = "streaming" if streaming else "non-streaming"
            config = ClientConfig(streaming=streaming, httpx_client=http, supported_protocol_bindings=[binding])
            client = ClientFactory(config).create(card)
            message = new_text_message("Reply with exactly: pong", context_id=str(uuid.uuid4()), role=Role.ROLE_USER)
            events = [MessageToDict(e) async for e in client.send_message(SendMessageRequest(message=message))]
            total += len(events)
            state = last_state(events)
            if state != TaskState.Name(TaskState.TASK_STATE_COMPLETED):
                raise CheckFailed(f"{label}: last task state is {state}", events)
            if EXPECTED not in "\n".join(texts(events)):
                raise CheckFailed(f'{label}: no event contains "{EXPECTED}"', events)
        return total, wire


async def main() -> int:
    if len(sys.argv) < 2:
        print("usage: py_client.py <base-url>", file=sys.stderr)
        return 64
    base_url = sys.argv[1].rstrip("/")
    failed = False
    for binding in ("JSONRPC", "HTTP+JSON"):
        for version in ("1.0", "0.3"):
            label = f"a2a-sdk (Python)  {binding:<9}  A2A {version}"
            try:
                events, wire = await run(base_url, binding, version)
                print(f"  PASS  {label}  send_message without and with streaming ({events} events)  wire: {', '.join(wire)}")
            except Exception as err:  # noqa: BLE001 - report every failure, then exit non-zero
                failed = True
                print(f"  FAIL  {label}  {type(err).__name__}: {err}", file=sys.stderr)
                detail = getattr(err, "detail", None)
                if detail is not None:
                    print(json.dumps(detail, indent=2, default=str)[:3000], file=sys.stderr)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
