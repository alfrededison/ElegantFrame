#!/usr/bin/env python3
"""Điều khiển TV Samsung qua mạng (cổng 8002, lần đầu TV hỏi "Cho phép" — bấm Cho phép).

    export TV_HOST=<IP TV>
    tools/.venv/bin/python tools/tv.py info
    tools/.venv/bin/python tools/tv.py apps                 # app đã cài: id, tên, đường dẫn icon
    tools/.venv/bin/python tools/tv.py key KEY_HOME KEY_RIGHT KEY_ENTER
    tools/.venv/bin/python tools/tv.py launch 111299001912
    tools/.venv/bin/python tools/tv.py power                # bật/tắt (KEY_POWER)

Cài thư viện: python3 tools/tvdev.py setup, hoặc
python3 -m venv tools/.venv && tools/.venv/bin/pip install samsungtvws websocket-client
"""
import json
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
TOKEN = os.path.join(HERE, ".tv-token")
NAME_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".tv-name")
# The name the TV shows when asking to allow this remote; kept per machine so an existing pairing keeps working.
NAME = open(NAME_FILE, encoding="utf-8").read().strip() if os.path.exists(NAME_FILE) else "ElegantFrame"


def tv():
    host = os.environ.get("TV_HOST")
    if not host:
        sys.exit("Lỗi: cần IP của TV trong biến TV_HOST, ví dụ: TV_HOST=192.168.1.20 tools/.venv/bin/python tools/tv.py info")
    try:
        import samsungtvws.connection as conn
        from samsungtvws import SamsungTVWS
    except ImportError:
        sys.exit("Lỗi: thiếu thư viện samsungtvws. Chạy python3 tools/tvdev.py setup rồi dùng tools/.venv/bin/python,"
                 " hoặc: pip install samsungtvws websocket-client")
    # 2020 sets send touch events before ms.channel.connect; the library would treat them as a failure.
    conn.IGNORE_EVENTS_AT_STARTUP = tuple(conn.IGNORE_EVENTS_AT_STARTUP) + ("ms.remote.touchDisable", "ms.remote.touchEnable")
    return SamsungTVWS(host=host, port=8002, token_file=TOKEN, name=NAME, timeout=30)


def emit(remote, event, data=None):
    """Send an ms.channel.emit event to the TV host and return the first reply for that event."""
    remote._ws_send({"method": "ms.channel.emit", "params": {"event": event, "to": "host", "data": data or ""}})
    deadline = time.time() + 15
    while time.time() < deadline:
        msg = json.loads(remote.connection.recv())
        if msg.get("event") == event:
            return msg
        if msg.get("event") == "ms.error":
            raise RuntimeError(msg)
    raise TimeoutError(event)


def installed(remote):
    msg = emit(remote, "ed.installedApp.get")
    return msg.get("data", {}).get("data", [])


def cmd_apps():
    r = tv()
    r.open()
    for a in installed(r):
        print(f'{a.get("appId", ""):36} {a.get("name", ""):36} {a.get("icon", "")}')


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return
    c = sys.argv[1]
    if c == "info":
        print(json.dumps(tv().rest_device_info(), indent=2, ensure_ascii=False))
    elif c == "apps":
        cmd_apps()
    elif c == "key":
        r = tv()
        for k in sys.argv[2:]:
            if k.startswith("wait"):
                time.sleep(float(k[4:] or 1))
                continue
            r.send_key(k)
            time.sleep(float(os.environ.get("KEY_DELAY", "0.8")))
    elif c == "launch":
        tv().rest_app_run(sys.argv[2])
    elif c == "power":
        tv().send_key("KEY_POWER")
    else:
        print(__doc__)


if __name__ == "__main__":
    main()
