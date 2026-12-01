"""สร้างข้อมูลวิกฤตในอดีต -> data/crises.json (คำนวณจากข้อมูลจริงทั้งหมด)

สำหรับแต่ละวิกฤตใน config/crises.json:
  - หาวันจุดสูงสุด (ก่อนร่วง) และจุดต่ำสุดจริงของ S&P 500 ใกล้วันที่ระบุ
  - ราคาจริงของแต่ละสินทรัพย์ ณ วันเริ่ม และ ณ วันต่ำสุด
  - % เปลี่ยนจนถึงจุดต่ำสุด, ร่วงหนักสุดระหว่างทาง, 1 ปีหลังจุดต่ำสุด, เวลาที่ S&P ใช้ฟื้นกลับจุดเดิม
  - เส้นราคารายวัน (ตั้งต้น = 100) ไว้ให้หน้าเว็บจำลองพอร์ต
สินทรัพย์ไหนไม่มีข้อมูลช่วงนั้น -> null พร้อมเหตุผล (ห้ามเดา)
"""
from __future__ import annotations
import csv, io, json, os, sys, time
from datetime import date, timedelta
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
CFG = ROOT / "config/crises.json"
OUT = ROOT / "data/crises.json"
UA = {"User-Agent": "Mozilla/5.0 (market-compass)"}
AFTER_DAYS = 400          # เก็บข้อมูลหลังจุดต่ำสุด ~1 ปี
BEFORE_DAYS = 10

# สินทรัพย์ในห้องทดลองพอร์ต: (ชื่อ, ชื่อสั้น, สกุลเงิน, แหล่งที่ลองตามลำดับ, หมายเหตุ)
ASSETS = {
    "SPX":   ("หุ้นสหรัฐ (S&P 500)", "หุ้นสหรัฐ", "USD", [("yahoo", "^GSPC")], "ดัชนีราคา ไม่รวมเงินปันผล"),
    "IXIC":  ("หุ้นเทคฯ (Nasdaq)", "หุ้นเทคฯ", "USD", [("yahoo", "^IXIC")], "ดัชนีราคา ไม่รวมเงินปันผล"),
    "THAI":  ("หุ้นไทย", "หุ้นไทย", "THB", [("yahoo", "^SET.BK"), ("fred_usd", "NASDAQNQTH"), ("yahoo_usd", "THD")],
              "SET จาก Yahoo ถ้าไม่มีใช้ดัชนี NASDAQ Thailand (FRED) หรือกองทุน ETF หุ้นไทย THD ซึ่งคิดเป็นดอลลาร์"),
    "BOND10": ("พันธบัตรรัฐบาลสหรัฐ 10 ปี", "พันธบัตรสหรัฐ", "USD", [("bond", "DGS10")],
               "ประมาณผลตอบแทนรวม (ดอกเบี้ย + ราคา) จากอัตราผลตอบแทน 10 ปีของ FRED ไม่ใช่ราคากองทุนจริง"),
    "CASH":  ("เงินสดดอลลาร์ (ตั๋วเงินคลัง 3 เดือน)", "เงินสด", "USD", [("cash", "DTB3")], "ดอกเบี้ยตั๋วเงินคลัง 3 เดือนสะสม (FRED)"),
    "GOLD":  ("ทองคำ", "ทอง", "USD", [("yahoo", "GC=F"), ("stooq", "xauusd")], "ราคาทองโลก (Yahoo มีตั้งแต่ปี 2000)"),
    "DXY":   ("ดัชนีดอลลาร์", "ดอลลาร์", "USD", [("yahoo", "DX-Y.NYB")], "ค่าเงินดอลลาร์เทียบ 6 สกุลหลัก"),
    "OIL":   ("น้ำมันดิบ WTI", "น้ำมัน", "USD", [("fred", "DCOILWTICO"), ("yahoo", "CL=F")], "FRED มีตั้งแต่ปี 1986"),
    "BTC":   ("Bitcoin", "Bitcoin", "USD", [("yahoo", "BTC-USD")], "มีข้อมูลตั้งแต่ปี 2014"),
    "USDTHB": ("ดอลลาร์/บาท", "ดอลลาร์/บาท", "THB", [("fred", "DEXTHUS")], "ใช้แปลงผลตอบแทนเป็นเงินบาท (FRED มีตั้งแต่ปี 1981)"),
}


# ระดับดอกเบี้ยจริง (ไว้แสดง "ดอกเบี้ยตอนนั้นกี่ %") ไม่ได้ใช้ในพอร์ต
RATE_LEVELS = {"Y10": ("ดอกเบี้ยพันธบัตร 10 ปี", "DGS10"), "T3": ("ดอกเบี้ยตั๋วเงินคลัง 3 เดือน", "DTB3")}


class SourceError(Exception):
    pass


def retry(fn, tries=3):
    last = None
    for i in range(tries):
        try:
            return fn()
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(2 * (i + 1))
    raise SourceError(str(last)[:160])


def yahoo(sym):
    import yfinance as yf
    df = yf.Ticker(sym).history(period="max", interval="1d", auto_adjust=False)
    if df is None or df.empty:
        raise SourceError(f"yahoo {sym}: ว่าง")
    rows = [(i.strftime("%Y-%m-%d"), float(v)) for i, v in df["Close"].items() if v == v and v > 0]
    if len(rows) < 250:
        raise SourceError(f"yahoo {sym}: ข้อมูลน้อย ({len(rows)} แถว)")
    return rows


def fred(sid):
    key = os.environ.get("FRED_API_KEY", "").strip()
    if key:
        r = requests.get("https://api.stlouisfed.org/fred/series/observations",
                         params={"series_id": sid, "api_key": key, "file_type": "json"}, headers=UA, timeout=60)
        r.raise_for_status()
        rows = [(o["date"], float(o["value"])) for o in r.json()["observations"] if o["value"] not in (".", "")]
    else:
        r = requests.get("https://fred.stlouisfed.org/graph/fredgraph.csv", params={"id": sid}, headers=UA, timeout=90)
        r.raise_for_status()
        rows = [(d, float(v)) for d, v in list(csv.reader(io.StringIO(r.text)))[1:] if v not in (".", "")]
    if not rows:
        raise SourceError(f"FRED {sid}: ว่าง")
    return rows


def stooq(sym):
    r = requests.get("https://stooq.com/q/d/l/", params={"s": sym, "i": "d"}, headers=UA, timeout=60)
    r.raise_for_status()
    rows = list(csv.reader(io.StringIO(r.text)))
    if not rows or rows[0][:1] != ["Date"]:
        raise SourceError("stooq: ไม่พบข้อมูล")
    return [(x[0], float(x[4])) for x in rows[1:] if len(x) > 4 and x[4]]


def bond_index(yields):
    """ผลตอบแทนรวมโดยประมาณของพันธบัตร 10 ปี: ดอกเบี้ยรับรายวัน + กำไร/ขาดทุนราคา (duration x การเปลี่ยนดอกเบี้ย)"""
    out, v = [], 100.0
    for i, (d, y) in enumerate(yields):
        if i:
            y0 = yields[i - 1][1] / 100
            dur = (1 - (1 + y0 / 2) ** -20) / y0 if y0 > 0 else 9.5   # duration ของพันธบัตร 10 ปีราคาพาร์
            days = (date.fromisoformat(d) - date.fromisoformat(yields[i - 1][0])).days
            v *= 1 + y0 * days / 365 - dur * (y / 100 - y0)
        out.append((d, v))
    return out


def cash_index(rates):
    out, v = [], 100.0
    for i, (d, r) in enumerate(rates):
        if i:
            days = (date.fromisoformat(d) - date.fromisoformat(rates[i - 1][0])).days
            v *= 1 + rates[i - 1][1] / 100 * days / 365
        out.append((d, v))
    return out


# ต่อประวัติให้ยาวขึ้น: ถ้าแหล่งหลักเริ่มช้า ลองเอาข้อมูลก่อนหน้าจากแหล่งนี้มาต่อ (ปรับระดับให้ต่อเนื่อง ณ วันที่ต่อ)
EXTEND = {"GOLD": ("stooq", "xauusd")}


def splice(main, older):
    if not older or not main:
        return main
    d0, v0 = main[0]
    prev = [(d, v) for d, v in older if d < d0]
    at = [v for d, v in older if d <= d0]
    if not prev or not at:
        return main
    k = v0 / at[-1]
    return [(d, v * k) for d, v in prev] + main


def load_asset(key):
    rows, ccy, src, errors = _load_asset(key)
    if rows and key in EXTEND:
        kind, sym = EXTEND[key]
        try:
            older = retry(lambda: stooq(sym)) if kind == "stooq" else None
            ext = splice(rows, older)
            if len(ext) > len(rows):
                rows, src = ext, f"{src} + Stooq {sym} (ก่อน {rows[0][0][:4]})"
        except Exception as e:  # noqa: BLE001
            errors.append(f"ต่อประวัติ {kind} {sym}: {e}")
    return rows, ccy, src, errors


def _load_asset(key):
    name, short, ccy, sources, note = ASSETS[key]
    errors = []
    for kind, sym in sources:
        try:
            if kind == "yahoo":
                return retry(lambda: yahoo(sym)), ccy, f"Yahoo {sym}", errors
            if kind == "yahoo_usd":
                return retry(lambda: yahoo(sym)), "USD", f"Yahoo {sym} (ดอลลาร์)", errors
            if kind == "fred":
                return retry(lambda: fred(sym)), ccy, f"FRED {sym}", errors
            if kind == "fred_usd":
                return retry(lambda: fred(sym)), "USD", f"FRED {sym} (ดอลลาร์)", errors
            if kind == "stooq":
                return retry(lambda: stooq(sym)), ccy, f"Stooq {sym}", errors
            if kind == "bond":
                return bond_index(retry(lambda: fred(sym))), ccy, f"คำนวณจาก FRED {sym}", errors
            if kind == "cash":
                return cash_index(retry(lambda: fred(sym))), ccy, f"คำนวณจาก FRED {sym}", errors
        except Exception as e:  # noqa: BLE001
            errors.append(f"{kind} {sym}: {e}")
    return None, ccy, None, errors


# ---------------- คำนวณ ----------------
_IDX = {}


def value_on(rows, d, max_gap=40):
    """ราคาล่าสุด ณ วันที่ d (ย้อนหลังไม่เกิน max_gap วัน) — ข้อมูลรายเดือนใช้ค่าของเดือนนั้น"""
    from bisect import bisect_right
    key = id(rows)
    if key not in _IDX or _IDX[key][0] is not rows:
        _IDX[key] = (rows, [x for x, _ in rows])
    i = bisect_right(_IDX[key][1], d) - 1
    if i < 0:
        return None
    best = rows[i]
    if (date.fromisoformat(d) - date.fromisoformat(best[0])).days <= max_gap:
        return best
    return None


def window(rows, a, b):
    from bisect import bisect_left, bisect_right
    ds = [x for x, _ in rows] if id(rows) not in _IDX else _IDX[id(rows)][1]
    return rows[bisect_left(ds, a):bisect_right(ds, b)]


def refine(spx, peak_hint, bottom_hint):
    """หาจุดสูงสุดจริงใกล้ peak_hint (±30 วัน) แล้วจุดต่ำสุดจริงระหว่าง peak ถึง bottom_hint+45 วัน"""
    p0 = (date.fromisoformat(peak_hint) - timedelta(days=30)).isoformat()
    p1 = (date.fromisoformat(peak_hint) + timedelta(days=30)).isoformat()
    cand = window(spx, p0, p1)
    if not cand:
        return peak_hint, bottom_hint
    peak = max(cand, key=lambda x: x[1])[0]
    b1 = (date.fromisoformat(bottom_hint) + timedelta(days=45)).isoformat()
    after = window(spx, peak, b1)
    bottom = min(after, key=lambda x: x[1])[0] if after else bottom_hint
    return peak, bottom


def recovery_days(spx, peak, bottom):
    pv = value_on(spx, peak)
    if not pv:
        return None
    for d, v in spx:
        if d > bottom and v >= pv[1]:
            return (date.fromisoformat(d) - date.fromisoformat(peak)).days
    return None   # ยังไม่ฟื้น (หรือข้อมูลไม่ถึง)


def pct(a, b):
    return None if a is None or b is None or not a else round((b / a - 1) * 100, 2)


def build(cfg, data):
    """data = {key: (rows, ccy, source)} -> โครงสร้างผลลัพธ์ (แยกจากการดึงข้อมูล เพื่อทดสอบได้)"""
    spx = data.get("SPX", (None,))[0]
    out = []
    for c in cfg["crises"]:
        anchor = data.get(c.get("anchor", "SPX"), (None,))[0]
        if c.get("fixed") or not spx:
            peak, bottom = c["peak"], c["bottom"]
        else:
            peak, bottom = refine(spx, c["peak"], c["bottom"])
        start = (date.fromisoformat(peak) - timedelta(days=BEFORE_DAYS)).isoformat()
        end = (date.fromisoformat(bottom) + timedelta(days=AFTER_DAYS)).isoformat()
        # แกนวันที่: วันทำการของ S&P (หรือสินทรัพย์หลักของวิกฤตนั้น)
        base = window(spx or anchor or [], start, end) or window(anchor or [], start, end)
        dates = [d for d, _ in base]
        series, levels, stats, missing = {}, {}, {}, {}
        for key in ASSETS:
            rows, ccy, src = data.get(key, (None, None, None))
            p0 = value_on(rows, peak) if rows else None
            if not rows or not p0:
                missing[key] = "ไม่มีข้อมูลช่วงนี้" if rows else "ดึงข้อมูลไม่ได้"
                continue
            line, last = [], None
            for d in dates:
                v = value_on(rows, d)
                last = v[1] if v else last
                line.append(None if last is None or d < peak else round(last / p0[1] * 100, 2))
            pb = value_on(rows, bottom)
            pa = value_on(rows, end)
            w = window(rows, peak, bottom)
            run_max, mdd = p0[1], 0.0
            for _, v in w:
                run_max = max(run_max, v)
                mdd = min(mdd, v / run_max - 1)
            series[key] = line
            levels[key] = {"start": round(p0[1], 4), "start_date": p0[0],
                           "bottom": round(pb[1], 4) if pb else None, "bottom_date": pb[0] if pb else None}
            stats[key] = {"to_bottom": pct(p0[1], pb[1] if pb else None), "max_dd": round(mdd * 100, 2),
                          "after_12m": pct(pb[1] if pb else None, pa[1] if pa else None)}
        rates = {}
        for rk in RATE_LEVELS:
            rows = data.get("_" + rk)
            a, b = (value_on(rows, peak), value_on(rows, bottom)) if rows else (None, None)
            if a and b:
                rates[rk] = {"start": round(a[1], 2), "bottom": round(b[1], 2), "change": round(b[1] - a[1], 2)}
        rec = recovery_days(spx, peak, bottom) if spx and not c.get("fixed") else None
        out.append({**{k: c[k] for k in ("id", "name", "years", "type", "story", "lesson")},
                    "peak": peak, "bottom": bottom, "days_to_bottom": (date.fromisoformat(bottom) - date.fromisoformat(peak)).days,
                    "recovery_days": rec, "dates": dates, "series": series, "levels": levels,
                    "stats": stats, "missing": missing, "rates": rates})
    return out


def main():
    cfg = json.loads(CFG.read_text())
    data, info = {}, {}
    for key, (name, short, ccy, _, note) in ASSETS.items():
        rows, ccy2, src, errs = load_asset(key)
        info[key] = {"name": name, "short": short, "ccy": ccy2, "note": note, "source": src,
                     "first": rows[0][0] if rows else None, "errors": errs[:3]}
        if rows:
            data[key] = (rows, ccy2, src)
        print(f"{key:7s} {src or 'ล้มเหลว'} {rows[0][0] if rows else ''} {'; '.join(errs)[:200]}")
    for rk, (_, sid) in RATE_LEVELS.items():
        try:
            data["_" + rk] = retry(lambda sid=sid: fred(sid))
        except Exception as e:  # noqa: BLE001
            print(rk, "ล้มเหลว", e)
    if "SPX" not in data:
        print("ไม่มีข้อมูล S&P 500 สร้างข้อมูลวิกฤตไม่ได้ (เก็บไฟล์เดิมไว้)")
        return 1
    crises = build(cfg, data)
    OUT.write_text(json.dumps({"generated_at": date.today().isoformat(), "assets": info,
                               "rate_names": {k: v[0] for k, v in RATE_LEVELS.items()}, "crises": crises},
                              ensure_ascii=False, separators=(",", ":")))
    print(f"crises: {len(crises)} รายการ, ขนาด {OUT.stat().st_size // 1024} KB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
