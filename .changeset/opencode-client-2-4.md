---
"a2a-opencode": patch
---

Update the OpenCode 2.x client `@opencode/client` from 2.3.2 to 2.4.5. The calls and events the wrapper uses are unchanged, so there
is no code or configuration change, and OpenCode 1.x and 2.x servers are both still supported. `@opencode-ai/sdk` (1.x client,
1.19.6) is already the latest release; `effect` stays at 4.1.0 because the 2.x client's packages require exactly that version.

Remove the unused dependencies `swagger-ui-express` and `@types/swagger-ui-express`. Nothing in the package imported them. If your
own code relied on getting `swagger-ui-express` through `a2a-opencode`, add it to your project.
