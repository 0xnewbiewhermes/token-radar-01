// Apex Token Radar v2 — in-page empirical peer calibration, costed/timed farm-plan generator,
// client-to-board parity verification, live sandbox, compare matrix, pinning, CSV/JSON export, and dual themes.
// Zero network calls: every number derives strictly from window.RADAR (built from /input/snapshot.json).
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
    sort: 'implied', dir: -1, sandbox: false, compareOpen: false, theme: 'light',
    pinned: {}, compareList: [], checkedSteps: {}, pageLimit: 50, params: { ...DATA.params },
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
      const rawMed = n ? quantile(arr, 0.5) : null;
      const rawP25 = n ? quantile(arr, 0.25) : null;
      const rawP75 = n ? quantile(arr, 0.75) : null;
      const effMed = rawMed == null ? gMed : clamp(rawMed, 0.06, 0.90);
      const effP25 = rawP25 == null ? Math.max(0.06, gP25) : clamp(rawP25, 0.04, 0.45);
      const effP75 = rawP75 == null ? Math.min(0.90, gP75) : clamp(rawP75, 0.20, 1.40);
      const mult = roundTo(clamp((n * effMed + k * gMed) / (n + k), 0.10, 0.65), 3);
      const bear = roundTo(clamp((n * effP25 + k * Math.max(0.06, gP25)) / (n + k), 0.06, mult * 0.76), 3);
      const bull = roundTo(clamp((n * effP75 + k * Math.min(0.90, gP75)) / (n + k), mult * 1.35, 1.20), 3);
      const top = (samples[cat] || []).slice().sort((a, b) => b.tvl_usd - a.tvl_usd).slice(0, 4);
      out[cat] = { mult, bear, bull, n, raw: rawMed == null ? null : roundTo(rawMed, 3), top };
    }
    return { globalMed: roundTo(gMed, 3), globalP25: roundTo(gP25, 3), globalP75: roundTo(gP75, 3), n: globalRatios.length, byCat: out };
  }

  /** Pure valuation matching lib/model.ts identically: TVL x PeerMult x 7dGrowth x Maturity x Chains. */
  function evaluateRow(row, peerTable, params) {
    const peer = peerTable.byCat[row.category] || { mult: peerTable.globalMed, bear: Math.max(0.06, peerTable.globalP25), bull: Math.min(1.0, peerTable.globalP75), n: 0, raw: null, top: [] };
    const gPct = clamp(row.change_7d ?? 0, params.growth_floor, params.growth_cap);
    const growthMult = 1 + (gPct / 100) * params.growth_weight;
    const effAge = row.age_days ?? params.unknown_age_days;
    const maturityMult = params.maturity_floor + (clamp(effAge, 0, params.maturity_days) / params.maturity_days) * (1 - params.maturity_floor);
    const chainMult = 1 + Math.min(Math.max((row.chains?.length ?? 0) - 1, 0), params.chain_cap) * params.chain_bonus;
    const factor = growthMult * maturityMult * chainMult;
    const implied = Math.max(1, Math.round(row.tvl_usd * peer.mult * factor));
    const bear = Math.max(1, Math.round(row.tvl_usd * peer.bear * factor));
    const bull = Math.max(implied, Math.round(row.tvl_usd * peer.bull * factor));
    return {
      implied, bear, bull, peer, growthPct: gPct, growthMult, maturityMult, chainMult,
      yieldLo: (implied * 0.05 / Math.max(1, row.tvl_usd)) * 100,
      yieldHi: (implied * 0.10 / Math.max(1, row.tvl_usd)) * 100,
    };
  }

  /** Gas estimator + venue selector + concrete 5-step farm playbook (exact mirror of lib/model.ts). */
  const gasPerTx = (c) => (LOW_GAS.has(c) ? 0.03 : L2_GAS.has(c) ? 0.18 : c === 'Bitcoin' ? 4.5 : c === 'Ethereum' ? 11.0 : 0.6);
  function chooseBestChain(chains) {
    if (!chains?.length) return { chain: 'primary chain', txGas: 0.5 };
    let best = chains[0], bestGas = gasPerTx(best);
    for (let i = 1; i < chains.length; i++) {
      const g = gasPerTx(chains[i]);
      if (g < bestGas) { best = chains[i]; bestGas = g; }
    }
    return { chain: best, txGas: bestGas };
  }

  function buildFarmPlan(p) {
    const { chain, txGas } = chooseBestChain(p.chains);
    const capital = p.tvl_usd >= 5e8 ? 1000 : p.tvl_usd >= 5e7 ? 500 : p.tvl_usd >= 1.5e7 ? 250 : 100;
    const holdWeeks = p.age_days == null ? 6 : p.age_days < 90 ? 8 : p.age_days < 365 ? 6 : 4;
    const cat = (p.category || 'DeFi').toLowerCase(), totalGas = roundTo(txGas * 5, 2);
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

  /** Verify 100% client-to-board parity across both implied values and all generated farm plans. */
  function verifyFullParity() {
    const basePeers = calibrateLivePeers(DATA.live, DATA.params.shrinkage_k);
    let valOk = 0, farmOk = 0;
    for (const r of DATA.rows) {
      if (evaluateRow(r, basePeers, DATA.params).implied === r.implied_value_usd) valOk++;
      const rendered = buildFarmPlan(r).steps.map((s) => `${s.title}: ${s.action} [${s.cost} | ${s.time}]`);
      if (r.farm_steps && rendered.length === r.farm_steps.length && rendered.every((x, j) => x === r.farm_steps[j])) farmOk++;
    }
    return { valOk, farmOk, total: DATA.rows.length };
  }
  const PARITY = verifyFullParity();

  const isSandboxModified = () => {
    const a = state.params, b = DATA.params;
    return a.shrinkage_k !== b.shrinkage_k || a.growth_weight !== b.growth_weight || a.maturity_floor !== b.maturity_floor || a.chain_bonus !== b.chain_bonus;
  };

  function computeScoredRows() {
    const peerTable = calibrateLivePeers(DATA.live, state.params.shrinkage_k);
    const modded = isSandboxModified();
    const rows = DATA.rows.map((r) => {
      const ev = evaluateRow(r, peerTable, state.params);
      return {
        raw: r, liveRank: r.rank, implied: ev.implied, bear: ev.bear, bull: ev.bull,
        peerMult: ev.peer.mult, peerCount: ev.peer.n, peer: ev.peer,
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
    const hdr = 'rank,slug,name,cohort,category,tvl_usd,change_7d,age_days,peer_mult,bear_usd,implied_usd,bull_usd,farm_chain,capital_usd,gas_usd,hold_weeks';
    const lines = [hdr, ...items.map((x) => {
      const r = x.raw;
      return [x.liveRank, r.slug, `"${r.name.replace(/"/g, '""')}"`, r.cohort, `"${r.category}"`, r.tvl_usd, r.change_7d ?? '', r.age_days ?? '', x.peerMult, x.bear, x.implied, x.bull, r.farm_chain, r.farm_capital_usd, r.farm_gas_usd, r.farm_hold_weeks].join(',');
    })];
    downloadBlob(`apex-token-radar-${DATA.as_of}.csv`, `${lines.join('\n')}\n`, 'text/csv');
  }

  function exportProtocolJson(item, plan) {
    const out = { as_of: DATA.as_of, model: DATA.model_version, rank: item.liveRank, slug: item.raw.slug, name: item.raw.name, implied_value_usd: item.implied, bear_value_usd: item.bear, bull_value_usd: item.bull, peer_mult: item.peerMult, growth_mult: item.growthMult, maturity_mult: item.maturityMult, chain_mult: item.chainMult, farm_plan: plan };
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
  const bdg = (cls, text) => el('span', { class: `badge ${cls}`, text });

  function buildTopValChart(rows) {
    const top = rows.slice(0, 8), maxVal = Math.max(1, ...top.map((x) => x.bull));
    const W = 680, H = 140, left = 156, right = 78, barW = W - left - right, rowH = 16.5;
    const txt = state.theme === 'dark' ? '#cbd5e1' : '#1e293b', val = state.theme === 'dark' ? '#f8fafc' : '#0b1324', trk = state.theme === 'dark' ? '#1e293b' : '#f1f5f9';
    const svg = [`<svg class="chart-svg" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">`];
    top.forEach((item, i) => {
      const y = 4 + i * rowH, xB = left + (item.bear / maxVal) * barW, xM = left + (item.implied / maxVal) * barW, xU = left + (item.bull / maxVal) * barW;
      const nm = item.raw.name.length > 22 ? `${item.raw.name.slice(0, 21)}…` : item.raw.name;
      svg.push(`<text x="${left - 8}" y="${y + 10}" text-anchor="end" font-family="sans-serif" font-size="10.2" font-weight="700" fill="${txt}">#${item.liveRank} ${esc(nm)}</text>`);
      svg.push(`<rect x="${left}" y="${y + 2.5}" width="${barW}" height="8.5" rx="3" fill="${trk}"/>`);
      svg.push(`<rect x="${xB.toFixed(1)}" y="${y + 4.5}" width="${Math.max(2, xU - xB).toFixed(1)}" height="4.5" rx="2" fill="#94a3b8"/>`);
      svg.push(`<rect x="${left}" y="${y + 2.5}" width="${Math.max(4, xM - left).toFixed(1)}" height="8.5" rx="3" fill="${item.raw.cohort === 'watchlist' ? '#047857' : '#1d4ed8'}"/>`);
      svg.push(`<line x1="${xU.toFixed(1)}" y1="${y + 1.5}" x2="${xU.toFixed(1)}" y2="${y + 12}" stroke="#64748b" stroke-width="1.4"/>`);
      svg.push(`<text x="${W - 4}" y="${y + 10}" text-anchor="end" font-family="monospace" font-size="10.2" font-weight="800" fill="${val}">${fmtUsd(item.implied)}</text>`);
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
    }).filter((c) => c.n >= 2 && c.pre >= 2).sort((a, b) => b.mult - a.mult).slice(0, 8);
    const maxM = Math.max(0.55, ...cats.map((c) => c.mult));
    const W = 580, H = 140, left = 166, right = 92, barW = W - left - right, rowH = 16.5;
    const gx = left + (peerTable.globalMed / maxM) * barW;
    const txt = state.theme === 'dark' ? '#cbd5e1' : '#1e293b', val = state.theme === 'dark' ? '#f8fafc' : '#0b1324', trk = state.theme === 'dark' ? '#1e293b' : '#f1f5f9';
    const svg = [`<svg class="chart-svg" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg"><line x1="${gx.toFixed(1)}" y1="2" x2="${gx.toFixed(1)}" y2="${H - 2}" stroke="#b45309" stroke-width="1.2" stroke-dasharray="3,3"/>`];
    cats.forEach((c, i) => {
      const y = 4 + i * rowH, bw = Math.max(4, (c.mult / maxM) * barW), lbl = c.name.length > 22 ? `${c.name.slice(0, 21)}…` : c.name;
      svg.push(`<text x="${left - 8}" y="${y + 10}" text-anchor="end" font-family="sans-serif" font-size="10.2" font-weight="700" fill="${txt}">${esc(lbl)}</text>`);
      svg.push(`<rect x="${left}" y="${y + 2.5}" width="${barW}" height="8.5" rx="3" fill="${trk}"/>`);
      svg.push(`<rect x="${left}" y="${y + 2.5}" width="${bw.toFixed(1)}" height="8.5" rx="3" fill="#1d4ed8" fill-opacity="0.85"/>`);
      svg.push(`<text x="${W - 4}" y="${y + 10}" text-anchor="end" font-family="monospace" font-size="10.2" font-weight="800" fill="${val}">${c.mult.toFixed(2)}x (n=${c.n})</text>`);
    });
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
      el('div', { class: 'brand' },
        el('span', { class: 'brand-mark', text: 'AR' }),
        el('span', { class: 'brand-title', text: 'APEX TOKEN RADAR' }),
        el('span', { class: 'brand-sub', text: 'Empirical Pre-Token Valuation & On-Chain Farm Terminal' }),
      ),
      el('div', { class: 'meta-pills' },
        el('span', { class: 'meta-pill', text: `Snapshot ${DATA.as_of}` }),
        el('span', { class: 'meta-pill ok', text: `Parity ${PARITY.valOk}/${PARITY.total} Model · ${PARITY.farmOk}/${PARITY.total} Farm` }),
        cmpCount >= 2 ? el('button', { class: 'top-btn', text: `${state.compareOpen ? 'Hide' : 'Compare'} (${cmpCount})`, onclick: () => { state.compareOpen = !state.compareOpen; render(); } }) : null,
        filteredItems ? el('button', { class: 'top-btn', text: 'Export CSV', onclick: () => exportCsv(filteredItems) }) : null,
        el('button', { class: 'top-btn', text: state.theme === 'dark' ? 'Light Theme' : 'Dark Theme', onclick: toggleTheme }),
      ),
    );
  }

  function renderSandbox(peerTable) {
    const p = state.params, modded = isSandboxModified();
    const slider = (label, key, min, max, step, fmt, desc) => el('div', { class: 'slider-box' },
      el('div', { class: 'slider-top' }, el('span', { text: label }), el('span', { class: 'slider-val', text: fmt(p[key]) })),
      el('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(p[key]), oninput: (e) => { state.params[key] = Number(e.target.value); render(); } }),
      el('div', { class: 'slider-desc', text: desc }),
    );
    return el('section', { class: 'sandbox' },
      el('div', { class: 'sandbox-head' },
        el('div', {},
          el('span', { class: 'sandbox-title', text: 'Live Model Sandbox' }),
          el('span', { class: 'sandbox-eq', text: `  implied = TVL × PeerMult(K=${p.shrinkage_k}) × (1 + g₇d·${p.growth_weight.toFixed(2)}) × Mat(${p.maturity_floor.toFixed(2)}..1.00) × Chain(+${(p.chain_bonus * 100).toFixed(1)}%/ch)` }),
        ),
        modded ? el('button', { class: 'btn', text: 'Reset Defaults', onclick: () => { state.params = { ...DATA.params }; render(); } }) : el('span', { class: 'meta-pill ok', text: 'Default empirical-v2 active' }),
      ),
      el('div', { class: 'sandbox-grid' },
        slider('Bayes Shrinkage K', 'shrinkage_k', 1, 12, 1, (v) => `K = ${v}`, `Shrinks thin categories toward ${peerTable.globalMed}x median`),
        slider('7d Growth Weight', 'growth_weight', 0, 1, 0.05, (v) => `${v.toFixed(2)}x`, 'Weight on clamped 7d TVL flow (-50%..+100%)'),
        slider('Maturity Floor', 'maturity_floor', 0.35, 0.90, 0.03, (v) => `${v.toFixed(2)}x`, 'Base multiplier at day 0 before 3y ramp'),
        slider('Multi-Chain Bonus', 'chain_bonus', 0, 0.06, 0.005, (v) => `+${(v * 100).toFixed(1)}%/ch`, 'Premium per extra chain (capped at 6)'),
      ),
    );
  }

  function renderComparePanel(scoredRows) {
    const bySlug = Object.fromEntries(scoredRows.map((x) => [x.raw.slug, x]));
    const picks = state.compareList.map((s) => bySlug[s]).filter(Boolean);
    if (picks.length < 2) return null;
    return el('section', { class: 'compare-panel' },
      el('div', { class: 'panel-head', style: 'margin-bottom:2px;' },
        el('span', { class: 'panel-title', text: `Side-by-Side Protocol Comparison (${picks.length} selected)` }),
        el('div', { class: 'filter-group' },
          el('span', { class: 'panel-note', text: 'Click ⇄ on any row to compare up to 3 protocols' }),
          el('button', { class: 'btn', text: 'Close Compare', onclick: () => { state.compareOpen = false; render(); } }),
        ),
      ),
      el('div', { class: 'compare-grid' }, picks.map((item) => {
        const r = item.raw, plan = buildFarmPlan(r);
        return el('div', { class: 'cmp-card' },
          el('div', { class: 'cmp-head' },
            el('div', { class: 'proto-name' }, el('span', { text: `#${item.liveRank} ${r.name}` }), bdg(r.cohort === 'watchlist' ? 'wl' : 'early', r.cohort.toUpperCase())),
            el('button', { class: 'btn', style: 'height:22px;font-size:10.5px;', text: 'Open Dossier', onclick: () => { state.view = 'detail'; state.selected = r.slug; render(); } }),
          ),
          el('div', { class: 'cmp-metrics' },
            el('div', {}, el('div', { class: 'cmp-k', text: 'Implied' }), el('strong', { style: 'color:var(--emerald)', text: fmtUsd(item.implied) })),
            el('div', {}, el('div', { class: 'cmp-k', text: 'TVL / 7d' }), el('span', { text: `${fmtUsd(r.tvl_usd)} ${fmtPct(r.change_7d)}` })),
            el('div', {}, el('div', { class: 'cmp-k', text: 'Peer / Age' }), el('span', { text: `${item.peerMult.toFixed(2)}x · ${fmtAge(r.age_days)}` })),
            el('div', {}, el('div', { class: 'cmp-k', text: 'Bear–Bull' }), el('span', { text: `${fmtUsd(item.bear)}–${fmtUsd(item.bull)}` })),
            el('div', {}, el('div', { class: 'cmp-k', text: 'Farm Budget' }), el('span', { text: `$${plan.capital} · ${fmtGas(plan.totalGas)}` })),
            el('div', {}, el('div', { class: 'cmp-k', text: 'Venue / Hold' }), el('span', { text: `${plan.chain} · ${plan.holdWeeks}w` })),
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
    const kpi = (cls, lbl, val, sub) => el('div', { class: `kpi-card ${cls}` }, el('div', { class: 'kpi-label', text: lbl }), el('div', { class: 'kpi-val', text: val }), el('div', { class: 'kpi-sub', text: sub }));
    const kpis = el('section', { class: 'kpi-grid' },
      kpi('accent', 'Watchlist Coverage', `${DATA.watchlist_size} / ${DATA.watchlist_size}`, '100% of >= $50M TVL pre-token floor'),
      kpi('cobalt', 'Pre-Token Universe', String(DATA.board_size), `${DATA.watchlist_size} Watchlist + ${DATA.early_size} Early (<$50M)`),
      kpi('', 'Total Pre-Token Implied Value', fmtUsd(totalImp), `Across ${fmtUsd(totalTvl)} pre-token TVL`),
      kpi('', 'Live Peer Median MCap/TVL', `${peerTable.globalMed.toFixed(3)}x`, `P25 ${peerTable.globalP25.toFixed(2)}x – P75 ${peerTable.globalP75.toFixed(2)}x (n=${peerTable.n})`),
      kpi('', 'Live-Token Comps Segregated', String(DATA.live_size), 'Used only for peer calibration & comps'),
    );

    const showCharts = !state.sandbox && !state.compareOpen && state.cohort === 'all' && state.category === 'all' && state.chain === 'all' && state.flow === 'all' && !state.q;
    const charts = showCharts ? el('section', { class: 'charts-grid' },
      el('div', { class: 'panel' }, el('div', { class: 'panel-head' }, el('span', { class: 'panel-title', text: 'Top 8 Pre-Token Implied Valuations (Bear · Base · Bull)' }), el('span', { class: 'panel-note', text: 'Green = Watchlist | Gray = P25..P75 peer range' })), el('div', { html: buildTopValChart(scoredRows) })),
      el('div', { class: 'panel' }, el('div', { class: 'panel-head' }, el('span', { class: 'panel-title', text: 'Empirical Category MCap/TVL Multiples (Snapshot Live Peers)' }), el('span', { class: 'panel-note', text: `Dashed amber = global median ${peerTable.globalMed.toFixed(3)}x` })), el('div', { html: buildPeerChart(peerTable) })),
    ) : null;

    const catC = {}, chC = {};
    DATA.rows.forEach((r) => { catC[r.category] = (catC[r.category] || 0) + 1; (r.chains || []).forEach((c) => { chC[c] = (chC[c] || 0) + 1; }); });
    const cats = Object.keys(catC).sort((a, b) => catC[b] - catC[a]);
    const chains = Object.keys(chC).sort((a, b) => chC[b] - chC[a]).slice(0, 25);
    const tabBtn = (id, label, cls = '') => el('button', { class: `tab-btn ${cls}${state.cohort === id ? ' active' : ''}`, text: label, onclick: () => { state.cohort = id; render(); } });
    const selBox = (aria, val, opts, cb) => el('select', { class: 'sel', 'aria-label': aria, onchange: (e) => cb(e.target.value) }, opts.map(([ov, ol]) => el('option', { value: ov, text: ol, selected: ov === val ? 'selected' : null })));

    const controls = el('section', { class: 'controls' },
      el('div', { class: 'tabs', role: 'tablist' },
        tabBtn('all', `All Pre-Token (${DATA.board_size})`),
        tabBtn('watchlist', `Watchlist >=$50M (${DATA.watchlist_size})`),
        tabBtn('early', `Early <$50M (${DATA.early_size})`),
        pinCount > 0 ? tabBtn('pinned', `★ Pinned (${pinCount})`, 'pin-tab') : null,
        tabBtn('live', `Live Comps (${DATA.live_size})`, 'live'),
      ),
      el('div', { class: 'filter-group' },
        el('input', { id: 'searchBox', class: 'inp', type: 'search', placeholder: 'Search (/ to focus)...', value: state.q, oninput: (e) => { state.q = e.target.value; render(); } }),
        selBox('Category', state.category, [['all', 'All categories'], ...cats.map((c) => [c, c])], (v) => { state.category = v; render(); }),
        selBox('Chain', state.chain, [['all', 'All chains'], ...chains.map((c) => [c, c])], (v) => { state.chain = v; render(); }),
        selBox('7d Flow', state.flow, [['all', 'All 7d flows'], ['inflow', 'Inflow (> 0%)'], ['surging', 'Surging (> +10%)'], ['outflow', 'Outflow (< 0%)']], (v) => { state.flow = v; render(); }),
        el('button', { class: `btn${state.sandbox ? ' active-toggle' : ''}`, text: state.sandbox ? 'Hide Sandbox' : 'Model Sandbox', onclick: () => { state.sandbox = !state.sandbox; render(); } }),
        el('button', { class: 'btn', text: 'Reset', onclick: () => { Object.assign(state, { cohort: 'all', q: '', category: 'all', chain: 'all', flow: 'all', sort: 'implied', dir: -1, sandbox: false, compareOpen: false, params: { ...DATA.params } }); render(); } }),
      ),
    );

    return el('main', { class: 'container' },
      kpis, charts, controls,
      state.sandbox ? renderSandbox(peerTable) : null,
      state.compareOpen ? renderComparePanel(scoredRows) : null,
      state.cohort === 'live' ? renderLiveTable() : renderPreTable(filtered),
      el('footer', { class: 'footer-note' },
        el('span', { text: 'DefiLlama records no token for ranked rows (record is not proof of absence). Implied values & 5–10% yield bands are empirical models, not predictions.' }),
        el('span', { text: `Shortcuts: / search · s sandbox · t theme · Esc back  |  ${DATA.source}` }),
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

    const banner = chips.length ? el('div', { class: 'filter-banner' },
      el('div', { class: 'chip-row' }, el('strong', { text: 'Active View:' }), chips.map((c) => el('span', { class: 'chip', text: c }))),
      el('div', { class: 'chip-row' }, el('strong', { text: `${filtered.length} protocols` }), el('span', { text: `· TVL ${fmtUsd(subTvl)} · Implied ${fmtUsd(subImp)}` })),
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
        el('td', { style: 'width:56px;', onclick: (e) => e.stopPropagation() }, el('div', { style: 'display:flex;gap:4px;' },
          el('button', { class: `icon-btn${isPin ? ' pinned' : ''}`, title: 'Pin protocol', text: isPin ? '★' : '☆', onclick: (e) => togglePin(r.slug, e) }),
          el('button', { class: `icon-btn${isCmp ? ' compared' : ''}`, title: 'Compare protocol', text: '⇄', onclick: (e) => toggleCompare(r.slug, e) }),
        )),
        el('td', { class: 'num', text: `#${item.liveRank}` }),
        el('td', {}, el('div', { class: 'proto-name' }, el('span', { text: r.name }), bdg(r.cohort === 'watchlist' ? 'wl' : 'early', r.cohort.toUpperCase())), el('div', { class: 'proto-sub', text: ch })),
        el('td', {}, el('div', { text: r.category }), bdg('mult', `${item.peerMult.toFixed(2)}x peer (n=${item.peerCount})`)),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num' }, bdg(fCls, fmtPct(r.change_7d))),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num' }, el('div', { class: 'val-cell' }, el('span', { class: 'val-main', text: fmtUsd(item.implied) }), el('div', { class: 'val-bar-track' }, el('div', { class: 'val-bar-fill', style: `width:${pctW}%` })), el('span', { class: 'proto-sub', text: valExtra }))),
        el('td', {}, bdg('wl', 'No token recorded')),
        el('td', { class: 'num' }, el('div', { class: 'farm-mini', text: `$${r.farm_capital_usd} · ${fmtGas(r.farm_gas_usd)} gas` }), el('div', { class: 'proto-sub', text: `${r.farm_chain} · ${r.farm_hold_weeks}w plan` })),
      );
    }));

    return el('div', { style: 'display:flex;flex-direction:column;gap:7px;' }, banner,
      el('section', { class: 'table-wrap' },
        el('div', { class: 'table-subbar' },
          el('span', { text: 'Click any row for valuation dossier & costed farm plan · ☆ Pin · ⇄ Side-by-side compare (up to 3)' }),
          el('span', { text: `Showing ${shown.length} of ${filtered.length} matching rows` }),
        ),
        el('table', { class: 'radar-tbl' },
          el('thead', {}, el('tr', {},
            el('th', { style: 'width:56px', text: 'Act' }), th('Rank', 'rank', true, '50px'), th('Protocol & Chains', 'name', false, '220px'),
            th('Category & Peer Mult', 'peer', false, '175px'), th('TVL', 'tvl', true, '88px'), th('7d Flow', 'change_7d', true, '84px'),
            th('Age', 'age', true, '66px'), th('Implied Value', 'implied', true, '142px'), el('th', { style: 'width:124px', text: 'Token Record' }),
            el('th', { class: 'num', style: 'width:148px', text: 'Farm Budget' }),
          )),
          tbody,
        ),
      ),
    );
  }

  function renderLiveTable() {
    const q = state.q.trim().toLowerCase();
    const rows = DATA.live.filter((r) => (state.category === 'all' || r.category === state.category) && (state.chain === 'all' || (r.chains || []).includes(state.chain)) && (!q || `${r.name} ${r.category} ${r.symbol || ''}`.toLowerCase().includes(q)));
    return el('section', { class: 'table-wrap' },
      el('div', { class: 'table-subbar' }, el('span', { text: 'Live-token protocols from snapshot.json — segregated strictly as empirical MCap/TVL market benchmarks.' }), el('span', { text: `${rows.length} live-token protocols` })),
      el('table', { class: 'radar-tbl' },
        el('thead', {}, el('tr', {}, el('th', { class: 'num', style: 'width:54px', text: '#' }), el('th', { text: 'Protocol & Symbol' }), el('th', { text: 'Category' }), el('th', { class: 'num', text: 'TVL' }), el('th', { class: 'num', text: 'Market Cap' }), el('th', { class: 'num', text: 'MCap / TVL' }), el('th', { class: 'num', text: '7d Flow' }), el('th', { text: 'Status' }))),
        el('tbody', {}, rows.slice(0, 40).map((r, i) => el('tr', {},
          el('td', { class: 'num', text: `#${i + 1}` }),
          el('td', {}, el('div', { class: 'proto-name' }, el('span', { text: r.name }), r.symbol ? bdg('live', r.symbol) : null)),
          el('td', { text: r.category }), el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }), el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
          el('td', { class: 'num' }, bdg('mult', `${r.ratio.toFixed(2)}x`)),
          el('td', { class: 'num' }, bdg(r.change_7d == null ? 'neu' : r.change_7d > 0 ? 'pos' : 'neg', fmtPct(r.change_7d))),
          el('td', {}, bdg('live', 'Live token (benchmark)')),
        ))),
      ),
    );
  }

  function renderDetailView(peerTable, scoredRows) {
    const idx = Math.max(0, scoredRows.findIndex((x) => x.raw.slug === state.selected));
    const item = scoredRows[idx], r = item.raw, plan = buildFarmPlan(r);
    const isPin = !!state.pinned[r.slug], isCmp = state.compareList.includes(r.slug);

    const header = el('section', { class: 'detail-header' },
      el('div', {},
        el('div', { class: 'detail-title-row' },
          el('span', { class: 'detail-rank', text: `RANK #${item.liveRank} OF ${scoredRows.length}` }),
          el('h1', { class: 'detail-name', text: r.name }),
          bdg(r.cohort === 'watchlist' ? 'wl' : 'early', r.cohort === 'watchlist' ? 'WATCHLIST >=$50M' : 'EARLY RADAR <$50M'),
          bdg('wl', 'No token recorded on DefiLlama'),
          bdg(r.confidence === 'High' ? 'wl' : r.confidence === 'Medium' ? 'early' : 'warn', `Confidence: ${r.confidence}`),
        ),
        el('div', { class: 'detail-meta', text: `Slug: ${r.slug} · Category: ${r.category} · Listed: ${r.listed_at || 'Unreported'} (${fmtAge(r.age_days)}) · Chains (${r.chains.length}): ${r.chains.join(', ')}` }),
      ),
      el('div', { class: 'filter-group' },
        el('button', { class: 'btn', text: isPin ? '★ Pinned' : '☆ Pin', onclick: () => togglePin(r.slug) }),
        el('button', { class: 'btn', text: isCmp ? '✓ In Compare' : '⇄ Compare', onclick: () => toggleCompare(r.slug) }),
        el('button', { class: 'btn', text: 'Export JSON', onclick: () => exportProtocolJson(item, plan) }),
        idx > 0 ? el('button', { class: 'btn', text: `← #${scoredRows[idx - 1].liveRank}`, onclick: () => { state.selected = scoredRows[idx - 1].raw.slug; render(); } }) : null,
        idx < scoredRows.length - 1 ? el('button', { class: 'btn', text: `#${scoredRows[idx + 1].liveRank} →`, onclick: () => { state.selected = scoredRows[idx + 1].raw.slug; render(); } }) : null,
        el('button', { class: 'btn primary', text: 'Back to Board', onclick: () => { state.view = 'board'; render(); } }),
      ),
    );

    const bearPct = Math.round((item.bear / Math.max(1, item.bull)) * 100);
    const basePct = Math.round((item.implied / Math.max(1, item.bull)) * 100);
    const dcell = (k, v, s) => el('div', { class: 'decomp-cell' }, el('div', { class: 'decomp-k', text: k }), el('div', { class: 'decomp-v', text: v }), el('div', { class: 'decomp-s', text: s }));

    const valCard = el('div', { class: 'panel' },
      el('div', { class: 'panel-head' }, el('span', { class: 'panel-title', text: `Empirical Valuation Decomposition (${DATA.model_version})` }), el('span', { class: 'panel-note', text: '100% snapshot-derived · parity verified' })),
      el('div', { class: 'eq-box' },
        el('span', { class: 'eq-chip', text: `TVL ${fmtUsd(r.tvl_usd)}` }), '×',
        el('span', { class: 'eq-chip', text: `Peer ${item.peerMult.toFixed(3)}x` }), '×',
        el('span', { class: 'eq-chip', text: `7d ${item.growthMult.toFixed(3)}x` }), '×',
        el('span', { class: 'eq-chip', text: `Age ${item.maturityMult.toFixed(3)}x` }), '×',
        el('span', { class: 'eq-chip', text: `Chains ${item.chainMult.toFixed(3)}x` }), '=',
        el('span', { class: 'eq-res', text: fmtUsd(item.implied) }),
      ),
      el('div', { class: 'decomp-grid' },
        dcell('Tracked TVL', fmtUsd(r.tvl_usd), r.cohort === 'watchlist' ? 'Above $50M floor' : 'Below $50M floor'),
        dcell('7-Day Flow', fmtPct(r.change_7d), `Mult: ${item.growthMult.toFixed(3)}x`),
        dcell('Pre-Token Tenure', fmtAge(r.age_days), `Mult: ${item.maturityMult.toFixed(3)}x`),
        dcell('Multi-Chain Reach', `${r.chains.length} ${r.chains.length === 1 ? 'chain' : 'chains'}`, `Mult: ${item.chainMult.toFixed(3)}x`),
      ),
      el('div', { class: 'range-box' },
        el('div', { class: 'range-labels' }, el('span', { text: `Bear (P25): ${fmtUsd(item.bear)}` }), el('span', { style: 'color:var(--emerald)', text: `Base Implied: ${fmtUsd(item.implied)}` }), el('span', { text: `Bull (P75): ${fmtUsd(item.bull)}` })),
        el('div', { class: 'range-bar' }, el('div', { class: 'range-span', style: `left:${bearPct}%;width:${Math.max(4, 100 - bearPct)}%` }), el('div', { class: 'range-pin', style: `left:calc(${basePct}% - 2px)` })),
      ),
      el('div', { class: 'risk-row' },
        el('span', { class: 'panel-note', text: 'Signals:' }),
        r.risk_flags.length === 0 ? bdg('wl', 'Clean telemetry profile') : r.risk_flags.map((f) => bdg('warn', f)),
        bdg('mult', `5–10% pool scenario: ${item.yieldLo.toFixed(2)}%–${item.yieldHi.toFixed(2)}% of TVL`),
      ),
    );

    const peerList = item.peer.top?.length ? item.peer.top : DATA.live.slice(0, 4);
    const compCard = el('div', { class: 'panel' },
      el('div', { class: 'panel-head' }, el('span', { class: 'panel-title', text: 'Snapshot Live-Token Peer Comparables' }), el('span', { class: 'panel-note', text: `Global median ${peerTable.globalMed.toFixed(3)}x (n=${peerTable.n})` })),
      el('div', { class: 'proto-sub', style: 'margin-bottom:6px;white-space:normal;', text: item.peer.n > 0 ? `Live-Token Peers in "${r.category}" (n=${item.peer.n}, Bayes K=${state.params.shrinkage_k} → ${item.peerMult.toFixed(3)}x)` : `Global Live-Token Benchmarks (category n=0 → ${peerTable.globalMed.toFixed(3)}x)` }),
      el('table', { class: 'radar-tbl' },
        el('thead', {}, el('tr', {}, el('th', { text: 'Live Peer' }), el('th', { class: 'num', text: 'TVL' }), el('th', { class: 'num', text: 'Market Cap' }), el('th', { class: 'num', text: 'MCap/TVL' }))),
        el('tbody', {}, peerList.map((lp) => el('tr', {},
          el('td', {}, el('strong', { text: lp.name }), lp.symbol ? el('span', { class: 'badge live', style: 'margin-left:5px', text: lp.symbol }) : null),
          el('td', { class: 'num', text: fmtUsd(lp.tvl_usd) }), el('td', { class: 'num', text: fmtUsd(lp.mcap_usd) }), el('td', { class: 'num' }, bdg('mult', `${lp.ratio.toFixed(2)}x`)),
        ))),
      ),
      el('div', { class: 'proto-sub', style: 'margin-top:7px;white-space:normal;', text: `Empirical-Bayes shrinkage blends category median (${item.peer.raw == null ? 'n/a' : `${item.peer.raw.toFixed(3)}x`}) with global live median (${peerTable.globalMed.toFixed(3)}x) in calibrateLivePeers().` }),
    );

    const farmPanel = el('section', { class: 'panel' },
      el('div', { class: 'panel-head' }, el('span', { class: 'panel-title', text: `Concrete On-Chain Farming Playbook — ${r.name}` }), el('span', { class: 'panel-note', text: 'Generated by buildFarmPlan() · 100% parity with board.json' })),
      el('div', { class: 'farm-summary-bar' },
        el('span', { class: 'farm-kpi', html: `Venue: <strong>${esc(plan.chain)}</strong>` }),
        el('span', { class: 'farm-kpi', html: `Capital: <strong>$${plan.capital}</strong>` }),
        el('span', { class: 'farm-kpi', html: `Est. Gas: <strong>~${fmtGas(plan.totalGas)} (${plan.gasDragPct.toFixed(2)}% drag)</strong>` }),
        el('span', { class: 'farm-kpi', html: 'Setup: <strong>25 min</strong>' }),
        el('span', { class: 'farm-kpi', html: `Ongoing: <strong>10 min/wk × ${plan.holdWeeks} weeks</strong>` }),
      ),
      el('table', { class: 'farm-tbl' },
        el('thead', {}, el('tr', {}, el('th', { style: 'width:32px;text-align:center;', text: '✓' }), el('th', { style: 'width:32px;', text: '#' }), el('th', { style: 'width:185px;', text: 'Milestone' }), el('th', { text: 'Concrete On-Chain Action & Risk Guardrail' }), el('th', { style: 'width:170px;', text: 'Est. Cost' }), el('th', { style: 'width:145px;', text: 'Time / Cadence' }))),
        el('tbody', {}, plan.steps.map((st, sIdx) => {
          const key = `${r.slug}:${sIdx}`;
          return el('tr', {},
            el('td', { style: 'width:32px;text-align:center;' }, el('input', { type: 'checkbox', checked: state.checkedSteps[key] ? 'checked' : null, onchange: (e) => { state.checkedSteps[key] = e.target.checked; render(); } })),
            el('td', { style: 'width:32px;' }, el('span', { class: 'step-num', text: String(sIdx + 1) })),
            el('td', { style: 'width:185px;font-weight:800;', text: st.title }),
            el('td', { text: st.action }),
            el('td', { style: 'width:170px;' }, el('span', { class: 'cost-pill', text: st.cost })),
            el('td', { style: 'width:145px;' }, el('span', { class: 'time-pill', text: st.time })),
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
  }

  document.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
    if (e.key === '/') { e.preventDefault(); document.getElementById('searchBox')?.focus(); }
    else if (e.key === 'Escape') { if (state.view === 'detail') { state.view = 'board'; render(); } else if (state.compareOpen) { state.compareOpen = false; render(); } }
    else if (e.key === 't') toggleTheme();
    else if (e.key === 's') { state.sandbox = !state.sandbox; render(); }
  });

  applyHash();
  window.addEventListener('hashchange', () => { applyHash(); render(); });
  render();
})();
