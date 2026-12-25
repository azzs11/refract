import { timeRegExp, type TimeRequest } from "./stopwatch";

self.onmessage = (e: MessageEvent<TimeRequest>) => self.postMessage(timeRegExp(e.data));
self.postMessage("ready");
