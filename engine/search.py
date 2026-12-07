import datetime
from functools import lru_cache
import json
import re
import sqlite3
import time
from re import _constants as op, _parser
from indexdb import terms, unpack_body, mail_key, date_order, text_order
from message import message_fields

MODES = {"subject": ("subject",), "subject_body": ("subject", "body"),
         "all": ("subject", "body", "attachment"), "attachment": ("attachment",),
         "sender": ("sender", "onBehalf"), "full": ("subject", "sender", "onBehalf", "to", "cc", "bcc",
                                                   "body", "attachment", "*")}
SAFE_RUN = re.compile(r"[a-zA-Z0-9 _./:@#%+=,\u3400-\u9fff-]+")
# Only plan the common subset for which Python re and regex VERSION0 agree.
UNSUPPORTED = re.compile(r"\(\?(?!:)|\(\*|\\(?![dDsSwWbBAZntfr\\.^$|?*+()[\]{}\-/])|\[\[|&&|~~|--|\|\|")
UNSUPPORTED_BRACE = re.compile(r"(?<!\\)\{(?![0-9]+(?:,[0-9]*)?\})")
ADDRESS_RE = re.compile(r"(.+) <([^<>]+)>", re.DOTALL)
DATE_ONLY_RE = re.compile(r"\d{4}-\d{2}-\d{2}")

SORT_FIELDS = {"date": "date_sort", "sender": "sender_sort", "subject": "subject_sort"}
SORTS = [f"{field}-{direction}" for field in SORT_FIELDS for direction in ("desc", "asc")]

def ordering(sort, cursor, where, params):
    if sort not in SORTS:
        raise ValueError("未知排序方式。")
    field, direction = sort.split("-")
    key = "m." + SORT_FIELDS[field]
    op = ">" if direction == "asc" else "<"
    if cursor is not None:
        if isinstance(cursor, list) and len(cursor) == 2 and sort == "date-desc":
            received, ident = cursor
        elif isinstance(cursor, dict) and cursor.get("sort") == sort:
            received, ident = cursor["received"], cursor["id"]
        else:
            raise ValueError("排序已更改，请重新查找。")
        date = date_order(received)
        if field == "date":
            where.append(f"({key},m.id){op}(?,?)")
            params.extend((date, int(ident)))
        else:
            text = text_order(cursor["value"])
            where.append(f"({key}{op}? OR ({key}=? AND (m.date_sort,m.id)<(?,?)))")
            params.extend((text, text, date, int(ident)))
    direction = direction.upper()
    tie = f"m.id {direction}" if field == "date" else "m.date_sort DESC,m.id DESC"
    return f"{key} {direction},{tie}"

def literal_clause(run):
    choices = [terms(s) for s in SAFE_RUN.findall(run)]
    best = max(choices, key=len, default="")
    if len(best) < 3:
        return ""
    end = len(best) - 3
    grams = dict.fromkeys(best[i:i+3] for i in (0, end // 3, end * 2 // 3, end))
    return "(" + " AND ".join('"' + g + '"' for g in grams) + ")"

@lru_cache(maxsize=128)
def candidates(pattern):
    if UNSUPPORTED.search(pattern) or UNSUPPORTED_BRACE.search(pattern):
        return ""
    try:
        tree = _parser.parse(pattern, 0)
    except (re.error, OverflowError, RecursionError):
        return ""

    def sequence(nodes):
        clauses, run = [], []
        def flush():
            if run:
                clause = literal_clause("".join(run))
                if clause:
                    clauses.append(clause)
                run.clear()
        for kind, value in nodes:
            if kind is op.LITERAL:
                run.append(chr(value))
                continue
            flush()
            child = ""
            if kind is op.SUBPATTERN:
                child = sequence(value[-1])
            elif kind in (op.MIN_REPEAT, op.MAX_REPEAT, op.POSSESSIVE_REPEAT) and value[0] > 0:
                child = sequence(value[2])
            elif kind is op.BRANCH:
                options = [sequence(branch) for branch in value[1]]
                if all(options):
                    child = "(" + " OR ".join(options) + ")"
            if child:
                clauses.append(child)
        flush()
        return "(" + " AND ".join(clauses[:6]) + ")" if clauses else ""
    result = sequence(tree)
    return result if len(result) < 1800 else ""

@lru_cache(maxsize=64)
def _compile_regex(pattern, case_sensitive):
    import regex
    return regex.compile(pattern, regex.VERSION0 | (0 if case_sensitive else regex.IGNORECASE))


def date_bound(value, inclusive_end=False):
    if value is None:
        return "", False
    text = str(value).strip()
    if not text:
        return "", False
    if DATE_ONLY_RE.fullmatch(text):
        try:
            day = datetime.date.fromisoformat(text)
        except ValueError:
            raise ValueError("日期格式无效，请使用 YYYY-MM-DD。") from None
        if inclusive_end:
            day = day + datetime.timedelta(days=1)
        local_dt = datetime.datetime(day.year, day.month, day.day).astimezone()
        return local_dt.astimezone(datetime.timezone.utc).replace(tzinfo=None).isoformat(timespec="microseconds"), True
    try:
        datetime.datetime.fromisoformat(text)
    except (ValueError, OverflowError):
        raise ValueError("日期格式无效，请使用 YYYY-MM-DD 或 ISO 时间。") from None
    return date_order(text), False


def query(args, cfg):
    pattern = args.get("pattern")
    if not isinstance(pattern, str) or not 1 <= len(pattern) <= 2048:
        raise ValueError("请输入 1 至 2048 个字符的正则表达式。")
    fields = MODES.get(args.get("mode", cfg["mode"]))
    if not fields:
        raise ValueError("未知搜索范围。")
    compiled = _compile_regex(pattern, bool(args.get("caseSensitive", cfg["caseSensitive"])))
    return fields, compiled


def utf16(text):
    if text.isascii():
        return len(text)
    return len(text.encode("utf-16-le", "surrogatepass")) // 2


def subjects(key, value):
    yield value, 0
    if key in ("sender","onBehalf","to","cc","bcc","replyTo"):
        address = ADDRESS_RE.fullmatch(value)
        if address:
            for i in (1,2):
                yield address[i], address.start(i)


def first_span(compiled, key, value, timeout):
    for text, offset in subjects(key, value):
        match = compiled.search(text, timeout=timeout)
        if match is not None:
            return match.start()+offset, match.end()+offset


def match_ranges(compiled, value, timeout, remaining):
    """DOM text offsets use UTF-16. Convert incrementally, including empty matches."""
    ranges, last, offset = [], 0, 0
    for match in compiled.finditer(value, timeout=timeout):
        if len(ranges) == remaining:
            return ranges, True
        start, end = match.span()
        offset += utf16(value[last:start])
        size = utf16(value[start:end])
        ranges.append([offset, offset+size])
        last, offset = end, offset+size
    return ranges, False


def selected_fields(fields, available):
    keys = [k for k in fields if k in available]
    if "*" in fields:
        keys.extend(k for k in available if k not in keys)
    return keys


def highlights(fields, compiled, available, cfg):
    marks, remaining, partial = {}, 3000, ""
    try:
        for key in selected_fields(fields, available):
            groups = []
            for value in available[key]:
                spans = []
                for text, offset in subjects(key,value):
                    part, overflow = match_ranges(compiled, text, cfg["timeoutMs"]/1000, remaining-len(spans))
                    base = utf16(value[:offset])
                    spans.extend((a+base,b+base) for a,b in part)
                    if overflow or (text == value and spans):
                        break
                groups.append(spans)
                remaining -= len(spans)
                if overflow:
                    partial = "已标出前 3,000 处匹配"
                    break
            if any(groups):
                marks[key] = groups
            if partial:
                break
    except TimeoutError:
        partial = "高亮匹配超时，可缩小表达式范围"
    return {"marks": marks, "partial": partial}


def search(db, args, cfg, cancel=lambda:False, force_scan=False):
    start = time.perf_counter()
    fields, compiled = query(args, cfg)
    limit = max(1, min(int(args.get("limit", cfg["limit"])), 1000))
    clause = "" if force_scan else candidates(args["pattern"])
    where, params = [], []
    if clause:
        branches = []
        content = [f for f in fields if f in ("subject", "body", "attachment")]
        if content:
            branches.append("SELECT rowid FROM grams WHERE grams MATCH ?")
            params.append("{" + " ".join(content) + "} : " + clause)
        if "sender" in fields:
            branches.append("SELECT rowid FROM envelope WHERE envelope MATCH ?")
            params.append(clause if "*" in fields else "sender : " + clause)
        where.append("m.id IN (" + " UNION ALL ".join(branches) + ")")
    if args.get("folder"):
        where.append("m.folder=?")
        params.append(args["folder"])
    if args.get("hasAttachment"):
        where.append("m.attachments NOT IN ('','[]')")
    after_val, _ = date_bound(args.get("after"), inclusive_end=False)
    if after_val:
        where.append("m.date_sort>=?")
        params.append(after_val)
    before_val, before_exclusive = date_bound(args.get("before"), inclusive_end=True)
    if before_val:
        where.append("m.date_sort<?" if before_exclusive else "m.date_sort<=?")
        params.append(before_val)
    sort = args.get("sort", "date-desc")
    order = ordering(sort, args.get("cursor"), where, params)
    where_sql = " WHERE " + " AND ".join(where) if where else ""
    columns = "m.id,m.subject,m.sender,m.received,m.folder,m.store,m.entry,m.attachments"
    if "body" in fields:
        columns += ",m.body"
    if "sender" in fields:
        columns += ",m.metadata"
    sql = "SELECT " + columns + " FROM mail m" + where_sql + " ORDER BY " + order
    items, scanned, reason, next_page = [], 0, "", None
    deadline = time.monotonic() + 25
    def stopped():
        return cancel() or time.monotonic() >= deadline
    db.set_progress_handler(lambda: int(stopped()), 2000)
    try:
        for row in db.execute(sql, params):
            if stopped():
                reason = "已取消" if cancel() else "已达到查询时间上限"
                break
            scanned += 1
            raw_attachments = row["attachments"]
            names = json.loads(raw_attachments) if ("attachment" in fields and raw_attachments not in ("", "[]")) else []
            available = {"subject": [row["subject"]], "attachment": names}
            if "sender" in fields:
                available = message_fields(row["subject"], row["sender"], row["received"], row["folder"],
                                           names, json.loads(row["metadata"]))
            if "body" in fields:
                available["body"] = None  # Inflate only if earlier fields did not match.
            for field in selected_fields(fields, available):
                values = (unpack_body(row["body"]),) if field == "body" else available[field]
                found = False
                for value in values:
                    position = first_span(compiled, field, value, cfg["timeoutMs"] / 1000)
                    if position is None:
                        continue
                    if len(items) == limit:
                        last = items[-1]
                        next_page = [last["received"], last["id"]] if sort == "date-desc" else {
                            "sort": sort, "received": last["received"], "id": last["id"],
                            "value": last.get(sort.split("-")[0], "")}
                    else:
                        begin, end = position
                        left, right = max(0, begin-32), begin+100
                        excerpt = value[left:right].replace("\n", " ").replace("\r", " ")
                        att_count = len(names) if "attachment" in fields else (0 if raw_attachments in ("", "[]") else len(json.loads(raw_attachments)))
                        items.append({k:row[k] for k in ("id","subject","sender","received","folder")} |
                                     {"field":field, "snippet":excerpt, "key":mail_key(row["store"], row["entry"]),
                                      "attachmentCount":att_count,
                                      "span":[utf16(value[left:begin]), utf16(value[left:min(end,right)])]})
                        if field in ("subject", "sender"):
                            items[-1]["fieldSpan"] = [utf16(value[:begin]), utf16(value[:end])]
                    found = True
                    break
                if found:
                    break
            if next_page:
                break
    except TimeoutError:
        reason = "单封邮件的正则匹配超时，请缩小范围或简化表达式"
    except sqlite3.OperationalError:
        if not stopped():
            raise
        reason = "已取消" if cancel() else "已达到查询时间上限"
    finally:
        db.set_progress_handler(None, 0)
    return {"items":items, "next":next_page, "partial":reason, "candidatesChecked":scanned,
            "strategy":"trigram" if clause else "scan", "ms":round((time.perf_counter()-start)*1000,1)}
