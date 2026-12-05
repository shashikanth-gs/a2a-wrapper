import { InMemoryTaskStore } from "../../runtime/task-store.js";
import { taskStoreContractTests } from "./task-store-contract.js";

// A future SQLite / Postgres store is verified by the same suite: taskStoreContractTests("SqliteTaskStore", () => new SqliteTaskStore(...)).
taskStoreContractTests("InMemoryTaskStore", () => new InMemoryTaskStore());
