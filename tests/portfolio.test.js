/* ทดสอบตัวคำนวณพอร์ตจำลอง — รัน: node tests/portfolio.test.js */
const fs = require("fs"), vm = require("vm"), path = require("path"), assert = require("assert");
const ctx = { window: {}, Math, console, document: {} }; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "assets/crisis.js"), "utf8"), ctx);
const { portfolio } = ctx.window.CRISIS_CALC;
const c = { dates: ["d0", "d1", "d2", "d3"], bottom: "d2",
  series: { SPX: [100, 80, 50, 70], BOND10: [100, 105, 110, 108], THAI: [100, 90, 60, 80], USDTHB: [100, 120, 150, 140] } };
const A = { SPX: { ccy: "USD" }, BOND10: { ccy: "USD" }, THAI: { ccy: "THB" } };
let r = portfolio(c, { SPX: 50, BOND10: 50 }, "USD", A);
assert.strictEqual(r.to_bottom, -20); assert.strictEqual(r.spxStats.to_bottom, -50);           // 0.5*50 + 0.5*110 = 80
r = portfolio(c, { SPX: 100 }, "THB", A);
assert.strictEqual(r.to_bottom, -25);                                                        // 50 x 1.5 = 75 (บาทอ่อนช่วย)
r = portfolio(c, { THAI: 100 }, "USD", A);
assert.strictEqual(r.to_bottom, -60);                                                        // 60 / 1.5 = 40 ในรูปดอลลาร์
r = portfolio(c, { SPX: 50, GOLD: 50 }, "USD", A);
assert.strictEqual(JSON.stringify(r.missing), "[\"GOLD\"]"); assert.strictEqual(r.used.SPX, 100);             // ไม่มีข้อมูล -> บอก + แบ่งน้ำหนักใหม่
r = portfolio({ ...c, series: { SPX: c.series.SPX } }, { SPX: 100 }, "THB", A);
assert.ok(r.fxNote);                                                                         // ไม่มีค่าเงินบาท -> แจ้ง
console.log("ผ่านทั้งหมด 5 กรณี");
