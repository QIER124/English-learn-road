# -*- coding: utf-8 -*-
"""把「序号 单词 注音 释义」格式的 txt 词表解析成 App 的内置词库。

用法:
    python tools/parse_txt.py "D:\\...\\新建 文本文档.txt"

思路:
  1. 先按「序号」把整段文字切成一条条记录（序号必须是 1,2,3… 连续，
     这样就算排版错乱、数字混进释义里也不会切错）
  2. 删掉反复出现的表头「序号 单词 注音 释义」
  3. 每条记录里用词性标记（n. / vt / adj / (缩) …）切开
     「单词 + 注音」和「释义」；开头那个词性顺便抽到 pos 字段
  4. 每 50 词组成一个 Unit
"""

import json
import re
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "bank.json"
PER_UNIT = 50

POS_MULTI = r"(?:adj|adv|prep|conj|pron|num|art|int|aux|abbr|vt|vi|ad|pl)"
POS_SINGLE = r"(?:n|v|a)"
POS_BODY = r"(?:" + POS_MULTI + r"\.?|" + POS_SINGLE + r"\.|\(\s*缩\s*\))"
POS_RE = re.compile(POS_BODY + r"(?=[\u4e00-\u9fff(（\s]|$)")
POS_HEAD = re.compile(r"^(" + POS_BODY + r")\s*")
CJK = re.compile(r"[\u4e00-\u9fff]")
START_RE = re.compile(r"(?<!\d)(\d{1,4})\s+([A-Za-z])")


def split_records(text: str):
    starts, expected = [], 1
    for m in START_RE.finditer(text):
        if int(m.group(1)) == expected:
            starts.append((m.start(), expected))
            expected += 1
    records = []
    for i, (pos, num) in enumerate(starts):
        end = starts[i + 1][0] if i + 1 < len(starts) else len(text)
        body = re.sub(r"^\d{1,4}\s+", "", text[pos:end])
        records.append((num, body))
    return records


def join_lines(parts):
    out = parts[0].strip()
    for nxt in parts[1:]:
        nxt = nxt.strip()
        if not nxt:
            continue
        a, b = out[-1:], nxt[:1]
        out += nxt if (CJK.match(a) and CJK.match(b)) else " " + nxt
    return re.sub(r"[ \t]+", " ", out)


def split_record(body: str):
    body = re.sub(r"\s+", " ", body).strip()
    m = None
    for cand in POS_RE.finditer(body):
        if cand.start() > 0:      # 跳过单词本身和词性同名的情况（art / ad / a）
            m = cand
            break
    if m:
        head, meaning = body[: m.start()].strip(), body[m.start():].strip()
    else:
        c = CJK.search(body)
        if c:
            head, meaning = body[: c.start()].strip(), body[c.start():].strip()
        else:
            head, meaning = body, ""

    tokens = head.split()
    if not tokens:
        return None
    word = tokens[0]
    phonetic = " ".join(tokens[1:]).strip().strip("[]/ \t")

    pos = ""
    hm = POS_HEAD.match(meaning)
    if hm:
        pos = hm.group(1).replace("（", "(").replace("）", ")")
        if not pos.endswith(".") and not pos.startswith("("):
            pos += "."
        meaning = meaning[hm.end():].strip()

    return word, phonetic, pos, meaning


def main() -> None:
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(
        r"D:\01-学习\英语学习资料\新建 文本文档.txt")
    text = src.read_text(encoding="utf-8", errors="replace").replace("\r\n", "\n")
    text = re.sub(r"序号\s*单词\s*注音\s*释义", "\n", text)

    records = split_records(text)
    words, bad = [], []
    for num, body in records:
        parsed = split_record(join_lines(body.split("\n")))
        if not parsed:
            bad.append((num, body[:50]))
            continue
        word, phonetic, pos, meaning = parsed
        if not meaning or not CJK.search(meaning):
            bad.append((num, body[:50]))
            continue
        words.append({"t": word, "p": phonetic, "pos": pos, "m": meaning})

    seen, uniq = set(), []
    for w in words:
        k = w["t"].lower()
        if k in seen:
            continue
        seen.add(k)
        uniq.append(w)

    units = []
    for i in range(0, len(uniq), PER_UNIT):
        chunk = uniq[i : i + PER_UNIT]
        units.append({
            "name": f"Unit {i // PER_UNIT + 1:02d}",
            "words": [{"t": w["t"], "p": w["p"], "pos": w["pos"], "m": w["m"]} for w in chunk],
        })

    bank = {"name": "我的词表", "perUnit": PER_UNIT, "count": len(uniq), "units": units}
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(bank, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    print(f"记录 {len(records)}  成功 {len(words)}  去重后 {len(uniq)}  单元 {len(units)}")
    print(f"输出 {OUT}  {OUT.stat().st_size / 1024:.0f} KB")
    no_ph = sum(1 for w in uniq if not w["p"])
    print(f"没有注音的 {no_ph} 个；最长释义 {max(len(w['m']) for w in uniq)} 字")
    if bad:
        print(f"待检查 {len(bad)} 条：")
        for num, t in bad[:8]:
            print(" ", num, t)
    print("\n抽样：")
    for w in uniq[:3] + uniq[300:303] + uniq[-3:]:
        print(f"  {w['t']:14s} | {w['p'][:24]:24s} | {w['pos']:6s} | {w['m'][:38]}")


if __name__ == "__main__":
    main()
