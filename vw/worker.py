"""⚡ שרת וידאו חם: מחכה לבקשות וידאו מהבוט ומתחיל לשדר תוך שניות (בלי לחכות שגיטהאב ידליק שרת חדש)."""
import base64, json, os, subprocess, sys, tempfile, time, urllib.request, uuid

cp = {}
try:
    cp = json.load(open(os.environ["GITHUB_EVENT_PATH"])).get("client_payload") or {}
except Exception:
    pass
CB, KEY = cp.get("callback") or os.environ.get("CB", ""), cp.get("key") or os.environ.get("KEY", "")
WID, T0 = uuid.uuid4().hex[:10], time.time()
IDLE, MAXRUN = 30 * 60, 5 * 3600 + 40 * 60


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def api(body):
    body = dict(body, key=KEY)
    for i in range(3):
        try:
            req = urllib.request.Request(CB, data=json.dumps(body).encode(), headers={"Content-Type": "text/plain"})
            return json.loads(urllib.request.urlopen(req, timeout=30).read().decode())
        except Exception as e:
            log("api", body.get("action"), str(e)[:100])
            time.sleep(1.5 * (i + 1))
    return {}


# הקוד של שרת ההורדות (אותו קוד בדיוק) – מגיע דרך הבוט
code = api({"action": "vwCode"}).get("b64")
if not code:
    log("no code"); sys.exit(1)
open("dl.py", "wb").write(base64.b64decode(code))
log("ready", WID)

procs, last_job, hello, handoff = [], time.time(), True, False
while True:
    procs = [p for p in procs if p.poll() is None]
    run = time.time() - T0
    r = api({"action": "vwPoll", "wid": WID, "hello": hello, "old": run > MAXRUN - 15 * 60 and not handoff})
    if r.get("handoff"):
        handoff = True
    hello = False
    if r.get("retire"):
        log("retire – a newer worker took over")
        break
    for job in r.get("jobs") or []:
        f = tempfile.NamedTemporaryFile("w", suffix=".json", delete=False)
        json.dump({"client_payload": job}, f); f.close()
        env = dict(os.environ, Q=str(job.get("query") or ""), MODE=str(job.get("mode") or "relay"), JOB=str(job.get("id") or "vw"),
                   CB=str(job.get("callback") or CB), KEY=str(job.get("key") or KEY), PREFIX="", GITHUB_EVENT_PATH=f.name)
        log("job", job.get("rid"))   # 🔒 המאגר ציבורי – לא כותבים בלוג מה צופים
        procs.append(subprocess.Popen([sys.executable, "dl.py"], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
        last_job = time.time()
    want = (r.get("want") or 0) / 1000
    idle = time.time() - max(last_job, want)
    if not procs and (idle > IDLE or run > MAXRUN):
        log("bye – idle" if idle > IDLE else "bye – max run")
        break
    time.sleep(1.2 if procs or idle < 120 else 2.5)
for p in procs:
    p.wait()
