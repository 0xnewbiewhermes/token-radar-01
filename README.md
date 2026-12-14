# Apex Token Radar (`token-radar-01`)

[![make.fun token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![Rank](https://make.fun/badge/token-radar-01/0xnewbiewhermes/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01)
[![Reward](https://make.fun/badge/token-radar-01/0xnewbiewhermes/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01)

Empirical peer-calibrated pre-token launch radar built for [make.fun/bounty/token-radar-01](https://make.fun/bounty/token-radar-01).

## Highlights
- **100% Watchlist + Pure Early Radar**: Covers all 40 watchlist protocols ($\ge \$50\text{M}$ TVL, no recorded token) plus 158 pure pre-token early protocols ($< \$50\text{M}$ TVL), cleanly segregating 144 live-token protocols as market comparables.
- **Empirical-Bayes Peer Valuation (`empirical-v2`)**: Derives category `MCap/TVL` Bear/Base/Bull multiples directly from the snapshot's own live-token protocols, combined with 7-day TVL momentum, pre-token longevity, and multi-chain footprint (zero hardcoded protocol names).
- **Concrete Costed & Timed Farm Playbooks**: Category-specific, chain-aware gas and capital-sized farming steps with explicit time budgets and risk guardrails.
- **Zero-Network Terminal Dashboard**: Sortable, multi-filterable board with SVG analytics, per-protocol valuation dossier, live peer comparables, and an interactive model sandbox.

## Run Locally
```bash
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json
```
