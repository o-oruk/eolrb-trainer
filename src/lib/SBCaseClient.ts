import { CubieCube } from "./CubeLib";
import type { AnalyzeOptions, Analysis, SBCase, SBMode } from "./SBMultislot";
import type { SBRequest, BuiltRequest } from "./sbWorker";
import type { BuiltCase, CaseKey, Option } from "./SBBuiltPair";

// Main-thread side of sbWorker: request a case, get a promise. Keeps one
// case pre-generated for the current settings so "Next case" is instant.

let worker: Worker | null = null;
let nextId = 0;
type Reply = { id: number; scramble: string; analysis?: Analysis; built?: { key: CaseKey; options: Option[] } };
const pending = new Map<number, (r: Reply) => void>();

function getWorker(): Worker {
    if (!worker) {
        worker = new Worker(new URL("./sbWorker.ts", import.meta.url), { type: "module" });
        worker.onmessage = (e: MessageEvent<Reply>) => {
            const resolve = pending.get(e.data.id);
            pending.delete(e.data.id);
            resolve?.(e.data);
        };
    }
    return worker;
}

function send(msg: SBRequest | BuiltRequest): Promise<Reply> {
    return new Promise((resolve) => {
        pending.set(msg.id, resolve);
        getWorker().postMessage(msg);
    });
}

function request(mode: SBMode, opts: AnalyzeOptions): Promise<SBCase> {
    return send({ id: nextId++, mode, opts }).then((r) => ({
        cube: new CubieCube().apply(r.scramble), scramble: r.scramble, analysis: r.analysis!,
    }));
}

function requestBuilt(keys: CaseKey[], skipDoubleBuilt: boolean): Promise<BuiltCase> {
    return send({ id: nextId++, kind: "built", keys, skipDoubleBuilt }).then((r) => ({
        cube: new CubieCube().apply(r.scramble), scramble: r.scramble, key: r.built!.key, options: r.built!.options,
    }));
}

let prefetchedBuilt: { key: string; promise: Promise<BuiltCase> } | null = null;

/** Next built-pair case for these case types, prefetching the one after. */
export function nextBuiltCase(keys: CaseKey[], skipDoubleBuilt: boolean): Promise<BuiltCase> {
    const key = [...keys].sort().join(",") + ":" + skipDoubleBuilt;
    const promise = prefetchedBuilt?.key === key ? prefetchedBuilt.promise : requestBuilt(keys, skipDoubleBuilt);
    prefetchedBuilt = { key, promise: promise.then(() => requestBuilt(keys, skipDoubleBuilt)) };
    return promise;
}

let prefetched: { key: string; promise: Promise<SBCase> } | null = null;
const keyOf = (mode: SBMode, opts: AnalyzeOptions) => `${mode}:${opts.allowF}`;

/** The next case for these settings, using (and then replacing) the prefetched one. */
export function nextCase(mode: SBMode, opts: AnalyzeOptions): Promise<SBCase> {
    const key = keyOf(mode, opts);
    const promise = prefetched?.key === key ? prefetched.promise : request(mode, opts);
    prefetched = { key, promise: promise.then(() => request(mode, opts)) };
    return promise;
}
