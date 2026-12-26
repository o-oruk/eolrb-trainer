import { generateCase, type AnalyzeOptions, type SBMode } from "./SBMultislot";

// Runs SB case generation off the main thread: the one-time table build
// (~1 s) and the occasional slow case would otherwise freeze the page.
// Replies with the scramble + analysis; the page rebuilds the cube from the
// scramble (CubieCube instances don't survive postMessage).

export type SBRequest = { id: number; mode: SBMode; opts: AnalyzeOptions };

self.onmessage = (e: MessageEvent<SBRequest>) => {
    const { id, mode, opts } = e.data;
    const c = generateCase(mode, opts);
    self.postMessage({ id, scramble: c.scramble, analysis: c.analysis });
};
