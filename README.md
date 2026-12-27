# ElegantFrame

Màn hình chính cho TV Samsung The Frame: đồng hồ, lịch âm, thời tiết và ứng dụng của bạn trên một tấm hình nền đẹp.

**[Cài lên TV](#cài-lên-tv)** · **[Dùng nhanh](#dùng-nhanh)** · **[English](README.en.md)**

![Trang chủ: đồng hồ, ngày âm, sự kiện sắp tới, thời tiết và hàng ứng dụng](docs/screens/home.jpg)

## Ba trang cạnh nhau

*Lịch* bên trái, *Trang chủ* ở giữa, *Thời tiết* bên phải.

**Lịch** có ngày âm, can chi, tiết khí, giờ hoàng đạo, ngày lễ, sinh nhật người nhà và ngày này năm xưa.

![Lịch tháng với ngày âm, ngày lễ và ngày này năm xưa](docs/screens/calendar.jpg)

**Thời tiết** có 24 giờ tới, 7 ngày tới và chất lượng không khí kèm lời khuyên.

![Thời tiết và chất lượng không khí](docs/screens/weather.jpg)

## Mọi ứng dụng ở một chỗ

Bấm Xuống ở Trang chủ là thấy tất cả ứng dụng trên TV, cùng truyền hình và các cổng HDMI.

![Tất cả ứng dụng và Nguồn vào](docs/screens/drawer.jpg)

| | |
|---|---|
| ![Chọn ứng dụng cho Trang chủ](docs/screens/pick.jpg) Chọn tối đa 7 ứng dụng cho Trang chủ | ![Sắp xếp Trang chủ](docs/screens/arrange-held.jpg) Nhấc lên, dời đi, đặt xuống |
| ![Xem ngày](docs/screens/day-detail.jpg) Xem kỹ một ngày: trực, sao, giờ và hướng xuất hành, mọi chuyện năm xưa | ![Chọn hình nền](docs/screens/gallery.jpg) Hình nền: ảnh Bing mỗi ngày hoặc ảnh gia đình |
| ![Nền đen](docs/screens/home-black.jpg) Hoặc nền đen, thật yên | ![Bảng cài đặt](docs/screens/settings.jpg) Mọi thứ chỉnh được ngay trên TV |
| ![Chủ đề Aero Vista](docs/screens/home-aero.jpg) Chủ đề Aero Vista: kính mờ kiểu Windows Vista. Chọn bằng hình trong *Cài đặt → Giao diện → Chủ đề* | ![Chủ đề Apple TV](docs/screens/home-tvos.jpg) Chủ đề Apple TV: kính mờ trung tính, bo góc lớn |
| ![Chủ đề Cầu vồng](docs/screens/weather-rainbow.jpg) Chủ đề Cầu vồng: dải màu nhòe vào nhau kiểu macOS Big Sur. Bản tối hơn là *Cầu vồng đêm* | ![Chủ đề Crystal Glass](docs/screens/weather-tvosCrystal.jpg) Chủ đề Crystal Glass: kính trong mờ trắng, viền trắng, thấy rõ hình nền |
| ![Chủ đề Kính trong suốt](docs/screens/home-tvosClear.jpg) Chủ đề Kính trong suốt: khung chỉ còn viền kính, hình nền giữ nguyên nét | ![Chủ đề Khung gỗ](docs/screens/weather-rainbowWood.jpg) Chủ đề Khung gỗ: mặt gỗ óc chó trầm trong khung gỗ sồi |

*Ảnh chụp từ bản xem thử trên máy tính, với dữ liệu mẫu. Xem thêm trong [docs/screens](docs/screens/).*

## Dùng nhanh

| Phím | Ở Trang chủ |
|---|---|
| Trái / Phải, OK | chọn và mở ứng dụng; giữ OK để sắp xếp lại hàng |
| Xuống | mở *Tất cả ứng dụng* và *Nguồn vào* |
| Lên, rồi Trái / Phải | sang *Lịch* hoặc *Thời tiết*; Back để quay về |
| Ô *Cài đặt* cuối hàng | hình nền, vị trí thời tiết, ngôn ngữ… |

Phím màu là lối tắt, có chú thích ngay trên màn hình. Trong *Tất cả ứng dụng*:
🔴 chọn ứng dụng cho Trang chủ · 🟡 sắp xếp Trang chủ · 🟢 đổi cách xếp · 🔵 xuống *Nguồn vào*.
Trong *Lịch* và *Thời tiết*: 🔵 đổi chủ đề.

**Cài đặt bằng điện thoại.** Mở *Cài đặt → Điện thoại / máy tính*, quét mã QR bằng điện thoại cùng Wi-Fi
rồi nhập mã PIN trên TV. Từ đó bạn đặt thành phố, sinh nhật, gửi ảnh gia đình, và sao lưu hoặc khôi phục cấu hình bằng
một file. Bạn cũng làm được chủ đề của riêng nhà mình: chọn màu, ảnh cho khung và viền khung, hoặc mở một file chủ đề, xem
thử ngay trên điện thoại rồi mới gửi lên TV ([định dạng file](docs/ky-thuat.md#chủ-đề-riêng)).

![Mã QR và mã PIN để cài đặt bằng điện thoại](docs/screens/setup.jpg)

**Trên The Frame.** Màn hình chính được viết để tự hiện khi bật TV hoặc thoát ứng dụng mà không chen vào Art Mode: chưa
chắc Art Mode đã tắt thì nó không mở. Chi tiết trong [ghi chú kỹ thuật](docs/ky-thuat.md#the-frame-và-art-mode).

## Cài lên TV

Cài bằng **[Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung)**, công cụ miễn phí chạy trên máy tính và điện
thoại. Cần TV Samsung đời 2020 (Tizen 5.5) trở lên.

1. Tải file `ElegantFrame-<phiên bản>.wgt`, loại **không** có chữ `-signed`, ở
   [trang phát hành](https://github.com/alfrededison/ElegantFrame/releases).
2. Làm theo [hướng dẫn của Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung#how-it-works) để bật Developer
   Mode và kết nối TV.
3. Trong Apps2Samsung, chọn cài từ file (install from file), rồi chọn file vừa tải.
4. Trên TV, mở *Ứng dụng → ElegantFrame*.

Cập nhật cũng làm như vậy: cài đè bản mới thì cài đặt và ảnh vẫn còn.

Đã thử trên **The Frame 2022**. Bạn dùng TV đời khác thì xin báo kết quả ở
[Issues](https://github.com/alfrededison/ElegantFrame/issues).

Muốn sửa code, tự đóng gói hoặc gỡ lỗi: [docs/ky-thuat.md](docs/ky-thuat.md).

## Ghi công

**Lấy cảm hứng từ**

- [Nhà Mình](https://github.com/meocong/prj-tv-samsung) (MIT, © 2026 Nguyễn Trọng Hoàng Việt), có dùng mã
- [AeroTizen](https://github.com/helalaou/AeroTizen) (MIT, © 2026 Hamza El Alaoui), có dùng mã
- [Haven](https://github.com/natureglass/haven-tizen-ha) (MIT, © 2026 natureglass): bố cục trang Thời tiết
- [couch-tv](https://github.com/Seagey/couch-tv) (MIT, © 2026 Seagey)

**Dữ liệu và thành phần**

- Thời tiết, chất lượng không khí: [Open-Meteo](https://open-meteo.com) (CC BY 4.0)
- Ngày này năm xưa: Wikipedia (CC BY-SA 4.0), một số mục dịch bằng Google Dịch
- Hình nền: ảnh trong ngày của Bing, © tác giả từng ảnh
- Âm lịch: thuật toán của Hồ Ngọc Đức
- Mã QR: thư viện của Kazuhiko Arase (MIT)
- Phông chữ: Be Vietnam Pro, Bricolage Grotesque (SIL OFL 1.1)
- Cài đặt: [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung)

Tên và biểu tượng ứng dụng là nhãn hiệu của chủ sở hữu tương ứng và không thuộc giấy phép MIT của dự án. ElegantFrame là
dự án độc lập, không liên kết với Samsung hay hãng nào có ứng dụng xuất hiện ở đây. Danh sách đầy đủ: [NOTICE](NOTICE).

## Giấy phép

[MIT](LICENSE)
