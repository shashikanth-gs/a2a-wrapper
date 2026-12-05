---
"a2a-antigravity": patch
---

Pin the whole Python dependency tree in `requirements.txt`, so `a2a-antigravity setup` and the Docker image install the same
versions every time. `google-antigravity` stays at 0.1.24. On Intel macOS `cryptography` is held at 48.0.1, the last release
with a wheel for it.
