import { useEffect, useState, type ReactNode } from "react";
import { loadJSON, saveJSON } from "../lib/Storage";
import SBMultislotTrainer from "./SBMultislotTrainer";
import SBBuiltPairTrainer from "./SBBuiltPairTrainer";

// The SB tab holds two trainers: multislot (any state, pick pair + solution)
// and built pair (pick how to insert an already-built pair).
type Variant = "multislot" | "built";
const STORAGE_KEY = "eolrb-trainer-sb-variant-v1";

function SBPage({ pageTabs }: { pageTabs: ReactNode }) {
    const [variant, setVariant] = useState<Variant>(() => loadJSON<Variant>(STORAGE_KEY, "multislot"));
    useEffect(() => saveJSON(STORAGE_KEY, variant), [variant]);

    const toggle = (
        <div className="tab-group">
            <button type="button" className={`page-tab ${variant === "multislot" ? "active" : ""}`} onClick={() => setVariant("multislot")}>
                Multislot
            </button>
            <button type="button" className={`page-tab ${variant === "built" ? "active" : ""}`} onClick={() => setVariant("built")}>
                Built pair
            </button>
        </div>
    );
    return variant === "multislot"
        ? <SBMultislotTrainer pageTabs={pageTabs} variantToggle={toggle} />
        : <SBBuiltPairTrainer pageTabs={pageTabs} variantToggle={toggle} />;
}

export default SBPage;
