import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Combo, PairId, SBCase, SBMode } from "../lib/SBMultislot";
import { nextCase } from "../lib/SBCaseClient";
import { loadRepCount, saveRepCount } from "../lib/RepCount";
import { loadSettings, saveSettings, type Settings } from "../lib/Settings";
import { loadJSON, saveJSON } from "../lib/Storage";
import { colorSchemeFor, validFrontsFor, COLOR_LETTERS, COLOR_NAMES, type ColorLetter } from "../lib/ColorScheme";
import { FaceletCube, type MaskT } from "../lib/CubeLib";
import { Face } from "../lib/Defs";
import CubeSim from "./CubeSim";
import "../App.css";

const PAGE_ID = "sb";
const PREFS_KEY = "eolrb-trainer-sb-multislot-v2";
// Only FB + SB pieces (and centers) are coloured; the rest is grey.
const VIEW_MASK = {
    cp: [0, 0, 0, 0, 1, 1, 1, 1],
    ep: [0, 0, 0, 0, 0, 1, 0, 1, 1, 1, 1, 1],
    tp: [1, 1, 1, 1, 1, 1],
} as MaskT;
const HINT_FACES = [Face.L, Face.B, Face.D];
const HINT_DISTANCE = 3;
const ROUTES_SHOWN = 12;

type SBPrefs = { mode: SBMode; allowF: boolean };
const DEFAULT_PREFS: SBPrefs = { mode: "random", allowF: true };

const MODE_LABEL: Record<SBMode, string> = { random: "Random states", "3mover": "3-mover setups" };

// Kept local (rather than imported from SBMultislot) so the solver itself
// is only bundled into the worker, not the main page.
const pairName = (p: PairId) => (p === "F" ? "front" : "back");
const pairLabel = (p: PairId) => (p === "F" ? "Front" : "Back");

function RouteRow({ c, best }: { c: Combo; best: number }) {
    const ins = c.secondInsert;
    const badge = c.setsUp ? (c.secondLen === 3 ? "3-mover" : "free pair") : null;
    return (
        <li className={`sb-route ${c.total === best ? "sb-best" : ""}`}>
            <div className="sb-route-main">
                <span className={`sb-pair-tag sb-pair-${c.firstPair}`}>{pairLabel(c.firstPair)} first</span>
                <span className="sb-alg">{c.first}</span>
                <span className="sb-len">({c.firstLen})</span>
                <span className="sb-arrow">→</span>
                <span className="sb-alg">{c.second}</span>
                <span className="sb-len">({c.secondLen})</span>
                {badge && <span className="sb-badge">{badge}</span>}
                {ins && <span className="sb-insert">{ins.auf ? "AUF + " : ""}{ins.label}</span>}
                <span className="sb-total" title="Executed moves, cancellations counted">= {c.total}</span>
            </div>
            {(c.cancel || c.secondAlts.length > 0 || c.variants.length > 0) && (
                <div className="sb-route-extra">
                    {c.cancel && (
                        <div className="sb-cancel">
                            Cancels: {c.cancel.from} → {c.cancel.to} (−{c.cancel.saved})
                        </div>
                    )}
                    {c.secondAlts.length > 0 && <span>2nd pair also: {c.secondAlts.join(", ")}</span>}
                    {c.variants.length > 0 && (
                        <details>
                            <summary>+{c.variants.length} R/r/M variant{c.variants.length > 1 ? "s" : ""}</summary>
                            <ul>
                                {c.variants.map((v) => (
                                    <li key={v} className="sb-alg">{v}</li>
                                ))}
                            </ul>
                        </details>
                    )}
                </div>
            )}
        </li>
    );
}

function SBMultislotTrainer({ pageTabs, variantToggle }: { pageTabs: ReactNode; variantToggle?: ReactNode }) {
    const [sbPrefs, setSbPrefs] = useState<SBPrefs>(() => ({ ...DEFAULT_PREFS, ...loadJSON<Partial<SBPrefs>>(PREFS_KEY, {}) }));
    const [current, setCurrent] = useState<SBCase | null>(null);
    const [loading, setLoading] = useState(true);
    const [revealed, setRevealed] = useState(false);
    const [prefs, setPrefs] = useState<Settings>(() => loadSettings());
    const [repCount, setRepCount] = useState<number>(() => loadRepCount(PAGE_ID));
    // Ignore a stale reply if settings changed (or Next was pressed) while
    // an earlier request was still generating.
    const requestSeq = useRef(0);

    const facelet = useMemo(() => (current ? FaceletCube.from_cubie(current.cube, VIEW_MASK) : null), [current]);
    const colorScheme = useMemo(() => colorSchemeFor(prefs.topColor, prefs.frontColor), [prefs.topColor, prefs.frontColor]);

    useEffect(() => saveJSON(PREFS_KEY, sbPrefs), [sbPrefs]);
    useEffect(() => saveSettings(prefs), [prefs]);
    useEffect(() => saveRepCount(PAGE_ID, repCount), [repCount]);

    const load = (p: SBPrefs = sbPrefs) => {
        const seq = ++requestSeq.current;
        setLoading(true);
        nextCase(p.mode, { allowF: p.allowF }).then((c) => {
            if (seq !== requestSeq.current) return;
            setCurrent(c);
            setRevealed(false);
            setLoading(false);
        });
    };

    // First case on mount.
    useEffect(() => load(), []);

    const updatePrefs = (patch: Partial<SBPrefs>) => {
        const p = { ...sbPrefs, ...patch };
        setSbPrefs(p);
        load(p);
    };
    const toggleMode = () => updatePrefs({ mode: sbPrefs.mode === "random" ? "3mover" : "random" });
    const toggleF = () => updatePrefs({ allowF: !sbPrefs.allowF });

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

    // Space: reveal / next. H: cube. M: mode. F: F/B triggers.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement | null;
            const tag = target?.tagName;
            if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || target?.isContentEditable) return;
            if (e.metaKey || e.ctrlKey || e.altKey) return;
            if (e.code === "Space") {
                if (e.repeat) return;
                e.preventDefault();
                if (!current || loading) return;
                if (revealed) nextRep();
                else setRevealed(true);
            } else if (e.code === "KeyH") toggleShowCube();
            else if (e.code === "KeyM") toggleMode();
            else if (e.code === "KeyF") toggleF();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    });

    const a = current?.analysis;
    const greedyBest = a ? Math.min(...a.greedy.map((g) => g.minTotal)) : 0;
    const greedyWorst = a ? Math.max(...a.greedy.map((g) => g.maxTotal)) : 0;
    const shortestPairs = a ? a.greedy.map((g) => pairName(g.pair)).join(" / ") : "";
    const shortestLen = a ? Math.min(a.pairOpt.F, a.pairOpt.B) : 0;

    return (
        <div id="page">
            <header>
                <h1>SB Multislot Trainer</h1>
                <p className="subtitle">Roux second block: pick the first pair, and the solution for it, that sets up the second</p>
                <div className="header-actions">
                    {pageTabs}
                    <div className="tab-divider" />
                    {variantToggle}
                    <button className="settings-toggle sb-pill-mode" onClick={toggleMode} title="Random: any FB + DR state. 3-mover setups: only states where a best route leaves the second pair as one of the listed 3-move inserts (or a 1-2 move freebie).">
                        {MODE_LABEL[sbPrefs.mode]}
                    </button>
                    <button className="settings-toggle sb-pill-fb" onClick={toggleF} title="Allow F / f sandwiches (F' U' F, sledgehammer, f R f', ...) or R r U M only">
                        F moves: {sbPrefs.allowF ? "on" : "off"}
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
                <p className="keybind-hint">
                    space: reveal / next case &nbsp;·&nbsp; m: mode &nbsp;·&nbsp; f: F moves &nbsp;·&nbsp; h: hide cube
                </p>
            </header>

            <main>
                {prefs.showCube && facelet && (
                    <div className="cube-panel-wrap">
                        <div className="cube-panel">
                            <CubeSim
                                width={300}
                                height={300}
                                cube={facelet}
                                colorScheme={colorScheme}
                                theme="dark"
                                facesToReveal={HINT_FACES}
                                hintDistance={HINT_DISTANCE}
                            />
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
                    {current && a ? (
                        <>
                            <div className="card">
                                <div className="card-label">Scramble {loading && <span className="sb-loading">· generating next…</span>}</div>
                                <div className="scramble">{current.scramble}</div>
                            </div>
                            <div className="stat-row">
                                <label className="stat-toggle">
                                    <input type="checkbox" checked={prefs.showMoveCount} onChange={toggleShowMoveCount} />
                                    <span className="stat-label">Target (best pair → pair)</span>
                                </label>
                                {prefs.showMoveCount ? (
                                    <span className="stat-value">{a.best}</span>
                                ) : (
                                    <span className="stat-value stat-value-hidden">hidden</span>
                                )}
                            </div>
                        </>
                    ) : (
                        <div className="card empty-state">
                            <div className="card-label">Generating case…</div>
                            <p>The first one builds the solver tables, about a second.</p>
                        </div>
                    )}
                </div>

                {current && a && (
                    <div className="solutions-panel sb-solutions">
                        <div className="card-label">Solutions</div>
                        {revealed ? (
                            <>
                                <div className="sb-summary">
                                    <div>
                                        Best pair → pair: <strong>{a.best}</strong>
                                        {greedyBest > a.best && <span className="sb-save"> saves {greedyBest - a.best} vs. greedy</span>}
                                    </div>
                                    <div>
                                        Greedy (shortest pair first: {shortestPairs}, {shortestLen}):{" "}
                                        <strong>{greedyBest === greedyWorst ? greedyBest : `${greedyBest}–${greedyWorst}`}</strong>
                                    </div>
                                    <div className="sb-summary-sub">
                                        Pair optima: front {a.pairOpt.F}, back {a.pairOpt.B}
                                    </div>
                                </div>
                                <ol className="sb-routes">
                                    {a.combos.slice(0, ROUTES_SHOWN).map((c, i) => (
                                        <RouteRow key={i} c={c} best={a.best} />
                                    ))}
                                </ol>
                                {a.together.length > 0 && (
                                    <div className="sb-together">
                                        <div className="card-label">Both pairs at once</div>
                                        <ul>
                                            {a.together.map((t) => (
                                                <li key={t.alg}>
                                                    <span className="sb-alg">{t.alg}</span> <span className="sb-len">({t.len})</span>
                                                </li>
                                            ))}
                                        </ul>
                                    </div>
                                )}
                            </>
                        ) : (
                            <p className="solutions-placeholder">Find your pair-then-pair route, then reveal.</p>
                        )}
                    </div>
                )}
            </main>

            {current && (
                <div className="action-row">
                    {!revealed ? (
                        <button className="primary action-primary" onClick={() => setRevealed(true)} disabled={loading && !current}>
                            Reveal solutions
                        </button>
                    ) : (
                        <button className="primary action-primary" onClick={nextRep} disabled={loading}>
                            {loading ? "Generating…" : "Next case"}
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}

export default SBMultislotTrainer;
