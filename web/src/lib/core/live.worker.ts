import { runLive, type LiveRequest } from "./live";

self.onmessage = (e: MessageEvent<LiveRequest>) => self.postMessage(runLive(e.data));
self.postMessage("ready");
