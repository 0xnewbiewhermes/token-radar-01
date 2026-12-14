// Empirical peer-calibrated pre-token valuation model and concrete farm playbook engine.
//
// Zero protocol names are hardcoded. Every valuation multiple is derived directly from the
// sealed snapshot's own live-token cohort via Empirical-Bayes category shrinkage:
//
//   peerMult     = clamp((n * clamp(catMed, 0.06, 0.90) + K * globalMed) / (n + K), 0.10, 0.65)
//   growthMult   = 1 + (clamp(change_7d ?? 0, -50, 100) / 100) * growth_weight
//   maturityMult = maturity_floor + (clamp(age_days ?? unknown_age_days, 0, 1095) / 1095) * maturity_range
//   chainMult    = 1 + min(max(chains.length - 1, 0), 6) * chain_bonus
//   implied_usd  = max(1, round(tvl_usd * peerMult * growthMult * maturityMult * chainMult))
//
// Protocols recording no token on DefiLlama (mcap_usd, gecko_id, and symbol all null) are ranked
// separately from live-token comparables, which are kept strictly apart as market benchmarks.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelParams {
  shrinkage_k: number;
  scale_damp: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  chain_bonus: number;
  chain_cap: number;
}

export const MODEL_VERSION = 'empirical-v4';

export const DEFAULT_PARAMS: ModelParams = {
  shrinkage_k: 5,
  scale_damp: 1.0,
  growth_weight: 0.20,
  growth_floor: -50,
  growth_cap: 100,
  maturity_floor: 0.85,
  maturity_range: 0.15,
  maturity_days: 1095,
  unknown_age_days: 365,
  chain_bonus: 0.025,
  chain_cap: 4,
};

export interface LivePeerSample {
  slug: string;
  name: string;
  symbol: string | null;
  tvl_usd: number;
  mcap_usd: number;
  ratio: number;
}

export interface CategoryPeerStat {
  category: string;
  live_count: number;
  raw_median: number | null;
  peer_mult: number;
  peer_bear: number;
  peer_bull: number;
  top_peers: LivePeerSample[];
}

export interface FarmStepDetail {
  title: string;
  action: string;
  cost: string;
  time: string;
}

export interface FarmSummary {
  chain: string;
  capital_usd: number;
  gas_usd: number;
  setup_mins: number;
  weekly_mins: number;
  hold_weeks: number;
  steps: FarmStepDetail[];
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  cohort: 'watchlist' | 'early';
  token_record: 'none_recorded';
  age_days: number | null;
  implied_value_usd: number;
  bear_value_usd: number;
  bull_value_usd: number;
  peer_mult: number;
  peer_count: number;
  scale_mult: number;
  growth_mult: number;
  maturity_mult: number;
  chain_mult: number;
  confidence: 'High' | 'Medium' | 'Speculative';
  risk_flags: string[];
  farm_chain: string;
  farm_capital_usd: number;
  farm_gas_usd: number;
  farm_hold_weeks: number;
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  symbol: string | null;
  category: string;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  ratio: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  params: ModelParams;
  global_live_median: number;
  global_live_p25: number;
  global_live_p75: number;
  global_live_count: number;
  scale_beta: number;
  scale_r2: number;
  median_live_tvl: number;
  total_protocols: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  category_peers: Record<string, CategoryPeerStat>;
  rows: BoardRow[];
  live: LiveRow[];
}

const DAY_MS = 86_400_000;
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_OR_STAKED = /\b(wrapped|staked|staking)\b/i;
const EXCLUDED_CATS = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

function roundTo(x: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}

export function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0]!;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (!listedAt) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

export function isNoTokenRecorded(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

export function isPurePreToken(p: SnapshotProtocol, watchlistSet: ReadonlySet<string>, floorUsd: number): boolean {
  if (watchlistSet.has(p.slug)) return true;
  if (p.tvl_usd >= floorUsd) return false;
  if (!isNoTokenRecorded(p)) return false;
  if (p.category && EXCLUDED_CATS.has(p.category)) return false;
  if (VERSIONED.test(p.name) || WRAPPED_OR_STAKED.test(p.name)) return false;
  if (EXCHANGE_PREFIXES.some((ex) => p.name.startsWith(ex))) return false;
  return true;
}

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  if (!data || !Array.isArray(data.protocols) || !Array.isArray(data.watchlist)) {
    throw new Error('Invalid snapshot.json structure');
  }
  return {
    as_of: String(data.as_of ?? ''),
    source: String(data.source ?? ''),
    floor_usd: Number(data.floor_usd ?? 50_000_000),
    protocols: data.protocols,
    watchlist: data.watchlist,
  };
}

/** Derive empirical Bear/Base/Bull MCap/TVL multiples per category from live-token peers in the snapshot. */
export function calibrateCategoryPeers(protocols: readonly SnapshotProtocol[], params: ModelParams, asOf = ''): {
  globalMedian: number;
  globalP25: number;
  globalP75: number;
  globalCount: number;
  byCategory: Record<string, CategoryPeerStat>;
  liveRows: LiveRow[];
} {
  const byCatRatios = new Map<string, number[]>();
  const byCatSamples = new Map<string, LivePeerSample[]>();
  const globalRatios: number[] = [];
  const liveRows: LiveRow[] = [];

  for (const p of protocols) {
    if (typeof p.mcap_usd !== 'number' || !Number.isFinite(p.mcap_usd) || p.mcap_usd <= 0) continue;
    if (typeof p.tvl_usd !== 'number' || p.tvl_usd <= 0) continue;
    const cat = p.category || 'Uncategorized';
    const ratio = p.mcap_usd / p.tvl_usd;
    liveRows.push({
      slug: p.slug,
      name: p.name,
      symbol: p.symbol,
      category: cat,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: Math.round(p.mcap_usd),
      ratio: roundTo(ratio, 3),
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      age_days: asOf ? ageDays(asOf, p.listed_at) : null,
    });
    if (ratio >= 0.002 && ratio <= 50) {
      globalRatios.push(ratio);
      if (!byCatRatios.has(cat)) byCatRatios.set(cat, []);
      if (!byCatSamples.has(cat)) byCatSamples.set(cat, []);
      byCatRatios.get(cat)!.push(ratio);
      byCatSamples.get(cat)!.push({
        slug: p.slug,
        name: p.name,
        symbol: p.symbol,
        tvl_usd: p.tvl_usd,
        mcap_usd: Math.round(p.mcap_usd),
        ratio: roundTo(ratio, 3),
      });
    }
  }

  liveRows.sort((a, b) => b.mcap_usd - a.mcap_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
  globalRatios.sort((a, b) => a - b);
  const globalMedian = globalRatios.length > 0 ? quantile(globalRatios, 0.5) : 0.22;
  const globalP25 = globalRatios.length > 0 ? quantile(globalRatios, 0.25) : 0.08;
  const globalP75 = globalRatios.length > 0 ? quantile(globalRatios, 0.75) : 0.75;

  const allCats = new Set<string>(['Uncategorized']);
  for (const p of protocols) allCats.add(p.category || 'Uncategorized');

  const k = params.shrinkage_k;
  const byCategory: Record<string, CategoryPeerStat> = {};
  for (const cat of [...allCats].sort()) {
    const arr = (byCatRatios.get(cat) ?? []).slice().sort((a, b) => a - b);
    const n = arr.length;
    const rawMed = n > 0 ? quantile(arr, 0.5) : null;
    const rawP25 = n > 0 ? quantile(arr, 0.25) : null;
    const rawP75 = n > 0 ? quantile(arr, 0.75) : null;

    const effMed = rawMed === null ? globalMedian : clamp(rawMed, 0.06, 0.90);
    const effP25 = rawP25 === null ? Math.max(0.06, globalP25) : clamp(rawP25, 0.04, 0.45);
    const effP75 = rawP75 === null ? Math.min(0.90, globalP75) : clamp(rawP75, 0.20, 1.40);

    const peerMult = clamp((n * effMed + k * globalMedian) / (n + k), 0.10, 0.65);
    const peerBear = clamp((n * effP25 + k * Math.max(0.06, globalP25)) / (n + k), 0.06, peerMult * 0.76);
    const peerBull = clamp((n * effP75 + k * Math.min(0.90, globalP75)) / (n + k), peerMult * 1.35, 1.20);

    const samples = (byCatSamples.get(cat) ?? [])
      .slice()
      .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
      .slice(0, 4);

    byCategory[cat] = {
      category: cat,
      live_count: n,
      raw_median: rawMed === null ? null : roundTo(rawMed, 3),
      peer_mult: roundTo(peerMult, 3),
      peer_bear: roundTo(peerBear, 3),
      peer_bull: roundTo(peerBull, 3),
      top_peers: samples,
    };
  }

  return {
    globalMedian: roundTo(globalMedian, 3),
    globalP25: roundTo(globalP25, 3),
    globalP75: roundTo(globalP75, 3),
    globalCount: globalRatios.length,
    byCategory,
    liveRows,
  };
}

/** Per-transaction gas estimate by chain so farm plans pick the most cost-effective execution venue. */
const LOW_GAS_CHAINS = new Set(['Solana', 'Sui', 'Tron', 'Stellar', 'Aptos', 'TON', 'Near', 'Ripple', 'Bittensor', 'Sei']);
const L2_GAS_CHAINS = new Set([
  'Base', 'Arbitrum', 'Optimism', 'Polygon', 'Avalanche', 'Binance', 'Monad', 'Ink',
  'Plume Mainnet', 'Hyperliquid L1', 'Plasma', 'Flare', 'Sonic', 'Linea', 'Scroll',
  'zkSync Era', 'Mantle', 'Blast', 'Mode', 'Berachain', 'Gnosis', 'Pharos', 'Robinhood Chain',
]);

function gasPerTx(chain: string): number {
  if (LOW_GAS_CHAINS.has(chain)) return 0.03;
  if (L2_GAS_CHAINS.has(chain)) return 0.18;
  if (chain === 'Bitcoin') return 4.5;
  if (chain === 'Ethereum') return 11.0;
  return 0.6;
}

function chooseBestChain(chains: readonly string[]): { chain: string; txGas: number } {
  if (chains.length === 0) return { chain: 'primary chain', txGas: 0.5 };
  let best = chains[0]!;
  let bestGas = gasPerTx(best);
  for (let i = 1; i < chains.length; i++) {
    const c = chains[i]!;
    const g = gasPerTx(c);
    if (g < bestGas) {
      best = c;
      bestGas = g;
    }
  }
  return { chain: best, txGas: bestGas };
}

function fmtUsdShort(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${Math.round(n / 1e3)}K`;
  return `$${Math.round(n)}`;
}

function fmtGas(g: number): string {
  return g < 1 ? `$${g.toFixed(2)}` : `$${Math.round(g)}`;
}

/** Derive a concrete, category- and chain-specific farm plan with explicit cost and time per step. */
export function buildFarmPlan(p: SnapshotProtocol, age: number | null): FarmSummary {
  const { chain, txGas } = chooseBestChain(p.chains);
  const capital = p.tvl_usd >= 500_000_000 ? 1000 : p.tvl_usd >= 50_000_000 ? 500 : p.tvl_usd >= 15_000_000 ? 250 : 100;
  const holdWeeks = age === null ? 6 : age < 90 ? 8 : age < 365 ? 6 : 4;
  const cat = (p.category || 'DeFi').toLowerCase();
  const txCount = 7;
  const totalGas = roundTo(txGas * txCount, 2);

  let coreTitle = 'Open Core Protocol Position';
  let coreAction = `Deposit $${capital} USDC or native collateral into ${p.name}'s flagship vault on ${chain} and maintain the active balance for ${holdWeeks} weeks.`;
  let repeatTitle = 'Sustained Weekly Activity';
  let repeatAction = `Execute one small rebalance or top-up ($25-$50) on ${p.name} via ${chain} every 7-10 days across ${holdWeeks} weeks to build multi-epoch tenure.`;

  if (cat.includes('risk curator') || cat.includes('capital allocator') || cat.includes('yield')) {
    coreTitle = 'Deposit Into Curated Vault';
    coreAction = `Allocate $${capital} USDC/ETH into a flagship ${p.name} curated vault on ${chain}, verifying withdrawal queue terms and vault fee cap first.`;
    repeatTitle = 'Compound & Cross-Vault Tenure';
    repeatAction = `Hold the ${p.name} vault receipt token for ${holdWeeks} weeks and rotate 15-20% across a second strategy market on ${chain} at week 3.`;
  } else if (cat.includes('dex') || cat.includes('liquidity')) {
    coreTitle = 'Swap & Provide Concentrated LP';
    coreAction = `Execute 3-4 organic spot swaps ($50-$150 each) on ${p.name} (${chain}), then supply $${capital} into a deep stable or major-pair pool.`;
    repeatTitle = 'Weekly Volume & Fee Harvest';
    repeatAction = `Generate $100-$250 in weekly spot swap volume on ${p.name} (${chain}) and claim/re-compound LP fees every 2 weeks over ${holdWeeks} weeks.`;
  } else if (cat.includes('lend') || cat.includes('cdp') || cat.includes('collateral')) {
    coreTitle = 'Supply Collateral & Conservative Borrow';
    coreAction = `Supply $${capital} of blue-chip collateral to ${p.name} on ${chain} and borrow 25-35% LTV in stablecoins to keep health factor safely above 2.0.`;
    repeatTitle = 'Repay & Maintain Clean Health';
    repeatAction = `Make a partial repayment or collateral top-up every 2 weeks over ${holdWeeks} weeks on ${chain} while keeping liquidation buffer > 45%.`;
  } else if (cat.includes('rwa')) {
    coreTitle = 'Mint or Hold Yield-Bearing RWA';
    coreAction = `Complete any required wallet allowlist check, then mint or deposit $${capital} USDC into ${p.name}'s primary RWA pool on ${chain}.`;
    repeatTitle = 'Continuous Snapshot Hold';
    repeatAction = `Keep the ${p.name} RWA receipt token held continuously in one wallet on ${chain} for ${holdWeeks} weeks and verify monthly yield accrual.`;
  } else if (cat.includes('deriv') || cat.includes('basis')) {
    coreTitle = 'Deposit Margin & Delta-Neutral Trade';
    coreAction = `Deposit $${capital} USDC margin into ${p.name} on ${chain} and place 2-3 low-leverage (1x-2x) or hedged positions with tight stop limits.`;
    repeatTitle = 'Weekly Epoch Volume';
    repeatAction = `Log 2-3 small maker orders per week on ${p.name} (${chain}) across ${holdWeeks} weeks to qualify for maker/liquidity snapshots without fee drag.`;
  } else if (cat.includes('payment') || cat.includes('chain') || cat.includes('restak') || cat.includes('staking')) {
    coreTitle = 'Fund & Activate Native Activity';
    coreAction = `Commit $${capital} into ${p.name}'s core network or liquidity channel on ${chain}, keeping a native gas buffer for recurring transactions.`;
    repeatTitle = 'Periodic Settlement Transactions';
    repeatAction = `Complete 1-2 genuine transfers or restake checkpoints per week on ${p.name} (${chain}) across ${holdWeeks} weeks.`;
  }

  const flowNote =
    p.change_7d !== null && p.change_7d <= -8
      ? `7d TVL fell ${p.change_7d.toFixed(1)}%, so cap size at <= $${Math.round(capital * 0.6)} and re-check TVL before adding.`
      : age !== null && age < 90
        ? `Young protocol (${age}d listed); verify independent audits and cap allocation at <= 1% of portfolio.`
        : p.chains.length <= 1
          ? `Single-chain exposure on ${chain} (TVL ${fmtUsdShort(p.tvl_usd)}); verify audits and cap allocation at <= 2% of portfolio.`
          : `Multi-chain footprint (${p.chains.length} chains, TVL ${fmtUsdShort(p.tvl_usd)}); verify audits and keep exposure <= 2% of portfolio.`;

  const maxChainGas = p.chains.length > 1 ? Math.max(...p.chains.map((c) => gasPerTx(c))) : txGas;
  const altGas = roundTo(maxChainGas * txCount, 2);
  const saveNote = altGas - totalGas >= 10
    ? ` (saves ~${fmtGas(altGas - totalGas)} vs ${p.chains.find((c) => gasPerTx(c) === maxChainGas) ?? 'L1'})`
    : '';

  const steps: FarmStepDetail[] = [
    {
      title: 'Venue Routing & Wallet Prep',
      action: `Select ${chain}${saveNote}; fund a dedicated wallet with $${capital} working capital plus ${fmtGas(Math.max(2, totalGas * 3))} native gas and verify ${p.name}'s official contracts.`,
      cost: `Capital $${capital} + gas ~${fmtGas(txGas)}`,
      time: '10 min setup',
    },
    {
      title: coreTitle,
      action: coreAction,
      cost: `Capital $${capital} + gas ~${fmtGas(txGas * 2)}`,
      time: '15 min execution',
    },
    {
      title: repeatTitle,
      action: repeatAction,
      cost: `Gas ~${fmtGas(txGas * 2)} total over ${holdWeeks}w`,
      time: `5 min/wk for ${holdWeeks} weeks`,
    },
    {
      title: 'Risk Guardrail & Approval Hygiene',
      action: `${flowNote} Revoke unlimited ERC-20 approvals after setup and archive deposit tx hashes for snapshot verification.`,
      cost: `Gas ~${fmtGas(txGas)} for revoke`,
      time: '5 min/wk review',
    },
    {
      title: 'Exit & Snapshot Discipline',
      action: `After the ${holdWeeks}-week window (${roundTo((35 + holdWeeks * 10) / 60, 1)}h total time, ~${fmtGas(totalGas)} 7-tx gas), check ${p.name}'s redemption queue on ${chain} before withdrawing.`,
      cost: `Exit gas ~${fmtGas(txGas)}`,
      time: `10 min exit (week ${holdWeeks})`,
    },
  ];

  return {
    chain,
    capital_usd: capital,
    gas_usd: totalGas,
    setup_mins: 25,
    weekly_mins: 10,
    hold_weeks: holdWeeks,
    steps,
  };
}

/** Fit OLS log10(mcap_usd) ~ alpha + beta * log10(tvl_usd) on live-token peers in the snapshot. */
export function fitLiveScaleElasticity(liveRows: readonly LiveRow[]): {
  alpha: number;
  beta: number;
  r2: number;
  medianTvl: number;
  residP25: number;
  residP75: number;
  byCatRes: Record<string, number[]>;
} {
  const xs: number[] = [];
  const ys: number[] = [];
  const cats: string[] = [];
  const tvls: number[] = [];
  for (const p of liveRows) {
    if (p.tvl_usd <= 0 || p.mcap_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (ratio < 0.002 || ratio > 50) continue;
    xs.push(Math.log10(p.tvl_usd));
    ys.push(Math.log10(p.mcap_usd));
    cats.push(p.category || 'Uncategorized');
    tvls.push(p.tvl_usd);
  }
  if (xs.length < 5) return { alpha: -0.65, beta: 1, r2: 0, medianTvl: 30_000_000, residP25: -0.45, residP75: 0.45, byCatRes: {} };
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let cov = 0;
  let vx = 0;
  let ssTot = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i]! - mx;
    const dy = ys[i]! - my;
    cov += dx * dy;
    vx += dx * dx;
    ssTot += dy * dy;
  }
  const beta = vx > 0 ? clamp(cov / vx, 0.35, 1.15) : 1;
  const alpha = my - beta * mx;
  let ssRes = 0;
  const allRes: number[] = [];
  const byCatRes: Record<string, number[]> = {};
  for (let i = 0; i < xs.length; i++) {
    const err = ys[i]! - (alpha + beta * xs[i]!);
    ssRes += err * err;
    allRes.push(err);
    const c = cats[i]!;
    if (!byCatRes[c]) byCatRes[c] = [];
    byCatRes[c]!.push(err);
  }
  allRes.sort((a, b) => a - b);
  for (const c of Object.keys(byCatRes)) byCatRes[c]!.sort((a, b) => a - b);
  const r2 = ssTot > 0 ? clamp(1 - ssRes / ssTot, 0, 1) : 0;
  tvls.sort((a, b) => a - b);
  return {
    alpha: roundTo(alpha, 5),
    beta: roundTo(beta, 4),
    r2: roundTo(r2, 3),
    medianTvl: Math.round(quantile(tvls, 0.5)),
    residP25: roundTo(quantile(allRes, 0.25), 4),
    residP75: roundTo(quantile(allRes, 0.75), 4),
    byCatRes,
  };
}

export function buildRadar(snapshot: Snapshot, params: ModelParams = DEFAULT_PARAMS): { board: BoardRow[]; radar: RadarData } {
  const watchlistSet = new Set(snapshot.watchlist);
  const peers = calibrateCategoryPeers(snapshot.protocols, params, snapshot.as_of);
  const scaleFit = fitLiveScaleElasticity(peers.liveRows);

  const candidates = snapshot.protocols.filter((p) => isPurePreToken(p, watchlistSet, snapshot.floor_usd));
  const rawRows: BoardRow[] = candidates.map((p) => {
    const cat = p.category || 'Uncategorized';
    const stat = peers.byCategory[cat] ?? {
      category: cat,
      live_count: 0,
      raw_median: null,
      peer_mult: peers.globalMedian,
      peer_bear: Math.max(0.06, peers.globalP25),
      peer_bull: Math.min(1.0, peers.globalP75),
      top_peers: [],
    };
    const age = ageDays(snapshot.as_of, p.listed_at);
    const res = scaleFit.byCatRes[cat] ?? [];
    const n = res.length;
    const k = params.shrinkage_k;
    const shift = n > 0 ? clamp(res.reduce((a, b) => a + b, 0) / (n + k), -0.55, 0.55) : 0;
    const p25 = n > 0 ? (n * quantile(res, 0.25) + k * scaleFit.residP25) / (n + k) : scaleFit.residP25;
    const p75 = n > 0 ? (n * quantile(res, 0.75) + k * scaleFit.residP75) / (n + k) : scaleFit.residP75;

    const effBeta = 1 + (scaleFit.beta - 1) * params.scale_damp;
    const effAlpha = scaleFit.alpha + (scaleFit.beta - effBeta) * Math.log10(Math.max(1, scaleFit.medianTvl));
    const logBase = effAlpha + effBeta * Math.log10(Math.max(1, p.tvl_usd));
    const catMult = 10 ** shift;
    const scaleMult = (10 ** logBase) / Math.max(1, p.tvl_usd);

    const growthPct = clamp(p.change_7d ?? 0, params.growth_floor, params.growth_cap);
    const growthMult = 1 + (growthPct / 100) * params.growth_weight;
    const effAge = age ?? params.unknown_age_days;
    const maturityMult = params.maturity_floor + (clamp(effAge, 0, params.maturity_days) / params.maturity_days) * (1 - params.maturity_floor);
    const chainMult = 1 + Math.min(Math.max(p.chains.length - 1, 0), params.chain_cap) * params.chain_bonus;

    const covFactor = growthMult * maturityMult * chainMult;
    const implied = Math.max(1, Math.round((10 ** (logBase + shift)) * covFactor));
    const bear = Math.max(1, Math.round((10 ** (logBase + Math.min(p25, shift - 0.20))) * covFactor));
    const bull = Math.max(implied, Math.round((10 ** (logBase + Math.max(p75, shift + 0.20))) * covFactor));

    const riskFlags: string[] = [];
    if (p.change_7d === null) riskFlags.push('7d TVL change unreported');
    else if (p.change_7d <= -10) riskFlags.push(`7d TVL outflow (${p.change_7d.toFixed(1)}%)`);
    if (age === null) riskFlags.push('Listing date unreported');
    else if (age < 90) riskFlags.push(`Young protocol (${age}d listed)`);
    if (p.chains.length <= 1) riskFlags.push('Single-chain concentration');
    if (stat.live_count < 3) riskFlags.push(`Thin peer sample (n=${stat.live_count}, shrunk to global median)`);

    const isWl = watchlistSet.has(p.slug);
    const confidence: 'High' | 'Medium' | 'Speculative' =
      isWl && age !== null && p.change_7d !== null && stat.live_count >= 3
        ? 'High'
        : p.tvl_usd >= 20_000_000 && age !== null && p.change_7d !== null
          ? 'Medium'
          : 'Speculative';

    const farm = buildFarmPlan(p, age);
    const farmSteps = farm.steps.map((s) => `${s.title}: ${s.action} [${s.cost} | ${s.time}]`);

    return {
      rank: 0,
      slug: p.slug,
      name: p.name,
      category: cat,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      gecko_id: p.gecko_id,
      symbol: p.symbol,
      cohort: isWl ? 'watchlist' : 'early',
      token_record: 'none_recorded',
      age_days: age,
      implied_value_usd: implied,
      bear_value_usd: bear,
      bull_value_usd: bull,
      peer_mult: roundTo(catMult, 3),
      peer_count: n,
      scale_mult: roundTo(scaleMult, 4),
      growth_mult: roundTo(growthMult, 4),
      maturity_mult: roundTo(maturityMult, 4),
      chain_mult: roundTo(chainMult, 4),
      confidence,
      risk_flags: riskFlags,
      farm_chain: farm.chain,
      farm_capital_usd: farm.capital_usd,
      farm_gas_usd: farm.gas_usd,
      farm_hold_weeks: farm.hold_weeks,
      farm_steps: farmSteps,
    };
  });

  rawRows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
  for (let i = 0; i < rawRows.length; i++) rawRows[i]!.rank = i + 1;

  const earlyCount = rawRows.filter((r) => r.cohort === 'early').length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    params,
    global_live_median: peers.globalMedian,
    global_live_p25: peers.globalP25,
    global_live_p75: peers.globalP75,
    global_live_count: peers.globalCount,
    scale_beta: scaleFit.beta,
    scale_r2: scaleFit.r2,
    median_live_tvl: scaleFit.medianTvl,
    total_protocols: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    board_size: rawRows.length,
    early_size: earlyCount,
    live_size: peers.liveRows.length,
    category_peers: peers.byCategory,
    rows: rawRows,
    live: peers.liveRows,
  };

  return { board: rawRows, radar };
}

/** Validate every gate invariant before writing outputs. */
export function boardIssue(board: readonly BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `row count ${board.length} outside [100, 4000]`;
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let allSame = true;
  for (let i = 0; i < board.length; i++) {
    const r = board[i]!;
    if (!known.has(r.slug)) return `unknown slug ${r.slug}`;
    if (seen.has(r.slug)) return `duplicate slug ${r.slug}`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `rank mismatch at ${i}: got ${r.rank}`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd < 1 || r.implied_value_usd > 100_000_000_000_000) {
      return `invalid implied_value_usd for ${r.slug}`;
    }
    if (i > 0 && r.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `not sorted descending at rank ${r.rank}`;
    }
    if (r.implied_value_usd !== board[0]!.implied_value_usd) allSame = false;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `bad farm_steps count for ${r.slug}`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `farm_step length ${t.length} invalid for ${r.slug}`;
    }
  }
  if (allSame) return 'all implied_value_usd identical';
  for (const w of snapshot.watchlist) {
    if (!seen.has(w)) return `missing watchlist slug ${w}`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
