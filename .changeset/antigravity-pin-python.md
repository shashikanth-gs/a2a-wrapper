---
"a2a-antigravity": patch
---

Pin the whole Python dependency tree in `requirements.txt`, so `a2a-antigravity setup` and the Docker image install the same
versions every time. `google-antigravity` stays at 0.1.24. On Intel macOS only, `cryptography` is held at 48.0.1, the last release with a wheel for it; that release has known
advisories (fixed in 49.0.0 and 50.0.0). Other platforms get a current release.
