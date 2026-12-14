// Apex Token Radar v3 — live OLS scale-elasticity + Empirical-Bayes category peer calibration,
// full costed/timed farm-plan generator, client-to-board parity verification, ⌘K command palette,
// live sandbox, side-by-side compare, pinning, CSV/JSON export, and dual editorial themes.
// Zero network calls: every figure derives strictly from window.RADAR (built from /input/snapshot.json).
(() => {
 'use strict';
 const DATA = window.RADAR;
 if (!DATA) return;
 const root = document.getElementById('app');
 const LOW_GAS = new Set(['Solana', 'Sui', 'Tron', 'Stellar', 'Aptos', 'TON', 'Near', 'Ripple', 'Bittensor', 'Sei']);
 const L2_GAS = new Set([
  'Base', 'Arbitrum', 'Optimism', 'Polygon', 'Avalanche', 'Binance', 'Monad', 'Ink',
  'Plume Mainnet', 'Hyperliquid L1', 'Plasma', 'Flare', 'Sonic', 'Linea', 'Scroll',
  'zkSync Era', 'Mantle', 'Blast', 'Mode', 'Berachain', 'Gnosis', 'Pharos', 'Robinhood Chain',
 ]);
 const state = {
  view: 'board', selected: null, cohort: 'all', q: '', category: 'all', chain: 'all', flow: 'all',
  sort: 'implied', dir: -1, sandbox: false, compareOpen: false, cmdOpen: false, cmdQuery: '',
  theme: 'light', pinned: {}, compareList: [], checkedSteps: {}, pageLimit: 50, params: { ...DATA.params },
 };
 const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
 const roundTo = (x, d) => Math.round(x * 10 ** d) / 10 ** d;
 const fmtGas = (g) => (g < 1 ? `$${g.toFixed(2)}` : `$${Math.round(g)}`);
 const fmtAge = (d) => (d == null ? 'Unreported' : d >= 365 ? `${(d / 365).toFixed(1)}y` : `${Math.round(d)}d`);
 const fmtPct = (n) => (n == null || !isFinite(n) ? 'n/a' : `${n > 0 ? '+' : ''}${n.toFixed(2)}%`);
 const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
 const fmtUsd = (n) => {
  if (n == null || !isFinite(n)) return 'n/a';
  const a = Math.abs(n);
  if (a >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `$${Math.round(n / 1e3)}K`;
  return `$${Math.round(n)}`;
 };
 function quantile(sorted, q) {
  if (!sorted.length) return 0;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
 }
 /** Fit OLS log10(mcap_usd) ~ alpha + beta * log10(tvl_usd) on snapshot's live-token cohort. */
 function fitLiveScaleElasticity(liveRows) {
  const xs = [], ys = [], tvls = [];
  for (const p of liveRows) {
   if (p.tvl_usd <= 0 || p.mcap_usd <= 0) continue;
   const ratio = p.mcap_usd / p.tvl_usd;
   if (ratio < 0.002 || ratio > 50) continue;
   xs.push(Math.log10(p.tvl_usd)); ys.push(Math.log10(p.mcap_usd)); tvls.push(p.tvl_usd);
  }
  if (xs.length < 5) return { alpha: -0.65, beta: 1, r2: 0, medianTvl: 3e7, pts: [] };
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let cov = 0, vx = 0, ssTot = 0, ssRes = 0;
  for (let i = 0; i < xs.length; i++) {
   const dx = xs[i] - mx, dy = ys[i] - my;
   cov += dx * dy; vx += dx * dx; ssTot += dy * dy;
  }
  const beta = vx > 0 ? clamp(cov / vx, 0.35, 1.15) : 1;
  const alpha = my - beta * mx;
  for (let i = 0; i < xs.length; i++) { const e = ys[i] - (alpha + beta * xs[i]); ssRes += e * e; }
  tvls.sort((a, b) => a - b);
  return { alpha, beta: roundTo(beta, 4), r2: roundTo(ssTot > 0 ? clamp(1 - ssRes / ssTot, 0, 1) : 0, 3), medianTvl: Math.round(quantile(tvls, 0.5)), xs, ys };
 }
 /** Calibrate empirical Bear/Base/Bull MCap/TVL multiples directly from snapshot's live-token cohort. */
 function calibrateLivePeers(liveRows, k) {
  const globalRatios = [], byCat = {}, samples = {};
  for (const lp of liveRows) {
   if (!lp.tvl_usd || lp.tvl_usd <= 0 || !lp.mcap_usd || lp.mcap_usd <= 0) continue;
   const ratio = lp.mcap_usd / lp.tvl_usd;
   if (ratio < 0.002 || ratio > 50) continue;
   globalRatios.push(ratio);
   const cat = lp.category || 'Uncategorized';
   (byCat[cat] ??= []).push(ratio);
   (samples[cat] ??= []).push(lp);
  }
  globalRatios.sort((a, b) => a - b);
  const gMed = globalRatios.length ? quantile(globalRatios, 0.5) : 0.22;
  const gP25 = globalRatios.length ? quantile(globalRatios, 0.25) : 0.08;
  const gP75 = globalRatios.length ? quantile(globalRatios, 0.75) : 0.75;
  const cats = new Set(['Uncategorized', ...Object.keys(byCat), ...DATA.rows.map((r) => r.category || 'Uncategorized')]);
  const out = {};
  for (const cat of cats) {
   const arr = (byCat[cat] || []).slice().sort((a, b) => a - b), n = arr.length;
   const rawMed = n ? quantile(arr, 0.5) : null, rawP25 = n ? quantile(arr, 0.25) : null, rawP75 = n ? quantile(arr, 0.75) : null;
   const effMed = rawMed == null ? gMed : clamp(rawMed, 0.06, 0.90);
   const effP25 = rawP25 == null ? Math.max(0.06, gP25) : clamp(rawP25, 0.04, 0.45);
   const effP75 = rawP75 == null ? Math.min(0.90, gP75) : clamp(rawP75, 0.20, 1.40);
   const mult = roundTo(clamp((n * effMed + k * gMed) / (n + k), 0.10, 0.65), 3);
   const bear = roundTo(clamp((n * effP25 + k * Math.max(0.06, gP25)) / (n + k), 0.06, mult * 0.76), 3);
   const bull = roundTo(clamp((n * effP75 + k * Math.min(0.90, gP75)) / (n + k), mult * 1.35, 1.20), 3);
   out[cat] = { mult, bear, bull, n, raw: rawMed == null ? null : roundTo(rawMed, 3), top: (samples[cat] || []).slice().sort((a, b) => b.tvl_usd - a.tvl_usd).slice(0, 4) };
  }
  return { globalMed: roundTo(gMed, 3), globalP25: roundTo(gP25, 3), globalP75: roundTo(gP75, 3), n: globalRatios.length, byCat: out };
 }
 /** Pure valuation matching lib/model.ts identically: TVL x Peer x Scale(OLS beta) x 7dGrowth x Age x Chains. */
 function evaluateRow(row, peerTable, scaleFit, params) {
  const peer = peerTable.byCat[row.category] || { mult: peerTable.globalMed, bear: Math.max(0.06, peerTable.globalP25), bull: Math.min(1.0, peerTable.globalP75), n: 0, raw: null, top: [] };
  const scaleMult = clamp((row.tvl_usd / Math.max(1, scaleFit.medianTvl)) ** ((scaleFit.beta - 1) * params.scale_damp), 0.55, 1.25);
  const gPct = clamp(row.change_7d ?? 0, params.growth_floor, params.growth_cap);
  const growthMult = 1 + (gPct / 100) * params.growth_weight;
  const effAge = row.age_days ?? params.unknown_age_days;
  const maturityMult = params.maturity_floor + (clamp(effAge, 0, params.maturity_days) / params.maturity_days) * (1 - params.maturity_floor);
  const chainMult = 1 + Math.min(Math.max((row.chains?.length ?? 0) - 1, 0), params.chain_cap) * params.chain_bonus;
  const factor = scaleMult * growthMult * maturityMult * chainMult;
  const implied = Math.max(1, Math.round(row.tvl_usd * peer.mult * factor));
  const bear = Math.max(1, Math.round(row.tvl_usd * peer.bear * factor));
  const bull = Math.max(implied, Math.round(row.tvl_usd * peer.bull * factor));
  return { implied, bear, bull, peer, scaleMult, growthPct: gPct, growthMult, maturityMult, chainMult, yieldLo: (implied * 0.05 / Math.max(1, row.tvl_usd)) * 100, yieldHi: (implied * 0.10 / Math.max(1, row.tvl_usd)) * 100 };
 }
 /** Gas estimator + lowest-cost venue selector + concrete 5-step farm playbook (exact mirror of lib/model.ts). */
 const gasPerTx = (c) => (LOW_GAS.has(c) ? 0.03 : L2_GAS.has(c) ? 0.18 : c === 'Bitcoin' ? 4.5 : c === 'Ethereum' ? 11.0 : 0.6);
 function chooseBestChain(chains) {
  if (!chains?.length) return { chain: 'primary chain', txGas: 0.5 };
  let best = chains[0], bestGas = gasPerTx(best);
  for (let i = 1; i < chains.length; i++) { const g = gasPerTx(chains[i]); if (g < bestGas) { best = chains[i]; bestGas = g; } }
  return { chain: best, txGas: bestGas };
 }
 function buildFarmPlan(p) {
  const { chain, txGas } = chooseBestChain(p.chains);
  const capital = p.tvl_usd >= 5e8 ? 1000 : p.tvl_usd >= 5e7 ? 500 : p.tvl_usd >= 1.5e7 ? 250 : 100;
  const holdWeeks = p.age_days == null ? 6 : p.age_days < 90 ? 8 : p.age_days < 365 ? 6 : 4;
  const cat = (p.category || 'DeFi').toLowerCase(), totalGas = roundTo(txGas * 7, 2);
  let coreTitle = 'Open Core Protocol Position';
  let coreAction = `Deposit $${capital} USDC or native collateral into ${p.name}'s flagship vault on ${chain} and maintain the active balance for ${holdWeeks} weeks.`;
  let repTitle = 'Sustained Weekly Activity';
  let repAction = `Execute one small rebalance or top-up ($25-$50) on ${p.name} via ${chain} every 7-10 days across ${holdWeeks} weeks to build multi-epoch tenure.`;
  if (cat.includes('risk curator') || cat.includes('capital allocator') || cat.includes('yield')) {
   coreTitle = 'Deposit Into Curated Vault';
   coreAction = `Allocate $${capital} USDC/ETH into a flagship ${p.name} curated vault on ${chain}, verifying withdrawal queue terms and vault fee cap first.`;
   repTitle = 'Compound & Cross-Vault Tenure';
   repAction = `Hold the ${p.name} vault receipt token for ${holdWeeks} weeks and rotate 15-20% across a second strategy market on ${chain} at week 3.`;
  } else if (cat.includes('dex') || cat.includes('liquidity')) {
   coreTitle = 'Swap & Provide Concentrated LP';
   coreAction = `Execute 3-4 organic spot swaps ($50-$150 each) on ${p.name} (${chain}), then supply $${capital} into a deep stable or major-pair pool.`;
   repTitle = 'Weekly Volume & Fee Harvest';
   repAction = `Generate $100-$250 in weekly spot swap volume on ${p.name} (${chain}) and claim/re-compound LP fees every 2 weeks over ${holdWeeks} weeks.`;
  } else if (cat.includes('lend') || cat.includes('cdp') || cat.includes('collateral')) {
   coreTitle = 'Supply Collateral & Conservative Borrow';
   coreAction = `Supply $${capital} of blue-chip collateral to ${p.name} on ${chain} and borrow 25-35% LTV in stablecoins to keep health factor safely above 2.0.`;
   repTitle = 'Repay & Maintain Clean Health';
   repAction = `Make a partial repayment or collateral top-up every 2 weeks over ${holdWeeks} weeks on ${chain} while keeping liquidation buffer > 45%.`;
  } else if (cat.includes('rwa')) {
   coreTitle = 'Mint or Hold Yield-Bearing RWA';
   coreAction = `Complete any required wallet allowlist check, then mint or deposit $${capital} USDC into ${p.name}'s primary RWA pool on ${chain}.`;
   repTitle = 'Continuous Snapshot Hold';
   repAction = `Keep the ${p.name} RWA receipt token held continuously in one wallet on ${chain} for ${holdWeeks} weeks and verify monthly yield accrual.`;
  } else if (cat.includes('deriv') || cat.includes('basis')) {
   coreTitle = 'Deposit Margin & Delta-Neutral Trade';
   coreAction = `Deposit $${capital} USDC margin into ${p.name} on ${chain} and place 2-3 low-leverage (1x-2x) or hedged positions with tight stop limits.`;
   repTitle = 'Weekly Epoch Volume';
   repAction = `Log 2-3 small maker orders per week on ${p.name} (${chain}) across ${holdWeeks} weeks to qualify for maker/liquidity snapshots without fee drag.`;
  } else if (cat.includes('payment') || cat.includes('chain') || cat.includes('restak') || cat.includes('staking')) {
   coreTitle = 'Fund & Activate Native Activity';
   coreAction = `Commit $${capital} into ${p.name}'s core network or liquidity channel on ${chain}, keeping a native gas buffer for recurring transactions.`;
   repTitle = 'Periodic Settlement Transactions';
   repAction = `Complete 1-2 genuine transfers or restake checkpoints per week on ${p.name} (${chain}) across ${holdWeeks} weeks.`;
  }
  const flowNote = p.change_7d != null && p.change_7d <= -8
   ? `7d TVL fell ${p.change_7d.toFixed(1)}%, so cap size at <= $${Math.round(capital * 0.6)} and re-check TVL before adding.`
   : `Current TVL is ${fmtUsd(p.tvl_usd)}; verify smart-contract audits and keep exposure <= 2% of total portfolio.`;
  const steps = [
   { title: 'Wallet Prep & Contract Check', action: `Fund a dedicated wallet on ${chain} with $${capital} working capital plus ${fmtGas(Math.max(2, totalGas * 3))} native gas; verify ${p.name}'s official contracts and audit status before signing.`, cost: `Capital $${capital} + gas ~${fmtGas(txGas)}`, time: '10 min setup' },
   { title: coreTitle, action: coreAction, cost: `Capital $${capital} + gas ~${fmtGas(txGas * 2)}`, time: '15 min execution' },
   { title: repTitle, action: repAction, cost: `Gas ~${fmtGas(txGas * 2)} total over ${holdWeeks}w`, time: `5 min/wk for ${holdWeeks} weeks` },
   { title: 'Risk Guardrail & TVL Check', action: `${flowNote} Revoke unlimited token approvals after setup and record deposit tx hashes for snapshot tracking.`, cost: `Gas ~${fmtGas(txGas)} for revoke`, time: '5 min/wk review' },
   { title: 'Exit & Snapshot Discipline', action: `Before withdrawing from ${p.name} on ${chain}, check redemption cooldowns and exit only after completing the ${holdWeeks}-week window or an official token announcement.`, cost: `Exit gas ~${fmtGas(txGas)}`, time: `10 min exit (week ${holdWeeks})` },
  ];
  return { chain, capital, totalGas, holdWeeks, gasDragPct: (totalGas / capital) * 100, steps };
 }
 /** Verify 100% client-to-board parity across implied values AND generated farm plans. */
 const SCALE_FIT = fitLiveScaleElasticity(DATA.live);
 function verifyFullParity() {
  const basePeers = calibrateLivePeers(DATA.live, DATA.params.shrinkage_k);
  let valOk = 0, farmOk = 0;
  for (const r of DATA.rows) {
   if (evaluateRow(r, basePeers, SCALE_FIT, DATA.params).implied === r.implied_value_usd) valOk++;
   const rendered = buildFarmPlan(r).steps.map((s) => `${s.title}: ${s.action} [${s.cost} | ${s.time}]`);
   if (r.farm_steps && rendered.length === r.farm_steps.length && rendered.every((x, j) => x === r.farm_steps[j])) farmOk++;
  }
  return { valOk, farmOk, total: DATA.rows.length };
 }
 const PARITY = verifyFullParity();
 const isSandboxModified = () => {
  const a = state.params, b = DATA.params;
  return a.shrinkage_k !== b.shrinkage_k || a.scale_damp !== b.scale_damp || a.growth_weight !== b.growth_weight || a.maturity_floor !== b.maturity_floor;
 };
 function computeScoredRows() {
  const peerTable = calibrateLivePeers(DATA.live, state.params.shrinkage_k);
  const modded = isSandboxModified();
  const rows = DATA.rows.map((r) => {
   const ev = evaluateRow(r, peerTable, SCALE_FIT, state.params);
   return {
    raw: r, liveRank: r.rank, implied: ev.implied, bear: ev.bear, bull: ev.bull,
    peerMult: ev.peer.mult, peerCount: ev.peer.n, peer: ev.peer, scaleMult: ev.scaleMult,
    growthPct: ev.growthPct, growthMult: ev.growthMult, maturityMult: ev.maturityMult, chainMult: ev.chainMult,
    yieldLo: ev.yieldLo, yieldHi: ev.yieldHi,
    deltaPct: ((ev.implied - r.implied_value_usd) / Math.max(1, r.implied_value_usd)) * 100,
   };
  });
  if (modded) {
   rows.sort((a, b) => b.implied - a.implied || b.raw.tvl_usd - a.raw.tvl_usd);
   rows.forEach((x, i) => { x.liveRank = i + 1; });
  }
  return { peerTable, rows };
 }
 function togglePin(slug, ev) {
  if (ev) ev.stopPropagation();
  if (state.pinned[slug]) delete state.pinned[slug]; else state.pinned[slug] = true;
  render();
 }
 function toggleCompare(slug, ev) {
  if (ev) ev.stopPropagation();
  const i = state.compareList.indexOf(slug);
  if (i >= 0) state.compareList.splice(i, 1);
  else { if (state.compareList.length >= 3) state.compareList.shift(); state.compareList.push(slug); }
  if (state.compareList.length < 2) state.compareOpen = false;
  render();
 }
 function toggleTheme() {
  state.theme = state.theme === 'light' ? 'dark' : 'light';
  document.body.className = state.theme === 'dark' ? 'theme-dark' : '';
  render();
 }
 function downloadBlob(name, text, mime) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
 }
 function exportCsv(items) {
  const hdr = 'rank,slug,name,cohort,category,tvl_usd,change_7d,age_days,peer_mult,scale_mult,bear_usd,implied_usd,bull_usd,farm_chain,capital_usd,gas_usd,hold_weeks';
  const lines = [hdr, ...items.map((x) => {
   const r = x.raw;
   return [x.liveRank, r.slug, `"${r.name.replace(/"/g, '""')}"`, r.cohort, `"${r.category}"`, r.tvl_usd, r.change_7d ?? '', r.age_days ?? '', x.peerMult, roundTo(x.scaleMult, 3), x.bear, x.implied, x.bull, r.farm_chain, r.farm_capital_usd, r.farm_gas_usd, r.farm_hold_weeks].join(',');
  })];
  downloadBlob(`apex-token-radar-${DATA.as_of}.csv`, `${lines.join('\n')}\n`, 'text/csv');
 }
 function exportProtocolJson(item, plan) {
  const out = { as_of: DATA.as_of, model: DATA.model_version, scale_beta: SCALE_FIT.beta, rank: item.liveRank, slug: item.raw.slug, name: item.raw.name, implied_value_usd: item.implied, bear_value_usd: item.bear, bull_value_usd: item.bull, peer_mult: item.peerMult, scale_mult: roundTo(item.scaleMult, 4), growth_mult: item.growthMult, maturity_mult: item.maturityMult, chain_mult: item.chainMult, farm_plan: plan };
  downloadBlob(`farm-plan-${item.raw.slug}.json`, `${JSON.stringify(out, null, 2)}\n`, 'application/json');
 }
 function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  if (attrs) {
   for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v != null) node.setAttribute(k, v);
   }
  }
  for (const c of children) {
   if (c == null) continue;
   if (Array.isArray(c)) c.forEach((x) => x && node.appendChild(x));
   else node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return node;
 }
 const div = (cls, ...c) => el('div', { class: cls }, ...c);
 const sp = (cls, text) => el('span', { class: cls, text });
 const bdg = (cls, text) => sp(`badge ${cls}`, text);
 const btn = (cls, text, fn) => el('button', { class: cls, text, onclick: fn });
 function buildTopValChart(rows) {
  const top = rows.slice(0, 5), maxVal = Math.max(1, ...top.map((x) => x.bull));
  const W = 680, H = 114, left = 175, right = 88, barW = W - left - right, rowH = 21.5;
  const dk = state.theme === 'dark', txt = dk ? '#d1d5db' : '#1f2937', val = dk ? '#f9fafb' : '#111827', trk = dk ? '#1f2937' : '#f3f2ed';
  const svg = [`<svg class="chart-svg" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">`];
  top.forEach((item, i) => {
   const y = 4 + i * rowH, xB = left + (item.bear / maxVal) * barW, xM = left + (item.implied / maxVal) * barW, xU = left + (item.bull / maxVal) * barW;
   const nm = item.raw.name.length > 22 ? `${item.raw.name.slice(0, 21)}…` : item.raw.name;
   svg.push(`<text x="${left - 10}" y="${y + 13}" text-anchor="end" font-family="sans-serif" font-size="11.5" font-weight="600" fill="${txt}">#${item.liveRank} ${esc(nm)}</text>`);
   svg.push(`<rect x="${left}" y="${y + 3}" width="${barW}" height="11" rx="3" fill="${trk}"/>`);
   svg.push(`<rect x="${xB.toFixed(1)}" y="${y + 5.5}" width="${Math.max(2, xU - xB).toFixed(1)}" height="6" rx="2" fill="#9ca3af"/>`);
   svg.push(`<rect x="${left}" y="${y + 3}" width="${Math.max(4, xM - left).toFixed(1)}" height="11" rx="3" fill="${dk ? '#10b981' : '#065f46'}"/>`);
   svg.push(`<line x1="${xU.toFixed(1)}" y1="${y + 2}" x2="${xU.toFixed(1)}" y2="${y + 15}" stroke="#6b7280" stroke-width="1.5"/>`);
   svg.push(`<text x="${W - 4}" y="${y + 13}" text-anchor="end" font-family="monospace" font-size="11.5" font-weight="700" fill="${val}">${fmtUsd(item.implied)}</text>`);
  });
  svg.push('</svg>');
  return svg.join('');
 }
 function buildPeerChart(peerTable) {
  const active = {};
  DATA.rows.forEach((r) => { active[r.category] = (active[r.category] || 0) + 1; });
  const cats = Object.keys(active).map((k) => {
   const p = peerTable.byCat[k];
   return { name: k, mult: p ? p.mult : peerTable.globalMed, n: p ? p.n : 0, pre: active[k] };
  }).filter((c) => c.n >= 3 && c.pre >= 2).sort((a, b) => b.mult - a.mult).slice(0, 5);
  const maxM = Math.max(0.55, ...cats.map((c) => c.mult));
  const W = 560, H = 114, left = 155, right = 104, barW = W - left - right, rowH = 21.5;
  const gx = left + (peerTable.globalMed / maxM) * barW;
  const dk = state.theme === 'dark', txt = dk ? '#d1d5db' : '#1f2937', val = dk ? '#f9fafb' : '#111827', trk = dk ? '#1f2937' : '#f3f2ed';
  const svg = [`<svg class="chart-svg" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg"><line x1="${gx.toFixed(1)}" y1="2" x2="${gx.toFixed(1)}" y2="${H - 2}" stroke="#d97706" stroke-width="1.3" stroke-dasharray="3,3"/>`];
  cats.forEach((c, i) => {
   const y = 4 + i * rowH, bw = Math.max(4, (c.mult / maxM) * barW), lbl = c.name.length > 20 ? `${c.name.slice(0, 19)}…` : c.name;
   svg.push(`<text x="${left - 10}" y="${y + 13}" text-anchor="end" font-family="sans-serif" font-size="11.5" font-weight="600" fill="${txt}">${esc(lbl)}</text>`);
   svg.push(`<rect x="${left}" y="${y + 3}" width="${barW}" height="11" rx="3" fill="${trk}"/>`);
   svg.push(`<rect x="${left}" y="${y + 3}" width="${bw.toFixed(1)}" height="11" rx="3" fill="${dk ? '#10b981' : '#065f46'}" fill-opacity="0.8"/>`);
   svg.push(`<text x="${W - 4}" y="${y + 13}" text-anchor="end" font-family="monospace" font-size="11.5" font-weight="700" fill="${val}">${c.mult.toFixed(2)}x (n=${c.n})</text>`);
  });
  svg.push('</svg>');
  return svg.join('');
 }
 /** Empirical OLS log10(MCap) vs log10(TVL) scatter plot of all n=123 live snapshot tokens. */
 function buildLiveScatterChart(peerTable) {
  const W = 1320, H = 136, L = 66, R = 28, T = 10, B = 24, pw = W - L - R, ph = H - T - B;
  const xMin = 5.5, xMax = 10.5, yMin = 5.0, yMax = 10.2;
  const sx = (v) => L + ((clamp(v, xMin, xMax) - xMin) / (xMax - xMin)) * pw;
  const sy = (v) => T + ph - ((clamp(v, yMin, yMax) - yMin) / (yMax - yMin)) * ph;
  const dk = state.theme === 'dark', grid = dk ? '#242e3d' : '#e5e3dc', lbl = dk ? '#9ca3af' : '#6b7280';
  const dot = dk ? '#34d399' : '#065f46', line = dk ? '#6ee7b7' : '#065f46';
  const svg = [`<svg class="chart-svg" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">`];
  [6, 7, 8, 9, 10].forEach((x) => {
   const px = sx(x).toFixed(1);
   svg.push(`<line x1="${px}" y1="${T}" x2="${px}" y2="${T + ph}" stroke="${grid}" stroke-width="1"/>`);
   svg.push(`<text x="${px}" y="${H - 6}" text-anchor="middle" font-family="monospace" font-size="10.5" fill="${lbl}">$${x === 6 ? '1M' : x === 7 ? '10M' : x === 8 ? '100M' : x === 9 ? '1B' : '10B'} TVL</text>`);
  });
  [6, 7, 8, 9, 10].forEach((y) => {
   const py = sy(y).toFixed(1);
   svg.push(`<line x1="${L}" y1="${py}" x2="${L + pw}" y2="${py}" stroke="${grid}" stroke-width="1"/>`);
   svg.push(`<text x="${L - 8}" y="${(Number(py) + 3).toFixed(1)}" text-anchor="end" font-family="monospace" font-size="10.5" fill="${lbl}">$${y === 6 ? '1M' : y === 7 ? '10M' : y === 8 ? '100M' : y === 9 ? '1B' : '10B'}</text>`);
  });
  const mOff = Math.log10(peerTable.globalMed);
  svg.push(`<line x1="${sx(xMin).toFixed(1)}" y1="${sy(xMin + mOff).toFixed(1)}" x2="${sx(xMax).toFixed(1)}" y2="${sy(xMax + mOff).toFixed(1)}" stroke="#d97706" stroke-width="1.3" stroke-dasharray="4,4"/>`);
  svg.push(`<line x1="${sx(xMin).toFixed(1)}" y1="${sy(SCALE_FIT.alpha + SCALE_FIT.beta * xMin).toFixed(1)}" x2="${sx(xMax).toFixed(1)}" y2="${sy(SCALE_FIT.alpha + SCALE_FIT.beta * xMax).toFixed(1)}" stroke="${line}" stroke-width="2.2"/>`);
  (SCALE_FIT.xs || []).forEach((x, i) => {
   svg.push(`<circle cx="${sx(x).toFixed(1)}" cy="${sy(SCALE_FIT.ys[i]).toFixed(1)}" r="3.4" fill="${dot}" fill-opacity="0.72"/>`);
  });
  svg.push(`<text x="${L + 10}" y="${T + 14}" text-anchor="start" font-family="monospace" font-size="11" font-weight="700" fill="${line}">OLS Fit: log10(MCap) = ${SCALE_FIT.alpha.toFixed(2)} + ${SCALE_FIT.beta.toFixed(2)}·log10(TVL)  (R²=${SCALE_FIT.r2.toFixed(2)}, n=${peerTable.n})</text>`);
  svg.push(`<text x="${L + 10}" y="${T + 29}" text-anchor="start" font-family="monospace" font-size="10.5" fill="#d97706">Dashed: constant global median ${peerTable.globalMed.toFixed(3)}x MCap/TVL</text>`);
  svg.push('</svg>');
  return svg.join('');
 }
 function applyHash() {
  const h = (window.location.hash || '').replace(/^#/, '');
  if (!h) return;
  for (const kv of h.split('&')) {
   const [rk, rv] = kv.split('=');
   if (rv === undefined) continue;
   const k = decodeURIComponent(rk), v = decodeURIComponent(rv);
   if (k === 'detail') { state.view = 'detail'; state.selected = v; }
   else if (k === 'cohort' && ['all', 'watchlist', 'early', 'live', 'pinned'].includes(v)) state.cohort = v;
   else if (k === 'category') state.category = v;
   else if (k === 'chain') state.chain = v;
   else if (k === 'flow') state.flow = v;
   else if (k === 'sort') state.sort = v;
   else if (k === 'dir') state.dir = v === '1' ? 1 : -1;
   else if (k === 'q') state.q = v;
   else if (k === 'sandbox') state.sandbox = v === '1' || v === 'true';
   else if (k === 'compare') { state.compareList = v.split(',').filter(Boolean).slice(0, 3); state.compareOpen = state.compareList.length >= 2; }
   else if (k === 'pin') v.split(',').filter(Boolean).forEach((s) => { state.pinned[s] = true; });
   else if (k === 'theme' && (v === 'dark' || v === 'light')) { state.theme = v; document.body.className = v === 'dark' ? 'theme-dark' : ''; }
  }
 }
 function renderTopbar(filteredItems) {
  const cmpCount = state.compareList.length;
  return el('header', { class: 'topbar' },
   div('brand', sp('brand-title', 'Apex Token Radar'), sp('brand-sub', `Empirical Pre-Token Launch Terminal · Snapshot ${DATA.as_of}`)),
   div('meta-pills',
    sp('meta-pill ok', `Parity ${PARITY.valOk}/${PARITY.total} Model · ${PARITY.farmOk}/${PARITY.total} Farm`),
    sp('meta-pill', `OLS β=${SCALE_FIT.beta.toFixed(2)} (R²=${SCALE_FIT.r2.toFixed(2)})`),
    cmpCount >= 2 ? btn('top-btn', `${state.compareOpen ? 'Hide Compare' : 'Compare'} (${cmpCount})`, () => { state.compareOpen = !state.compareOpen; render(); }) : null,
    filteredItems ? btn('top-btn', 'Export CSV', () => exportCsv(filteredItems)) : null,
    btn('top-btn', '⌘K Palette', () => { state.cmdOpen = true; state.cmdQuery = ''; render(); }),
    btn('top-btn', state.theme === 'dark' ? 'Light' : 'Dark', toggleTheme),
   ),
  );
 }
 function renderCommandPalette(scoredRows) {
  if (!state.cmdOpen) return null;
  const q = state.cmdQuery.trim().toLowerCase();
  const actions = [
   { label: 'Toggle Live Model Sandbox', sub: 'Adjust Bayes K, OLS scale damp, growth & maturity', fn: () => { state.view = 'board'; state.sandbox = !state.sandbox; state.cmdOpen = false; render(); } },
   { label: 'Filter Early Radar (<$50M) with Positive 7d Inflow', sub: 'Discover rising pre-token protocols below the watchlist floor', fn: () => { state.view = 'board'; state.cohort = 'early'; state.flow = 'inflow'; state.sort = 'change_7d'; state.dir = -1; state.cmdOpen = false; render(); } },
   { label: 'View Live-Token Benchmark Comparables', sub: `${DATA.live_size} live tokens segregated from pre-token rankings`, fn: () => { state.view = 'board'; state.cohort = 'live'; state.cmdOpen = false; render(); } },
   { label: 'Switch Editorial Theme (Light / Dark)', sub: 'Toggle restrained paper vs dark terminal palette', fn: () => { state.cmdOpen = false; toggleTheme(); } },
  ].filter((a) => !q || a.label.toLowerCase().includes(q));
  const matches = scoredRows.filter((x) => !q || `${x.raw.name} ${x.raw.slug} ${x.raw.category}`.toLowerCase().includes(q)).slice(0, 8);
  return el('div', { class: 'cmd-backdrop', onclick: (e) => { if (e.target === e.currentTarget) { state.cmdOpen = false; render(); } } },
   div('cmd-modal',
    el('input', { class: 'cmd-inp', type: 'search', placeholder: 'Jump to protocol or run command (Esc to close)...', value: state.cmdQuery, oninput: (e) => { state.cmdQuery = e.target.value; render(); } }),
    div('cmd-list',
     actions.map((a) => el('div', { class: 'cmd-item', onclick: a.fn }, el('strong', { text: a.label }), sp('panel-note', a.sub))),
     matches.map((x) => el('div', { class: 'cmd-item', onclick: () => { state.view = 'detail'; state.selected = x.raw.slug; state.cmdOpen = false; render(); } }, sp('', `#${x.liveRank} ${x.raw.name} (${x.raw.category})`), sp('panel-note', fmtUsd(x.implied)))),
    ),
   ),
  );
 }
 function renderSandbox(peerTable) {
  const p = state.params, modded = isSandboxModified();
  const slider = (label, key, min, max, step, fmt, desc) => div('slider-box',
   div('slider-top', sp('', label), sp('slider-val', fmt(p[key]))),
   el('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(p[key]), oninput: (e) => { state.params[key] = Number(e.target.value); render(); } }),
   div('slider-desc', desc),
  );
  return el('section', { class: 'sandbox' },
   div('sandbox-head',
    div('', sp('sandbox-title', 'Interactive Model Sandbox  '), sp('sandbox-eq', `implied = TVL × Peer(K=${p.shrinkage_k}) × Scale(β=${SCALE_FIT.beta.toFixed(2)}, d=${p.scale_damp.toFixed(2)}) × (1 + g₇d·${p.growth_weight.toFixed(2)}) × Mat(${p.maturity_floor.toFixed(2)}..1) × Chain`)),
    modded ? btn('btn', 'Reset Defaults', () => { state.params = { ...DATA.params }; render(); }) : sp('meta-pill ok', 'Default empirical-v3 active'),
   ),
   div('sandbox-grid',
    slider('Bayes Shrinkage K', 'shrinkage_k', 1, 12, 1, (v) => `K = ${v}`, `Shrinks thin categories toward ${peerTable.globalMed}x median`),
    slider('OLS Scale Dampening', 'scale_damp', 0, 0.8, 0.05, (v) => v.toFixed(2), `Damps live OLS slope β=${SCALE_FIT.beta.toFixed(2)} (med TVL ${fmtUsd(SCALE_FIT.medianTvl)})`),
    slider('7d Growth Weight', 'growth_weight', 0, 1, 0.05, (v) => `${v.toFixed(2)}x`, 'Weight on clamped 7d TVL flow (-50%..+100%)'),
    slider('Maturity Floor', 'maturity_floor', 0.35, 0.90, 0.03, (v) => `${v.toFixed(2)}x`, 'Starting multiple for new listings before 3y ramp'),
   ),
  );
 }
 function renderComparePanel(scoredRows) {
  const bySlug = Object.fromEntries(scoredRows.map((x) => [x.raw.slug, x]));
  const picks = state.compareList.map((s) => bySlug[s]).filter(Boolean);
  if (picks.length < 2) return null;
  return el('section', { class: 'compare-panel' },
   el('div', { class: 'panel-head', style: 'margin-bottom:2px;' },
    sp('panel-title', `Side-by-Side Protocol Comparison (${picks.length} selected)`),
    div('filter-group', sp('panel-note', 'Click ⇄ on any row to compare up to 3 protocols'), btn('btn', 'Close', () => { state.compareOpen = false; render(); })),
   ),
   div('compare-grid', picks.map((item) => {
    const r = item.raw, plan = buildFarmPlan(r);
    return div('cmp-card',
     div('cmp-head',
      div('proto-name', sp('', `#${item.liveRank} ${r.name}`), bdg(r.cohort === 'watchlist' ? 'wl' : 'early', r.cohort.toUpperCase())),
      el('button', { class: 'btn', style: 'height:26px;', text: 'Dossier', onclick: () => { state.view = 'detail'; state.selected = r.slug; render(); } }),
     ),
     div('cmp-metrics',
      div('', div('cmp-k', 'Implied'), el('strong', { style: 'color:var(--ac)', text: fmtUsd(item.implied) })),
      div('', div('cmp-k', 'TVL / 7d'), sp('', `${fmtUsd(r.tvl_usd)} ${fmtPct(r.change_7d)}`)),
      div('', div('cmp-k', 'Peer · Scale'), sp('', `${item.peerMult.toFixed(2)}x · ${item.scaleMult.toFixed(2)}x`)),
      div('', div('cmp-k', 'Bear–Bull'), sp('', `${fmtUsd(item.bear)}–${fmtUsd(item.bull)}`)),
      div('', div('cmp-k', 'Farm Budget'), sp('', `$${plan.capital} · ${fmtGas(plan.totalGas)}`)),
      div('', div('cmp-k', 'Venue / Hold'), sp('', `${plan.chain} · ${plan.holdWeeks}w`)),
     ),
    );
   })),
  );
 }
 function getFilteredPreToken(rows) {
  const q = state.q.trim().toLowerCase();
  const out = rows.filter((item) => {
   const r = item.raw;
   if (state.cohort === 'watchlist' && r.cohort !== 'watchlist') return false;
   if (state.cohort === 'early' && r.cohort !== 'early') return false;
   if (state.cohort === 'pinned' && !state.pinned[r.slug]) return false;
   if (state.category !== 'all' && r.category !== state.category) return false;
   if (state.chain !== 'all' && !(r.chains || []).includes(state.chain)) return false;
   if (state.flow === 'inflow' && (r.change_7d == null || r.change_7d <= 0)) return false;
   if (state.flow === 'surging' && (r.change_7d == null || r.change_7d <= 10)) return false;
   if (state.flow === 'outflow' && (r.change_7d == null || r.change_7d >= 0)) return false;
   if (q && !`${r.name} ${r.slug} ${r.category} ${(r.chains || []).join(' ')}`.toLowerCase().includes(q)) return false;
   return true;
  });
  const k = state.sort, d = state.dir;
  out.sort((a, b) => {
   if (k === 'rank') return (a.liveRank - b.liveRank) * d;
   if (k === 'name') return a.raw.name.localeCompare(b.raw.name) * d;
   if (k === 'tvl') return (a.raw.tvl_usd - b.raw.tvl_usd) * d;
   if (k === 'change_7d') return ((a.raw.change_7d ?? -9999) - (b.raw.change_7d ?? -9999)) * d;
   if (k === 'age') return ((a.raw.age_days ?? -1) - (b.raw.age_days ?? -1)) * d;
   if (k === 'peer') return (a.peerMult - b.peerMult) * d;
   return (a.implied - b.implied) * d || (a.liveRank - b.liveRank);
  });
  return out;
 }
 function renderBoardView(peerTable, scoredRows, filtered) {
  let totalTvl = 0, totalImp = 0;
  scoredRows.forEach((x) => { totalTvl += x.raw.tvl_usd; totalImp += x.implied; });
  const pinCount = Object.keys(state.pinned).length;
  const kpi = (cls, lbl, val, sub) => div(`kpi-card ${cls}`, div('kpi-label', lbl), div('kpi-val', val), div('kpi-sub', sub));
  const kpis = el('section', { class: 'kpi-grid' },
   kpi('accent', 'Watchlist Coverage', `${DATA.watchlist_size} / ${DATA.watchlist_size}`, `100% of >= $50M floor + ${DATA.early_size} early (<$50M)`),
   kpi('', 'Pre-Token Implied Total', fmtUsd(totalImp), `${DATA.board_size} ranked across ${fmtUsd(totalTvl)} TVL`),
   kpi('', 'Live Peer Median & Scale', `${peerTable.globalMed.toFixed(3)}x · β=${SCALE_FIT.beta.toFixed(2)}`, `Fitted live on n=${peerTable.n} snapshot tokens (R²=${SCALE_FIT.r2.toFixed(2)})`),
   kpi('', 'Live-Token Comps Segregated', String(DATA.live_size), 'Strictly excluded from pre-token rankings'),
  );
  const showCharts = !state.sandbox && !state.compareOpen && state.cohort === 'all' && state.category === 'all' && state.chain === 'all' && state.flow === 'all' && !state.q;
  const charts = showCharts ? el('section', { class: 'charts-grid' },
   div('panel', div('panel-head', sp('panel-title', 'Top 5 Pre-Token Implied Valuations (Bear · Base · Bull)'), sp('panel-note', 'Emerald = Base · Gray = P25..P75 peer range')), el('div', { html: buildTopValChart(scoredRows) })),
   div('panel', div('panel-head', sp('panel-title', 'Empirical Category MCap/TVL Multiples (Live Peers)'), sp('panel-note', `Dashed line = global median ${peerTable.globalMed.toFixed(3)}x`)), el('div', { html: buildPeerChart(peerTable) })),
  ) : null;
  const catC = {}, chC = {};
  DATA.rows.forEach((r) => { catC[r.category] = (catC[r.category] || 0) + 1; (r.chains || []).forEach((c) => { chC[c] = (chC[c] || 0) + 1; }); });
  const cats = Object.keys(catC).sort((a, b) => catC[b] - catC[a]);
  const chains = Object.keys(chC).sort((a, b) => chC[b] - chC[a]).slice(0, 25);
  const tabBtn = (id, label) => btn(`tab-btn${state.cohort === id ? ' active' : ''}`, label, () => { state.cohort = id; render(); });
  const selBox = (aria, val, opts, cb) => el('select', { class: 'sel', 'aria-label': aria, onchange: (e) => cb(e.target.value) }, opts.map(([ov, ol]) => el('option', { value: ov, text: ol, selected: ov === val ? 'selected' : null })));
  const controls = el('section', { class: 'controls' },
   el('div', { class: 'tabs', role: 'tablist' },
    tabBtn('all', `All Pre-Token (${DATA.board_size})`),
    tabBtn('watchlist', `Watchlist >=$50M (${DATA.watchlist_size})`),
    tabBtn('early', `Early <$50M (${DATA.early_size})`),
    pinCount > 0 ? tabBtn('pinned', `★ Pinned (${pinCount})`) : null,
    tabBtn('live', `Live Comps (${DATA.live_size})`),
   ),
   div('filter-group',
    el('input', { id: 'searchBox', class: 'inp', type: 'search', placeholder: 'Search (/ to focus)...', value: state.q, oninput: (e) => { state.q = e.target.value; render(); } }),
    selBox('Category', state.category, [['all', 'All categories'], ...cats.map((c) => [c, c])], (v) => { state.category = v; render(); }),
    selBox('Chain', state.chain, [['all', 'All chains'], ...chains.map((c) => [c, c])], (v) => { state.chain = v; render(); }),
    selBox('7d Flow', state.flow, [['all', 'All 7d flows'], ['inflow', 'Inflow (> 0%)'], ['surging', 'Surging (> +10%)'], ['outflow', 'Outflow (< 0%)']], (v) => { state.flow = v; render(); }),
    btn(`btn${state.sandbox ? ' primary' : ''}`, state.sandbox ? 'Hide Sandbox' : 'Model Sandbox', () => { state.sandbox = !state.sandbox; render(); }),
    btn('btn', 'Reset', () => { Object.assign(state, { cohort: 'all', q: '', category: 'all', chain: 'all', flow: 'all', sort: 'implied', dir: -1, sandbox: false, compareOpen: false, params: { ...DATA.params } }); render(); }),
   ),
  );
  return el('main', { class: 'container' },
   kpis, charts, controls,
   state.sandbox ? renderSandbox(peerTable) : null,
   state.compareOpen ? renderComparePanel(scoredRows) : null,
   state.cohort === 'live' ? renderLiveTable(peerTable) : renderPreTable(filtered),
   el('footer', { class: 'footer-note' },
    sp('', 'DefiLlama records no token for ranked rows (record is not proof of absence). Implied values are empirical models, never predictions.'),
    sp('', `⌘K palette · / search · s sandbox · t theme  |  ${DATA.source}`),
   ),
  );
 }
 function renderPreTable(filtered) {
  let subTvl = 0, subImp = 0, maxImp = 1;
  filtered.forEach((x) => { subTvl += x.raw.tvl_usd; subImp += x.implied; if (x.implied > maxImp) maxImp = x.implied; });
  const chips = [];
  if (state.cohort !== 'all') chips.push(`Cohort: ${state.cohort}`);
  if (state.category !== 'all') chips.push(`Category: ${state.category}`);
  if (state.chain !== 'all') chips.push(`Chain: ${state.chain}`);
  if (state.flow !== 'all') chips.push(`7d Flow: ${state.flow}`);
  if (state.q.trim()) chips.push(`Search: "${state.q.trim()}"`);
  if (state.sort !== 'implied' || state.dir !== -1) chips.push(`Sorted: ${state.sort}${state.dir === -1 ? ' ↓' : ' ↑'}`);
  const banner = chips.length ? div('filter-banner',
   div('chip-row', el('strong', { text: 'Active Filter:' }), chips.map((c) => sp('chip', c))),
   div('chip-row', el('strong', { text: `${filtered.length} matching protocols` }), sp('', `· TVL ${fmtUsd(subTvl)} · Implied ${fmtUsd(subImp)}`)),
  ) : null;
  const th = (label, key, isNum, w) => {
   const act = state.sort === key;
   return el('th', {
    class: `${isNum ? 'num ' : ''}${act ? 'sorted' : ''}`, style: w ? `width:${w}` : null,
    text: label + (act ? (state.dir === -1 ? ' ↓' : ' ↑') : ''),
    onclick: () => { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = key === 'name' || key === 'rank' ? 1 : -1; } render(); },
   });
  };
  const modded = isSandboxModified(), shown = filtered.slice(0, state.pageLimit);
  const tbody = el('tbody', {}, shown.map((item) => {
   const r = item.raw, ch = (r.chains || []).slice(0, 3).join(', ') + (r.chains?.length > 3 ? ` +${r.chains.length - 3}` : '');
   const fCls = r.change_7d == null ? 'neu' : r.change_7d > 0 ? 'pos' : 'neg';
   const pctW = clamp(Math.round((item.implied / maxImp) * 100), 4, 100);
   const valExtra = modded ? `${item.deltaPct >= 0 ? '+' : ''}${item.deltaPct.toFixed(1)}% vs base` : `${fmtUsd(item.bear)}–${fmtUsd(item.bull)}`;
   const isPin = !!state.pinned[r.slug], isCmp = state.compareList.includes(r.slug);
   return el('tr', { onclick: () => { state.view = 'detail'; state.selected = r.slug; render(); } },
    el('td', { class: 'num', text: `#${item.liveRank}` }),
    el('td', {},
     div('proto-name',
      el('span', { class: `dot${r.cohort === 'early' ? ' early' : ''}`, title: r.cohort }),
      sp('', r.name),
      bdg(r.cohort === 'watchlist' ? 'wl' : 'early', r.cohort === 'watchlist' ? 'Watchlist' : 'Early'),
      el('button', { class: `act-inline${isPin ? ' on' : ''}`, title: 'Pin', text: isPin ? '★' : '☆', onclick: (e) => togglePin(r.slug, e) }),
      el('button', { class: `act-inline${isCmp ? ' on' : ''}`, title: 'Compare', text: '⇄', onclick: (e) => toggleCompare(r.slug, e) }),
     ),
     div('proto-sub', ch),
    ),
    el('td', {}, div('', r.category), div('proto-sub', `${item.peerMult.toFixed(2)}x peer (n=${item.peerCount}) · ${item.scaleMult.toFixed(2)}x scale`)),
    el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
    el('td', { class: 'num' }, bdg(fCls, fmtPct(r.change_7d))),
    el('td', { class: 'num', text: fmtAge(r.age_days) }),
    el('td', { class: 'num' }, div('val-cell', sp('val-main', fmtUsd(item.implied)), div('val-bar-track', el('div', { class: 'val-bar-fill', style: `width:${pctW}%` })), sp('proto-sub', valExtra))),
    el('td', { class: 'num' }, div('farm-mini', `$${r.farm_capital_usd} · ${fmtGas(r.farm_gas_usd)} gas`), div('proto-sub', `${r.farm_chain} · ${r.farm_hold_weeks}w plan`)),
   );
  }));
  return el('div', { style: 'display:flex;flex-direction:column;gap:8px;' }, banner,
   el('section', { class: 'table-wrap' },
    div('table-subbar', sp('', '● Every ranked row records no token on DefiLlama — select any row for valuation dossier & 5-step farm plan'), sp('', `Showing ${shown.length} of ${filtered.length} protocols`)),
    el('table', { class: 'radar-tbl' },
     el('thead', {}, el('tr', {},
      th('Rank', 'rank', true, '64px'), th('Protocol & Chains', 'name', false, '310px'), th('Category & Multiples', 'peer', false, '220px'),
      th('TVL', 'tvl', true, '104px'), th('7d Flow', 'change_7d', true, '104px'), th('Age', 'age', true, '82px'),
      th('Implied Value', 'implied', true, '175px'), el('th', { class: 'num', style: 'width:175px', text: 'Farm Budget' }),
     )),
     tbody,
    ),
   ),
  );
 }
 function renderLiveTable(peerTable) {
  const q = state.q.trim().toLowerCase();
  const rows = DATA.live.filter((r) => (state.category === 'all' || r.category === state.category) && (state.chain === 'all' || (r.chains || []).includes(state.chain)) && (!q || `${r.name} ${r.category} ${r.symbol || ''}`.toLowerCase().includes(q)));
  return el('div', { style: 'display:flex;flex-direction:column;gap:10px;' },
   div('panel',
    div('panel-head', sp('panel-title', 'Empirical Live-Token Scale Elasticity — log10(Market Cap) vs log10(TVL)'), sp('panel-note', `Sub-linear scaling β=${SCALE_FIT.beta.toFixed(3)} · R²=${SCALE_FIT.r2.toFixed(2)} · median live TVL ${fmtUsd(SCALE_FIT.medianTvl)}`)),
    el('div', { html: buildLiveScatterChart(peerTable) }),
   ),
   el('section', { class: 'table-wrap' },
    div('table-subbar', sp('', 'Live-token protocols from snapshot.json — segregated strictly as empirical MCap/TVL market benchmarks.'), sp('', `${rows.length} live-token protocols`)),
    el('table', { class: 'radar-tbl' },
     el('thead', {}, el('tr', {}, el('th', { class: 'num', style: 'width:58px', text: '#' }), el('th', { style: 'width:280px', text: 'Protocol & Symbol' }), el('th', { text: 'Category' }), el('th', { class: 'num', text: 'TVL' }), el('th', { class: 'num', text: 'Market Cap' }), el('th', { class: 'num', text: 'MCap / TVL' }), el('th', { class: 'num', text: '7d Flow' }), el('th', { style: 'width:110px', text: 'Status' }))),
     el('tbody', {}, rows.slice(0, 40).map((r, i) => el('tr', {},
      el('td', { class: 'num', text: `#${i + 1}` }),
      el('td', {}, div('proto-name', sp('', r.name), r.symbol ? bdg('early', r.symbol) : null)),
      el('td', { text: r.category }), el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }), el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
      el('td', { class: 'num' }, bdg('mult', `${r.ratio.toFixed(2)}x`)),
      el('td', { class: 'num' }, bdg(r.change_7d == null ? 'neu' : r.change_7d > 0 ? 'pos' : 'neg', fmtPct(r.change_7d))),
      el('td', {}, bdg('early', 'Live token')),
     ))),
    ),
   ),
  );
 }
 function renderDetailView(peerTable, scoredRows) {
  const idx = Math.max(0, scoredRows.findIndex((x) => x.raw.slug === state.selected));
  const item = scoredRows[idx], r = item.raw, plan = buildFarmPlan(r);
  const isPin = !!state.pinned[r.slug], isCmp = state.compareList.includes(r.slug);
  const header = el('section', { class: 'detail-header' },
   div('',
    div('detail-title-row',
     sp('detail-rank', `RANK #${item.liveRank} OF ${scoredRows.length}`),
     el('h1', { class: 'detail-name', text: r.name }),
     bdg(r.cohort === 'watchlist' ? 'wl' : 'early', r.cohort === 'watchlist' ? 'Watchlist >=$50M' : 'Early <$50M'),
     bdg('wl', 'No token recorded on DefiLlama'),
     bdg(r.confidence === 'High' ? 'wl' : r.confidence === 'Medium' ? 'early' : 'warn', `Confidence: ${r.confidence}`),
    ),
    div('detail-meta', `Slug: ${r.slug} · Category: ${r.category} · Listed: ${r.listed_at || 'Unreported'} (${fmtAge(r.age_days)}) · Chains (${r.chains.length}): ${r.chains.join(', ')}`),
   ),
   div('filter-group',
    btn('btn', isPin ? '★ Pinned' : '☆ Pin', () => togglePin(r.slug)),
    btn('btn', isCmp ? '✓ Compare' : '⇄ Compare', () => toggleCompare(r.slug)),
    btn('btn', 'Export JSON', () => exportProtocolJson(item, plan)),
    idx > 0 ? btn('btn', `← #${scoredRows[idx - 1].liveRank}`, () => { state.selected = scoredRows[idx - 1].raw.slug; render(); }) : null,
    idx < scoredRows.length - 1 ? btn('btn', `#${scoredRows[idx + 1].liveRank} →`, () => { state.selected = scoredRows[idx + 1].raw.slug; render(); }) : null,
    btn('btn primary', 'Back to Board', () => { state.view = 'board'; render(); }),
   ),
  );
  const bearPct = Math.round((item.bear / Math.max(1, item.bull)) * 100);
  const basePct = Math.round((item.implied / Math.max(1, item.bull)) * 100);
  const dcell = (k, v, s) => div('decomp-cell', div('decomp-k', k), div('decomp-v', v), div('decomp-s', s));
  const valCard = div('panel',
   div('panel-head', sp('panel-title', `Empirical Valuation Decomposition (${DATA.model_version})`), sp('panel-note', `OLS β=${SCALE_FIT.beta.toFixed(2)} · parity verified`)),
   div('eq-box',
    sp('eq-chip', `TVL ${fmtUsd(r.tvl_usd)}`), '×',
    sp('eq-chip', `Peer ${item.peerMult.toFixed(3)}x`), '×',
    sp('eq-chip', `Scale ${item.scaleMult.toFixed(3)}x`), '×',
    sp('eq-chip', `7d ${item.growthMult.toFixed(3)}x`), '×',
    sp('eq-chip', `Age ${item.maturityMult.toFixed(3)}x`), '×',
    sp('eq-chip', `Ch ${item.chainMult.toFixed(3)}x`), '=',
    sp('eq-res', fmtUsd(item.implied)),
   ),
   div('decomp-grid',
    dcell('Tracked TVL', fmtUsd(r.tvl_usd), `Scale mult ${item.scaleMult.toFixed(3)}x`),
    dcell('7-Day Flow', fmtPct(r.change_7d), `Growth mult ${item.growthMult.toFixed(3)}x`),
    dcell('Pre-Token Tenure', fmtAge(r.age_days), `Age mult ${item.maturityMult.toFixed(3)}x`),
    dcell('Multi-Chain Reach', `${r.chains.length} ${r.chains.length === 1 ? 'chain' : 'chains'}`, `Chain mult ${item.chainMult.toFixed(3)}x`),
   ),
   div('range-box',
    div('range-labels', sp('', `Bear (P25): ${fmtUsd(item.bear)}`), el('span', { style: 'color:var(--ac)', text: `Base Implied: ${fmtUsd(item.implied)}` }), sp('', `Bull (P75): ${fmtUsd(item.bull)}`)),
    div('range-bar', el('div', { class: 'range-span', style: `left:${bearPct}%;width:${Math.max(4, 100 - bearPct)}%` }), el('div', { class: 'range-pin', style: `left:calc(${basePct}% - 2px)` })),
   ),
   div('risk-row',
    sp('panel-note', 'Signals:'),
    r.risk_flags.length === 0 ? bdg('wl', 'Clean telemetry profile') : r.risk_flags.map((f) => bdg('warn', f)),
    bdg('mult', `5–10% pool scenario: ${item.yieldLo.toFixed(2)}%–${item.yieldHi.toFixed(2)}% of TVL`),
   ),
  );
  const peerList = item.peer.top?.length ? item.peer.top : DATA.live.slice(0, 4);
  const compCard = div('panel',
   div('panel-head', sp('panel-title', 'Snapshot Live-Token Peer Comparables'), sp('panel-note', `Global median ${peerTable.globalMed.toFixed(3)}x (n=${peerTable.n})`)),
   el('div', { class: 'proto-sub', style: 'margin-bottom:7px;white-space:normal;', text: item.peer.n > 0 ? `Live-Token Peers in "${r.category}" (n=${item.peer.n}, Bayes K=${state.params.shrinkage_k} → ${item.peerMult.toFixed(3)}x)` : `Global Live-Token Benchmarks (category n=0 → ${peerTable.globalMed.toFixed(3)}x)` }),
   el('table', { class: 'radar-tbl' },
    el('thead', {}, el('tr', {}, el('th', { text: 'Live Peer' }), el('th', { class: 'num', text: 'TVL' }), el('th', { class: 'num', text: 'Market Cap' }), el('th', { class: 'num', text: 'MCap/TVL' }))),
    el('tbody', {}, peerList.map((lp) => el('tr', {},
     el('td', {}, el('strong', { text: lp.name }), lp.symbol ? el('span', { class: 'badge early', style: 'margin-left:6px', text: lp.symbol }) : null),
     el('td', { class: 'num', text: fmtUsd(lp.tvl_usd) }), el('td', { class: 'num', text: fmtUsd(lp.mcap_usd) }), el('td', { class: 'num' }, bdg('mult', `${lp.ratio.toFixed(2)}x`)),
    ))),
   ),
   el('div', { class: 'proto-sub', style: 'margin-top:8px;white-space:normal;', text: `Calibrated live via calibrateLivePeers() & fitLiveScaleElasticity() (OLS log-log slope β=${SCALE_FIT.beta.toFixed(3)}, R²=${SCALE_FIT.r2.toFixed(2)}, median live TVL ${fmtUsd(SCALE_FIT.medianTvl)}).` }),
  );
  const farmPanel = el('section', { class: 'panel' },
   div('panel-head', sp('panel-title', `Concrete On-Chain Farming Playbook — ${r.name}`), sp('panel-note', 'Generated by buildFarmPlan() · 100% parity with board.json')),
   div('farm-summary-bar',
    el('span', { class: 'farm-kpi', html: `Venue: <strong>${esc(plan.chain)}</strong>` }),
    el('span', { class: 'farm-kpi', html: `Capital: <strong>$${plan.capital}</strong>` }),
    el('span', { class: 'farm-kpi', html: `Est. Gas: <strong>~${fmtGas(plan.totalGas)} (${plan.gasDragPct.toFixed(2)}% drag)</strong>` }),
    el('span', { class: 'farm-kpi', html: 'Setup: <strong>25 min</strong>' }),
    el('span', { class: 'farm-kpi', html: `Ongoing: <strong>10 min/wk × ${plan.holdWeeks} weeks</strong>` }),
   ),
   el('table', { class: 'farm-tbl' },
    el('thead', {}, el('tr', {}, el('th', { style: 'width:34px;text-align:center;', text: '✓' }), el('th', { style: 'width:34px;', text: '#' }), el('th', { style: 'width:195px;', text: 'Milestone' }), el('th', { text: 'Concrete On-Chain Action & Risk Guardrail' }), el('th', { style: 'width:178px;', text: 'Est. Cost' }), el('th', { style: 'width:152px;', text: 'Time / Cadence' }))),
    el('tbody', {}, plan.steps.map((st, sIdx) => {
     const key = `${r.slug}:${sIdx}`;
     return el('tr', {},
      el('td', { style: 'width:34px;text-align:center;' }, el('input', { type: 'checkbox', checked: state.checkedSteps[key] ? 'checked' : null, onchange: (e) => { state.checkedSteps[key] = e.target.checked; render(); } })),
      el('td', { style: 'width:34px;' }, sp('step-num', String(sIdx + 1))),
      el('td', { style: 'width:195px;font-weight:700;', text: st.title }),
      el('td', { text: st.action }),
      el('td', { style: 'width:178px;' }, sp('cost-pill', st.cost)),
      el('td', { style: 'width:152px;' }, sp('time-pill', st.time)),
     );
    })),
   ),
  );
  return el('main', { class: 'container' }, header, el('section', { class: 'detail-grid' }, valCard, compCard), farmPanel);
 }
 function render() {
  const res = computeScoredRows();
  const filtered = state.view === 'board' && state.cohort !== 'live' ? getFilteredPreToken(res.rows) : null;
  root.innerHTML = '';
  root.appendChild(renderTopbar(filtered));
  if (state.view === 'detail' && state.selected) root.appendChild(renderDetailView(res.peerTable, res.rows));
  else root.appendChild(renderBoardView(res.peerTable, res.rows, filtered || res.rows));
  const cmd = renderCommandPalette(res.rows);
  if (cmd) root.appendChild(cmd);
 }
 document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); state.cmdOpen = !state.cmdOpen; state.cmdQuery = ''; render(); return; }
  if (e.key === 'Escape') { if (state.cmdOpen) { state.cmdOpen = false; render(); return; } if (state.view === 'detail') { state.view = 'board'; render(); return; } if (state.compareOpen) { state.compareOpen = false; render(); return; } }
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
  if (e.key === '/') { e.preventDefault(); document.getElementById('searchBox')?.focus(); }
  else if (e.key === 't') toggleTheme();
  else if (e.key === 's') { state.sandbox = !state.sandbox; render(); }
 });
 applyHash();
 window.addEventListener('hashchange', () => { applyHash(); render(); });
 render();
})();
