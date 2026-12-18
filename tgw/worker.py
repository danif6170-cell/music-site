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


XOR = bytes(b ^ 0x5A for b in range(256))
VIDS = []


def video(peer, mid, relay):
    """🎬 צפייה ישירה: מורידים את הסרטון מטלגרם, וממירים לקטעים קצרים בקצב צפייה – נשלחים לנגן השידור באתר."""
    import subprocess, tempfile, threading, glob
    m = client.get_messages(ent(peer), ids=int(mid))
    if not m or not (m.video or m.document):
        api({"action": "relayEnd", "rid": relay, "error": "אין סרטון בהודעה"}); return {"error": "אין סרטון"}
    d = tempfile.mkdtemp(prefix="tv-")
    src = client.download_media(m, file=os.path.join(d, "src"))   # מהיר (רשת של גיטהאב)
    if not src:
        api({"action": "relayEnd", "rid": relay, "error": "ההורדה נכשלה"}); return {"error": "ההורדה נכשלה"}
    ff = subprocess.Popen(["ffmpeg", "-loglevel", "quiet", "-y", "-readrate", "1", "-readrate_initial_burst", "8", "-i", src,
                           "-vf", "scale=-2:'min(480,ih)'", "-c:v", "libx264", "-preset", "veryfast", "-g", "48",
                           "-force_key_frames", "expr:gte(t,n_forced*2)", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "96k", "-ac", "2",
                           "-f", "hls", "-hls_time", "2", "-hls_list_size", "0", "-hls_segment_filename", os.path.join(d, "s%05d.ts"),
                           os.path.join(d, "v.m3u8")], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def sender():
        sent, n, dur = set(), 0, 2.0
        while True:
            done = ff.poll() is not None
            try:
                lines = open(os.path.join(d, "v.m3u8")).read().splitlines()
            except OSError:
                lines = []
            for line in lines:
                if line.startswith("#EXTINF:"):
                    try:
                        dur = float(line[8:].split(",")[0])
                    except ValueError:
                        pass
                elif line.endswith(".ts") and line not in sent:
                    sent.add(line)
                    data = open(os.path.join(d, line), "rb").read().translate(XOR)
                    r = api({"action": "relaySeg", "rid": relay, "n": n, "dur": round(dur, 2), "x": base64.b64encode(data).decode()})
                    n += 1
                    if r.get("stop"):
                        ff.kill(); return
            if done:
                api({"action": "relayEnd", "rid": relay, "error": "ended" if n else "לא הצלחתי לנגן את הסרטון"})
                return
            time.sleep(1)
    t = threading.Thread(target=sender, daemon=True); t.start(); VIDS.append(t)
    return {"ok": True}


def join_invite(link):
    """🔗 קישור הזמנה לערוץ/קבוצה פרטיים (t.me/+hash): בודקים, ואם צריך מצטרפים, ומחזירים את הערוץ."""
    from telethon.tl.functions.messages import ImportChatInviteRequest, CheckChatInviteRequest
    from telethon.tl.types import ChatInviteAlready, ChatInvitePeek
    h = str(link).strip().rstrip("/").split("/")[-1].lstrip("+")
    try:
        inv = client(CheckChatInviteRequest(h))
    except Exception:
        raise RuntimeError("קישור ההזמנה לא תקין או פג")
    chat = getattr(inv, "chat", None)
    if chat is None and not isinstance(inv, (ChatInviteAlready, ChatInvitePeek)):
        chat = client(ImportChatInviteRequest(h)).chats[0]
    if chat is None:
        raise RuntimeError("לא הצלחתי להיכנס לערוץ")
    ENT[chat.id] = chat
    return {"id": chat.id, "title": getattr(chat, "title", ""), "u": getattr(chat, "username", "") or "",
            "kind": "channel" if getattr(chat, "broadcast", False) else "group"}


last, hello = time.time(), False
while True:
    r = api({"action": "tgwPoll", "wid": WID})
    if r.get("retire"):
        break
    for q in r.get("reqs") or []:
        last = time.time()
        try:
            t = q.get("t")
            data = channels() if t == "dialogs" else search(q.get("q") or "") if t == "search" else hist(q["peer"], q.get("before")) if t == "hist" else photo(q["peer"], q["mid"]) if t == "photo" else video(q["peer"], q["mid"], q.get("relay")) if t == "video" else join_invite(q.get("invite")) if t == "join" else {"error": "?"}
        except Exception as e:
            data = {"error": "שגיאה בטלגרם: " + type(e).__name__}
        api({"action": "tgwResult", "rid": q["rid"], "data": json.dumps(data, ensure_ascii=False)})
    VIDS[:] = [v for v in VIDS if v.is_alive()]
    if VIDS:
        last = time.time()   # סרטון בשידור – לא נכבים
    if time.time() - last > IDLE or time.time() - T0 > MAXRUN:
        log("bye")
        break
    time.sleep(0.8 if time.time() - last < 60 else 2)
client.disconnect()
