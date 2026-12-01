"""ทดสอบตัวสร้างข้อมูลวิกฤตด้วยข้อมูลจำลอง (ไม่ต่อเน็ต)"""
import sys, unittest
from datetime import date, timedelta
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import build_crises as B  # noqa: E402


def daily(a, b, f):
    d, out = date.fromisoformat(a), []
    while d <= date.fromisoformat(b):
        if d.weekday() < 5:
            out.append((d.isoformat(), f(d)))
        d += timedelta(days=1)
    return out


CFG = {"crises": [{"id": "x", "name": "ทดสอบ", "years": "2020", "type": "panic", "story": "", "lesson": "",
                   "peak": "2020-02-15", "bottom": "2020-03-20"}]}


def spx_shape(d):  # ขึ้นถึง 19 ก.พ. แล้วร่วงถึง 23 มี.ค. แล้วฟื้น
    t = (d - date(2020, 2, 19)).days
    if t <= 0:
        return 3000 + t
    if d <= date(2020, 3, 23):
        return 3000 - 33 * t
    return 3000 - 33 * 33 + 10 * (d - date(2020, 3, 23)).days


class TestCrises(unittest.TestCase):
    def test_refine_and_stats(self):
        data = {"SPX": (daily("2019-01-01", "2021-12-31", spx_shape), "USD", "t"),
                "GOLD": (daily("2019-01-01", "2021-12-31", lambda d: 1500.0), "USD", "t"),
                "_Y10": daily("2019-01-01", "2021-12-31", lambda d: 1.5 if d < date(2020, 3, 1) else 0.7)}
        c = B.build(CFG, data)[0]
        self.assertEqual(c["rates"]["Y10"]["change"], -0.8)
        self.assertEqual((c["peak"], c["bottom"]), ("2020-02-19", "2020-03-23"))   # หาวันจริงเอง
        self.assertEqual(c["levels"]["SPX"]["start"], 3000)
        self.assertAlmostEqual(c["stats"]["SPX"]["to_bottom"], -36.3, places=1)
        self.assertEqual(c["stats"]["GOLD"]["to_bottom"], 0.0)
        self.assertIsNotNone(c["recovery_days"])
        self.assertIn("BTC", c["missing"])                    # ไม่มีข้อมูล = บอกว่าไม่มี ไม่เดา
        self.assertEqual(c["series"]["SPX"][c["dates"].index("2020-02-19")], 100.0)

    def test_asset_starting_later_is_missing(self):
        data = {"SPX": (daily("2019-01-01", "2021-12-31", spx_shape), "USD", "t"),
                "BTC": (daily("2020-06-01", "2021-12-31", lambda d: 9000.0), "USD", "t")}
        self.assertIn("BTC", B.build(CFG, data)[0]["missing"])

    def test_bond_index_rises_when_yield_falls(self):
        ys = [("2020-01-01", 2.0), ("2020-01-02", 1.0)]
        self.assertGreater(B.bond_index(ys)[-1][1], 107)    # ดอกเบี้ยลง 1% -> ราคาขึ้นราว 9%

    def test_splice_extends_history(self):
        main = [("2000-01-03", 300.0), ("2000-01-04", 301.0)]
        older = [("1999-12-30", 150.0), ("1999-12-31", 145.0), ("2000-01-03", 150.0)]
        r = B.splice(main, older)
        self.assertEqual(r[0], ("1999-12-30", 300.0))      # ปรับระดับให้ต่อกันพอดี
        self.assertEqual(r[2], ("2000-01-03", 300.0))

    def test_cash_index_accrues(self):
        r = B.cash_index([("2020-01-01", 5.0), ("2021-01-01", 5.0)])
        self.assertAlmostEqual(r[-1][1], 105.0, places=1)


if __name__ == "__main__":
    unittest.main()
