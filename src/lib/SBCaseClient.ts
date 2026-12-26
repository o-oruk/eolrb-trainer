import { CubieCube } from "./CubeLib";
import type { AnalyzeOptions, Analysis, SBCase, SBMode } from "./SBMultislot";
import type { SBRequest } from "./sbWorker";

// Main-thread side of sbWorker: request a case, get a promise. Keeps one
// case pre-generated for the current settings so "Next case" is instant.

let worker: Worker | null = null;
let nextId = 0;
const pending = new Map<number, (c: SBCase) => void>();

function getWorker(): Worker {
    if (!worker) {
        worker = new Worker(new URL("./sbWorker.ts", import.meta.url), { type: "module" });
        worker.onmessage = (e: MessageEvent<{ id: number; scramble: string; analysis: Analysis }>) => {
            const { id, scramble, analysis } = e.data;
            const resolve = pending.get(id);
            pending.delete(id);
            resolve?.({ cube: new CubieCube().apply(scramble), scramble, analysis });
        };
    }
    return worker;
}

function request(mode: SBMode, opts: AnalyzeOptions): Promise<SBCase> {
    const id = nextId++;
    return new Promise((resolve) => {
        pending.set(id, resolve);
        const msg: SBRequest = { id, mode, opts };
        getWorker().postMessage(msg);
    });
}

let prefetched: { key: string; promise: Promise<SBCase> } | null = null;
const keyOf = (mode: SBMode, opts: AnalyzeOptions) => `${mode}:${opts.allowFB}`;

/** The next case for these settings, using (and then replacing) the prefetched one. */
export function nextCase(mode: SBMode, opts: AnalyzeOptions): Promise<SBCase> {
    const key = keyOf(mode, opts);
    const promise = prefetched?.key === key ? prefetched.promise : request(mode, opts);
    prefetched = { key, promise: promise.then(() => request(mode, opts)) };
    return promise;
}
