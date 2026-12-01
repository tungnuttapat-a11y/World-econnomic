/* แท็บ "วิกฤต & พอร์ต": วิกฤตในอดีต + ห้องทดลองจัดพอร์ต
   ตัวเลขทั้งหมดมาจาก data/crises.json ซึ่งคำนวณจากข้อมูลจริง (scripts/build_crises.py) */
(() => {
  "use strict";
  const TYPE = {
    rates: { name: "กลัวดอกเบี้ย/เงินเฟ้อ", cls: "rates" },
    recession: { name: "กลัวถดถอย", cls: "recession" },
    panic: { name: "ตื่นตระหนก", cls: "panic" },
    regional: { name: "วิกฤตภูมิภาค", cls: "waiting" },
  };
  /* พอร์ตตัวอย่าง (เพื่อการศึกษา ไม่ใช่คำแนะนำ) */
  const PRESETS = {
    us100: { name: "หุ้นสหรัฐล้วน", w: { SPX: 100 } },
    th100: { name: "หุ้นไทยล้วน", w: { THAI: 100 } },
    p6040: { name: "หุ้น 60 / พันธบัตร 40", w: { SPX: 60, BOND10: 40 } },
    perm: { name: "Permanent Portfolio", w: { SPX: 25, BOND10: 25, GOLD: 25, CASH: 25 }, tip: "แบ่ง 4 ส่วนเท่ากัน รับได้ทุกสภาพเศรษฐกิจ (แนวคิดของ Harry Browne)" },
    allw: { name: "All Weather แบบง่าย", w: { SPX: 30, BOND10: 55, GOLD: 7.5, OIL: 7.5 }, tip: "แนวคิดของ Bridgewater: ให้แต่ละส่วนเสี่ยงพอ ๆ กัน (เราใช้พันธบัตร 10 ปีแทนพันธบัตรยาว)" },
    shield: { name: "เน้นกันวิกฤต", w: { SPX: 35, THAI: 10, BOND10: 20, GOLD: 20, CASH: 15 }, tip: "ตัวอย่างพอร์ตที่ยอมโตช้าลงเพื่อร่วงน้อยลง" },
  };
  const ORDER = ["SPX", "IXIC", "THAI", "BOND10", "CASH", "GOLD", "DXY", "OIL", "BTC"];
  const COLORS = { PORT: "var(--accent)", SPX: "var(--muted)", IXIC: "#7b61d9", THAI: "#d9534f", BOND10: "#3b7dd8", CASH: "#7a8b96", GOLD: "#c99a17", DXY: "#2f9e6e", OIL: "#8a5a2b", BTC: "#e8871e" };
  const S = { data: null, loading: false, error: null, weights: { ...PRESETS.p6040.w }, preset: "p6040", ccy: "USD", pick: null };
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const f1 = v => (v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`);
  const cls = v => (v == null ? "flat" : v > 0.05 ? "up" : v < -0.05 ? "down" : "flat");
  const yrs = d => (d == null ? "ยังไม่ฟื้น" : d < 60 ? `${d} วัน` : d < 730 ? `${(d / 30.4).toFixed(0)} เดือน` : `${(d / 365).toFixed(1)} ปี`);
  const num = v => (v == null ? "—" : v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 0 }) : v.toLocaleString("en-US", { maximumFractionDigits: 2 }));

  /* ---------- คำนวณพอร์ต (ไม่ปรับสัดส่วนระหว่างทาง: ซื้อแล้วถือ) ---------- */
  function portfolio(c, weights, ccy, assets) {
    const fx = c.series.USDTHB;
    const canFx = !!fx;
    const conv = (k, i) => {
      const v = c.series[k] && c.series[k][i];
      if (v == null) return null;
      const a = (assets[k] || {}).ccy || "USD";
      if (!canFx || a === ccy) return v;
      const r = fx[i] == null ? null : fx[i] / 100;
      if (r == null) return null;
      return a === "USD" ? v * r : v / r;     // USD -> THB หรือ THB -> USD
    };
    const want = Object.entries(weights).filter(([, w]) => w > 0);
    const missing = want.filter(([k]) => !c.series[k]).map(([k]) => k);
    const use = want.filter(([k]) => c.series[k]);
    const tot = use.reduce((a, [, w]) => a + w, 0);
    const line = c.dates.map((_, i) => {
      if (!tot) return null;
      let v = 0;
      for (const [k, w] of use) { const x = conv(k, i); if (x == null) return null; v += (w / tot) * x; }
      return +v.toFixed(2);
    });
    const spx = c.dates.map((_, i) => conv("SPX", i));
    return { line, spx, missing, used: Object.fromEntries(use.map(([k, w]) => [k, +(w / tot * 100).toFixed(1)])),
      fxNote: ccy === "THB" && !canFx ? "ไม่มีข้อมูลค่าเงินบาทช่วงนี้ จึงคำนวณเป็นดอลลาร์" : null,
      ...summary(c, line), spxStats: summary(c, spx) };
  }
  function summary(c, line) {
    const ip = line.findIndex(v => v != null);
    const ib = c.dates.indexOf(c.dates.find(d => d >= c.bottom));
    if (ip < 0 || ib < 0 || line[ib] == null) return { to_bottom: null, max_dd: null, after_12m: null };
    let peak = line[ip], mdd = 0;
    for (let i = ip; i <= ib; i++) { if (line[i] == null) continue; peak = Math.max(peak, line[i]); mdd = Math.min(mdd, line[i] / peak - 1); }
    const last = [...line].reverse().find(v => v != null);
    return { to_bottom: +((line[ib] / line[ip] - 1) * 100).toFixed(1), max_dd: +(mdd * 100).toFixed(1), after_12m: +((last / line[ib] - 1) * 100).toFixed(1) };
  }
  window.CRISIS_CALC = { portfolio, PRESETS };

  /* ---------- กราฟเส้นหลายเส้น ---------- */
  function lines(c, sets, h = 200) {
    const W = 340, pad = { l: 34, r: 8, t: 10, b: 22 };
    const all = sets.flatMap(s => s.v.filter(v => v != null));
    if (!all.length) return "";
    let lo = Math.min(...all, 100), hi = Math.max(...all, 100); const sp = hi - lo || 1; lo -= sp * 0.05; hi += sp * 0.05;
    const n = c.dates.length, X = i => pad.l + (i / (n - 1)) * (W - pad.l - pad.r), Y = v => pad.t + (1 - (v - lo) / (hi - lo)) * (h - pad.t - pad.b);
    const ib = c.dates.findIndex(d => d >= c.bottom);
    let g = "";
    for (const v of [lo + (hi - lo) * 0.1, 100, lo + (hi - lo) * 0.9]) g += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${pad.l - 4}" y="${Y(v) + 3}" text-anchor="end">${Math.round(v)}</text>`;
    if (ib > 0) g += `<line x1="${X(ib)}" x2="${X(ib)}" y1="${pad.t}" y2="${h - pad.b}" stroke="var(--muted)" stroke-dasharray="3 3"/><text x="${X(ib)}" y="${h - 6}" text-anchor="middle">จุดต่ำสุด</text>`;
    const paths = sets.map(s => {
      let d = "", pen = false;
      s.v.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? "L" : "M"}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`; pen = true; });
      return `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.bold ? 2.6 : 1.4}" stroke-linejoin="round"/>`;
    }).join("");
    const legend = sets.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join("");
    return `<svg class="cr-chart" viewBox="0 0 ${W} ${h}" role="img" aria-label="กราฟเทียบสินทรัพย์ เริ่มต้น = 100">${g}${paths}
      <text x="${pad.l}" y="${h - 6}">${esc(c.dates[0].slice(0, 7))}</text><text x="${W - pad.r}" y="${h - 6}" text-anchor="end">${esc(c.dates[n - 1].slice(0, 7))}</text></svg>
      <div class="cr-legend">${legend}</div>`;
  }

  /* ---------- ส่วนประกอบ ---------- */
  function nowCard(D) {
    const M = window.MC.computeMode(window.MC.state.latest.series);
    const t = M.primary.id;
    const like = D.crises.filter(c => c.type === t);
    if (!like.length) return `<section class="card"><h2>ตอนนี้คล้ายวิกฤตแบบไหน</h2><p>ตลาดตอนนี้: <b>${esc(M.primary.name)}</b> ยังไม่เข้าลักษณะวิกฤตแบบใดชัด ๆ ด้านล่างเป็นวิกฤตทุกแบบไว้ศึกษาล่วงหน้า</p></section>`;
    const assets = D.assets;
    const avg = {}; // ค่าเฉลี่ยของสินทรัพย์ในวิกฤตแบบเดียวกัน (จากข้อมูลจริง)
    for (const k of ORDER) { const xs = like.map(c => c.stats[k] && c.stats[k].to_bottom).filter(v => v != null); if (xs.length) avg[k] = { v: xs.reduce((a, b) => a + b, 0) / xs.length, n: xs.length }; }
    const rank = Object.entries(avg).sort((a, b) => b[1].v - a[1].v);
    return `<section class="card"><h2>ตอนนี้คล้ายวิกฤตแบบไหน</h2>
      <p>ตลาดตอนนี้: <b>${esc(M.primary.name)}</b> (ความมั่นใจ${esc(M.confidence)}) ใกล้เคียงวิกฤตแบบ <b>${esc(TYPE[t].name)}</b> ${like.length} ครั้ง: ${like.map(c => esc(c.name) + " " + esc(c.years)).join(", ")}</p>
      <p class="note">ในวิกฤตแบบนี้ที่ผ่านมา ค่าเฉลี่ยตั้งแต่ก่อนร่วงจนถึงจุดต่ำสุด (เฉพาะครั้งที่มีข้อมูล):</p>
      <div class="cr-rank">${rank.map(([k, x]) => `<div class="pb"><span class="pb-name">${esc(assets[k].short)}</span>
        <span class="pb-track"><span class="pb-fill ${x.v >= 0 ? "pos" : "neg"}" style="width:${Math.min(100, Math.abs(x.v) * 2)}%"></span></span>
        <span class="pb-val num ${cls(x.v)}">${f1(x.v)}</span></div>`).join("")}</div>
      <p class="note">ไม่ได้แปลว่าครั้งนี้จะเหมือนเดิม แต่ช่วยให้รู้ว่าอะไร "เคย" ช่วยพอร์ตได้ในสถานการณ์คล้ายกัน</p></section>`;
  }

  function crisisCard(c, D) {
    const A = D.assets, t = TYPE[c.type] || TYPE.panic;
    const head = c.stats.THAI && c.type === "regional" ? ["THAI", "หุ้นไทย"] : ["SPX", "S&P 500"];
    const st = c.stats[head[0]];
    const rows = ORDER.filter(k => c.stats[k]).map(k => {
      const L = c.levels[k], x = c.stats[k], unit = k === "BOND10" || k === "CASH" ? "(ดัชนี 100)" : "";
      const shown = k === "BOND10" || k === "CASH" ? ["100", num(L.start && L.bottom ? (L.bottom / L.start) * 100 : null)] : [num(L.start), num(L.bottom)];
      return `<tr><td>${esc(A[k].short)} <span class="t-short">${unit}</span></td><td class="num">${shown[0]} → ${shown[1]}</td>
        <td class="num ${cls(x.to_bottom)}">${f1(x.to_bottom)}</td><td class="num ${cls(x.max_dd)}">${f1(x.max_dd)}</td><td class="num ${cls(x.after_12m)}">${f1(x.after_12m)}</td></tr>`;
    }).join("");
    const fxRow = c.levels.USDTHB ? `<p class="note">ดอลลาร์/บาท: ${num(c.levels.USDTHB.start)} → ${num(c.levels.USDTHB.bottom)} บาท (${f1(c.stats.USDTHB.to_bottom)})</p>` : "";
    const rateRow = Object.entries(c.rates || {}).map(([k, r]) => `${esc(D.rate_names[k])} ${r.start}% → ${r.bottom}% (${r.change > 0 ? "+" : ""}${r.change} จุด)`).join(" · ");
    const best = ORDER.filter(k => c.stats[k] && c.stats[k].to_bottom != null).sort((a, b) => c.stats[b].to_bottom - c.stats[a].to_bottom);
    const miss = Object.keys(c.missing || {}).filter(k => k !== "USDTHB").map(k => A[k] ? A[k].short : k);
    const sets = [["SPX", 1], ["THAI"], ["BOND10"], ["GOLD"], ["DXY"], ["CASH"]].filter(([k]) => c.series[k]).map(([k, b]) => ({ name: A[k].short, v: c.series[k], color: COLORS[k], bold: !!b }));
    return `<details class="card cr-card" id="cr-${esc(c.id)}"><summary>
        <div class="cr-top"><b>${esc(c.name)}</b><span class="cr-type ${t.cls}">${esc(t.name)}</span></div>
        <div class="cr-meta"><span>${esc(c.years)}</span><span>${esc(head[1])} <b class="num ${cls(st && st.to_bottom)}">${f1(st && st.to_bottom)}</b></span>
          <span>ร่วง ${yrs(c.days_to_bottom)}</span>${c.type !== "regional" ? `<span>ฟื้นกลับจุดเดิม ${yrs(c.recovery_days)}</span>` : ""}</div></summary>
      <p>${esc(c.story)}</p>
      <p class="note">ช่วงที่วัด: ${esc(c.peak)} (ก่อนร่วง) → ${esc(c.bottom)} (จุดต่ำสุด${c.type === "regional" ? " โดยประมาณ" : "ของ S&P 500"})</p>
      ${lines(c, sets)}
      <div class="cr-table"><table><thead><tr><th>สินทรัพย์</th><th>ราคา ก่อน → ต่ำสุด</th><th>ถึงจุดต่ำสุด</th><th>ร่วงหนักสุด</th><th>1 ปีหลังจากนั้น</th></tr></thead><tbody>${rows}</tbody></table></div>
      ${fxRow}${rateRow ? `<p class="note">${rateRow}</p>` : ""}
      ${best.length ? `<p><b>ช่วยพอร์ตได้ดีสุด:</b> ${best.slice(0, 2).map(k => `${esc(A[k].short)} ${f1(c.stats[k].to_bottom)}`).join(", ")} · <b>แย่สุด:</b> ${best.slice(-2).reverse().map(k => `${esc(A[k].short)} ${f1(c.stats[k].to_bottom)}`).join(", ")}</p>` : ""}
      <p><b>บทเรียน:</b> ${esc(c.lesson)}</p>
      ${miss.length ? `<p class="note">ไม่มีข้อมูลช่วงนี้: ${esc(miss.join(", "))}</p>` : ""}
    </details>`;
  }

  function labCard(D) {
    const A = D.assets, w = S.weights, tot = ORDER.reduce((a, k) => a + (w[k] || 0), 0);
    const sliders = ORDER.filter(k => A[k]).map(k => `<label class="lab-row" for="lab-${k}"><span>${esc(A[k].short)}</span>
      <input type="range" id="lab-${k}" data-asset="${k}" min="0" max="100" step="5" value="${w[k] || 0}">
      <span class="num">${tot ? Math.round(((w[k] || 0) / tot) * 100) : 0}%</span></label>`).join("");
    const res = D.crises.map(c => ({ c, r: portfolio(c, w, S.ccy, A) }));
    const pick = res.find(x => x.c.id === S.pick) || res.find(x => x.c.id === "gfc2008") || res[res.length - 1];
    const valid = res.filter(x => x.r.to_bottom != null);
    const worst = valid.length ? valid.reduce((a, b) => (b.r.max_dd < a.r.max_dd ? b : a)) : null;
    const beat = valid.filter(x => x.r.spxStats.to_bottom != null && x.r.to_bottom > x.r.spxStats.to_bottom).length;
    const rows = res.map(({ c, r }) => `<tr class="${c.id === pick.c.id ? "sel" : ""}" data-pick="${esc(c.id)}"><td>${esc(c.name)} <span class="t-short">${esc(c.years)}</span>${r.missing.length ? ` <span class="must" title="ไม่มีข้อมูล: ${esc(r.missing.map(k => A[k].short).join(", "))} (แบ่งน้ำหนักให้ตัวอื่นแทน)">ข้อมูลไม่ครบ</span>` : ""}</td>
      <td class="num ${cls(r.to_bottom)}">${f1(r.to_bottom)}</td><td class="num ${cls(r.max_dd)}">${f1(r.max_dd)}</td>
      <td class="num ${cls(r.spxStats.to_bottom)}">${f1(r.spxStats.to_bottom)}</td><td class="num ${cls(r.after_12m)}">${f1(r.after_12m)}</td></tr>`).join("");
    const P = pick.r;
    return `<section class="card" id="lab"><h2>ห้องทดลองจัดพอร์ต</h2>
      <p class="note">เลือกพอร์ตตัวอย่างหรือปรับสัดส่วนเอง แล้วดูว่าถ้าถือพอร์ตนี้ตั้งแต่ก่อนวิกฤต (ซื้อแล้วถือ ไม่ปรับสัดส่วนระหว่างทาง) จะเป็นยังไงในแต่ละครั้ง</p>
      <div class="ex-seg lab-presets">${Object.entries(PRESETS).map(([id, p]) => `<button type="button" data-preset="${id}" aria-pressed="${S.preset === id}">${esc(p.name)}</button>`).join("")}</div>
      ${PRESETS[S.preset] && PRESETS[S.preset].tip ? `<p class="note">${esc(PRESETS[S.preset].tip)}</p>` : ""}
      <div class="lab-sliders">${sliders}</div>
      <div class="ex-row"><div class="ex-lb">ดูผลเป็นสกุลเงิน</div><div class="ex-seg">
        <button type="button" data-ccy="USD" aria-pressed="${S.ccy === "USD"}">ดอลลาร์</button><button type="button" data-ccy="THB" aria-pressed="${S.ccy === "THB"}">เงินบาท (มุมคนไทย)</button></div>
        <p class="note">มุมเงินบาท: สินทรัพย์ต่างประเทศจะได้/เสียจากค่าเงินด้วย เช่น ช่วงต้มยำกุ้งบาทอ่อน สินทรัพย์ดอลลาร์ช่วยได้มาก</p></div>
      ${worst ? `<div class="lab-sum"><div><span>ร่วงหนักสุดที่เคยเจอ</span><b class="num down">${f1(worst.r.max_dd)}</b><small>${esc(worst.c.name)}</small></div>
        <div><span>ร่วงน้อยกว่าหุ้นสหรัฐ</span><b class="num">${beat}/${valid.length}</b><small>ครั้ง</small></div></div>` : ""}
      <div class="cr-table"><table><thead><tr><th>วิกฤต (แตะเพื่อดูกราฟ)</th><th>พอร์ตนี้ ถึงจุดต่ำสุด</th><th>ร่วงหนักสุด</th><th>หุ้นสหรัฐ</th><th>1 ปีหลังจากนั้น</th></tr></thead><tbody>${rows}</tbody></table></div>
      <h3 class="lab-h">${esc(pick.c.name)} ${esc(pick.c.years)}</h3>
      ${lines(pick.c, [{ name: "พอร์ตนี้", v: P.line, color: COLORS.PORT, bold: true }, { name: "หุ้นสหรัฐล้วน", v: P.spx, color: COLORS.SPX }])}
      ${P.missing.length ? `<p class="note">ช่วงนี้ไม่มีข้อมูล ${esc(P.missing.map(k => A[k].short).join(", "))} จึงแบ่งน้ำหนักให้สินทรัพย์อื่นตามสัดส่วนแทน (ใช้จริง: ${esc(Object.entries(P.used).map(([k, v]) => A[k].short + " " + v + "%").join(", "))})</p>` : ""}
      ${P.fxNote ? `<p class="note">${esc(P.fxNote)}</p>` : ""}
      <p class="note">⚠︎ ผลในอดีตไม่รับประกันอนาคต · ดัชนีหุ้นไม่รวมเงินปันผล · พันธบัตรเป็นค่าประมาณจากดอกเบี้ย · ไม่รวมค่าธรรมเนียม/ภาษี · ใช้เพื่อการศึกษา ไม่ใช่คำแนะนำการลงทุน</p></section>`;
  }

  function lessonsCard() {
    return `<section class="card"><h2>หลักคิดจัดพอร์ตให้รอดวิกฤต</h2>
      <ul class="list">
        <li><b>ไม่มีสินทรัพย์ไหนกันได้ทุกวิกฤต:</b> ดูตารางด้านบน พันธบัตรช่วยในวิกฤตแบบกลัวถดถอย แต่แย่ในวิกฤตแบบกลัวดอกเบี้ย จึงต้องกระจายหลายแบบ</li>
        <li><b>ถือสิ่งที่ "เดินคนละทาง" กับหุ้น:</b> เช่น พันธบัตรรัฐบาล ทอง เงินสด/ดอลลาร์ แต่ละตัวเด่นในวิกฤตคนละแบบ</li>
        <li><b>คนไทยควรมีสินทรัพย์ต่างประเทศ:</b> เวลาไทยมีปัญหา เงินบาทมักอ่อน สินทรัพย์ดอลลาร์ช่วยพยุงพอร์ต (ลองกดดูมุมเงินบาท)</li>
        <li><b>ร่วงหนักสุดที่คุณ "ทนไหว" สำคัญกว่าผลตอบแทนสูงสุด:</b> คนส่วนใหญ่ขาดทุนเพราะขายตอนตื่นตระหนก เลือกพอร์ตที่ร่วงหนักสุดแล้วยังนอนหลับได้</li>
        <li><b>มีเงินสำรองฉุกเฉินแยกจากเงินลงทุน:</b> จะได้ไม่ต้องขายของถูกตอนวิกฤต</li>
        <li><b>ปรับสัดส่วนกลับเป็นระยะ (rebalance):</b> ขายส่วนที่ขึ้นมาก ซื้อส่วนที่ลง ช่วยให้ซื้อของถูกอัตโนมัติ (ห้องทดลองนี้ยังไม่ได้จำลองการปรับสัดส่วน)</li>
      </ul>
      <p class="note">เป็นหลักการทั่วไปเพื่อการศึกษา ก่อนตัดสินใจจริงควรปรึกษาผู้วางแผนการเงินที่ได้รับอนุญาต</p></section>`;
  }

  function draw(root) {
    if (S.error) { root.innerHTML = `<section class="card"><h2>วิกฤตในอดีต</h2><p class="empty">${esc(S.error)}</p></section>`; return; }
    if (!S.data) { root.innerHTML = `<section class="card"><p class="empty">กำลังโหลดข้อมูลวิกฤต…</p></section>`; return; }
    const D = S.data;
    root.innerHTML = nowCard(D) + labCard(D) +
      `<h2 class="cr-h">วิกฤตในอดีต ${D.crises.length} ครั้ง</h2><p class="note cr-sub">แตะแต่ละครั้งเพื่อดูเรื่องราว ราคาสินทรัพย์ตอนนั้น และอะไรช่วยพอร์ตได้ · ตัวเลขคำนวณจากข้อมูลจริง (Yahoo, FRED) อัปเดต ${esc(D.generated_at)}</p>` +
      D.crises.slice().reverse().map(c => crisisCard(c, D)).join("") + lessonsCard();
    root.querySelectorAll("[data-preset]").forEach(b => (b.onclick = () => { S.preset = b.dataset.preset; S.weights = { ...PRESETS[S.preset].w }; keep(root); }));
    root.querySelectorAll("[data-ccy]").forEach(b => (b.onclick = () => { S.ccy = b.dataset.ccy; keep(root); }));
    root.querySelectorAll("[data-pick]").forEach(r => (r.onclick = () => { S.pick = r.dataset.pick; keep(root); }));
    root.querySelectorAll("input[data-asset]").forEach(i => (i.onchange = () => { S.weights[i.dataset.asset] = +i.value; S.preset = "custom"; keep(root); }));
  }
  function keep(root) { // วาดใหม่โดยไม่ให้หน้าเลื่อนหนี
    const y = window.scrollY; draw(root); window.scrollTo(0, y);
  }

  window.renderCrisis = async root => {
    draw(root);
    if (S.data || S.loading) return;
    S.loading = true;
    try {
      const emb = window.__EMBED__ && window.__EMBED__["data/crises.json"];
      S.data = emb || await fetch("data/crises.json?t=" + Date.now(), { cache: "no-store" }).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); });
    } catch (e) {
      S.error = "ยังไม่มีข้อมูลวิกฤต ระบบกำลังสร้าง (ใช้เวลาไม่กี่นาทีหลังอัปเดต) ลองเปิดใหม่อีกครั้ง";
    }
    S.loading = false;
    if (root.isConnected) draw(root);
  };
})();
