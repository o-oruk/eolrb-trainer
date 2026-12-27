import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { BuiltCase, CaseKey } from "../lib/SBBuiltPair";
import { nextBuiltCase } from "../lib/SBCaseClient";
import { loadRepCount, saveRepCount } from "../lib/RepCount";
import { loadSettings, saveSettings, type Settings } from "../lib/Settings";
import { loadJSON, saveJSON } from "../lib/Storage";
import { colorSchemeFor, validFrontsFor, COLOR_LETTERS, COLOR_NAMES, type ColorLetter } from "../lib/ColorScheme";
import { FaceletCube, type MaskT } from "../lib/CubeLib";
import { Face } from "../lib/Defs";
import CubeSim from "./CubeSim";
import "../App.css";

// SB built-pair trainer: one pair is built; choose how to insert it so the
// other pair is left as AUF + one of the listed inserts. Shares the SB page
// with the multislot trainer (see SBPage).

const PAGE_ID = "sb-built";
const KEYS_STORAGE = "eolrb-trainer-sb-built-keys-v1";
const ALL_KEYS: CaseKey[] = ["F-oriented", "F-misoriented", "B-oriented", "B-misoriented"];
// Kept local (not imported from SBBuiltPair) so the solver only ships in the worker.
const caseLabel = (k: CaseKey) => `${k[0] === "F" ? "Front" : "Back"} pair, built ${k.slice(2)}`;
const VIEW_MASK = {
    cp: [0, 0, 0, 0, 1, 1, 1, 1],
    ep: [0, 0, 0, 0, 0, 1, 0, 1, 1, 1, 1, 1],
    tp: [1, 1, 1, 1, 1, 1],
} as MaskT;
const HINT_FACES = [Face.L, Face.B, Face.D];

function SBBuiltPairTrainer({ pageTabs, variantToggle }: { pageTabs: ReactNode; variantToggle: ReactNode }) {
    const [keys, setKeys] = useState<CaseKey[]>(() => {
        const saved = loadJSON<CaseKey[] | null>(KEYS_STORAGE, null);
        return saved ? saved.filter((k) => ALL_KEYS.includes(k)) : ALL_KEYS;
    });
    const [current, setCurrent] = useState<BuiltCase | null>(null);
    const [loading, setLoading] = useState(true);
    const [revealed, setRevealed] = useState(false);
    const [casesOpen, setCasesOpen] = useState(false);
    const [prefs, setPrefs] = useState<Settings>(() => loadSettings());
    const [repCount, setRepCount] = useState<number>(() => loadRepCount(PAGE_ID));
    const requestSeq = useRef(0);

    const facelet = useMemo(() => (current ? FaceletCube.from_cubie(current.cube, VIEW_MASK) : null), [current]);
    const colorScheme = useMemo(() => colorSchemeFor(prefs.topColor, prefs.frontColor), [prefs.topColor, prefs.frontColor]);

    useEffect(() => saveJSON(KEYS_STORAGE, keys), [keys]);
    useEffect(() => saveSettings(prefs), [prefs]);
    useEffect(() => saveRepCount(PAGE_ID, repCount), [repCount]);

    const load = (k: CaseKey[] = keys) => {
        const seq = ++requestSeq.current;
        if (k.length === 0) {
            setCurrent(null);
            setLoading(false);
            return;
        }
        setLoading(true);
        nextBuiltCase(k).then((c) => {
            if (seq !== requestSeq.current) return;
            setCurrent(c);
            setRevealed(false);
            setLoading(false);
        });
    };
    useEffect(() => load(), []);

    const toggleKey = (k: CaseKey) => {
        const next = keys.includes(k) ? keys.filter((x) => x !== k) : [...keys, k];
        setKeys(next);
        load(next);
    };
    const nextRep = () => {
        load();
        setRepCount((c) => c + 1);
    };
    const toggleShowCube = () => setPrefs((p) => ({ ...p, showCube: !p.showCube }));
    const toggleShowMoveCount = () => setPrefs((p) => ({ ...p, showMoveCount: !p.showMoveCount }));
    const setTopColor = (top: ColorLetter) => {
        setPrefs((p) => {
            const validFronts = validFrontsFor(top);
            const frontColor = validFronts.includes(p.frontColor) ? p.frontColor : validFronts[0];
            return { ...p, topColor: top, frontColor };
        });
    };
    const setFrontColor = (frontColor: ColorLetter) => setPrefs((p) => ({ ...p, frontColor }));

    // Space: reveal / next. H: cube. C: cases. Escape: close.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") { setCasesOpen(false); return; }
            const target = e.target as HTMLElement | null;
            const tag = target?.tagName;
            if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || target?.isContentEditable) return;
            if (e.metaKey || e.ctrlKey || e.altKey) return;
            if (e.code === "Space") {
                if (e.repeat) return;
                e.preventDefault();
                if (!current || loading || casesOpen) return;
                if (revealed) nextRep();
                else setRevealed(true);
            } else if (e.code === "KeyH") toggleShowCube();
            else if (e.code === "KeyM") toggleShowMoveCount();
            else if (e.code === "KeyC") setCasesOpen((v) => !v);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    });

    const opts = current?.options ?? [];
    const good = opts.filter((o) => o.secondInsert);
    // Best total among insertions that leave a listed insert.
    const bestTotal = good.length ? Math.min(...good.map((o) => o.total)) : null;

    return (
        <div id="page">
            <header>
                <h1>SB Built Pair Trainer</h1>
                <p className="subtitle">Insert the built pair the way that leaves the other pair as an AUF + insert</p>
                <div className="header-actions">
                    {pageTabs}
                    <div className="tab-divider" />
                    {variantToggle}
                    <button className="settings-toggle sb-pill-mode" onClick={() => setCasesOpen(true)}>
                        Cases: {keys.length}/{ALL_KEYS.length}
                        <span className="chevron">&#9662;</span>
                    </button>
                    <button className="settings-toggle pill-cube" onClick={toggleShowCube}>
                        {prefs.showCube ? "Hide cube" : "Show cube"}
                    </button>
                    <div className="rep-counter">
                        <span className="settings-toggle rep-pill">
                            Reps: <span className="rep-count-value">{repCount}</span>
                        </span>
                        <button className="rep-reset" onClick={() => setRepCount(0)} aria-label="Reset rep counter" title="Reset rep counter">
                            &#8635;
                        </button>
                    </div>
                </div>
                <p className="keybind-hint">space: reveal / next case &nbsp;·&nbsp; m: move count &nbsp;·&nbsp; c: cases &nbsp;·&nbsp; h: hide cube</p>
            </header>

            <main>
                {prefs.showCube && facelet && (
                    <div className="cube-panel-wrap">
                        <div className="cube-panel">
                            <CubeSim width={300} height={300} cube={facelet} colorScheme={colorScheme} theme="dark" facesToReveal={HINT_FACES} hintDistance={3} />
                        </div>
                        <div className="orientation-picker">
                            <label>
                                Top
                                <select value={prefs.topColor} onChange={(e) => setTopColor(e.target.value as ColorLetter)}>
                                    {COLOR_LETTERS.map((c) => (
                                        <option key={c} value={c}>{COLOR_NAMES[c]}</option>
                                    ))}
                                </select>
                            </label>
                            <label>
                                Front
                                <select value={prefs.frontColor} onChange={(e) => setFrontColor(e.target.value as ColorLetter)}>
                                    {validFrontsFor(prefs.topColor).map((c) => (
                                        <option key={c} value={c}>{COLOR_NAMES[c]}</option>
                                    ))}
                                </select>
                            </label>
                        </div>
                    </div>
                )}

                <div className="info-panel">
                    {current ? (
                        <>
                            <div className="card">
                                <div className="card-label">Case</div>
                                <div className="case-name">{caseLabel(current.key)}</div>
                            </div>
                            <div className="card">
                                <div className="card-label">Scramble {loading && <span className="sb-loading">· generating next…</span>}</div>
                                <div className="scramble">{current.scramble}</div>
                            </div>
                            <div className="stat-row">
                                <label className="stat-toggle">
                                    <input type="checkbox" checked={prefs.showMoveCount} onChange={toggleShowMoveCount} />
                                    <span className="stat-label">Target (insert → insert)</span>
                                </label>
                                {prefs.showMoveCount ? (
                                    <span className="stat-value">{bestTotal}</span>
                                ) : (
                                    <span className="stat-value stat-value-hidden">hidden</span>
                                )}
                            </div>
                        </>
                    ) : (
                        <div className="card empty-state">
                            <div className="card-label">{keys.length === 0 ? "No cases selected" : "Generating case…"}</div>
                            {keys.length === 0 ? (
                                <button className="primary" onClick={() => setCasesOpen(true)}>Choose cases</button>
                            ) : (
                                <p>The first one builds the solver tables, about a second.</p>
                            )}
                        </div>
                    )}
                </div>

                {current && (
                    <div className="solutions-panel sb-solutions">
                        <div className="card-label">Ways to insert it</div>
                        {revealed ? (
                            <>
                                <div className="sb-summary">
                                    <div>
                                        {good.length} of {opts.length} insertion{opts.length > 1 ? "s" : ""} leave an insert for the other pair
                                    </div>
                                </div>
                                <ol className="sb-routes">
                                    {opts.map((o) => (
                                        <li key={o.first} className={`sb-route ${o.secondInsert ? "sb-best" : ""}`}>
                                            <div className="sb-route-main">
                                                <span className="sb-alg">{o.first}</span>
                                                <span className="sb-arrow">→</span>
                                                <span className="sb-alg">{o.second}</span>
                                                {o.secondInsert ? <span className="sb-badge">insert</span> : <span className="sb-insert">no listed insert</span>}
                                                <span className="sb-total">= {o.total}</span>
                                            </div>
                                            {o.cancel && <div className="sb-cancel">Cancels: {o.cancel}</div>}
                                        </li>
                                    ))}
                                </ol>
                            </>
                        ) : (
                            <p className="solutions-placeholder">Pick your insertion, then reveal.</p>
                        )}
                    </div>
                )}
            </main>

            {current && (
                <div className="action-row">
                    {!revealed ? (
                        <button className="primary action-primary" onClick={() => setRevealed(true)}>Reveal solutions</button>
                    ) : (
                        <button className="primary action-primary" onClick={nextRep} disabled={loading}>
                            {loading ? "Generating…" : "Next case"}
                        </button>
                    )}
                </div>
            )}

            {casesOpen && (
                <div className="modal-backdrop" onClick={() => setCasesOpen(false)}>
                    <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
                        <div className="modal-header">
                            <h2>Built pairs to train</h2>
                            <button className="modal-close" onClick={() => setCasesOpen(false)} aria-label="Close">&times;</button>
                        </div>
                        <div className="modal-body">
                            <div className="toggle-row">
                                {ALL_KEYS.map((k) => (
                                    <label key={k} className={`toggle-chip ${keys.includes(k) ? "on" : ""}`}>
                                        <input type="checkbox" checked={keys.includes(k)} onChange={() => toggleKey(k)} />
                                        <span className="chip-label">{caseLabel(k)}</span>
                                    </label>
                                ))}
                            </div>
                        </div>
                        <div className="modal-footer">
                            <button className="primary" onClick={() => setCasesOpen(false)}>Done</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

export default SBBuiltPairTrainer;
