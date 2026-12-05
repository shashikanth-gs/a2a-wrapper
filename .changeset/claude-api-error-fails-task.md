---
"a2a-claude": patch
---

A backend API error (a rejected or forbidden key, an overloaded service) now fails the task. The SDK reports these as a successful result flagged `is_error`, so the task used to complete with the error text as its answer. HTTP 401 and 403 carry code `auth`, other errors `backend`.
