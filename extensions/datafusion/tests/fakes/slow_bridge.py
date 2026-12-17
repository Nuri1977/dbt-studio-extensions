"""A stand-in bridge for the tests of runBridge: it answers according to the
request's "mode"."""
import json
import sys
import time

request = json.loads(sys.stdin.read() or "{}")
mode = request.get("mode")
if mode == "echo":
    sys.stdout.write(json.dumps({"ok": True, "request": request}))
elif mode == "sleep":
    time.sleep(60)
    sys.stdout.write(json.dumps({"ok": True}))
elif mode == "garbage":
    sys.stderr.write("something broke\n")
    sys.stdout.write("not json")
