import { EventEmitter } from "node:events";
import type { Message } from "./store.ts";

export const chatEvents = new EventEmitter<{ message: [Message] }>();
