// Cấu hình mặc định; phần lớn chỉnh được ngay trên TV hoặc bằng điện thoại.
window.CONFIG = {
  // Thời tiết và chất lượng không khí (Open-Meteo, không cần API key). Đổi được trong Cài đặt → Thời tiết.
  location: { name: 'Hà Nội (Hoàn Kiếm)', latitude: 21.03, longitude: 105.85, timezone: 'Asia/Bangkok' },
  locations: [
    { name: 'Hà Nội (Hoàn Kiếm)', latitude: 21.03, longitude: 105.85, timezone: 'Asia/Bangkok' },
    { name: 'TP. Hồ Chí Minh', latitude: 10.78, longitude: 106.70, timezone: 'Asia/Bangkok' },
    { name: 'Đà Nẵng', latitude: 16.05, longitude: 108.21, timezone: 'Asia/Bangkok' }
  ],

  // Hàng ứng dụng ở Trang chủ lúc mới cài: khớp app có đúng `id`, không thì app đầu tiên có tên (không dấu) chứa
  // `match`. `title` đổi tên hiển thị, `skipIf` bỏ qua mục khi có app khác.
  dock: [
    { match: ['vtvgo'], id: 'OxWOiJOOyr.vtv' },      // VTVgo Truyền hình số Quốc gia (bản mới)
    { match: ['youtube'], id: '9Ur5IzDKqV.TizenYouTube' },   // YouTube gốc; TizenTube (nếu cài thêm) là một ô riêng
    { match: ['netflix'] },
    { match: ['vieon'] }
  ],

  // Không bao giờ hiện, ở Trang chủ lẫn trong Tất cả ứng dụng (khớp đầu tên, không dấu).
  hidden: ['e-manual', 'puppy rescue', 'jumpoon', 'tarmac race', 'pink panther'],
  hiddenIds: ['3202106023989'],   // VTVGo 2021, bản cũ trùng với VTVgo mới

  // Ba tranh mẫu; ảnh gia đình gửi từ điện thoại được thêm vào đây.
  familyPhotos: ['img/sample/1.jpg', 'img/sample/2.jpg', 'img/sample/3.jpg'],

  // Tên riêng cho cổng vào trong hàng Nguồn vào, ví dụ { 'HDMI 1': 'Đầu thu', 'HDMI 2': 'PS5' }.
  inputNames: {},

  // Repo GitHub để báo khi có bản mới (hỏi mỗi lần mở màn hình chính, cách nhau ít nhất 10 phút, hoặc 1 phút nếu lần trước lỗi). Để trống: không hỏi.
  repo: 'alfrededison/ElegantFrame',

  // Sinh nhật người nhà: { name: 'Bà', day: 10, month: 11, lunar: false } — lunar: true nếu tính theo âm lịch.
  birthdays: [],

  // Trang web trong Tất cả ứng dụng, mở bằng trình duyệt của TV: { name: 'VnExpress', url: 'https://vnexpress.net/' }.
  sites: [],

  defaults: {
    language: 'auto',          // 'auto' (theo ngôn ngữ menu của TV) | 'vi' | 'en'
    theme: 'classic',          // chủ đề màu: 'classic' (mặc định) | 'aero' (kính mờ kiểu Windows Vista) | 'tvosCrystal' (kính trong mờ trắng) | 'tvosClear' (kính trong suốt) | 'tvos' (kính mờ kiểu Apple TV) | 'rainbow', 'rainbowNight' (dải màu nhòe kiểu macOS: trầm, gần như màu than) | 'rainbowWood' (khung gỗ) | 'own-…' (chủ đề riêng gửi từ điện thoại); xem css/themes.css
    pageMotion: 'slide',       // chuyển trang Lịch / Trang chủ / Thời tiết: 'slide' (trượt) | 'fade' (mờ dần, cho TV yếu)
    returnHome: true,          // thoát app mở từ đây (YouTube, Netflix…) thì quay về màn hình này
    closeHidden: 5,            // phút: app chạy ẩn lâu hơn thì dịch vụ nền đóng để giải phóng RAM; 0 = không
    frameGuard: true,          // The Frame: chỉ tự hiện màn hình này khi TV chắc chắn không ở Art Mode; false = coi như TV thường
    wallpaper: 'photo',        // 'photo' (ảnh Bing) | 'mix' (Bing + ảnh gia đình) | 'family' | 'black'
    wallpaperEvery: 60, wallpaperPin: '',        // phút giữa hai hình nền; 0 = mỗi ngày một ảnh
    clock24: true,
    showLunar: true,
    showWeather: true,
    location: 0,               // chỉ số trong `locations`
    drawerSort: 'name'         // Tất cả ứng dụng xếp theo: 'name' (tên) | 'recent' (mới cài hoặc cập nhật trước)
  }
};
