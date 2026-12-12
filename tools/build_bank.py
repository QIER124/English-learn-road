# -*- coding: utf-8 -*-
"""把现有单词 json 整理成 App 的内置词库 data/bank.json。

用法:
    python tools/build_bank.py
输入:
    ../输出/单词/words4500.json   (格式 [{"w","p","m"}, ...])
输出:
    data/bank.json               (分单元, 每单元 50 词)
"""

import json
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT.parent / "输出" / "单词" / "words4500.json"
OUT = ROOT / "data" / "bank.json"
PER_UNIT = 50


def main() -> None:
    raw = json.loads(SRC.read_text(encoding="utf-8"))
    seen = set()
    words = []
    for it in raw:
        term = (it.get("w") or "").strip()
        meaning = (it.get("m") or "").strip()
        if not term or not meaning:
            continue
        key = term.lower()
        if key in seen:
            continue
        seen.add(key)
        words.append(
            {
                "t": term,
                "p": (it.get("p") or "").strip(),
                "m": meaning,
            }
        )

    units = []
    for i in range(0, len(words), PER_UNIT):
        chunk = words[i : i + PER_UNIT]
        units.append(
            {
                "name": f"Unit {i // PER_UNIT + 1:02d}",
                "words": chunk,
            }
        )

    bank = {
        "name": "考研核心 4500",
        "perUnit": PER_UNIT,
        "count": len(words),
        "units": units,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(bank, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"词数 {len(words)}  单元 {len(units)}  输出 {OUT}  {OUT.stat().st_size/1024:.0f} KB")


if __name__ == "__main__":
    main()
