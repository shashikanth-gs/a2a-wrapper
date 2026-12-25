---
"a2a-acp": patch
---

Security, Windows only: `acp.command` without a path is looked up in the `PATH` alone. Before, a file with that name in the workspace was started instead of the agent, and so was a `node` there when the agent was installed with npm. The agent now also gets `NoDefaultCurrentDirectoryInExePath=1`, so in `cmd` it has to write `.\gradlew` for a program in the workspace, and so do scripts of the project that it runs, such as npm scripts.
