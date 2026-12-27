#!/usr/bin/env python3
"""Đồng bộ danh sách app từ TV vào app/js/apps.js, kèm icon chính thức.

Trên Tizen, app web không đọc được danh sách Smart Hub (getAppsInfo trả cả trăm app hệ thống ẩn)
cũng như icon của app khác. Script này đọc danh sách thật qua `sdb shell 0 vd_applist` (đúng các app
bạn thấy trong mục Ứng dụng, kèm số lần mở) và tải icon chính thức từ App Store (iTunes Search API).

Mỗi icon được dựng thành ô vuông 376×376 kín mép (hơn gấp đôi ô 160px trên Trang chủ; app tự bo góc): bỏ khung và
viền sáng của ảnh gốc, không kéo giãn, không thêm dải màu hai bên. Việc này làm sẵn trên máy tính để TV không phải
xử lý ảnh lúc chạy. Chạy được trên macOS và Linux; glyph SVG cần rsvg-convert hoặc inkscape (macOS thì
dùng luôn qlmanage có sẵn).

    TV_HOST=<IP TV> tools/.venv/bin/python tools/sync_apps.py            # ghi app/js/apps.js và app/icons/
    TV_HOST=<IP TV> tools/.venv/bin/python tools/sync_apps.py --list     # chỉ in danh sách

Cần Pillow: tools/.venv/bin/pip install pillow
"""
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.parse
import urllib.request

from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
TV_HOST = os.environ.get("TV_HOST", "")
TV = TV_HOST + ":26101"
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from tvdev import need_sdb, sdb_bin  # noqa: E402  (same folder)

SDB = sdb_bin()
ICON_DIR = os.path.join(ROOT, "app", "icons")
CACHE = os.path.join(HERE, ".cache", "icons")
SQUARE = 376   # over twice the Home tile (160px at most); the drawer shows the same file at 152px

# Smart Hub title (regex) -> (App Store search term, seller must contain, app name must contain).
# None = our own glyph in tools/glyphs/<name>.svg (Samsung's built-in apps have no store icon).
ICONS = [
    (r"^youtube$", ("YouTube", "Google", "YouTube")),
    (r"netflix", None),   # the store's iOS 26 artwork has a glossy rim that breaks up on a TV: our own flat N
    (r"prime video", ("Prime Video", "AMZN", "Prime Video")),
    (r"vieon", ("VieON", "VIEON", "VieON")),
    (r"fpt play", ("FPT Play", "FPT", "FPT Play")),
    (r"tv360", ("TV360", "Viettel", "TV360")),
    (r"^vtvgo", ("VTVgo", "Dai Truyen Hinh", "VTVgo")),
    (r"vtv giải trí", ("file", "vtv-giai-tri.png")),   # no longer in any store: our own wordmark
    (r"vtvcab", ("VTVcab ON", "Vietnam Cable", "VTVcab")),
    (r"galaxy play", ("Galaxy Play", "Galaxy Play", "Galaxy Play")),
    (r"mytv", ("MyTV VNPT", "VNPT", "MyTV")),
    # K+ has no entry on purpose: a search for it with no seller to hold it to brought back another app's icon (a
    # football chat app with "K+" in its name). Without a bundled file the tile shows the TV's own artwork for K+
    # (app/js/icons.js, Samsung's cache), or its name. To bundle one, add a line here WITH the seller's name.
    (r"smartthings", ("SmartThings", "Samsung", "SmartThings")),
    (r"^apple tv", ("Apple TV", "Apple", "Apple TV")),
    (r"apple music", ("Apple Music", "Apple", "Apple Music")),
    (r"spotify", ("Spotify", "Spotify", "Spotify")),
    (r"zing mp3", ("Zing MP3", "VNG", "Zing MP3")),
    (r"facebook", ("Facebook", "Meta", "Facebook")),
    (r"^internet$", None),
    (r"^gallery$", None),
    (r"tizenbrew", ("file", "tizenbrew.png")),   # icon taken from TizenBrew's own package
    # TizenTube's own 16:9 artwork is its mark followed by the word "TizenTube": the square is cut around the mark
    # (centre x, centre y, side, and the x where the word begins, all in the 1920×1080 file).
    (r"^tizentube", ("mark", "tizentube.png", (316, 548, 680, 612))),
]
# Smart Hub titles that read badly on a tile.
TITLES = [(r"^tizenbrew", "TizenBrew"), (r"^spotify", "Spotify"), (r"^kplus", "K+"),
          (r"^vtvgo truyền hình", "VTVgo"), (r"^vtv giải trí", "VTV Giải Trí"), (r"^mytv", "MyTV")]
# Store artwork with a light rim baked into its edges (iOS 26 style): the rim is cut off the square.
RIMMED = [r"^apple tv", r"apple music", r"spotify", r"vtvcab", r"zing mp3"]
HIDE = [r"^e-manual$", r"^elegantframe", r"^tizenbrew installer"]


def sdb(*args):
    return subprocess.run([SDB, "-s", TV] + list(args), capture_output=True, text=True, timeout=60).stdout


def tv_apps():
    subprocess.run([SDB, "connect", TV], capture_output=True, timeout=30)
    raw = sdb("shell", "0", "vd_applist")
    apps, cur = [], {}
    for line in raw.splitlines():
        m = re.match(r"-+(\w[\w():,]*)\s*=(.*?)-+$", line.strip())
        if not m:
            continue
        k, v = m.group(1), m.group(2)
        if k == "app_id" and cur:
            apps.append(cur)
            cur = {}
        cur[k] = v
    if cur:
        apps.append(cur)
    return apps


def store_icon(term, seller, name):
    for country in ("vn", "us"):   # some apps (Prime Video) are not in the Vietnamese store
        q = urllib.parse.urlencode({"term": term, "entity": "software", "country": country, "limit": 10})
        with urllib.request.urlopen("https://itunes.apple.com/search?" + q, timeout=20) as r:
            results = json.load(r).get("results", [])
        for res in results:
            if seller.lower() in res.get("sellerName", "").lower() and name.lower() in res.get("trackName", "").lower():
                # mzstatic serves any size: 400px is sharp on a 202px-high tile scaled to 1.1.
                return re.sub(r"/\d+x\d+bb\.\w+$", "/400x400bb.png", res["artworkUrl512"])
    return None


def _diff(a, b):
    return sum(abs(x - y) for x, y in zip(a[:3], b[:3]))


def _save(im, dst):
    im.convert("RGB").resize((SQUARE, SQUARE), Image.LANCZOS).save(dst, "JPEG", quality=90, optimize=True, subsampling=0)


def _own_corners(art, mask):
    """art where mask is white; everywhere else (frame, rim, the outside of rounded corners) the artwork's own
    colour, taken a tenth of the way in from each corner and spread bilinearly, so a flat tile stays flat and a
    gradient keeps running into the corners. The launcher rounds the tile, so little of this is ever seen."""
    S = art.size[0]
    d = S // 10
    four = Image.new("RGB", (2, 2))
    for (cx, cy), xy in zip(((0, 0), (1, 0), (0, 1), (1, 1)), ((d, d), (S - 1 - d, d), (d, S - 1 - d), (S - 1 - d, S - 1 - d))):
        four.putpixel((cx, cy), art.getpixel(xy)[:3])
    out = four.resize((S, S), Image.BILINEAR)
    out.paste(art.convert("RGB"), (0, 0), mask)
    return out


def _rounded(S, inset, radius):
    """Antialiased rounded square with a soft edge."""
    big = 4
    m = Image.new("L", (S * big, S * big), 0)
    ImageDraw.Draw(m).rounded_rectangle((inset * big, inset * big, (S - inset) * big - 1, (S - inset) * big - 1), radius * big, fill=255)
    return m.resize((S, S), Image.LANCZOS).filter(ImageFilter.GaussianBlur(3))


def make_square(src, dst, rimmed=False):
    """Store icon -> full-bleed square tile. Nothing is stretched and no band is added.

    Four kinds of artwork come out of the stores:
      full-bleed square (most iOS icons)                       used as it is;
      iOS 26 style, a light rim along a rounded edge (RIMMED)  the rim band is cut off, its corners take the inner colour;
      a rounded tile on a transparent ground (TizenBrew)       cut to the tile, its corners take the tile's own colour;
      Mac-style, a rounded square inside an opaque frame       cut to the inner square past its bevel, corners likewise.
    """
    S = 400
    im = Image.open(src).convert("RGBA")
    if im.getpixel((2, 2))[3] < 250 and im.getchannel("A").getbbox():
        box = im.getchannel("A").point(lambda a: 255 if a > 250 else 0).getbbox() or im.getchannel("A").getbbox()
        side = max(box[2] - box[0], box[3] - box[1])   # keep the tile square even if its shadow is lopsided
        cx, cy = (box[0] + box[2]) // 2, (box[1] + box[3]) // 2
        im = im.crop((cx - side // 2, cy - side // 2, cx - side // 2 + side, cy - side // 2 + side)).resize((S, S), Image.LANCZOS)
        return _save(_own_corners(im, im.getchannel("A")), dst)
    flat = im.convert("RGB").resize((S, S), Image.LANCZOS)
    if rimmed:
        out = _own_corners(flat, _rounded(S, 16, 88))
        return _save(out.crop((14, 14, S - 14, S - 14)), dst)
    corner = flat.getpixel((2, 2))
    mid = S // 2

    def scan(points):
        for i, xy in enumerate(points):
            if _diff(flat.getpixel(xy), corner) > 45:
                return i
        return 0

    x0 = scan([(x, mid) for x in range(S // 3)])
    x1 = S - 1 - scan([(x, mid) for x in range(S - 1, 2 * S // 3, -1)])
    y0 = scan([(mid, y) for y in range(S // 3)])
    y1 = S - 1 - scan([(mid, y) for y in range(S - 1, 2 * S // 3, -1)])
    # A frame is an even margin on all four sides around a large inner square; a logo that merely
    # differs from the corner colour (YouTube, FPT Play) is not.
    margins = [x0, y0, S - 1 - x1, S - 1 - y1]
    if min(margins) >= 8 and max(margins) - min(margins) <= 8 and x1 - x0 >= 0.7 * S:
        # Cut past the bevel/rim that Mac-style artwork draws just inside its rounded edge.
        inset = int(0.09 * (x1 - x0))
        flat = flat.crop((x0 + inset, y0 + inset, x1 + 1 - inset, y1 + 1 - inset)).resize((S, S), Image.LANCZOS)
        flat = _own_corners(flat, _rounded(S, 0, int(0.16 * S)))
    _save(flat, dst)


def mark_square(src, dst, cx, cy, side, word_x):
    """16:9 artwork made of a mark and then a word, on a background where every row is one colour (a vertical
    gradient): the square around the mark. The strip left of the word moves to the centre and the row's own
    colour continues on both sides, which is exactly what the artwork would show there."""
    im = Image.open(src).convert("RGB")
    y0 = cy - side // 2
    out = im.crop((2, y0, 3, y0 + side)).resize((side, side), Image.NEAREST)
    out.paste(im.crop((0, y0, word_x, y0 + side)), (side // 2 - cx, 0))
    _save(out, dst)


def glyph_png(svg, png):
    """Render a bundled SVG glyph to a 400px PNG with whatever this machine has."""
    d = os.path.dirname(png)
    tries = [
        ["rsvg-convert", "-w", "400", "-h", "400", "-o", png, svg],
        ["inkscape", svg, "--export-type=png", "--export-filename=" + png, "-w", "400", "-h", "400"],
    ]
    for cmd in tries:
        if shutil.which(cmd[0]) and subprocess.run(cmd, capture_output=True, timeout=120).returncode == 0 and os.path.exists(png):
            return
    if shutil.which("qlmanage"):   # macOS Quick Look, always there on a Mac
        subprocess.run(["qlmanage", "-t", "-s", "400", "-o", d, svg], capture_output=True, timeout=60)
        os.replace(os.path.join(d, os.path.basename(svg) + ".png"), png)
        return
    raise RuntimeError("cần rsvg-convert hoặc inkscape để dựng %s" % os.path.basename(svg))


def main():
    if not TV_HOST:
        sys.exit("Lỗi: cần IP của TV trong biến TV_HOST, ví dụ: TV_HOST=192.168.1.20 tools/.venv/bin/python tools/sync_apps.py")
    need_sdb()
    apps = tv_apps()
    if not apps:
        sys.exit("Không đọc được danh sách app — TV có đang bật và kết nối sdb không? (chạy thử: python3 tools/tvdev.py deploy --tv <IP TV>)")
    if "--list" in sys.argv:
        for a in sorted(apps, key=lambda a: -int(a.get("use_count") or 0)):
            print("%5s  %-40s %-16s %s" % (a.get("use_count"), a.get("app_title"), a.get("app_id"), a.get("app_tizen_id")))
        return

    os.makedirs(ICON_DIR, exist_ok=True)
    os.makedirs(CACHE, exist_ok=True)
    out = []
    for a in apps:
        title = a.get("app_title", "")
        low = title.lower()
        if a.get("is_hidden") == "1" or any(re.search(p, low) for p in HIDE):
            continue
        shown = title
        for pattern, nice in TITLES:
            if re.search(pattern, low):
                shown = nice
        entry = {
            "id": a.get("app_tizen_id") or a.get("app_id"),
            "storeId": a.get("app_id"),
            "title": shown,
            "uses": int(a.get("use_count") or 0),
        }
        for pattern, spec in ICONS:
            if not re.search(pattern, low):
                continue
            raw = os.path.join(CACHE, "%s.png" % entry["storeId"])
            if not os.path.exists(raw):
                try:
                    if spec and spec[0] in ("file", "mark"):
                        shutil.copyfile(os.path.join(HERE, "glyphs", spec[1]), raw)
                    elif spec is None:
                        svg = os.path.join(HERE, "glyphs", "%s.svg" % re.sub(r"\W+", "-", low).strip("-"))
                        if os.path.exists(svg):
                            glyph_png(svg, raw)
                    else:
                        url = store_icon(*spec)
                        if url:
                            urllib.request.urlretrieve(url, raw)
                except Exception as e:  # noqa: BLE001 - a missing icon just falls back to the app's name on a tile
                    print("  ! %s: %s" % (title, e))
            if os.path.exists(raw):
                fname = "%s.jpg" % entry["storeId"]
                if spec and spec[0] == "mark":
                    mark_square(raw, os.path.join(ICON_DIR, fname), *spec[2])
                else:
                    make_square(raw, os.path.join(ICON_DIR, fname), any(re.search(p, low) for p in RIMMED))
                entry["icon"] = "icons/" + fname
            break
        out.append(entry)
        print("  %-40s %5d  %s" % (title, entry["uses"], entry.get("icon", "—")))

    out.sort(key=lambda e: -e["uses"])
    with open(os.path.join(ROOT, "app", "js", "apps.js"), "w", encoding="utf-8") as f:
        f.write("// Sinh bởi tools/sync_apps.py: các app trong mục Ứng dụng của TV, nhiều lượt mở nhất trước.\n")
        f.write("window.TV_APPS = " + json.dumps(out, ensure_ascii=False, indent=2) + ";\n")
    print("Đã ghi %d app vào app/js/apps.js" % len(out))


if __name__ == "__main__":
    main()
