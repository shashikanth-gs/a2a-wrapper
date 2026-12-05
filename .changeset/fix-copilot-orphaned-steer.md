---
"a2a-copilot": patch
---

A steered message that is refused because its turn ended can no longer run unseen. If Copilot has already started it, or starts it after the turn is gone, that run is aborted (the watch is on the session, not the turn), and what it still produces is kept out of the next message on the context. A steer whose delivery report arrives in the same moment as the idle that ends the turn is refused like any other steer that outlived its turn; it was answered `queued` and its answer was lost.
