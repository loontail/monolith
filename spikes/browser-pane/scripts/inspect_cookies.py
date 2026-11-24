"""Reads a COPY of the spike pane's own cookie database (never another browser's).

Prints names, hosts and the encryption prefix only; values are neither decrypted nor shown.
Run as: python -I inspect_cookies.py <copy>
"""
import json
import sqlite3
import sys

path = sys.argv[1]
if "cookies-copy-" not in path:
    raise SystemExit("refusing: only the runner's copies of the spike's own store")
db = sqlite3.connect(path)
version = db.execute("select value from meta where key = 'version'").fetchone()
rows = [
    {
        "host": host,
        "name": name,
        "prefix": bytes(enc[:3]).decode("latin-1"),
        "encryptedLen": len(enc),
        "plaintextLen": len(value),
        "persistent": bool(persistent),
        "topFrameSiteKey": top,
    }
    for host, name, value, enc, persistent, top in db.execute(
        "select host_key, name, value, encrypted_value, is_persistent, top_frame_site_key from cookies order by host_key, name"
    )
]
db.close()
print(json.dumps({"version": version and version[0], "rows": rows}))
