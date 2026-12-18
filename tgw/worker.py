"""✈️ שרת טלגרם (דרך החשבון שחובר בפאנל): רשימת הערוצים, הודעות ותמונות – רק ערוצים (לא שיחות פרטיות/קבוצות).
רץ ברקע, מחכה לבקשות מהבוט, ונכבה לבד אחרי 20 דקות בלי שימוש. בלוג לא נכתב שום תוכן (המאגר ציבורי)."""
import base64, json, os, sys, time, urllib.request, uuid

cp = {}
try:
    cp = json.load(open(os.environ["GITHUB_EVENT_PATH"])).get("client_payload") or {}
except Exception:
    pass
CB, KEY = cp.get("callback", ""), cp.get("key", "")
print("::add-mask::" + KEY, flush=True)
WID, T0, IDLE, MAXRUN = uuid.uuid4().hex[:10], time.time(), 20 * 60, 5 * 3600


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def api(body):
    body = dict(body, key=KEY)
    for i in range(3):
        try:
            req = urllib.request.Request(CB, data=json.dumps(body).encode(), headers={"Content-Type": "text/plain"})
            return json.loads(urllib.request.urlopen(req, timeout=40).read().decode())
        except Exception as e:
            log("api", body.get("action"), type(e).__name__)
            time.sleep(1.5 * (i + 1))
    return {}


h = api({"action": "tgwPoll", "wid": WID, "hello": True})
sess, apid = h.get("sess"), h.get("api") or {}
if not sess:
    log("no session"); sys.exit(0)
for v in (sess, apid.get("hash")):
    print("::add-mask::" + str(v), flush=True)

from telethon.sync import TelegramClient
from telethon.sessions import StringSession
from telethon.tl.types import PeerChannel

client = TelegramClient(StringSession(sess), int(apid["id"]), apid["hash"])
client.connect()
if not client.is_user_authorized():
    api({"action": "tgwResult", "rid": "_auth", "data": json.dumps({"error": "החיבור לטלגרם פג – צריך לחבר מחדש בפאנל"})})
    sys.exit(0)
ENT = {}


def channels():
    out = []
    for d in client.get_dialogs(limit=300):
        e = d.entity
        if not (d.is_channel or d.is_group):         # ערוצים וקבוצות (לא שיחות פרטיות אחד-על-אחד)
            continue
        ENT[e.id] = e
        out.append({"id": e.id, "title": d.name or "", "u": getattr(e, "username", "") or "", "unread": d.unread_count or 0,
                    "kind": "channel" if getattr(e, "broadcast", False) else "group",
                    "last": d.date.isoformat() if d.date else ""})
    return out


def search(q):
    """🔎 חיפוש כמו באפליקציה – וסלחני לכתיב: גרסאות כתיב (א/ע, ה/א...), כל מילה לחוד, וחיפוש בהודעות של כל טלגרם.
    התוצאות מדורגות לפי הדמיון לשם שחיפשת ולפי מספר המנויים."""
    import difflib, re as _re
    from telethon.tl.functions.contacts import SearchRequest
    from telethon.tl.functions.messages import SearchGlobalRequest
    from telethon.tl.types import InputMessagesFilterEmpty, InputPeerEmpty
    q = q.strip()[:64]
    found = {}

    def take(chats):
        for e in chats or []:
            if getattr(e, "title", None) is None or getattr(e, "left", False) and not getattr(e, "username", None):
                continue
            ENT[e.id] = e
            found.setdefault(e.id, e)

    def csearch(t):
        try:
            take(client(SearchRequest(q=t, limit=50)).chats)
        except Exception:
            pass

    csearch(q)
    # גרסאות כתיב: א↔ע, ה↔א בסוף מילה, בלי רווחים
    words = [w for w in _re.split(r"\s+", q) if w]
    variants = []
    for i, w in enumerate(words):
        for a2, b2 in (("א", "ע"), ("ע", "א"), ("ה", "א"), ("ט", "ת"), ("ת", "ט"), ("כ", "ק"), ("ק", "כ"), ("ו", "")):
            if a2 in w:
                variants.append(" ".join(words[:i] + [w.replace(a2, b2, 1)] + words[i + 1:]))
    variants += ["".join(words)] + [w for w in words if len(w) >= 3]
    seen = {q}
    for v in variants:
        if len(found) >= 25:
            break
        if v and v not in seen:
            seen.add(v)
            csearch(v)
    # חיפוש בהודעות של כל טלגרם – מוצא ערוצים שכותבים על הנושא
    try:
        r = client(SearchGlobalRequest(q=q, filter=InputMessagesFilterEmpty(), min_date=None, max_date=None,
                                       offset_rate=0, offset_peer=InputPeerEmpty(), offset_id=0, limit=60))
        take(r.chats)
    except Exception:
        pass
    ql = q.lower().replace("ע", "א")

    def score(e):
        t = (getattr(e, "title", "") or "").lower().replace("ע", "א")
        sim = difflib.SequenceMatcher(None, ql, t).ratio() + (0.5 if ql in t else 0)
        return sim + min((getattr(e, "participants_count", 0) or 0) / 2e6, 0.3)

    out = []
    for e in sorted(found.values(), key=score, reverse=True)[:50]:
        out.append({"id": e.id, "title": getattr(e, "title", ""), "u": getattr(e, "username", "") or "",
                    "kind": "channel" if getattr(e, "broadcast", False) else "group",
                    "members": getattr(e, "participants_count", None) or 0})
    return out


def ent(cid):
    if str(cid).startswith("@"):   # ערוץ ציבורי שלא נמצא בחשבון – לפי השם שלו
        e = client.get_entity(str(cid)[1:])
        ENT[e.id] = e
        return e
    cid = int(cid)
    if cid not in ENT:
        channels()
    if cid in ENT:
        return ENT[cid]
    try:
        return client.get_entity(PeerChannel(cid))
    except Exception:
        from telethon.tl.types import PeerChat
        return client.get_entity(PeerChat(cid))


def hist(cid, before):
    e = ent(cid)
    msgs = client.get_messages(e, limit=20, max_id=int(before or 0))
    out = []
    for m in msgs:
        doc = None
        if m.document and not (m.video or m.gif or m.sticker):
            doc = {"name": m.file.name or ("קובץ" + (m.file.ext or "")), "size": "%.1f MB" % ((m.file.size or 0) / 1e6)}
        out.append({"id": m.id, "date": m.date.isoformat() if m.date else "", "text": m.message or "",
                    "photo": bool(m.photo), "video": bool(m.video), "doc": doc,
                    "from": (lambda u: ((getattr(u, "first_name", "") or "") + " " + (getattr(u, "last_name", "") or "")).strip() or getattr(u, "title", "") or "")(m.sender) if m.sender and not getattr(e, "broadcast", False) else "",
                    "fwd": (getattr(getattr(m, "forward", None), "from_name", "") or "") if m.forward else ""})
    return {"title": getattr(e, "title", ""), "posts": out}


def photo(cid, mid):
    m = client.get_messages(ent(cid), ids=int(mid))
    if not m or not (m.photo or m.video or m.document):
        return {"error": "אין תמונה"}
    b = client.download_media(m, bytes, thumb=-1) if not m.photo else client.download_media(m, bytes)
    if not b:
        return {"error": "התמונה לא נטענה"}
    if len(b) > 1500000:   # תמונה גדולה – לוקחים גרסה קטנה יותר
        b = client.download_media(m, bytes, thumb=-1) or b
    return {"b64": base64.b64encode(b).decode()}


last, hello = time.time(), False
while True:
    r = api({"action": "tgwPoll", "wid": WID})
    if r.get("retire"):
        break
    for q in r.get("reqs") or []:
        last = time.time()
        try:
            t = q.get("t")
            data = channels() if t == "dialogs" else search(q.get("q") or "") if t == "search" else hist(q["peer"], q.get("before")) if t == "hist" else photo(q["peer"], q["mid"]) if t == "photo" else {"error": "?"}
        except Exception as e:
            data = {"error": "שגיאה בטלגרם: " + type(e).__name__}
        api({"action": "tgwResult", "rid": q["rid"], "data": json.dumps(data, ensure_ascii=False)})
    if time.time() - last > IDLE or time.time() - T0 > MAXRUN:
        log("bye")
        break
    time.sleep(0.8 if time.time() - last < 60 else 2)
client.disconnect()
