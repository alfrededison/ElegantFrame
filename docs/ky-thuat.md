# Ghi chú kỹ thuật

Dành cho người muốn hiểu app chạy thế nào trên TV, gỡ lỗi hoặc sửa code. Chỉ muốn dùng app thì [README](../README.md) là
đủ.

- [App gồm gì](#app-gồm-gì)
- [The Frame và Art Mode](#the-frame-và-art-mode)
- [TV đã thử](#tv-đã-thử)
- [Gói cài và chứng chỉ](#gói-cài-và-chứng-chỉ)
- [Gỡ lỗi bằng trang /status](#gỡ-lỗi-bằng-trang-status)
- [Cài đặt bằng điện thoại: cổng 8702 và mã PIN](#cài-đặt-bằng-điện-thoại-cổng-8702-và-mã-pin)
- [TV liên lạc với đâu](#tv-liên-lạc-với-đâu)
- [Giới hạn của TV Samsung](#giới-hạn-của-tv-samsung)
- [Phát triển](#phát-triển)

## App gồm gì

Một app web Tizen, không có bước build: thư mục `app/` được đóng gói nguyên như thế.

- **Trang** (`app/index.html`, `app/js/`, `app/css/`) chạy trên Chromium của TV.
- **Dịch vụ nền** (`app/service/watch.js`) chạy trên Node của TV. Nó đưa màn hình chính trở lại khi bạn thoát một ứng
  dụng, đóng ứng dụng chạy ẩn quá lâu, đo CPU và RAM của TV, và phục vụ trang cài đặt cho điện thoại ở cổng 8702.

Khi một ứng dụng đang mở, dịch vụ hỏi TV 0,3 giây một lần xem ứng dụng đó còn hiện không. Ứng dụng tắt hẳn, hoặc khuất
quá 1,2 giây (The Frame: 1,5 giây), được coi là đã thoát.

Danh sách ứng dụng được đọc lại khi màn hình chính hiện lại, khi mở *Tất cả ứng dụng*, và ngay khi TV báo có ứng dụng vừa cài,
cập nhật hay gỡ (`tizen.package.setPackageInfoEventListener`).

## The Frame và Art Mode

Ở Art Mode, màn hình chính "khuất" y như khi một ứng dụng khác đang hiện. Mở nó lên lúc đó là kéo TV ra khỏi Art Mode,
nên dịch vụ nền theo các quy tắc sau:

1. **Nhận biết TV.** Đọc `device.FrameTVSupport` ở `http://127.0.0.1:8001/api/v2/`. TV chưa trả lời thì không mở gì.
2. **Lần mở nào cũng phải kiểm tra.** Nguồn đọc được `on` hai lần liền, TV trả lời Art Mode là `off` (kênh
   `com.samsung.art-app`), không ứng dụng nào khác đang hiện, rồi đọc nguồn và hỏi Art Mode thêm một lần nữa.
3. **Không biết thì không mở.** TV im lặng, mất kết nối hay trả lời lạ đều tính là không được mở. Câu trả lời cũ không
   được dùng lại.
4. **Bấm nút nguồn để vào Art Mode:** dừng mọi việc đang làm dở.
5. **Art Mode vừa tắt khi TV đang bật** được coi như vừa bật TV: đưa màn hình chính lên, trừ khi bạn đang xem một ứng
   dụng.
6. **Lệnh mở bị TV bỏ qua** được thử lại sau 3 giây, nhiều nhất 3 lần, lần nào cũng kiểm tra lại từ đầu.
7. **Trong lúc Art Mode bật:** không dò và không đóng ứng dụng nào.

*Cài đặt → TV và Art Mode → The Frame: chờ hết Art Mode* (`frameGuard`, mặc định Bật) là công tắc của các quy tắc này.
Chỉ tắt khi TV không bao giờ trả lời về Art Mode, tức là `/status` cứ hiện `"art": "unknown"` và màn hình chính không bao
giờ tự lên.
**Khi tắt, dịch vụ có thể kéo TV ra khỏi Art Mode.**

## TV đã thử

App được thử trên **The Frame 2022** trong suốt quá trình phát triển. Code nhắm tới Tizen 5.5 (đời 2020) trở lên; TV
Samsung không phải The Frame thì dùng app như một màn hình chính bình thường, không qua các bước kiểm tra Art Mode.

Trên TV đời khác, nếu chuyển trang bị giật thì thử *Cài đặt → Giao diện → Chuyển trang → Mờ dần*. Khi báo lỗi ở
[Issues](https://github.com/alfrededison/ElegantFrame/issues), xin kèm đời TV và nội dung trang `/status`.

## Gói cài và chứng chỉ

Mỗi bản phát hành có một file `ElegantFrame-<phiên bản>.wgt` chưa ký. Apps2Samsung ký file bằng chứng chỉ của bạn lúc
cài, nên bản sau cài đè được.

- **File `-signed` ở các bản 1.0.0 đến 1.2.0:** từ 1.3.0 không còn. Chứng chỉ gốc trong Tizen Studio (*Tizen Developers
  CA*) hết hạn ngày 1/1/2027, nên lệnh `tizen certificate` không tạo được chứng chỉ ký nữa.
- **"Author certificate not match":** app trên TV được ký bằng chứng chỉ khác. Phải gỡ rồi cài lại, và mất cài đặt cùng
  ảnh đã gửi. Trước khi gỡ, tải file sao lưu ở [trang cài đặt bằng điện thoại](#cài-đặt-bằng-điện-thoại-cổng-8702-và-mã-pin)
  để khôi phục sau; ảnh gia đình thì gửi lại, hoặc dùng `tvdev.py backup`.
- **Cấp Partner:** TV chỉ cho dịch vụ nền chạy lúc khởi động khi app được ký bằng chứng chỉ Samsung cấp Partner. Đây là
  ghi nhận từ TV Samsung đời 2020; trên The Frame 2022 chưa thử rút điện rồi cắm lại.
- **Có bản mới:** mỗi lần mở hay quay về màn hình chính (cách nhau ít nhất 10 phút, hoặc 1 phút nếu lần trước lỗi), app so
  phiên bản của mình với bản phát hành mới nhất trên GitHub. Có bản mới thì ô *Cài đặt* ở Trang chủ mang nhãn *Bản mới*
  tới khi cài xong; số phiên bản và cách cài ở *Cài đặt → Thông tin*.
- **Gỡ app:** *Ứng dụng → ⚙ → ElegantFrame → Xóa*.

## Gỡ lỗi bằng trang /status

Mở `http://<IP TV>:8702/status` trên máy cùng mạng. Trang này không nêu tên ứng dụng nào; thêm `?pin=<mã PIN>` (mã hiện ở
*Cài đặt → Điện thoại / máy tính*) để xem đầy đủ.

| Hiện tượng | Xem gì |
|---|---|
| Trang không mở được | Dịch vụ nền không chạy. Mở ElegantFrame trên TV một lần. |
| Không tự lên trên The Frame | `frame` phải là `true`. `art` cứ `unknown` thì đọc `artWhy`, rồi xem [phần Art Mode](#the-frame-và-art-mode). |
| Thoát ứng dụng mà không về màn hình chính | `returnHome` có `true` không, `watching` có phải `null` ngay sau khi mở ứng dụng không, `dropped` có ghi ứng dụng đó không. |
| Rút điện, bật lại mà không tự lên | `since` và `tvUptimeS` cho biết TV có chạy dịch vụ lúc khởi động không. |
| TV lag, hoặc màn hình chính báo *TV đang bận* | `cpuHigh`: những lúc CPU cao gần đây. `load`: CPU và RAM lúc này, phút nặng nhất trong 1 giờ qua. Cũng có ở *Cài đặt → Thông tin → CPU và RAM*. |
| TV báo không lưu được ảnh hay chủ đề | `received.lost`: cái gì, lúc nào, vì sao. *TV hết chỗ*: gỡ bớt ứng dụng, hoặc bấm *Xóa hết ảnh gia đình trên TV* ở trang cài đặt (không xóa lẻ từng ảnh được), rồi gửi lại. *đã đủ 4 chủ đề riêng* hay *hết chỗ lưu cài đặt*: xóa bớt một chủ đề riêng rồi gửi lại. |
| Điện thoại không mở được trang cài đặt | `setupReady` là `false`: mở màn hình chính trên TV một lần rồi tải lại. |

| Trường | Nghĩa |
|---|---|
| `since`, `tvUptimeS` | dịch vụ chạy từ lúc nào; TV đã chạy bao nhiêu giây |
| `power`, `powerOnReads` | trạng thái nguồn; số lần liền nhau đọc được `on` |
| `frame` | `true`: The Frame · `false`: TV khác · `null`: TV chưa trả lời |
| `art`, `artAgeS`, `artWhy` | Art Mode `on` / `off` / `unknown`; ghi nhận bao nhiêu giây trước; vì sao biết hoặc không biết |
| `frameGuard`, `returnHome`, `closeAfterMin` | ba cài đặt mà dịch vụ dùng (`closeAfterMin` là `0`: không đóng ứng dụng chạy ẩn) |
| `watching`, `watchingSeen` | ứng dụng đang được canh; nó đã từng hiện lên chưa |
| `dropped` | lần canh gần nhất bị bỏ vì TV không biết ứng dụng đó |
| `load` | của cả TV, đo 5 giây một lần: `cpu` là % CPU bận, `ram.percent` là % RAM ứng dụng không còn dùng được. `cpuPeak`, `ramPeak`: phút có trung bình cao nhất trong 1 giờ qua, cách đây bao nhiêu phút (`agoMin`), ứng dụng nào mở lâu nhất trong phút đó (`app`; `null`: phần lớn phút đó dịch vụ không biết ứng dụng nào đang mở). `null`: chưa đủ số liệu, hoặc TV không cho đọc (có ghi trong `log`) |
| `cpuHigh` | những lúc màn hình chính báo *TV đang bận*: `now` là lúc này (`null`: không), `last` là 10 lần gần nhất, mỗi lần kéo dài bao nhiêu giây (`seconds`), cao nhất bao nhiêu % (`percent`), có phải lúc màn hình chính vừa mở không (`starting`). Báo khi CPU từ 80% trở lên trong 2 lần đo liền (khoảng 10 giây; màn hình chính vừa mở chưa tới 1 phút thì 1 lần là đủ), hết khi xuống dưới 60% trong 2 lần đo liền |
| `knownApps` | số mã ứng dụng dịch vụ biết. Một ứng dụng có thể có nhiều mã |
| `inbox`, `setupReady`, `paired` | số mục điện thoại đã gửi đang chờ; trang cài đặt và mã PIN đã sẵn sàng chưa; đã nhận mã riêng của màn hình chính chưa |
| `received` | `last`: lần gần nhất TV lưu được thứ điện thoại gửi, gồm những gì. `lost`: 10 lần không lưu được gần nhất, kèm lý do (`why`); mỗi lần cũng có một dòng trong `log`. TV thử lại hơn một phút rồi mới bỏ một ảnh, trong lúc đó ảnh còn nằm ở `inbox`. Chỉ có loại và số lượng, không có tên. Dịch vụ khởi động lại thì mất |
| `full`, `log` | địa chỉ có kèm mã PIN đúng không; 40 việc gần nhất |

## Cài đặt bằng điện thoại: cổng 8702 và mã PIN

- Trang chạy ngay trên TV, qua HTTP không mã hóa, và chỉ mở bằng địa chỉ IP trong mạng nhà. **Đừng mở cổng 8702 ra
  internet.**
- Mã PIN 6 số tạo một lần cho mỗi TV. Nhập sai 5 lần từ một máy (hoặc 20 lần tính chung) thì khóa 30 giây; mỗi lần sau
  lâu gấp đôi, nhiều nhất 1 giờ. Mã này chỉ ngăn người cùng mạng sửa bừa, không phải lớp bảo mật mạnh.
- Khi điện thoại đang gửi, màn hình chính hiện *Đang nhận và xử lý dữ liệu…* với vòng xoay (ở những màn hình không có
  chỗ trống phía trên thì chỉ có vòng xoay, trong lề phải), tới khi lưu xong thì báo *Đã nhận: …*. Trang giữ sẵn một câu
  hỏi `GET /api/local/arrivals` ở dịch vụ nền, có gì mới thì dịch vụ trả lời ngay. Điện thoại ngừng gửi 2 giây thì trang
  lấy về, mỗi lần khoảng 4 MB; lượt hỏi 20 giây một lần vẫn chạy, nên gửi nhiều ảnh thì TV có thể báo *Đã nhận* vài lần.
  Đang mở ứng dụng khác thì không hiện gì, về màn hình chính mới lấy. Không lưu được thì TV chỉ báo ngắn gọn, lý do nằm
  trong [`/status`](#gỡ-lỗi-bằng-trang-status).
- Ảnh được thu nhỏ còn 1920×1080 trên điện thoại trước khi gửi. TV giữ nhiều nhất 60 ảnh, ảnh cũ nhất nhường chỗ.
- Trang web (nhiều nhất 20) là một ô trong *Tất cả ứng dụng*, xếp và đưa ra Trang chủ như ứng dụng. Mở nó là mở trình duyệt
  của TV (`org.tizen.browser`) ở địa chỉ đó, và dịch vụ nền canh trình duyệt như mọi ứng dụng khác. Biểu tượng lấy từ
  `/apple-touch-icon.png`, rồi `/favicon.ico` của chính trang đó; không có hoặc quá nhỏ thì ô hiện tên, và
  được hỏi lại khi về màn hình chính hay mở *Tất cả ứng dụng* (cách nhau ít nhất một phút). Địa chỉ gõ thiếu `http://` thì
  là `https://`, riêng địa chỉ IP và tên `.local` là `http://`; tên trơn như `nas` thì phải gõ đủ `http://nas/`. Sửa địa chỉ
  của một trang thì trang giữ nguyên chỗ trên Trang chủ.
- Những gì TV chưa kịp nhận vẫn có trong `GET /api/state` (dịch vụ nền ghép phần đang chờ vào), nên tải lại trang trên điện
  thoại rồi lưu tiếp không làm mất lần lưu trước.
- File sao lưu (JSON) tải từ trang này giữ cài đặt, hàng ứng dụng ở Trang chủ, thành phố, sinh nhật, trang web và chủ đề riêng (kèm
  ảnh của chúng); không có ảnh gia đình và mã PIN. Khôi phục thì thay toàn bộ những mục đó, ảnh trên TV giữ nguyên, rồi
  màn hình chính tự tải lại. File không nói gì về trang web hay chủ đề riêng (bản cũ, hoặc TV chưa từng đặt trang web) thì không đụng tới những thứ đó trên TV. Cần cả ảnh gia
  đình thì dùng `tvdev.py backup` (hai loại file không dùng lẫn cho nhau).
- Chủ đề riêng cũng làm ở trang này, xem [bên dưới](#chủ-đề-riêng).

### Chủ đề riêng

Mục *Chủ đề riêng* mở trình sửa thành một trang phủ kín màn hình, có bản xem thử: một khung chứa Lịch, Trang chủ và Thời
tiết, vẽ bằng chính các file CSS của TV. Mở một file chủ đề cũng chỉ là xem thử; TV chỉ đổi khi bấm *Gửi lên TV*. TV giữ
nhiều nhất 4 chủ đề riêng, hiện sau 8 chủ đề có sẵn trong *Cài đặt → Giao diện → Chủ đề*. File chủ đề là JSON, chỉ có giá
trị, không có CSS. Có sẵn một file mẫu: [cam-thach.json](themes/cam-thach.json).

```json
{ "app": "ElegantFrame", "type": "theme", "v": 1,
  "name": "Gỗ sáng", "base": "picture",
  "colors": { "ink": "#1C140E", "iv": "#F8F1E7", "gold": "#EBCB8B", "focus": "#F8F1E7" },
  "tint": 0.25, "corner": 16,
  "frame": { "color": "#D6B286", "width": 9 },
  "picture": "data:image/jpeg;base64,…" }
```

| Trường | Ý nghĩa |
|---|---|
| `name` | tên, nhiều nhất 15 ký tự (vừa chỗ dưới ô chủ đề trên TV), dài hơn thì bị cắt |
| `base` | kiểu nền: `classic`, `aero`, `tvos`, `tvosCrystal`, `tvosClear`, hoặc `picture` (khung là một ảnh, như *Khung gỗ*) |
| `colors` | `ink` nền khung, `iv` chữ, `gold` màu nhấn, `focus` chỗ remote đang đứng; dạng `#RRGGBB`. Chữ phải sáng hơn nền khung rõ rệt |
| `tint` | nền khung đậm nhạt, tới 0.95; mỗi kiểu nền có mức thấp nhất riêng |
| `corner` | bo góc, 0 đến 44px |
| `frame` | viền khung, dày 0 đến 12px; `null` là không có |
| `picture` | chỉ với `base: "picture"`: ảnh nằm ngay trong file, không nhận đường dẫn. Điện thoại vẽ lại ảnh thành JPEG 960×540, làm tối chỗ quá sáng, không quá khoảng 100 KB |

Trường nào thiếu hoặc sai thì lấy theo kiểu nền. Cả điện thoại lẫn TV đều đọc file bằng `app/js/customtheme.js`; TV kiểm tra
lại mọi giá trị trước khi lưu.

## TV liên lạc với đâu

App không có máy chủ riêng, không cần tài khoản và không gửi số liệu sử dụng.

| Nơi | Để làm gì | Gửi đi |
|---|---|---|
| `api.open-meteo.com`, `air-quality-api.open-meteo.com` | thời tiết, chất lượng không khí | tọa độ nơi đã chọn |
| `geocoding-api.open-meteo.com` | tìm thành phố (từ điện thoại) | tên đang gõ |
| `www.bing.com` | hình nền | không gì thêm |
| `vi.wikipedia.org`, `en.wikipedia.org` | ngày này năm xưa | ngày đang xem |
| `translate.googleapis.com` | dịch các mục lấy từ Wikipedia tiếng Anh | chính các mục đó |
| `api.github.com` | hỏi có bản mới không | tên kho mã |
| các trang web bạn tự thêm | biểu tượng của ô | không gì thêm |

Sinh nhật, ảnh và cài đặt chỉ nằm trên TV. Muốn TV không hỏi GitHub thì để `repo: ''` trong `app/config.js` rồi tự đóng
gói.

## Giới hạn của TV Samsung

- Nút Home luôn mở thanh Home của Samsung; không app nào thay được.
- Developer Mode không cho quyền root, nên không tắt được dịch vụ hệ thống.
- Developer Mode có thể tự tắt sau khi TV cập nhật phần mềm. Bật lại trước khi cài bản mới.
- App không đọc được danh sách "xem tiếp" của YouTube, Netflix.

## Phát triển

Cần Python 3.9+ và Node.js 18+. Trên Windows thay `python3` bằng `py`.

**Không cần TV**

| Lệnh | Làm gì |
|---|---|
| `python3 tools/preview.py 8765` | xem thử ở `http://localhost:8765` |
| `node --test tests/*.test.js` | toàn bộ test |
| `python3 tools/tvdev.py check` | tìm cú pháp, hàm và CSS quá mới cho TV |
| `python3 tools/tvdev.py pack` | tạo `dist/ElegantFrame-<phiên bản>.wgt` chưa ký |
| `node tools/walk.js http://127.0.0.1:8765` | đi hết các đường điều hướng bằng phím thật |
| `node tools/shots.js http://127.0.0.1:8765` | chụp lại mọi ảnh trong `docs/screens/` |

Trên trình duyệt: mũi tên, Enter = OK, Esc = Back, R G Y B = phím màu, PageUp / PageDown = CH+ / CH−. `walk.js` và
`shots.js` cần [Playwright](https://playwright.dev) và `preview.py` đang chạy.

**Cần TV** (thêm `--tv <IP TV>`, hoặc đặt biến `TV_HOST`; Host PC IP trên TV là IP của máy chạy lệnh)

| Lệnh | Làm gì |
|---|---|
| `python3 tools/tvdev.py setup` | một lần: tải Tizen Studio CLI (khoảng 280 MB), tạo chứng chỉ Tizen thường |
| `python3 tools/tvdev.py deploy` | kiểm tra, đóng gói, ký, cài và mở app |
| `python3 tools/tvdev.py partner` | chuyển sang ký bằng chứng chỉ Partner; chạy `apps2samsung-cli cert --tv <IP TV> --partner --prepare` trước |
| `python3 tools/tvdev.py debug` | mở app ở chế độ debug (cổng 9333), dùng với `tools/inspect.js` |
| `python3 tools/tvdev.py backup` | chép cài đặt và ảnh trên TV về `backup/` (không lên Git) |
| `python3 tools/tvdev.py restore <file>` | trả lại bản sao lưu đó sau khi cài lại app |

**Ràng buộc**

- Trang phải chạy trên **Chromium 69** (Tizen 5.5): script viết kiểu ES5, cú pháp tối đa ES2018, không có `fetch`, `?.`,
  `??`, `replaceAll`. CSS không có `gap` trong flex, `inset`, `aspect-ratio`, `backdrop-filter`, `clamp()`. Chỉ chuyển
  động bằng `transform` và `opacity`.
- Dịch vụ nền phải chạy trên **Node 4**: ES5 và CommonJS.
- Bố cục cố định 1920×1080, chữ không nhỏ hơn 22px.
- Chữ trên màn hình viết bằng tiếng Việt trong `T('…')`, có bản tiếng Anh trong `app/js/i18n-en.js`.
- Dữ liệu từ ngoài (tên ứng dụng, sự kiện, thành phố) chỉ đưa vào trang bằng `textContent` hoặc `Core.esc`.

**Chủ đề** (`settings.theme`) nằm trong `app/css/themes.css`, là thuộc tính `data-theme` trên `<html>`. Thêm một chủ đề:
một khối biến màu trong file đó (danh sách biến ở đầu `base.css`), một lựa chọn trong `lookPage` của `settings.js` và bản
tiếng Anh của lời giải thích; xem thử mọi màn hình bằng `node tools/shots.js http://127.0.0.1:8765 --out <thư mục> --theme
<tên>`. Kính mờ của Aero Vista, Crystal Glass và Apple TV không dùng `backdrop-filter`: `wall.js` làm mờ hình nền một lần cho mỗi ảnh (độ
mờ của từng chủ đề nằm trong `GLASS`; kính trong thì thêm `CALM`, độ sáng tối đa sau chữ trắng), và mỗi tấm kính vẽ đúng phần nằm sau nó, nên dời một tấm kính thì phải sửa `--gx`,
`--gy` của nó. Kính trong suốt không cần bản mờ: hình nền thật hiện qua khung, chữ trắng tự có bóng.

Chủ đề riêng (gửi từ điện thoại, xem [Chủ đề riêng](#chủ-đề-riêng)) mang `data-theme` của kiểu nền nó chọn, thêm `data-custom`;
`customtheme.js` tính các biến màu từ vài giá trị của nó và đặt vào `style` của `<html>`. Vì vậy màu nào viết thẳng trong
`themes.css` thì chủ đề riêng không đổi được: hãy dùng biến, hoặc thêm luật vào phần cuối file đó. Trang cài đặt chỉ là một
file HTML, nên `profile.js` ghép `customtheme.js` và CSS của TV vào trước khi giao cho dịch vụ nền.

**Cấu hình mặc định** nằm trong `app/config.js`. Cài đặt của từng nhà thì đặt trên TV hoặc bằng điện thoại, đừng ghi vào
file đó.

**Biểu tượng của app.** Bản vẽ gốc là `tools/icon/icon.svg`. Sửa xong thì xuất ra `app/icon-home.png` (512×423):

```bash
node -e "require('./tools/walk.js').findPlaywright().chromium.launch().then(async b=>{const p=await b.newPage({viewport:{width:512,height:423}});await p.goto('file://'+require('path').resolve('tools/icon/icon.svg'));await p.screenshot({path:'app/icon-home.png'});await b.close()})"
```

**Phát hành.** Sửa `version` trong `app/config.xml` rồi đẩy tag `v<phiên bản>` trùng với nó.
[release.yml](../.github/workflows/release.yml) chạy test, đóng gói và gắn file `.wgt` vào GitHub Release; tag lệch phiên
bản thì dừng ngay.
