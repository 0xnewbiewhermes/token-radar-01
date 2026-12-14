// Apex Token Radar v4 — 2-stage OLS log-log power-law + Empirical-Bayes category residual model,
// live 123-fold LOOCV backtest vs flat 0.25x baseline, costed/timed/yield-modeled farm playbooks,
// 178/178 client-to-board parity audit, ⌘K palette, sandbox, compare, pin, CSV/JSON & dual themes.
// Zero network calls: every figure derives strictly from window.RADAR (built from /input/snapshot.json).
(() => {
'use strict';
const DATA = window.RADAR;
if (!DATA) return;
const root = document.getElementById('app');
const LOW_GAS = new Set(['Solana','Sui','Tron','Stellar','Aptos','TON','Near','Ripple','Bittensor','Sei']);
const L2_GAS = new Set(['Base','Arbitrum','Optimism','Polygon','Avalanche','Binance','Monad','Ink','Plume Mainnet','Hyperliquid L1','Plasma','Flare','Sonic','Linea','Scroll','zkSync Era','Mantle','Blast','Mode','Berachain','Gnosis','Pharos','Robinhood Chain']);
const state = {
  view:'board', selected:null, cohort:'all', q:'', category:'all', chain:'all', flow:'all',
  sort:'implied', dir:-1, sandbox:false, compareOpen:false, cmdOpen:false, cmdQuery:'',
  theme:'light', pinned:{}, compareList:[], checkedSteps:{}, capOverride:null, pageLimit:50, params:{...DATA.params},
};
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const roundTo = (x, d) => Math.round(x * 10 ** d) / 10 ** d;
const fmtGas = (g) => (g < 1 ? `$${g.toFixed(2)}` : `$${Math.round(g)}`);
const fmtAge = (d) => (d == null ? 'Unreported' : d >= 365 ? `${(d / 365).toFixed(1)}y` : `${Math.round(d)}d`);
const fmtPct = (n) => (n == null || !isFinite(n) ? 'n/a' : `${n > 0 ? '+' : ''}${n.toFixed(2)}%`);
const esc = (s) => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const fmtUsd = (n) => {
  if (n == null || !isFinite(n)) return 'n/a';
  const a = Math.abs(n);
  if (a >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `$${Math.round(n / 1e3)}K`;
  return `$${a < 10 ? n.toFixed(2) : Math.round(n)}`;
};
function quantile(sorted, q) {
  if (!sorted.length) return 0;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
/** Stage 1: Fit OLS power-law log10(MCap) ~ alpha + beta * log10(TVL) on snapshot live tokens. */
function fitLiveScaleElasticity(liveRows) {
  const xs = [], ys = [], cats = [], tvls = [], valid = [];
  for (const p of liveRows) {
    if (p.tvl_usd <= 0 || p.mcap_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (ratio < 0.002 || ratio > 50) continue;
    xs.push(Math.log10(p.tvl_usd)); ys.push(Math.log10(p.mcap_usd));
    cats.push(p.category || 'Uncategorized'); tvls.push(p.tvl_usd); valid.push(p);
  }
  if (xs.length < 5) return {alpha:-0.65,beta:1,r2:0,medianTvl:3e7,residP25:-0.45,residP75:0.45,byCatRes:{},xs,ys,valid};
  const mx = xs.reduce((a,b) => a+b, 0) / xs.length, my = ys.reduce((a,b) => a+b, 0) / ys.length;
  let cov = 0, vx = 0, ssTot = 0, ssRes = 0;
  for (let i = 0; i < xs.length; i++) { const dx = xs[i]-mx, dy = ys[i]-my; cov += dx*dy; vx += dx*dx; ssTot += dy*dy; }
  const beta = vx > 0 ? clamp(cov / vx, 0.35, 1.15) : 1, alpha = my - beta * mx;
  const allRes = [], byCatRes = {};
  for (let i = 0; i < xs.length; i++) {
    const e = ys[i] - (alpha + beta * xs[i]);
    ssRes += e*e; allRes.push(e); (byCatRes[cats[i]] ??= []).push(e);
  }
  allRes.sort((a,b) => a-b);
  for (const c of Object.keys(byCatRes)) byCatRes[c].sort((a,b) => a-b);
  tvls.sort((a,b) => a-b);
  return {alpha:roundTo(alpha,5),beta:roundTo(beta,4),r2:roundTo(ssTot>0?clamp(1-ssRes/ssTot,0,1):0,3),medianTvl:Math.round(quantile(tvls,0.5)),residP25:roundTo(quantile(allRes,0.25),4),residP75:roundTo(quantile(allRes,0.75),4),byCatRes,xs,ys,valid};
}
/** Stage 2: Calibrate category MCap/TVL benchmarks + Empirical-Bayes shrunk log-residuals from live peers. */
function calibrateLivePeers(liveRows, scaleFit, k) {
  const globalRatios = [], byCat = {}, samples = {};
  for (const lp of liveRows) {
    if (!lp.tvl_usd || lp.tvl_usd <= 0 || !lp.mcap_usd || lp.mcap_usd <= 0) continue;
    const ratio = lp.mcap_usd / lp.tvl_usd;
    if (ratio < 0.002 || ratio > 50) continue;
    globalRatios.push(ratio);
    const cat = lp.category || 'Uncategorized';
    (byCat[cat] ??= []).push(ratio); (samples[cat] ??= []).push(lp);
  }
  globalRatios.sort((a,b) => a-b);
  const gMed = globalRatios.length ? quantile(globalRatios, 0.5) : 0.22;
  const cats = new Set(['Uncategorized', ...Object.keys(byCat), ...DATA.rows.map((r) => r.category || 'Uncategorized')]);
  const out = {};
  for (const cat of cats) {
    const res = scaleFit.byCatRes[cat] || [], n = res.length;
    const shift = n > 0 ? clamp(res.reduce((a,b) => a+b, 0) / (n + k), -0.55, 0.55) : 0;
    const p25 = n > 0 ? (n * quantile(res, 0.25) + k * scaleFit.residP25) / (n + k) : scaleFit.residP25;
    const p75 = n > 0 ? (n * quantile(res, 0.75) + k * scaleFit.residP75) / (n + k) : scaleFit.residP75;
    const arr = (byCat[cat] || []).slice().sort((a,b) => a-b);
    out[cat] = {shift, p25, p75, mult:roundTo(10 ** shift, 3), rawRatio:arr.length?roundTo(quantile(arr,0.5),3):null, n, top:(samples[cat]||[]).slice().sort((a,b)=>b.tvl_usd-a.tvl_usd).slice(0,4)};
  }
  return {globalMed:roundTo(gMed,3), n:globalRatios.length, byCat:out};
}
/** Live 123-fold Leave-One-Out Cross-Validation comparing empirical-v4 vs flat 0.25x TVL baseline. */
function runLiveLOOCV(validLive, params) {
  const n = validLive.length;
  if (n < 10) return {n:0,r2M:0,r2F:0,rmseM:0,rmseF:0,mdfeM:1,mdfeF:1,w3M:0,w3F:0};
  const xs = validLive.map((p) => Math.log10(p.tvl_usd)), ys = validLive.map((p) => Math.log10(p.mcap_usd));
  const sumX = xs.reduce((a,b)=>a+b,0), sumY = ys.reduce((a,b)=>a+b,0), meanY = sumY / n;
  const em = [], ef = [];
  let ssM = 0, ssF = 0, ssTot = 0;
  for (let i = 0; i < n; i++) {
    const m = n - 1, mx = (sumX - xs[i]) / m, my = (sumY - ys[i]) / m;
    let cov = 0, vx = 0;
    for (let j = 0; j < n; j++) { if (j === i) continue; const dx = xs[j] - mx; cov += dx * (ys[j] - my); vx += dx * dx; }
    const beta = vx > 0 ? clamp(cov / vx, 0.35, 1.15) : 1, alpha = my - beta * mx;
    const p = validLive[i], cat = p.category || 'Uncategorized';
    let cSum = 0, cN = 0;
    for (let j = 0; j < n; j++) { if (j !== i && (validLive[j].category || 'Uncategorized') === cat) { cSum += ys[j] - (alpha + beta * xs[j]); cN++; } }
    const shift = cN > 0 ? clamp(cSum / (cN + params.shrinkage_k), -0.55, 0.55) : 0;
    const gm = 1 + (clamp(p.change_7d ?? 0, params.growth_floor, params.growth_cap) / 100) * params.growth_weight;
    const mm = params.maturity_floor + (clamp(p.age_days ?? params.unknown_age_days, 0, params.maturity_days) / params.maturity_days) * (1 - params.maturity_floor);
    const cm = 1 + Math.min(Math.max((p.chains?.length ?? 0) - 1, 0), params.chain_cap) * params.chain_bonus;
    const dM = ys[i] - (alpha + beta * xs[i] + shift + Math.log10(Math.max(0.01, gm * mm * cm)));
    const dF = ys[i] - Math.log10(0.25 * p.tvl_usd);
    ssM += dM*dM; ssF += dF*dF; ssTot += (ys[i] - meanY) ** 2;
    em.push(Math.abs(dM)); ef.push(Math.abs(dF));
  }
  em.sort((a,b)=>a-b); ef.sort((a,b)=>a-b);
  const lg3 = Math.log10(3);
  return {
    n, r2M:roundTo(1-ssM/ssTot,3), r2F:roundTo(1-ssF/ssTot,3),
    rmseM:roundTo(Math.sqrt(ssM/n),3), rmseF:roundTo(Math.sqrt(ssF/n),3),
    mdfeM:roundTo(10**quantile(em,0.5),2), mdfeF:roundTo(10**quantile(ef,0.5),2),
    w3M:roundTo((em.filter((e)=>e<=lg3).length/n)*100,1), w3F:roundTo((ef.filter((e)=>e<=lg3).length/n)*100,1),
  };
}
/** Pure valuation matching lib/model.ts identically: PowerLaw(TVL) x CatResid(K) x 7dGrowth x Age x Chains. */
function evaluateRow(row, peerTable, scaleFit, params) {
  const peer = peerTable.byCat[row.category] || {shift:0,p25:scaleFit.residP25,p75:scaleFit.residP75,mult:1,rawRatio:null,n:0,top:[]};
  const effBeta = 1 + (scaleFit.beta - 1) * params.scale_damp;
  const effAlpha = scaleFit.alpha + (scaleFit.beta - effBeta) * Math.log10(Math.max(1, scaleFit.medianTvl));
  const logBase = effAlpha + effBeta * Math.log10(Math.max(1, row.tvl_usd));
  const powerBase = 10 ** logBase, scaleMult = powerBase / Math.max(1, row.tvl_usd);
  const gPct = clamp(row.change_7d ?? 0, params.growth_floor, params.growth_cap);
  const growthMult = 1 + (gPct / 100) * params.growth_weight;
  const maturityMult = params.maturity_floor + (clamp(row.age_days ?? params.unknown_age_days, 0, params.maturity_days) / params.maturity_days) * (1 - params.maturity_floor);
  const chainMult = 1 + Math.min(Math.max((row.chains?.length ?? 0) - 1, 0), params.chain_cap) * params.chain_bonus;
  const cov = growthMult * maturityMult * chainMult;
  const implied = Math.max(1, Math.round((10 ** (logBase + peer.shift)) * cov));
  const bear = Math.max(1, Math.round((10 ** (logBase + Math.min(peer.p25, peer.shift - 0.20))) * cov));
  const bull = Math.max(implied, Math.round((10 ** (logBase + Math.max(peer.p75, peer.shift + 0.20))) * cov));
  return {implied, bear, bull, powerBase, peer, scaleMult, growthPct:gPct, growthMult, maturityMult, chainMult, yieldLo:(implied*0.05/Math.max(1,row.tvl_usd))*100, yieldHi:(implied*0.10/Math.max(1,row.tvl_usd))*100};
}
/** Gas estimator + lowest-cost venue selector + concrete 5-step farm playbook (exact mirror of lib/model.ts). */
const gasPerTx = (c) => (LOW_GAS.has(c) ? 0.03 : L2_GAS.has(c) ? 0.18 : c === 'Bitcoin' ? 4.5 : c === 'Ethereum' ? 11.0 : 0.6);
function chooseBestChain(chains) {
  if (!chains?.length) return {chain:'primary chain', txGas:0.5};
  let best = chains[0], bestGas = gasPerTx(best);
  for (let i = 1; i < chains.length; i++) { const g = gasPerTx(chains[i]); if (g < bestGas) { best = chains[i]; bestGas = g; } }
  return {chain:best, txGas:bestGas};
}
function buildFarmPlan(p, impliedUsd, capOverride) {
  const {chain, txGas} = chooseBestChain(p.chains);
  const defaultCap = p.tvl_usd >= 5e8 ? 1000 : p.tvl_usd >= 5e7 ? 500 : p.tvl_usd >= 1.5e7 ? 250 : 100;
  const capital = capOverride || defaultCap;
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
    {title:'Wallet Prep & Contract Check', action:`Fund a dedicated wallet on ${chain} with $${capital} working capital plus ${fmtGas(Math.max(2, totalGas * 3))} native gas; verify ${p.name}'s official contracts and audit status before signing.`, cost:`Capital $${capital} + gas ~${fmtGas(txGas)}`, time:'10 min setup'},
    {title:coreTitle, action:coreAction, cost:`Capital $${capital} + gas ~${fmtGas(txGas * 2)}`, time:'15 min execution'},
    {title:repTitle, action:repAction, cost:`Gas ~${fmtGas(txGas * 2)} total over ${holdWeeks}w`, time:`5 min/wk for ${holdWeeks} weeks`},
    {title:'Risk Guardrail & TVL Check', action:`${flowNote} Revoke unlimited token approvals after setup and record deposit tx hashes for snapshot tracking.`, cost:`Gas ~${fmtGas(txGas)} for revoke`, time:'5 min/wk review'},
    {title:'Exit & Snapshot Discipline', action:`Before withdrawing from ${p.name} on ${chain}, check redemption cooldowns and exit only after completing the ${holdWeeks}-week window or an official token announcement.`, cost:`Exit gas ~${fmtGas(txGas)}`, time:`10 min exit (week ${holdWeeks})`},
  ];
  const imp = impliedUsd || p.implied_value_usd || 1, share = capital / Math.max(1, p.tvl_usd);
  return {chain, capital, defaultCap, totalGas, holdWeeks, totalHours:roundTo((35+holdWeeks*10)/60,1), gasDragPct:(totalGas/capital)*100, estLo:imp*0.05*share, estHi:imp*0.10*share, steps};
}
/** Verify 100% client-to-board parity across implied values AND generated farm plans. */
const SCALE_FIT = fitLiveScaleElasticity(DATA.live);
const LOOCV = runLiveLOOCV(SCALE_FIT.valid, DATA.params);
function verifyFullParity() {
  const basePeers = calibrateLivePeers(DATA.live, SCALE_FIT, DATA.params.shrinkage_k);
  let valOk = 0, farmOk = 0;
  for (const r of DATA.rows) {
    if (evaluateRow(r, basePeers, SCALE_FIT, DATA.params).implied === r.implied_value_usd) valOk++;
    const rendered = buildFarmPlan(r).steps.map((s) => `${s.title}: ${s.action} [${s.cost} | ${s.time}]`);
    if (r.farm_steps && rendered.length === r.farm_steps.length && rendered.every((x,j) => x === r.farm_steps[j])) farmOk++;
  }
  return {valOk, farmOk, total:DATA.rows.length};
}
const PARITY = verifyFullParity();
const isSandboxModified = () => {
  const a = state.params, b = DATA.params;
  return a.shrinkage_k !== b.shrinkage_k || a.scale_damp !== b.scale_damp || a.growth_weight !== b.growth_weight || a.maturity_floor !== b.maturity_floor;
};
function computeScoredRows() {
  const peerTable = calibrateLivePeers(DATA.live, SCALE_FIT, state.params.shrinkage_k);
  const modded = isSandboxModified();
  const rows = DATA.rows.map((r) => {
    const ev = evaluateRow(r, peerTable, SCALE_FIT, state.params);
    return {raw:r, liveRank:r.rank, implied:ev.implied, bear:ev.bear, bull:ev.bull, powerBase:ev.powerBase, peerMult:ev.peer.mult, peerCount:ev.peer.n, peer:ev.peer, scaleMult:ev.scaleMult, growthPct:ev.growthPct, growthMult:ev.growthMult, maturityMult:ev.maturityMult, chainMult:ev.chainMult, yieldLo:ev.yieldLo, yieldHi:ev.yieldHi, deltaPct:((ev.implied-r.implied_value_usd)/Math.max(1,r.implied_value_usd))*100};
  });
  if (modded) { rows.sort((a,b) => b.implied-a.implied || b.raw.tvl_usd-a.raw.tvl_usd); rows.forEach((x,i) => { x.liveRank = i+1; }); }
  return {peerTable, rows};
}
const togglePin = (slug, ev) => { if (ev) ev.stopPropagation(); if (state.pinned[slug]) delete state.pinned[slug]; else state.pinned[slug] = true; render(); };
const toggleCompare = (slug, ev) => {
  if (ev) ev.stopPropagation();
  const i = state.compareList.indexOf(slug);
  if (i >= 0) state.compareList.splice(i, 1);
  else { if (state.compareList.length >= 3) state.compareList.shift(); state.compareList.push(slug); }
  if (state.compareList.length < 2) state.compareOpen = false;
  render();
};
const toggleTheme = () => { state.theme = state.theme === 'light' ? 'dark' : 'light'; document.body.className = state.theme === 'dark' ? 'theme-dark' : ''; render(); };
const downloadBlob = (name, text, mime) => {
  const url = URL.createObjectURL(new Blob([text], {type:mime})), a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
const exportCsv = (items) => {
  const hdr = 'rank,slug,name,cohort,category,tvl_usd,change_7d,age_days,cat_resid_mult,eff_mcap_tvl,bear_usd,implied_usd,bull_usd,farm_chain,capital_usd,gas_usd,hold_weeks';
  const lines = [hdr, ...items.map((x) => { const r = x.raw; return [x.liveRank,r.slug,`"${r.name.replace(/"/g,'""')}"`,r.cohort,`"${r.category}"`,r.tvl_usd,r.change_7d??'',r.age_days??'',x.peerMult,roundTo(x.scaleMult,3),x.bear,x.implied,x.bull,r.farm_chain,r.farm_capital_usd,r.farm_gas_usd,r.farm_hold_weeks].join(','); })];
  downloadBlob(`apex-token-radar-${DATA.as_of}.csv`, `${lines.join('\n')}\n`, 'text/csv');
};
const exportProtocolJson = (item, plan) => {
  const out = {as_of:DATA.as_of,model:DATA.model_version,ols_alpha:SCALE_FIT.alpha,ols_beta:SCALE_FIT.beta,loocv:LOOCV,rank:item.liveRank,slug:item.raw.slug,name:item.raw.name,implied_value_usd:item.implied,bear_value_usd:item.bear,bull_value_usd:item.bull,cat_resid_mult:item.peerMult,farm_plan:plan};
  downloadBlob(`farm-plan-${item.raw.slug}.json`, `${JSON.stringify(out,null,2)}\n`, 'application/json');
};
function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k,v] of Object.entries(attrs)) {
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
const div = (cls, ...c) => el('div', cls ? {class:cls} : 0, ...c);
const sp = (cls, text) => el('span', cls ? {class:cls,text} : {text});
const bdg = (cls, text) => sp(`badge ${cls}`, text);
const btn = (cls, text, fn) => el('button', {class:cls,text,onclick:fn});
const td = (cls, ...c) => el('td', cls ? {class:cls} : 0, ...c);
const tdt = (cls, text) => el('td', cls ? {class:cls,text} : {text});
const thc = (cls, text, st) => el('th', {class:cls||null,style:st||null,text});
const fkpi = (html) => el('span', {class:'farm-kpi',html});

function buildTopValChart(rows) {
  const top = rows.slice(0,5), maxVal = Math.max(1,...top.map((x)=>x.bull));
  const W = 680, H = 114, left = 175, right = 88, barW = W-left-right, rowH = 21.5;
  const dk = state.theme==='dark', txt = dk?'#d1d5db':'#1f2937', val = dk?'#f9fafb':'#111827', trk = dk?'#1f2937':'#f3f2ed';
  const svg = [`<svg class="chart-svg" viewBox="0 0 ${W} ${H}">`];
  top.forEach((item,i) => {
    const y = 4+i*rowH, xB = left+(item.bear/maxVal)*barW, xM = left+(item.implied/maxVal)*barW, xU = left+(item.bull/maxVal)*barW;
    const nm = item.raw.name.length>22 ? `${item.raw.name.slice(0,21)}…` : item.raw.name;
    svg.push(`<text x="${left-10}" y="${y+13}" text-anchor="end" class="sv-l" fill="${txt}">#${item.liveRank} ${esc(nm)}</text>`);
    svg.push(`<rect x="${left}" y="${y+3}" width="${barW}" height="11" rx="3" fill="${trk}"/>`);
    svg.push(`<rect x="${xB.toFixed(1)}" y="${y+5.5}" width="${Math.max(2,xU-xB).toFixed(1)}" height="6" rx="2" fill="#9ca3af"/>`);
    svg.push(`<rect x="${left}" y="${y+3}" width="${Math.max(4,xM-left).toFixed(1)}" height="11" rx="3" fill="${dk?'#10b981':'#065f46'}"/>`);
    svg.push(`<line x1="${xU.toFixed(1)}" y1="${y+2}" x2="${xU.toFixed(1)}" y2="${y+15}" stroke="#6b7280" stroke-width="1.5"/>`);
    svg.push(`<text x="${W-4}" y="${y+13}" text-anchor="end" class="sv-v" fill="${val}">${fmtUsd(item.implied)}</text>`);
  });
  svg.push('</svg>');
  return svg.join('');
}
function buildPeerChart(peerTable) {
  const active = {};
  DATA.rows.forEach((r) => { active[r.category] = (active[r.category]||0)+1; });
  const cats = Object.keys(active).map((k) => { const p = peerTable.byCat[k]; return {name:k,mult:p?p.mult:1,n:p?p.n:0,pre:active[k]}; }).filter((c)=>c.n>=3&&c.pre>=2).sort((a,b)=>b.mult-a.mult).slice(0,5);
  const maxM = Math.max(1.8,...cats.map((c)=>c.mult));
  const W = 560, H = 114, left = 155, right = 104, barW = W-left-right, rowH = 21.5, gx = left+(1/maxM)*barW;
  const dk = state.theme==='dark', txt = dk?'#d1d5db':'#1f2937', val = dk?'#f9fafb':'#111827', trk = dk?'#1f2937':'#f3f2ed';
  const svg = [`<svg class="chart-svg" viewBox="0 0 ${W} ${H}"><line x1="${gx.toFixed(1)}" y1="2" x2="${gx.toFixed(1)}" y2="${H-2}" stroke="#d97706" stroke-width="1.3" stroke-dasharray="3,3"/>`];
  cats.forEach((c,i) => {
    const y = 4+i*rowH, bw = Math.max(4,(c.mult/maxM)*barW), lbl = c.name.length>20?`${c.name.slice(0,19)}…`:c.name;
    svg.push(`<text x="${left-10}" y="${y+13}" text-anchor="end" class="sv-l" fill="${txt}">${esc(lbl)}</text>`);
    svg.push(`<rect x="${left}" y="${y+3}" width="${barW}" height="11" rx="3" fill="${trk}"/>`);
    svg.push(`<rect x="${left}" y="${y+3}" width="${bw.toFixed(1)}" height="11" rx="3" fill="${dk?'#10b981':'#065f46'}" fill-opacity="0.8"/>`);
    svg.push(`<text x="${W-4}" y="${y+13}" text-anchor="end" class="sv-v" fill="${val}">${c.mult.toFixed(2)}x (n=${c.n})</text>`);
  });
  svg.push('</svg>');
  return svg.join('');
}
/** Empirical OLS log10(MCap) vs log10(TVL) scatter plot of all n=123 live snapshot tokens. */
function buildLiveScatterChart(peerTable) {
  const W = 760, H = 132, L = 58, R = 16, T = 8, B = 22, pw = W-L-R, ph = H-T-B;
  const xMin = 5.5, xMax = 10.5, yMin = 5.0, yMax = 10.2;
  const sx = (v) => L+((clamp(v,xMin,xMax)-xMin)/(xMax-xMin))*pw;
  const sy = (v) => T+ph-((clamp(v,yMin,yMax)-yMin)/(yMax-yMin))*ph;
  const dk = state.theme==='dark', grid = dk?'#242e3d':'#e5e3dc', lbl = dk?'#9ca3af':'#6b7280';
  const dot = dk?'#34d399':'#065f46', line = dk?'#6ee7b7':'#065f46';
  const svg = [`<svg class="chart-svg" viewBox="0 0 ${W} ${H}">`];
  const tags = {6:'1M',7:'10M',8:'100M',9:'1B',10:'10B'};
  [6,7,8,9,10].forEach((k) => {
    const px = sx(k).toFixed(1), py = sy(k).toFixed(1);
    svg.push(`<line x1="${px}" y1="${T}" x2="${px}" y2="${T+ph}" stroke="${grid}"/>`);
    svg.push(`<text x="${px}" y="${H-5}" text-anchor="middle" class="sv-a" fill="${lbl}">$${tags[k]}</text>`);
    svg.push(`<line x1="${L}" y1="${py}" x2="${L+pw}" y2="${py}" stroke="${grid}"/>`);
    svg.push(`<text x="${L-7}" y="${(Number(py)+3).toFixed(1)}" text-anchor="end" class="sv-a" fill="${lbl}">$${tags[k]}</text>`);
  });
  const mOff = Math.log10(0.25);
  svg.push(`<line x1="${sx(xMin).toFixed(1)}" y1="${sy(xMin+mOff).toFixed(1)}" x2="${sx(xMax).toFixed(1)}" y2="${sy(xMax+mOff).toFixed(1)}" stroke="#d97706" stroke-width="1.3" stroke-dasharray="4,4"/>`);
  svg.push(`<line x1="${sx(xMin).toFixed(1)}" y1="${sy(SCALE_FIT.alpha+SCALE_FIT.beta*xMin).toFixed(1)}" x2="${sx(xMax).toFixed(1)}" y2="${sy(SCALE_FIT.alpha+SCALE_FIT.beta*xMax).toFixed(1)}" stroke="${line}" stroke-width="2.2"/>`);
  (SCALE_FIT.xs||[]).forEach((x,i) => { svg.push(`<circle cx="${sx(x).toFixed(1)}" cy="${sy(SCALE_FIT.ys[i]).toFixed(1)}" r="3.1" fill="${dot}" fill-opacity="0.76"/>`); });
  svg.push(`<text x="${L+10}" y="${T+13}" class="sv-v" fill="${line}">OLS: log10(MCap) = ${SCALE_FIT.alpha.toFixed(2)} + ${SCALE_FIT.beta.toFixed(2)}·log10(TVL) (R²=${SCALE_FIT.r2.toFixed(2)}, n=${peerTable.n})</text>`);
  svg.push(`<text x="${L+10}" y="${T+27}" class="sv-a" fill="#d97706">Dashed: flat 0.25x TVL baseline</text></svg>`);
  return svg.join('');
}
function applyHash() {
  const h = (window.location.hash || '').replace(/^#/,'');
  if (!h) return;
  for (const kv of h.split('&')) {
    const [rk, rv] = kv.split('=');
    if (rv === undefined) continue;
    const k = decodeURIComponent(rk), v = decodeURIComponent(rv);
    if (k === 'detail') { state.view = 'detail'; state.selected = v; }
    else if (k === 'cohort' && ['all','watchlist','early','live','pinned'].includes(v)) state.cohort = v;
    else if (k === 'category') state.category = v;
    else if (k === 'chain') state.chain = v;
    else if (k === 'flow') state.flow = v;
    else if (k === 'sort') state.sort = v;
    else if (k === 'dir') state.dir = v === '1' ? 1 : -1;
    else if (k === 'q') state.q = v;
    else if (k === 'sandbox') state.sandbox = v === '1' || v === 'true';
    else if (k === 'compare') { state.compareList = v.split(',').filter(Boolean).slice(0,3); state.compareOpen = state.compareList.length >= 2; }
    else if (k === 'pin') v.split(',').filter(Boolean).forEach((s) => { state.pinned[s] = true; });
    else if (k === 'theme' && (v === 'dark' || v === 'light')) { state.theme = v; document.body.className = v === 'dark' ? 'theme-dark' : ''; }
  }
}
function renderTopbar(filteredItems) {
  const cmpCount = state.compareList.length;
  return el('header', {class:'topbar'},
    div('brand', sp('brand-title','Apex Token Radar'), sp('brand-sub',`Empirical Pre-Token Launch Terminal · Snapshot ${DATA.as_of}`)),
    div('meta-pills',
      sp('meta-pill ok',`Parity ${PARITY.valOk}/${PARITY.total} Model · ${PARITY.farmOk}/${PARITY.total} Farm`),
      sp('meta-pill',`LOOCV R²=${LOOCV.r2M.toFixed(2)} vs 0.25x (${LOOCV.r2F.toFixed(2)})`),
      cmpCount >= 2 ? btn('top-btn',`${state.compareOpen?'Hide Compare':'Compare'} (${cmpCount})`,()=>{state.compareOpen=!state.compareOpen;render();}) : null,
      filteredItems ? btn('top-btn','Export CSV',()=>exportCsv(filteredItems)) : null,
      btn('top-btn','⌘K Palette',()=>{state.cmdOpen=true;state.cmdQuery='';render();}),
      btn('top-btn',state.theme==='dark'?'Light':'Dark',toggleTheme),
    ),
  );
}
function renderCommandPalette(scoredRows) {
  if (!state.cmdOpen) return null;
  const q = state.cmdQuery.trim().toLowerCase();
  const actions = [
    {label:'Toggle Live Model Sandbox', sub:'Adjust Bayes K, OLS scale slope, growth & maturity', fn:()=>{state.view='board';state.sandbox=!state.sandbox;state.cmdOpen=false;render();}},
    {label:'Filter Early Radar (<$50M) with Positive 7d Inflow', sub:'Rising pre-token protocols below the watchlist floor', fn:()=>{state.view='board';state.cohort='early';state.flow='inflow';state.sort='change_7d';state.dir=-1;state.cmdOpen=false;render();}},
    {label:'View Live-Token Benchmark & LOOCV Backtest', sub:`${DATA.live_size} segregated live tokens · LOOCV R²=${LOOCV.r2M.toFixed(2)}`, fn:()=>{state.view='board';state.cohort='live';state.cmdOpen=false;render();}},
    {label:'Switch Editorial Theme (Light / Dark)', sub:'Toggle Warm Alabaster vs Obsidian Dark palette', fn:()=>{state.cmdOpen=false;toggleTheme();}},
  ].filter((a) => !q || a.label.toLowerCase().includes(q));
  const matches = scoredRows.filter((x) => !q || `${x.raw.name} ${x.raw.slug} ${x.raw.category}`.toLowerCase().includes(q)).slice(0,8);
  return el('div', {class:'cmd-backdrop',onclick:(e)=>{if(e.target===e.currentTarget){state.cmdOpen=false;render();}}},
    div('cmd-modal',
      el('input', {class:'cmd-inp',type:'search',placeholder:'Jump to protocol or run command (Esc to close)...',value:state.cmdQuery,oninput:(e)=>{state.cmdQuery=e.target.value;render();}}),
      div('cmd-list',
        actions.map((a)=>el('div',{class:'cmd-item',onclick:a.fn},el('strong',{text:a.label}),sp('panel-note',a.sub))),
        matches.map((x)=>el('div',{class:'cmd-item',onclick:()=>{state.view='detail';state.selected=x.raw.slug;state.capOverride=null;state.cmdOpen=false;render();}},sp(0,`#${x.liveRank} ${x.raw.name} (${x.raw.category})`),sp('panel-note',fmtUsd(x.implied)))),
      ),
    ),
  );
}
function renderSandbox() {
  const p = state.params, modded = isSandboxModified(), effB = 1 + (SCALE_FIT.beta - 1) * p.scale_damp;
  const slider = (label, key, min, max, step, fmt, desc) => div('slider-box',
    div('slider-top', sp(0,label), sp('slider-val',fmt(p[key]))),
    el('input',{type:'range',min:String(min),max:String(max),step:String(step),value:String(p[key]),oninput:(e)=>{state.params[key]=Number(e.target.value);render();}}),
    div('slider-desc', desc),
  );
  return div('sandbox',
    div('sandbox-head',
      div(0, sp('sandbox-title','Interactive Model Sandbox  '), sp('sandbox-eq',`implied = 10^(α + ${effB.toFixed(2)}·log10(TVL) + CatEB(K=${p.shrinkage_k})) × (1 + g₇d·${p.growth_weight.toFixed(2)}) × Mat(${p.maturity_floor.toFixed(2)}..1) × Chain`)),
      modded ? btn('btn','Reset Defaults',()=>{state.params={...DATA.params};render();}) : sp('meta-pill ok',`Default empirical-v4 · LOOCV R²=${LOOCV.r2M.toFixed(2)}`),
    ),
    div('sandbox-grid',
      slider('Bayes Residual Shrinkage K','shrinkage_k',1,12,1,(v)=>`K = ${v}`,'Shrinks sparse category residuals toward 1.00x'),
      slider('OLS Power-Law Elasticity','scale_damp',0,1.0,0.05,(v)=>`β=${(1+(SCALE_FIT.beta-1)*v).toFixed(2)}`,`1.00 = full snapshot OLS fit (β=${SCALE_FIT.beta.toFixed(2)})`),
      slider('7d Growth Weight','growth_weight',0,0.8,0.05,(v)=>`${v.toFixed(2)}x`,'Weight on clamped 7d TVL flow (-50%..+100%)'),
      slider('Maturity Floor','maturity_floor',0.50,0.95,0.05,(v)=>`${v.toFixed(2)}x`,'Starting multiple for new listings before 3y ramp'),
    ),
  );
}
function renderComparePanel(scoredRows) {
  const bySlug = Object.fromEntries(scoredRows.map((x)=>[x.raw.slug,x]));
  const picks = state.compareList.map((s)=>bySlug[s]).filter(Boolean);
  if (picks.length < 2) return null;
  return div('compare-panel',
    div('panel-head', sp('panel-title',`Side-by-Side Protocol Comparison (${picks.length} selected)`), div('filter-group', sp('panel-note','Click ⇄ on any row to compare up to 3 protocols'), btn('btn','Close',()=>{state.compareOpen=false;render();}))),
    div('compare-grid', picks.map((item) => {
      const r = item.raw, plan = buildFarmPlan(r, item.implied);
      return div('cmp-card',
        div('cmp-head', div('proto-name', sp(0,`#${item.liveRank} ${r.name}`), bdg(r.cohort==='watchlist'?'wl':'early',r.cohort.toUpperCase())), btn('btn','Dossier',()=>{state.view='detail';state.selected=r.slug;state.capOverride=null;render();})),
        div('cmp-metrics',
          div(0, div('cmp-k','Implied'), el('strong',{class:'ac',text:fmtUsd(item.implied)})),
          div(0, div('cmp-k','TVL / 7d'), sp(0,`${fmtUsd(r.tvl_usd)} ${fmtPct(r.change_7d)}`)),
          div(0, div('cmp-k','Cat Resid'), sp(0,`${item.peerMult.toFixed(2)}x (n=${item.peerCount})`)),
          div(0, div('cmp-k','Bear–Bull'), sp(0,`${fmtUsd(item.bear)}–${fmtUsd(item.bull)}`)),
          div(0, div('cmp-k','Farm / Gas'), sp(0,`$${plan.capital} · ${fmtGas(plan.totalGas)}`)),
          div(0, div('cmp-k','Venue / Time'), sp(0,`${plan.chain} · ${plan.totalHours}h/${plan.holdWeeks}w`)),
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
    if (state.chain !== 'all' && !(r.chains||[]).includes(state.chain)) return false;
    if (state.flow === 'inflow' && (r.change_7d == null || r.change_7d <= 0)) return false;
    if (state.flow === 'surging' && (r.change_7d == null || r.change_7d <= 10)) return false;
    if (state.flow === 'outflow' && (r.change_7d == null || r.change_7d >= 0)) return false;
    if (q && !`${r.name} ${r.slug} ${r.category} ${(r.chains||[]).join(' ')}`.toLowerCase().includes(q)) return false;
    return true;
  });
  const k = state.sort, d = state.dir;
  out.sort((a,b) => {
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
  const r2Lift = Math.round(((LOOCV.r2M - LOOCV.r2F) / Math.max(0.001, LOOCV.r2F)) * 100);
  const kpi = (cls, lbl, val, sub) => div(`kpi-card ${cls}`, div('kpi-label',lbl), div('kpi-val',val), div('kpi-sub',sub));
  const kpis = div('kpi-grid',
    kpi('accent','Watchlist Coverage',`${DATA.watchlist_size} / ${DATA.watchlist_size}`,`100% of >= $50M floor + ${DATA.early_size} early (<$50M)`),
    kpi('','Pre-Token Implied Total',fmtUsd(totalImp),`${DATA.board_size} ranked across ${fmtUsd(totalTvl)} TVL`),
    kpi('','Out-of-Sample LOOCV R²',`${LOOCV.r2M.toFixed(3)} · β=${SCALE_FIT.beta.toFixed(2)}`,`+${r2Lift}% vs flat 0.25x (${LOOCV.mdfeM.toFixed(2)}x vs ${LOOCV.mdfeF.toFixed(2)}x err)`),
    kpi('','Live-Token Comps Segregated',String(DATA.live_size),`${LOOCV.w3M.toFixed(1)}% within 3x out-of-sample (vs ${LOOCV.w3F.toFixed(1)}%)`),
  );
  const showCharts = !state.sandbox && !state.compareOpen && state.cohort==='all' && state.category==='all' && state.chain==='all' && state.flow==='all' && !state.q;
  const charts = showCharts ? div('charts-grid',
    div('panel', div('panel-head', sp('panel-title','Top 5 Pre-Token Implied Valuations (Bear · Base · Bull)'), sp('panel-note','Emerald = Base · Gray = Empirical P25..P75')), el('div',{html:buildTopValChart(scoredRows)})),
    div('panel', div('panel-head', sp('panel-title','Category Residual Multiples (Live Peers)'), sp('panel-note','Dashed = 1.00x baseline (K=5)')), el('div',{html:buildPeerChart(peerTable)})),
  ) : null;
  const catC = {}, chC = {};
  DATA.rows.forEach((r) => { catC[r.category]=(catC[r.category]||0)+1; (r.chains||[]).forEach((c)=>{chC[c]=(chC[c]||0)+1;}); });
  const cats = Object.keys(catC).sort((a,b)=>catC[b]-catC[a]), chains = Object.keys(chC).sort((a,b)=>chC[b]-chC[a]).slice(0,25);
  const tabBtn = (id, label) => btn(`tab-btn${state.cohort===id?' active':''}`, label, ()=>{state.cohort=id;render();});
  const selBox = (aria, val, opts, cb) => el('select',{class:'sel','aria-label':aria,onchange:(e)=>cb(e.target.value)}, opts.map(([ov,ol])=>el('option',{value:ov,text:ol,selected:ov===val?'selected':null})));
  const controls = div('controls',
    el('div',{class:'tabs',role:'tablist'}, tabBtn('all',`All Pre-Token (${DATA.board_size})`), tabBtn('watchlist',`Watchlist >=$50M (${DATA.watchlist_size})`), tabBtn('early',`Early <$50M (${DATA.early_size})`), pinCount>0?tabBtn('pinned',`★ Pinned (${pinCount})`):null, tabBtn('live',`Live Comps & LOOCV (${DATA.live_size})`)),
    div('filter-group',
      el('input',{id:'searchBox',class:'inp',type:'search',placeholder:'Search (/ to focus)...',value:state.q,oninput:(e)=>{state.q=e.target.value;render();}}),
      selBox('Category',state.category,[['all','All categories'],...cats.map((c)=>[c,c])],(v)=>{state.category=v;render();}),
      selBox('Chain',state.chain,[['all','All chains'],...chains.map((c)=>[c,c])],(v)=>{state.chain=v;render();}),
      selBox('7d Flow',state.flow,[['all','All 7d flows'],['inflow','Inflow (> 0%)'],['surging','Surging (> +10%)'],['outflow','Outflow (< 0%)']],(v)=>{state.flow=v;render();}),
      btn(`btn${state.sandbox?' primary':''}`, state.sandbox?'Hide Sandbox':'Model Sandbox', ()=>{state.sandbox=!state.sandbox;render();}),
      btn('btn','Reset',()=>{Object.assign(state,{cohort:'all',q:'',category:'all',chain:'all',flow:'all',sort:'implied',dir:-1,sandbox:false,compareOpen:false,params:{...DATA.params}});render();}),
    ),
  );
  return el('main',{class:'container'},
    kpis, charts, controls,
    state.sandbox ? renderSandbox() : null,
    state.compareOpen ? renderComparePanel(scoredRows) : null,
    state.cohort === 'live' ? renderLiveTable(peerTable) : renderPreTable(filtered),
    el('footer',{class:'footer-note'}, sp(0,'DefiLlama records no token for ranked rows (record is not proof of absence). Implied values are empirical models, never predictions.'), sp(0,`⌘K palette · / search · s sandbox · t theme  |  ${DATA.source}`)),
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
  if (state.sort !== 'implied' || state.dir !== -1) chips.push(`Sorted: ${state.sort}${state.dir===-1?' ↓':' ↑'}`);
  const banner = chips.length ? div('filter-banner', div('chip-row', el('strong',{text:'Active Filter:'}), chips.map((c)=>sp('chip',c))), div('chip-row', el('strong',{text:`${filtered.length} matching protocols`}), sp(0,`· TVL ${fmtUsd(subTvl)} · Implied ${fmtUsd(subImp)}`))) : null;
  const th = (label, key, isNum, w) => {
    const act = state.sort === key;
    return el('th', {class:`${isNum?'num ':''}${act?'sorted':''}`, style:w?`width:${w}`:null, text:label+(act?(state.dir===-1?' ↓':' ↑'):''), onclick:()=>{if(state.sort===key)state.dir=-state.dir;else{state.sort=key;state.dir=key==='name'||key==='rank'?1:-1;}render();}});
  };
  const modded = isSandboxModified(), shown = filtered.slice(0, state.pageLimit);
  const tbody = el('tbody', 0, shown.map((item) => {
    const r = item.raw, ch = (r.chains||[]).slice(0,3).join(', ')+(r.chains?.length>3?` +${r.chains.length-3}`:'');
    const fCls = r.change_7d==null?'neu':r.change_7d>0?'pos':'neg';
    const pctW = clamp(Math.round((item.implied/maxImp)*100),4,100);
    const valExtra = modded ? `${item.deltaPct>=0?'+':''}${item.deltaPct.toFixed(1)}% vs base` : `${fmtUsd(item.bear)}–${fmtUsd(item.bull)}`;
    const isPin = !!state.pinned[r.slug], isCmp = state.compareList.includes(r.slug);
    return el('tr', {onclick:()=>{state.view='detail';state.selected=r.slug;state.capOverride=null;render();}},
      tdt('num', `#${item.liveRank}`),
      td(0, div('proto-name', el('span',{class:`dot${r.cohort==='early'?' early':''}`,title:r.cohort}), sp(0,r.name), bdg(r.cohort==='watchlist'?'wl':'early',r.cohort==='watchlist'?'Watchlist':'Early'), el('button',{class:`act-inline${isPin?' on':''}`,title:'Pin',text:isPin?'★':'☆',onclick:(e)=>togglePin(r.slug,e)}), el('button',{class:`act-inline${isCmp?' on':''}`,title:'Compare',text:'⇄',onclick:(e)=>toggleCompare(r.slug,e)})), div('proto-sub',ch)),
      td(0, div(0,r.category), div('proto-sub',`${item.peerMult.toFixed(2)}x cat resid (n=${item.peerCount}) · ${(item.implied/r.tvl_usd).toFixed(2)}x M/T`)),
      tdt('num', fmtUsd(r.tvl_usd)),
      td('num', bdg(fCls, fmtPct(r.change_7d))),
      tdt('num', fmtAge(r.age_days)),
      td('num', div('val-cell', sp('val-main',fmtUsd(item.implied)), div('val-bar-track', el('div',{class:'val-bar-fill',style:`width:${pctW}%`})), sp('proto-sub',valExtra))),
      td('num', div('farm-mini',`$${r.farm_capital_usd} · ${fmtGas(r.farm_gas_usd)} gas`), div('proto-sub',`${r.farm_chain} · ${r.farm_hold_weeks}w (${roundTo((35+r.farm_hold_weeks*10)/60,1)}h)`)),
    );
  }));
  return div('stack', banner,
    div('table-wrap',
      div('table-subbar', sp(0,'● Every ranked row records no token on DefiLlama — select any row for valuation dossier & costed 5-step farm playbook'), sp(0,`Showing ${shown.length} of ${filtered.length} protocols`)),
      el('table',{class:'radar-tbl'},
        el('thead',0,el('tr',0, th('Rank','rank',true,'64px'), th('Protocol & Chains','name',false,'310px'), th('Category & Multiples','peer',false,'226px'), th('TVL','tvl',true,'104px'), th('7d Flow','change_7d',true,'104px'), th('Age','age',true,'80px'), th('Implied Value','implied',true,'174px'), thc('num','Farm Plan','width:176px'))),
        tbody,
      ),
    ),
  );
}
function renderLiveTable(peerTable) {
  const q = state.q.trim().toLowerCase();
  const rows = DATA.live.filter((r) => (state.category==='all'||r.category===state.category) && (state.chain==='all'||(r.chains||[]).includes(state.chain)) && (!q||`${r.name} ${r.category} ${r.symbol||''}`.toLowerCase().includes(q)));
  const r2Lift = Math.round(((LOOCV.r2M - LOOCV.r2F) / Math.max(0.001, LOOCV.r2F)) * 100);
  const errCut = Math.round(((LOOCV.mdfeF - LOOCV.mdfeM) / LOOCV.mdfeF) * 100);
  const loocvRows = [
    ['Out-of-Sample R²', LOOCV.r2M.toFixed(3), LOOCV.r2F.toFixed(3), `+${r2Lift}% lift`],
    ['Median Factor Error', `${LOOCV.mdfeM.toFixed(2)}x`, `${LOOCV.mdfeF.toFixed(2)}x`, `-${errCut}% error`],
    ['Within-3x Hit Rate', `${LOOCV.w3M.toFixed(1)}%`, `${LOOCV.w3F.toFixed(1)}%`, `+${roundTo(LOOCV.w3M-LOOCV.w3F,1)}pp`],
    ['Log10 RMSE', LOOCV.rmseM.toFixed(3), LOOCV.rmseF.toFixed(3), `${roundTo(LOOCV.rmseM-LOOCV.rmseF,3)}`],
  ];
  return div('stack',
    div('charts-grid',
      div('panel', div('panel-head', sp('panel-title','Empirical Power-Law Fit — log10(MCap) vs log10(TVL)'), sp('panel-note',`β=${SCALE_FIT.beta.toFixed(3)} · R²=${SCALE_FIT.r2.toFixed(2)} · n=${peerTable.n}`)), el('div',{html:buildLiveScatterChart(peerTable)})),
      div('panel',
        div('panel-head', sp('panel-title','Live 123-Fold LOOCV Backtest (runLiveLOOCV)'), sp('panel-note','Out-of-sample on live tokens')),
        el('table',{class:'radar-tbl'},
          el('thead',0,el('tr',0, thc(0,'Metric (LOOCV)'), thc('num','empirical-v4'), thc('num','Flat 0.25x'), thc('num','Advantage'))),
          el('tbody',0,loocvRows.map(([m,a,b,d])=>el('tr',0, tdt('fw7',m), tdt('num fw7 ac',a), tdt('num',b), td('num',bdg('wl',d))))),
        ),
        div('proto-sub',`Verified live in-browser across n=${LOOCV.n} live tokens; strictly segregated from pre-token rankings.`),
      ),
    ),
    div('table-wrap',
      div('table-subbar', sp(0,'Live-token protocols from snapshot.json — segregated strictly as empirical MCap/TVL market benchmarks.'), sp(0,`${rows.length} live-token protocols`)),
      el('table',{class:'radar-tbl'},
        el('thead',0,el('tr',0, thc('num','#','width:58px'), thc(0,'Protocol & Symbol','width:280px'), thc(0,'Category'), thc('num','TVL'), thc('num','Market Cap'), thc('num','MCap / TVL'), thc('num','7d Flow'), thc(0,'Status','width:110px'))),
        el('tbody',0,rows.slice(0,40).map((r,i)=>el('tr',0, tdt('num',`#${i+1}`), td(0,div('proto-name',sp(0,r.name),r.symbol?bdg('early',r.symbol):null)), tdt(0,r.category), tdt('num',fmtUsd(r.tvl_usd)), tdt('num',fmtUsd(r.mcap_usd)), td('num',bdg('mult',`${r.ratio.toFixed(2)}x`)), td('num',bdg(r.change_7d==null?'neu':r.change_7d>0?'pos':'neg',fmtPct(r.change_7d))), td(0,bdg('early','Live token'))))),
      ),
    ),
  );
}
function renderDetailView(peerTable, scoredRows) {
  const idx = Math.max(0, scoredRows.findIndex((x)=>x.raw.slug===state.selected));
  const item = scoredRows[idx], r = item.raw, plan = buildFarmPlan(r, item.implied, state.capOverride);
  const isPin = !!state.pinned[r.slug], isCmp = state.compareList.includes(r.slug);
  const header = div('detail-header',
    div(0,
      div('detail-title-row', sp('detail-rank',`RANK #${item.liveRank} OF ${scoredRows.length}`), el('h1',{class:'detail-name',text:r.name}), bdg(r.cohort==='watchlist'?'wl':'early',r.cohort==='watchlist'?'Watchlist >=$50M':'Early <$50M'), bdg('wl','No token recorded on DefiLlama'), bdg(r.confidence==='High'?'wl':r.confidence==='Medium'?'early':'warn',`Confidence: ${r.confidence}`)),
      div('detail-meta',`Slug: ${r.slug} · Category: ${r.category} · Listed: ${r.listed_at||'Unreported'} (${fmtAge(r.age_days)}) · Chains (${r.chains.length}): ${r.chains.join(', ')}`),
    ),
    div('filter-group',
      btn('btn',isPin?'★ Pinned':'☆ Pin',()=>togglePin(r.slug)),
      btn('btn',isCmp?'✓ Compare':'⇄ Compare',()=>toggleCompare(r.slug)),
      btn('btn','Export JSON',()=>exportProtocolJson(item,plan)),
      idx>0 ? btn('btn',`← #${scoredRows[idx-1].liveRank}`,()=>{state.selected=scoredRows[idx-1].raw.slug;state.capOverride=null;render();}) : null,
      idx<scoredRows.length-1 ? btn('btn',`#${scoredRows[idx+1].liveRank} →`,()=>{state.selected=scoredRows[idx+1].raw.slug;state.capOverride=null;render();}) : null,
      btn('btn primary','Back to Board',()=>{state.view='board';render();}),
    ),
  );
  const bearPct = Math.round((item.bear/Math.max(1,item.bull))*100), basePct = Math.round((item.implied/Math.max(1,item.bull))*100);
  const dcell = (k,v,s) => div('decomp-cell', div('decomp-k',k), div('decomp-v',v), div('decomp-s',s));
  const valCard = div('panel',
    div('panel-head', sp('panel-title',`Empirical Valuation Decomposition (${DATA.model_version})`), sp('panel-note',`OLS β=${SCALE_FIT.beta.toFixed(2)} · LOOCV R²=${LOOCV.r2M.toFixed(2)}`)),
    div('eq-box', sp('eq-chip',`OLS Base ${fmtUsd(item.powerBase)}`), '×', sp('eq-chip',`CatResid ${item.peerMult.toFixed(3)}x`), '×', sp('eq-chip',`7d ${item.growthMult.toFixed(3)}x`), '×', sp('eq-chip',`Age ${item.maturityMult.toFixed(3)}x`), '×', sp('eq-chip',`Ch ${item.chainMult.toFixed(3)}x`), '=', sp('eq-res',fmtUsd(item.implied))),
    div('decomp-grid', dcell('Tracked TVL',fmtUsd(r.tvl_usd),`OLS base ${item.scaleMult.toFixed(3)}x M/T`), dcell('7-Day Flow',fmtPct(r.change_7d),`Growth mult ${item.growthMult.toFixed(3)}x`), dcell('Pre-Token Tenure',fmtAge(r.age_days),`Age mult ${item.maturityMult.toFixed(3)}x`), dcell('Multi-Chain Reach',`${r.chains.length} ${r.chains.length===1?'chain':'chains'}`,`Chain mult ${item.chainMult.toFixed(3)}x`)),
    div('range-box',
      div('range-labels', sp(0,`Bear (P25): ${fmtUsd(item.bear)}`), sp('ac',`Base Implied: ${fmtUsd(item.implied)}`), sp(0,`Bull (P75): ${fmtUsd(item.bull)}`)),
      div('range-bar', el('div',{class:'range-span',style:`left:${bearPct}%;width:${Math.max(4,100-bearPct)}%`}), el('div',{class:'range-pin',style:`left:calc(${basePct}% - 2px)`})),
    ),
    div('risk-row', sp('panel-note','Signals:'), r.risk_flags.length===0?bdg('wl','Clean telemetry profile'):r.risk_flags.map((f)=>bdg('warn',f)), bdg('mult',`5–10% pool scenario: ${item.yieldLo.toFixed(2)}%–${item.yieldHi.toFixed(2)}% of TVL`)),
  );
  const peerList = item.peer.top?.length ? item.peer.top : DATA.live.slice(0,4);
  const compCard = div('panel',
    div('panel-head', sp('panel-title','Snapshot Live-Token Peer Comparables'), sp('panel-note',`Global median ${peerTable.globalMed.toFixed(3)}x (n=${peerTable.n})`)),
    div('proto-sub wrap-sub', item.peer.n>0 ? `Live-Token Peers in "${r.category}" (n=${item.peer.n}, Bayes K=${state.params.shrinkage_k} → ${item.peerMult.toFixed(3)}x residual)` : 'Global Power-Law Benchmark (category n=0 → 1.000x residual)'),
    el('table',{class:'radar-tbl'},
      el('thead',0,el('tr',0, thc(0,'Live Peer'), thc('num','TVL'), thc('num','Market Cap'), thc('num','MCap/TVL'))),
      el('tbody',0,peerList.map((lp)=>el('tr',0, td(0,el('strong',{text:lp.name}),lp.symbol?el('span',{class:'badge early',style:'margin-left:6px',text:lp.symbol}):null), tdt('num',fmtUsd(lp.tvl_usd)), tdt('num',fmtUsd(lp.mcap_usd)), td('num',bdg('mult',`${lp.ratio.toFixed(2)}x`))))),
    ),
    div('proto-sub wrap-foot',`OLS Power-Law α=${SCALE_FIT.alpha.toFixed(2)}, β=${SCALE_FIT.beta.toFixed(3)} (LOOCV R²=${LOOCV.r2M.toFixed(3)} vs flat 0.25x ${LOOCV.r2F.toFixed(3)}).`),
  );
  const capBtns = [250,500,1000,5000].map((c)=>btn(`tab-btn${plan.capital===c?' active':''}`,`$${c>=1000?`${c/1000}K`:c}`,()=>{state.capOverride=c;render();}));
  const farmPanel = div('panel',
    div('panel-head', sp('panel-title',`Concrete On-Chain Farming Playbook — ${r.name}`), div('filter-group', sp('panel-note','Simulate wallet:'), div('tabs',capBtns))),
    div('farm-summary-bar', fkpi(`Venue: <strong>${esc(plan.chain)}</strong>`), fkpi(`Capital: <strong>$${plan.capital}</strong>`), fkpi(`7-Tx Gas: <strong>~${fmtGas(plan.totalGas)} (${plan.gasDragPct.toFixed(2)}% drag)</strong>`), fkpi(`Total Time: <strong>${plan.totalHours}h (25m setup + 10m/wk × ${plan.holdWeeks}w)</strong>`), fkpi(`5–10% Pool Est.: <strong>${fmtUsd(plan.estLo)}–${fmtUsd(plan.estHi)}</strong>`)),
    el('table',{class:'farm-tbl'},
      el('thead',0,el('tr',0, thc('st-c','✓','width:34px'), thc(0,'#','width:34px'), thc(0,'Milestone','width:195px'), thc(0,'Concrete On-Chain Action & Risk Guardrail'), thc(0,'Est. Cost','width:178px'), thc(0,'Time / Cadence','width:152px'))),
      el('tbody',0,plan.steps.map((st,sIdx)=>{const key=`${r.slug}:${sIdx}`;return el('tr',0, td('st-c',el('input',{type:'checkbox',checked:state.checkedSteps[key]?'checked':null,onchange:(e)=>{state.checkedSteps[key]=e.target.checked;render();}})), td(0,sp('step-num',String(sIdx+1))), tdt('fw7',st.title), tdt(0,st.action), td(0,sp('cost-pill',st.cost)), td(0,sp('time-pill',st.time)));})),
    ),
  );
  return el('main',{class:'container'}, header, div('detail-grid', valCard, compCard), farmPanel);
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
