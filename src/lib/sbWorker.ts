import { generateCase, type AnalyzeOptions, type SBMode } from "./SBMultislot";
import { generateBuiltCase, type CaseKey } from "./SBBuiltPair";

// Runs SB case generation off the main thread: the one-time table build
// (~1 s) and the occasional slow case would otherwise freeze the page.
// Replies with the scramble + analysis; the page rebuilds the cube from the
// scramble (CubieCube instances don't survive postMessage).

export type SBRequest = { id: number; mode: SBMode; opts: AnalyzeOptions };
export type BuiltRequest = { id: number; kind: "built"; keys: CaseKey[]; skipDoubleBuilt: boolean };

self.onmessage = (e: MessageEvent<SBRequest | BuiltRequest>) => {
    const msg = e.data;
    if ("kind" in msg && msg.kind === "built") {
        const c = generateBuiltCase(msg.keys, msg.skipDoubleBuilt);
        self.postMessage({ id: msg.id, scramble: c.scramble, built: { key: c.key, options: c.options } });
        return;
    }
    const { id, mode, opts } = msg as SBRequest;
    const c = generateCase(mode, opts);
    self.postMessage({ id, scramble: c.scramble, analysis: c.analysis });
};
