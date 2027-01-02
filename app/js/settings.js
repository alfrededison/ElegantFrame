/*
 * The settings sheet (#settings): a column of groups, and beside it the rows of the group the remote is on; OK or Right
 * goes in among them (the groups are after AeroTizen's). Also the screen "Cài đặt bằng điện thoại / máy tính" (#setupPanel), and the look for a new release.
 * home.js sends the keys here while isOpen().
 *
 * Every change goes into Core.settings, Core.save(), then Core.emit('settings', key). returnHome, closeHidden and
 * frameGuard also go to the watch service.
 *
 * init({onClose}): onClose(next) runs when the sheet has closed; next = 'pick' | 'arrange' when one of the two rows
 * about the Home row closed it (home.js then starts that mode). The gallery opens on top of the sheet, which stays.
 */
(function (root) {
  'use strict';

  var C = Core.C, S = Core.S, settings = Core.settings, $ = Core.$;

  // A group shows eight rows at a time; sheets.css has the same numbers (a 72px row + 4px under it).
  var VISIBLE = 8, ROW_PITCH = 76, LIST_HEIGHT = VISIBLE * ROW_PITCH - 4;
  var LISTEN_MS = 1500;        // after the start, when the first screen is up
  var SETUP_POLL_MS = 20000;   // how often the open setup panel asks the service for what the phone sent
  var SETUP_RETRY_MS = 3000;   // a service that was just started is asked once more before the panel says it is silent
  var QUIET_MS = 2000;         // a phone sends photos one by one: what came is taken in once it has paused this long
  // What came has the panel's line to itself this long, and trouble longer, before the ring may have it back.
  var CAME_MS = 2400, TROUBLE_MS = 8000;
  var LOAD_POLL_MS = 5000;     // as often as the service measures
  var STRAIN_SAID_MS = 600000;   // a TV at its limit: said in words this often at most, else only marked
  var SERVICE_PORT = 8702;
  var HOME_MAX = 7;            // apps on the Home row at most
  // GitHub answers 60 questions an hour from one address. The shorter one: after a question that got no answer.
  var UPDATE_GAP_MS = 600000, UPDATE_RETRY_MS = 60000;

  var TICK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5"/></svg>';

  /** The icon of a group: strokes on a 24 × 24 grid. */
  function glyph(shapes) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" ' +
      'stroke-linejoin="round" aria-hidden="true">' + shapes + '</svg>';
  }

  var GRID_COLS = 4;           // tiles beside each other on a page of pictures (.thTile in sheets.css)

  // Up / Down one row; CH+ / CH− almost a page, so the row that was last in view is still there.
  var STEPS = { up: -1, down: 1, chup: -(VISIBLE - 1), chdown: VISIBLE - 1 };

  var onClose = null;
  var open = false, setup = false;
  var stack = [], rows = [], focus = 0, first = 0;
  var device = {};
  var rowsEl = null, hintEl = null, barEl = null, groupEls = [];
  var justOpened = false;           // the key that led to this page may still be held
  var direct = false;               // the sheet opened right on the page that is shown: Back closes it
  var paneRows = [], rowEls = [];   // what is drawn beside the groups: rows itself, or a look into the focused group
  var load, loadTimer = null;       // how busy the TV is: undefined = not asked yet, null = the service is silent
  var setupTimer = null, setupUrl = null, started = false;
  var setupRun = 0, retryTimer = null, serviceMisses = 0, serviceSilent = false;
  var arriving = false, quietTimer = null, takenUpTo = 0;   // what a phone is sending: see onArrivals
  var strain = 0, strainSaidAt = 0;   // how hard the TV is at work when it is at its limit, in %: see showStrain
  var lostSoFar = 0;                // photos the TV could not keep since the ring came up
  var result = null, resultTimer = null;   // {text, state}: what came last, on the panel that is open

  // ---- the row model ---------------------------------------------------------------------------
  // A page is {title, rows() -> [row]}; rows() runs again at every draw. The first page of the stack is the column of
  // groups, whose rows also have an icon; the pages above it are drawn beside that column. A row has a label and any of: value(),
  // change(dir), open (a page), run() (OK), info (read only), tick() (a check mark), hint (text or a function).
  // A page with grid: true shows its rows as tiles, each with a picture; the remote starts on the ticked one.

  function changed(key, apply) {
    Core.save();
    if (apply) apply();
    Core.emit('settings', key);
  }

  /** values: [[stored value, text], …]. A stored value that is not in the list reads as the first. */
  function choice(key, label, values, apply, hint) {
    function index() {
      for (var i = 0; i < values.length; i++) { if (values[i][0] === settings[key]) return i; }
      return 0;
    }
    return {
      label: label, hint: hint,
      value: function () { return values[index()][1]; },
      change: function (dir) {
        settings[key] = values[(index() + dir + values.length) % values.length][0];
        changed(key, apply);
      }
    };
  }

  /** The line under the list for a row: its hint, or what its hint() says right now. */
  function hintOf(row) {
    var h = row ? row.hint : '';
    return (typeof h === 'function' ? h() : h) || '';
  }

  function onOff(key, label, apply, hint) {
    return choice(key, label, [[true, T('Bật')], [false, T('Tắt')]], apply, hint);
  }

  function setClass(el, name, on) { if (on) el.classList.add(name); else el.classList.remove(name); }

  function applyMotion() { setClass(document.body, 'fadePages', settings.pageMotion === 'fade'); }

  // ---- Thời tiết: vị trí -----------------------------------------------------------------------

  /** CONFIG.locations; profile.js puts the city chosen on the phone first. */
  function places() { return C.locations && C.locations.length ? C.locations : [C.location]; }
  function placeIndex() { return places()[settings.location] ? settings.location : 0; }

  var locationPage = {
    title: T('Thời tiết: vị trí'),
    rows: function () {
      return places().map(function (loc, i) {
        return {
          label: loc.name,
          tick: function () { return placeIndex() === i; },
          run: function () {
            if (placeIndex() === i) return;
            settings.location = i;
            changed('location');   // the tick moves: that is the answer (a toast would lie over these rows)
          }
        };
      });
    }
  };

  // ---- Giao diện: chủ đề -----------------------------------------------------------------------

  // [settings.theme, name, what it looks like]. The colours are in themes.css, the pictures (img/theme/<theme>.jpg) come
  // from tools/shots.js --themes.
  var THEMES = [
    ['classic', T('Mặc định'), T('Tông nâu ấm, chữ màu ngà')],
    ['aero', 'Aero Vista', T('Kính mờ và ánh xanh kiểu Windows Vista')],
    ['tvosCrystal', 'Crystal Glass', T('Kính trong mờ trắng, viền trắng, thấy rõ hình nền')],
    ['tvosClear', T('Kính trong suốt'), T('Khung chỉ còn viền kính, hình nền giữ nguyên nét')],
    ['tvos', 'Apple TV', T('Kính mờ trung tính, ô đang chọn nền trắng kiểu Apple TV')],
    ['rainbow', T('Cầu vồng'), T('Dải màu nhòe vào nhau kiểu macOS Big Sur, tông trầm')],
    ['rainbowNight', T('Cầu vồng đêm'), T('Màu than ánh nhẹ dải màu cầu vồng')],
    ['rainbowWood', T('Khung gỗ'), T('Mặt gỗ óc chó trầm trong khung gỗ sồi, như khung tranh')]
  ];
  /** The built-in ones, then the family's own (customtheme.js): as many again as came from the phone. */
  function themes() {
    return THEMES.concat(CustomTheme.all().map(function (own) {
      return [own.id, own.name, T('Chủ đề riêng của nhà bạn, sửa hoặc xóa bằng điện thoại'), CustomTheme.tile(own)];
    }));
  }
  function themeIndex() {
    for (var i = 0; i < THEMES.length; i++) { if (THEMES[i][0] === settings.theme) return i; }
    var own = CustomTheme.all().indexOf(CustomTheme.find(settings.theme));
    return own === -1 ? 0 : THEMES.length + own;
  }
  // A stored theme that is gone is the default for everyone: themes.css would dress the page in half of one.
  function settleTheme() { if (!CustomTheme.find(settings.theme)) settings.theme = THEMES[themeIndex()][0]; }
  settleTheme();

  var themePage = {
    title: T('Chủ đề'),
    grid: true,
    rows: function () {
      return themes().map(function (theme, i) {
        return {
          label: theme[1], hint: theme[2], picture: theme[3] || 'img/theme/' + theme[0] + '.jpg',
          tick: function () { return themeIndex() === i; },
          run: function () {
            if (themeIndex() === i) return;
            settings.theme = theme[0];
            changed('theme');   // home.js puts it on at once: the sheet itself is the answer
          }
        };
      });
    }
  };

  // ---- Trang chủ: which apps, in which order -----------------------------------------------------

  /** How many apps are on the Home row, or -1 when the launcher cannot say (yet). */
  function homeCount() {
    try {
      var n = typeof Launcher !== 'undefined' && Launcher.homeCount ? Launcher.homeCount() : -1;
      return typeof n === 'number' && n >= 0 ? n : -1;
    } catch (e) { return -1; }
  }

  // ---- Ngôn ngữ --------------------------------------------------------------------------------

  // Always in both languages, so whoever set the wrong one can still find the way back.
  var LANGUAGE = 'Ngôn ngữ / Language';

  var languagePage = {
    title: LANGUAGE,
    rows: function () {
      return [['auto', T('Theo ngôn ngữ của TV')], ['vi', 'Tiếng Việt'], ['en', 'English']].map(function (o) {
        return {
          label: o[1],
          tick: function () { return (settings.language || 'auto') === o[0]; },
          run: function () {
            if ((settings.language || 'auto') === o[0]) return;
            settings.language = o[0];
            changed('language');
            reload();   // every module read I18n.lang once, at load
          }
        };
      });
    }
  };

  function reload() { if (typeof location !== 'undefined' && location.reload) location.reload(); }

  // ---- Thông tin, and whether GitHub has a newer release ---------------------------------------

  /** "1.10.0" is newer than "1.9.2"; anything that is not a version number is not. */
  function newer(a, b) {
    var x = String(a).replace(/^v/, '').split('.'), y = String(b).replace(/^v/, '').split('.');
    for (var i = 0; i < 3; i++) {
      var d = (parseInt(x[i], 10) || 0) - (parseInt(y[i], 10) || 0);
      if (d) return d > 0 && !isNaN(parseInt(x[0], 10)) && !isNaN(parseInt(y[0], 10));   // the preview's is 'preview'
    }
    return false;
  }

  /**
   * At the start and on every return, UPDATE_GAP_MS apart, and never without CONFIG.repo. A 404 (no release yet) counts
   * as an answer; after any other failure the wait is UPDATE_RETRY_MS. A newer version is told by the mark on "Cài đặt"
   * at Home (Core 'update': launcher.js), the hint of Thông tin and its row "Có bản mới", until it is installed.
   */
  var updateAsking = false, updateFailedAt = 0;

  /** The newer version GitHub has, as far as it is known here; '' when there is none. */
  function update() {
    var up = C.repo ? S.get('update', null) : null;
    return up && up.latest && newer(up.latest, Platform.version()) ? up.latest : '';
  }

  function checkUpdate() {
    var up = S.get('update', null);
    function within(at, ms) { return Math.abs(Date.now() - at) < ms; }   // either way: the TV's clock may have been wrong
    if (!C.repo || updateAsking || (up && within(up.at, UPDATE_GAP_MS)) || within(updateFailedAt, UPDATE_RETRY_MS)) return false;
    updateAsking = true;
    Platform.getJSON('https://api.github.com/repos/' + C.repo + '/releases/latest', function (err, data) {
      updateAsking = false;
      var none = err && /\b404\b/.test(String(err.message));
      if (!none && (err || !data || !data.tag_name)) { updateFailedAt = Date.now(); return; }   // what is known stays
      S.set('update', { at: Date.now(), latest: none ? '' : String(data.tag_name).replace(/^v/, '') });
      Core.emit('update', update());
    });
    return true;
  }

  // ---- CPU và RAM ------------------------------------------------------------------------------

  function gb(mb) { return (mb / 1024).toFixed(1); }

  /** "87% · 12 phút trước · YouTube": the app only where the service was watching one. */
  function peakText(p) {
    return p ? [p.percent + '%', T('{0} phút trước', p.agoMin)].concat(p.app || []).join(' · ') : '';
  }

  var loadPage = {
    title: T('CPU và RAM'),
    rows: function () {
      function info(label, value, hint) {
        return { label: label, info: true, value: function () { return (load && value(load)) || '–'; },
          hint: function () { return load === null ? T('Dịch vụ nền của TV chưa trả lời, đang thử lại…') : hint; } };
      }
      var heaviest = T('Phút nặng nhất trong 1 giờ qua, và ứng dụng đang mở lúc đó');
      return [
        info('CPU', function (l) { return l.cpu === null ? '' : l.cpu + '%'; },
          T('Cả TV, trong 5 giây vừa qua. Gần 100% suốt nhiều phút là TV đang quá tải.')),
        info('RAM', function (l) { return l.ram && gb(l.ram.usedMb) + ' / ' + gb(l.ram.totalMb) + ' GB · ' + l.ram.percent + '%'; },
          T('Cả TV. Gần đầy thì TV dễ khựng: thử đóng ứng dụng chạy ẩn sớm hơn (trong TV và Art Mode).')),
        info(T('CPU bận nhất'), function (l) { return peakText(l.cpuPeak); }, heaviest),
        info(T('RAM đầy nhất'), function (l) { return peakText(l.ramPeak); }, heaviest)
      ];
    }
  };

  function askLoad() {
    Platform.tvLoad(function (l) {
      load = l;
      if (loadTimer) paint();
      if (!l) Platform.helloService();   // stopped, or started anew without this page's token: the next poll finds it
    });
  }

  /** The service is asked only while a page that shows the answer is up. */
  function watchLoad() {
    var page = open ? shownPage() : null, wanted = !!page && (page === infoPage || page === loadPage);
    if (wanted === !!loadTimer) return;
    clearInterval(loadTimer);
    loadTimer = wanted ? setInterval(askLoad, LOAD_POLL_MS) : null;
    if (wanted) askLoad();
  }

  var infoPage = {
    title: T('Thông tin'),
    rows: function () {
      var list = [];
      function info(label, value, hint) { list.push({ label: label, value: function () { return value; }, info: true, hint: hint }); }
      info(T('Phiên bản'), Platform.version());
      if (update()) {
        info(T('Có bản mới'), update(), T('cài bằng Apps2Samsung (xem README trên GitHub)'));
      }
      var d = device;
      if (d.model) info('TV', d.model);
      if (d.firmware) info(T('Phần mềm TV'), d.firmware);
      if (d.network) info(T('Mạng'), d.network);
      if (d.ip) info(T('Địa chỉ IP'), d.ip);
      if (d.storage) info(T('Bộ nhớ trống'), d.storage);
      list.push({ label: loadPage.title, open: loadPage, hint: T('TV đang bận tới đâu, và lúc nặng nhất trong 1 giờ qua'),
        value: function () { return load && load.cpu !== null && load.ram ? load.cpu + '% · ' + load.ram.percent + '%' : ''; } });
      // The Home page shows no key legend: this is where its keys are told.
      info(T('Ở Trang chủ'), T('Xuống: mọi ứng dụng · Giữ OK: sắp xếp'));   // a label short enough to leave the value whole
      list.push({ label: T('Tải lại màn hình chính'), run: reload });
      // Open-Meteo (CC BY 4.0) and Wikipedia (CC BY-SA 4.0) ask to be named where their data is shown.
      info(T('Dữ liệu thời tiết'), 'Open-Meteo.com (CC BY 4.0)', T('Thời tiết và chất lượng không khí lấy từ Open-Meteo.com'));
      info(T('Ngày này năm xưa'), 'Wikipedia (CC BY-SA 4.0)',
        T('Chọn lọc từ Wikipedia tiếng Việt và tiếng Anh; một số mục dịch bằng Google Dịch'));
      info(T('Ảnh đẹp mỗi ngày'), T('Bing · © tác giả từng ảnh'), T('Ảnh trong ngày của Bing; bản quyền thuộc tác giả từng ảnh'));
      info(T('Giấy phép phần mềm'), 'MIT',
        C.repo ? T('Mã nguồn: github.com/{0}', C.repo) : '');
      return list;
    }
  };

  // ---- the groups ------------------------------------------------------------------------------

  var MINUTES_5 = T('5 phút'), MINUTES_15 = T('15 phút');

  /** A photo of the family's own: sent from a phone ("idb:…") or listed in config.js, not a sample card. */
  function hasFamilyPhotos() {
    return (C.familyPhotos || []).some(function (u) { return String(u).indexOf('img/sample/') === -1; });
  }

  var wallpaperPage = {
    title: T('Hình nền'),
    rows: function () {
      return [
        choice('wallpaper', T('Kiểu hình nền'), [['photo', T('Ảnh đẹp mỗi ngày')], ['mix', T('Ảnh đẹp + ảnh gia đình')],
          ['family', T('Ảnh gia đình')], ['black', T('Đen')]], null, function () {
          // Until the family has sent a photo, the two modes that use theirs show Bing's instead (wall.js): say why.
          var needs = (settings.wallpaper === 'family' || settings.wallpaper === 'mix') && !hasFamilyPhotos();
          return needs ? T('Chưa có ảnh gia đình  ·  gửi ảnh từ điện thoại') : '';
        }),
        { label: T('Chọn hình nền'), value: function () { return settings.wallpaperPin ? T('Đang giữ cố định') : ''; },
          run: function () { Wall.openGallery(function () { if (open) draw(); }); } },
        choice('wallpaperEvery', T('Đổi hình nền mỗi'), [[5, MINUTES_5], [15, MINUTES_15], [30, T('30 phút')], [60, T('1 giờ')],
          [180, T('3 giờ')], [0, T('1 ngày')]])
      ];
    }
  };

  var weatherPage = {
    title: T('Thời tiết'),
    rows: function () {
      return [
        { label: T('Vị trí'), open: locationPage, value: function () { return places()[placeIndex()].name; } },
        onOff('showWeather', T('Hiện thời tiết ở Trang chủ'))
      ];
    }
  };

  var lookPage = {
    title: T('Giao diện'),
    rows: function () {
      return [
        { label: themePage.title, open: themePage, value: function () { return themes()[themeIndex()][1]; } },
        onOff('clock24', T('Đồng hồ 24 giờ')),
        onOff('showLunar', T('Hiện ngày âm')),
        choice('pageMotion', T('Chuyển trang'), [['slide', T('Trượt')], ['fade', T('Mờ dần')]], applyMotion,
          T('Mờ dần nhẹ hơn cho TV: chọn nếu trang trượt bị giật'))
      ];
    }
  };

  var appsPage = {
    title: T('Ứng dụng'),
    rows: function () {
      return [
        { label: T('Ứng dụng ở Trang chủ'), value: function () { var n = homeCount(); return n < 0 ? '' : n + '/' + HOME_MAX; },
          run: function () { close('pick'); },
          hint: T('Mở Tất cả ứng dụng để chọn: OK đưa một ứng dụng ra Trang chủ hoặc cất đi. Nhiều nhất {0} ứng dụng.', HOME_MAX) },
        { label: T('Sắp xếp Trang chủ'), run: function () { close('arrange'); },
          hint: T('Về Trang chủ để xếp lại hàng ứng dụng: OK nhấc một ứng dụng lên, Trái / Phải để dời, OK để đặt xuống.') },
        choice('drawerSort', T('Xếp Tất cả ứng dụng'), [['name', T('Theo tên')], ['recent', T('Mới cài trước')]], null,
          T('Mới cài trước: ứng dụng vừa cài hoặc vừa cập nhật đứng đầu')),
        { label: T('Thêm trang web'), run: openSetup,
          hint: T('Gõ địa chỉ trên điện thoại / máy tính. Trang web nằm trong Tất cả ứng dụng, mở bằng trình duyệt của TV.') }
      ];
    }
  };

  var tvPage = {
    title: T('TV và Art Mode'),
    rows: function () {
      return [
        onOff('returnHome', T('Về màn hình này khi thoát ứng dụng'),
          function () { Platform.setServiceOption('returnHome', settings.returnHome); }),
        choice('closeHidden', T('Đóng ứng dụng chạy ẩn sau'), [[5, MINUTES_5], [15, MINUTES_15], [0, T('Không đóng')]],
          function () { Platform.setServiceOption('closeAfter', settings.closeHidden); },
          T('Ứng dụng chạy ẩn lâu hơn thế được đóng để TV rộng bộ nhớ')),
        onOff('frameGuard', T('The Frame: chờ hết Art Mode'),
          function () { Platform.setServiceOption('frameGuard', settings.frameGuard); },
          T('Tắt nếu TV không tự về màn hình này sau khi rời Art Mode. Khi tắt, màn hình này có thể kéo TV ra khỏi Art Mode.')),
        { label: T('Cài đặt của TV'), hint: T('Hẹn giờ tắt, hình, tiếng'), run: function () {
          Platform.openTvSettings(function () { Core.toast(T('Bấm nút Cài đặt (⚙) trên remote để mở cài đặt TV')); });
        } }
      ];
    }
  };

  /** Beside "Điện thoại / máy tính", which opens a panel and has no rows of its own: what it is for. */
  var phonePage = {
    title: T('Cài đặt bằng điện thoại / máy tính'),
    rows: function () {
      return [T('Đặt được thành phố, sinh nhật, trang web và ảnh gia đình.'), T('Tạo hoặc tải lên chủ đề của riêng bạn.'),
        T('Sao lưu và khôi phục cấu hình bằng một file.'),
        T('Bấm OK để hiện mã QR và mã PIN.')].map(function (text) { return { label: text, info: true }; });
    }
  };

  // The hint of a group is always on the screen, under its name: one short line (sheets.css cuts what is longer).
  var GROUPS = [
    { label: lookPage.title, open: lookPage, hint: T('Chủ đề, đồng hồ, ngày âm'),
      icon: glyph('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>') },
    { label: wallpaperPage.title, open: wallpaperPage, hint: T('Nguồn ảnh, chọn ảnh'),
      icon: glyph('<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.5" cy="9.5" r="1.8"/><path d="M21 16l-5-5-9 9"/>') },
    { label: weatherPage.title, open: weatherPage, hint: T('Vị trí, hiện ở Trang chủ'),
      icon: glyph('<path d="M7 19h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.1 12.1 3.5 3.5 0 0 0 7 19z"/>') },
    { label: appsPage.title, open: appsPage, hint: T('Chọn và sắp xếp'),
      icon: glyph('<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/>' +
        '<rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>') },
    { label: tvPage.title, open: tvPage, hint: T('Tự quay về, chạy ẩn'),
      icon: glyph('<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8"/>') },
    { label: LANGUAGE, open: languagePage, hint: 'Tiếng Việt, English',
      icon: glyph('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.5 3.8 5.6 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.6-3.8-9s1.3-6.5 3.8-9z"/>') },
    { label: infoPage.title, open: infoPage, hint: function () { return update() ? T('Có bản mới: {0}', update()) : T('Phiên bản, mạng, nguồn'); },
      icon: glyph('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>') },
    // Not a group: OK goes straight to the panel. sheets.css draws a line above it.
    { label: T('Điện thoại / máy tính'), run: openSetup, about: phonePage, hint: T('Thành phố, sinh nhật, ảnh'),
      icon: glyph('<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M11 18h2"/>') }
  ];

  var rootPage = { title: T('Cài đặt'), rows: function () { return GROUPS; } };

  // ---- drawing ---------------------------------------------------------------------------------

  /** The first row to show, so that the focused row and one on either side are in view. */
  function windowFirst(now, at, count, visible) {
    var top = now;
    if (at - 1 < top) top = at - 1;
    if (at + 1 > top + visible - 1) top = at + 2 - visible;
    return Math.max(0, Math.min(top, count - visible));
  }

  /** Height and offset (px) of the scroll thumb in a track of `track` px, or null when everything fits. */
  function thumb(top, count, visible, track) {
    if (count <= visible) return null;
    var h = Math.max(48, Math.round(track * visible / count));
    return { height: h, top: Math.round((track - h) * top / (count - visible)) };
  }

  function kind(row) { return row.change ? 'cycle' : row.open ? 'open' : row.run ? 'run' : 'info'; }

  /** A value with no arrow after it, which keeps the arrow's room so that it lines up with the others. */
  function plainValue(row) { return !!row.value && !row.change && !row.open && !row.info && !row.tick; }

  function chevron() {
    var el = document.createElement('span');
    el.className = 'chev';
    el.textContent = '›';
    return el;
  }

  /** What this module adds to the sheet of index.html: the groups; the strip of rows that scrolls, the hint, the thumb. */
  function ensureFrame() {
    if (rowsEl) return;
    var column = $('settingsGroups'), list = $('settingsList'), pane = $('settingsPane');
    groupEls = GROUPS.map(function (group) {
      var el = document.createElement('div'), icon = document.createElement('span'), text = document.createElement('span'),
        name = document.createElement('span'), hint = document.createElement('span');
      el.className = 'setGroup' + (group.open ? '' : ' direct');
      icon.className = 'sgIcon';
      icon.innerHTML = group.icon;
      text.className = 'sgText';
      name.className = 'sgName';
      name.textContent = group.label;
      hint.className = 'sgHint';
      text.appendChild(name);
      text.appendChild(hint);
      el.appendChild(icon);
      el.appendChild(text);
      if (group.open) el.appendChild(chevron());
      column.appendChild(el);
      return el;
    });
    rowsEl = document.createElement('div');
    rowsEl.className = 'sheetRows';
    list.appendChild(rowsEl);
    barEl = document.createElement('div');
    barEl.className = 'sheetBar';
    pane.appendChild(barEl);
    hintEl = document.createElement('div');
    hintEl.className = 'sheetHint';
    pane.appendChild(hintEl);
  }

  function inside() { return stack.length > 1; }

  /** The page drawn beside the groups: the one the remote is in, or that of the group it is on. */
  function shownPage() {
    if (inside()) return stack[stack.length - 1];
    var group = GROUPS[focus];
    return group.open || group.about;
  }

  /** Build the rows of the page beside the groups. */
  function draw() {
    var page = stack[stack.length - 1];
    if (!page) return;
    ensureFrame();
    rows = page.rows();
    focus = Math.max(0, Math.min(focus, rows.length - 1));
    page = shownPage();
    paneRows = inside() ? rows : page.rows();
    setClass($('settings'), 'inside', inside());
    $('settingsTitle').textContent = page.title;
    $('settingsBack').style.visibility = stack.length > 2 ? 'visible' : 'hidden';   // a page inside a group
    rowsEl.innerHTML = '';
    setClass($('settingsList'), 'grid', !!page.grid);
    setClass($('settingsList'), 'three', !!page.grid && paneRows.length > 2 * GRID_COLS);
    rowEls = paneRows.map(function (row) {
      var el = document.createElement('div'), lbl = document.createElement('span'), val = document.createElement('span');
      el.className = row.picture ? 'thTile' : 'inputRow' + (row.info ? ' info' : '');
      lbl.className = 'lbl';
      lbl.textContent = row.label;   // a city name comes from the phone: never as HTML
      val.className = 'val' + (row.change ? ' cycle' : plainValue(row) ? ' plain' : '');
      el.appendChild(lbl);
      el.appendChild(val);
      if (row.open) el.appendChild(chevron());
      if (row.picture) {
        var img = document.createElement('img');
        img.src = row.picture;
        el.appendChild(img);
      }
      rowsEl.appendChild(el);
      return el;
    });
    paint();
    watchLoad();
  }

  /** The focus among the groups, or a quieter mark on the one whose rows have it. */
  function paintGroups() {
    for (var i = 0; i < groupEls.length; i++) {
      var hint = groupEls[i].children[1].children[1], text = hintOf(GROUPS[i]);
      if (hint.textContent !== text) hint.textContent = text;
      setClass(groupEls[i], 'focused', !inside() && i === focus);
      setClass(groupEls[i], 'current', inside() && GROUPS[i].open === stack[1]);
    }
  }

  /** Values, the focus, where the list is scrolled to, the hint of the focused row. No element is made here. */
  function paint() {
    paintGroups();
    for (var i = 0; i < paneRows.length; i++) {
      var row = paneRows[i], el = rowEls[i], val = el.children[1];
      setClass(el, 'focused', inside() && i === focus);
      if (row.tick) {
        var on = row.tick();
        if (on !== (val.innerHTML !== '')) val.innerHTML = on ? TICK : '';
      } else {
        var text = row.value ? String(row.value()) : '';
        if (val.textContent !== text) val.textContent = text;
      }
    }
    var visible = shownPage().grid ? paneRows.length : VISIBLE;   // tiles all fit (sheets.css)
    first = inside() ? windowFirst(first, focus, rows.length, visible) : 0;
    rowsEl.style.transform = 'translate3d(0, ' + (-first * ROW_PITCH) + 'px, 0)';
    var t = thumb(first, paneRows.length, visible, LIST_HEIGHT);
    setClass(barEl, 'hidden', !t);
    if (t) {
      barEl.style.height = t.height + 'px';
      barEl.style.transform = 'translate3d(0, ' + t.top + 'px, 0)';
    }
    hintEl.textContent = inside() ? hintOf(rows[focus]) : '';
  }

  function push(page) {
    stack.push(page);
    justOpened = true;
    focus = 0;
    first = 0;
    if (page.grid) page.rows().forEach(function (row, i) { if (row.tick()) focus = i; });
    draw();
  }

  /** Up one level, onto the row that led to the page being left. */
  function pop() {
    direct = false;
    var leaving = stack.pop();
    var parent = stack[stack.length - 1].rows();
    focus = 0;
    first = 0;
    for (var i = 0; i < parent.length; i++) { if (parent[i].open === leaving) focus = i; }
    draw();
  }

  // ---- opening and closing ---------------------------------------------------------------------

  /** at: 'theme' = right on the themes, for the blue key of Lịch and Thời tiết; else the groups. */
  function show(at) {
    if (open) return;
    open = true;
    direct = at === 'theme';
    stack = direct ? [rootPage, lookPage] : [rootPage];
    focus = 0;
    first = 0;
    $('settings').classList.remove('hidden');
    if (direct) push(themePage); else draw();
    Platform.deviceInfo(function (d) {
      device = d || {};
      if (open && shownPage() === infoPage) draw();
    });
  }

  /** Sheet and setup panel away, nothing else: no callback, no focus. */
  function hide() {
    stopSetupTimers();
    setup = false;
    open = false;
    watchLoad();
    stack = [];
    rows = [];
    var sheet = $('settings'), panel = $('setupPanel');
    if (sheet) { sheet.classList.add('hidden'); sheet.classList.remove('under'); }
    if (panel) panel.classList.add('hidden');
    showArriving(arriving);
  }

  /** next: what home.js is to do now that the sheet is gone: 'pick', 'arrange', or nothing (Back). */
  function close(next) {
    hide();
    if (onClose) onClose(next);
  }

  // ---- keys ------------------------------------------------------------------------------------

  function key(action, phase) {
    if (!open) return false;
    if (phase === 'up') return true;
    var held = phase === 'repeat';
    if (setup) {
      if (!held && (action === 'back' || action === 'ok')) closeSetup();
      return true;
    }
    if (!held) justOpened = false;
    var grid = inside() && stack[stack.length - 1].grid, by = STEPS[action];
    if (grid && justOpened) return true;   // the Right that opened the page must not walk off the ticked tile
    // Among tiles Left and Right walk too; Left on the first of a line leaves the page, as it does in a list.
    if (by || (grid && (action === 'right' || (action === 'left' && focus % GRID_COLS)))) {
      var last = rows.length - 1, to = grid ? Wall.move(focus, action, rows.length, GRID_COLS) : Math.max(0, Math.min(last, focus + by));
      // Past either end the list goes round: with a press of its own, so that a held key still stops there.
      if (!grid && to === focus && !held && (by === 1 || by === -1)) to = by === 1 ? 0 : last;
      if (to !== focus) {
        focus = to;
        if (inside()) paint(); else draw();   // another group: its rows come up beside it
      }
      return true;
    }
    if (held) return true;   // only the walk repeats: a held OK or Back must not run through the sheet
    var row = rows[focus];
    if (action === 'back') {
      if (stack.length > 1 && !direct) pop(); else close();
    } else if (!row) {
      return true;
    } else if (row.change) {
      if (action === 'left' || action === 'right' || action === 'ok') {
        row.change(action === 'left' ? -1 : 1);
        paint();
      }
    } else if (action === 'left') {
      if (stack.length > 1) pop();   // out of a page, the way one came in; the groups stay
    } else if (action === 'ok' || action === 'right') {
      if (row.open) push(row.open);
      else if (row.run && action === 'ok') {
        row.run();
        if (open && !setup) paint();
      }
    }
    return true;
  }

  // ---- Cài đặt bằng điện thoại / máy tính ------------------------------------------------------

  function drawQr(canvas, text) {
    var qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    var n = qr.getModuleCount(), ctx = canvas.getContext('2d'), cell = Math.floor(canvas.width / (n + 4)),
      off = Math.floor((canvas.width - cell * n) / 2);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000';
    for (var r = 0; r < n; r++) {
      for (var c = 0; c < n; c++) { if (qr.isDark(r, c)) ctx.fillRect(off + c * cell, off + r * cell, cell, cell); }
    }
  }

  /**
   * The line under the PIN. state: '' (what can be set) | 'busy' (something is coming) | 'got' (what came) | 'bad' (it
   * could not be kept, or the service is silent).
   */
  function setGot(text, state) {
    var el = $('spGot');
    if (!el) return;
    el.textContent = text;
    setClass(el, 'busy', state === 'busy');
    setClass(el, 'got', state === 'got');
    setClass(el, 'bad', state === 'bad');
  }

  /** What the line says now: a result until it has been read, then what is going on, else the last result again. */
  function drawLine() {
    if (!setup) return;
    if (resultTimer) setGot(result.text, result.state);
    else if (arriving) setGot(T('Đang nhận và xử lý dữ liệu…'), 'busy');
    else if (serviceSilent) setGot(T('Dịch vụ nền của TV chưa trả lời nên điện thoại chưa mở được địa chỉ trên. TV đang thử lại…'), 'bad');
    else if (result) setGot(result.text, result.state);
    else setGot(T('Đặt được thành phố, sinh nhật, trang web và ảnh gia đình.'), '');
  }

  function setResult(text, bad) {
    result = { text: text, state: bad ? 'bad' : 'got' };
    clearTimeout(resultTimer);
    resultTimer = setTimeout(function () { resultTimer = null; drawLine(); }, bad ? TROUBLE_MS : CAME_MS);
    drawLine();
  }

  function stopSetupTimers() {
    clearInterval(setupTimer);
    clearTimeout(retryTimer);
    clearTimeout(resultTimer);
    setupTimer = retryTimer = resultTimer = null;
    setupRun++;   // an answer that is still on its way belongs to a panel that is gone
  }

  function openSetup() {
    setup = true;
    stopSetupTimers();
    serviceMisses = 0;
    serviceSilent = false;
    result = null;
    $('spPin').textContent = Profile.pin().replace(/(\d{3})(\d{3})/, '$1 $2');
    $('settings').classList.add('under');   // out of sight, not .hidden: coming back must not replay its entrance
    $('setupPanel').classList.remove('hidden');
    showArriving(arriving);
    offerSetup();
    setupUrl = null;
    showAddress();
    setupTimer = setInterval(function () { showAddress(); offerSetup(); syncProfile(); }, SETUP_POLL_MS);
    syncProfile();
  }

  /**
   * Wakes the service and hands it the page and the PIN, again with every poll: it keeps neither across a restart.
   * A failed publish is tried once more before the panel says so (the service may still be starting).
   */
  function offerSetup() {
    var run = setupRun;
    clearTimeout(retryTimer);
    retryTimer = null;
    Platform.helloService(function () {
      if (!setup || run !== setupRun) return;
      Profile.publish(function (ok) {
        if (!setup || run !== setupRun) return;
        if (ok) {
          serviceMisses = 0;
          if (serviceSilent) { serviceSilent = false; drawLine(); }
          return;
        }
        serviceMisses++;
        if (serviceMisses === 1) { retryTimer = setTimeout(offerSetup, SETUP_RETRY_MS); return; }
        serviceSilent = true;
        drawLine();
      });
    });
  }

  /** The link and its QR. Asked again with every poll: a TV that has just joined the Wi-Fi gets its address then. */
  function showAddress() {
    Platform.network(function (n) {
      if (!setup) return;
      var url = n && n.ip ? 'http://' + n.ip + ':' + SERVICE_PORT + '/' : '';
      if (url === setupUrl) return;
      setupUrl = url;
      $('spUrl').textContent = url || T('TV chưa nối mạng');   // no address: nothing a phone could open
      setClass($('spQr'), 'off', !url);
      if (!url) return;
      try { drawQr($('spQr'), url); } catch (e) { setClass($('spQr'), 'off', true); /* the link is there */ }
    });
  }

  /** Back to the sheet, on the row that opened the panel. */
  function closeSetup() {
    stopSetupTimers();
    setup = false;
    $('setupPanel').classList.add('hidden');
    $('settings').classList.remove('under');
    showArriving(arriving);
    draw();   // the city may have changed meanwhile
  }

  /** A phone is sending, or what it sent is not stored yet: said on the setup panel, or else where the toasts are. */
  function showArriving(on) {
    arriving = on;
    Core.busy(on && !setup ? T('Đang nhận và xử lý dữ liệu…') : '');
    if (on) serviceSilent = false;   // it has just answered
    drawLine();
  }

  /** cpu: the % when the TV is at its limit, else 0. The words are for the first time; how it went is in /status. */
  function showStrain(cpu) {
    if (document.hidden) cpu = 0;   // the words would be lost on nobody; the way back asks anew (Profile.listen)
    if (!cpu === !strain) return;
    strain = cpu;
    var due = !setup && Math.abs(Date.now() - strainSaidAt) >= STRAIN_SAID_MS;
    if (Core.strained(cpu ? T('TV đang bận (CPU {0}%), có thể hơi chậm', cpu) : '', due)) strainSaidAt = Date.now();
  }

  /**
   * What Profile.listen hears. New items are taken in as soon as the phone has paused, not with the next poll. Those the
   * TV could not store wait for the polls: they are given up after so many tries (profile.js).
   */
  function onArrivals(news) {
    clearTimeout(quietTimer);
    if (!news) takenUpTo = 0;   // a service that was started again counts from 1
    if (!arriving) lostSoFar = 0;
    showArriving(!!news && (news.receiving > 0 || news.waiting > 0));
    showStrain((news && news.cpu) || 0);
    if (!arriving || news.receiving > 0 || news.last === takenUpTo) return;
    quietTimer = setTimeout(function take() {
      if (document.hidden) return;   // taken in on the way back (home.js), when somebody sees what the TV says about it
      if (syncProfile() === false) quietTimer = setTimeout(take, QUIET_MS);
      else takenUpTo = news.last;
    }, QUIET_MS);
  }

  /** What the phone sent since the last time. Nothing arrived: nothing happens. False: still busy with the last time. */
  function syncProfile() {
    return Profile.sync(function (got, what) {
      what = what || {};
      if ((!got || !got.length) && !what.lost && !what.themeLost) return;
      // profile.js wrote these into the stored settings; without them here the next Core.save() would undo that.
      if (what.city) { settings.location = 0; Core.save(); }
      if (what.theme || what.themeGone) {
        if (what.theme) settings.theme = what.theme;
        settleTheme();   // the one that was on may be the one deleted
        Core.save();
        Core.emit('settings', 'theme');
      }
      Core.emit('settings', 'profile');
      // Photos that find no room are given up a few megabytes at a time: the number is that of all of them.
      var lost = what.lost || 0;
      if (arriving) lost = lostSoFar += lost;
      var parts = [];
      if (what.city) parts.push(T('thành phố'));
      if (what.birthdays) parts.push(T('sinh nhật'));
      if (what.sites) parts.push(T('trang web'));
      if (what.photos) parts.push(T('ảnh gia đình'));
      if (what.cleared) parts.push(T('xóa ảnh gia đình'));
      if (what.theme) parts.push(T('chủ đề'));
      if (what.themeGone) parts.push(T('xóa chủ đề'));
      var text = T('Đã nhận: {0}', parts.join(', '));
      if (what.restored) text = T('Đã khôi phục cấu hình. Đang tải lại…');
      // The phone said "sent": a photo the TV then could not keep must be said here, before anything else that came. In
      // a few words, which fit on one line anywhere: why is in /status (report in profile.js).
      if (what.themeLost) text = T('TV không lưu được chủ đề vừa gửi');
      if (what.themesLeftOut) text = T('Đã khôi phục cấu hình, trừ chủ đề riêng. Đang tải lại…');
      // Those lost earlier have been told once: they do not hide that the page is about to be loaded again.
      var tellLost = what.lost || (lost && !what.restored);
      if (tellLost) {
        text = what.themeLost ? T('TV không lưu được {0} ảnh và chủ đề vừa gửi', lost) : T('TV không lưu được {0} ảnh', lost);
      }
      if (setup) {
        serviceSilent = false;   // it has just answered
        setResult(text, tellLost || what.themeLost || what.themesLeftOut);
      } else {
        Core.toast(text);
        if (open) draw();
      }
    });
  }

  /** The phone's list when there is one, else config.js's: profile.js keeps CONFIG.birthdays current. */
  function birthdays() { return Array.isArray(C.birthdays) ? C.birthdays : []; }

  // ---- start -----------------------------------------------------------------------------------

  function init(o) {
    onClose = (o && o.onClose) || null;
    if (started) return;
    started = true;
    // The app list has just been read (again): how many of the Home row's apps exist may have changed.
    Core.on('apps', function () {
      if (open && !setup && shownPage() === appsPage) paint();
    });
    Core.on('update', function () {
      if (!open || setup) return;
      if (shownPage() === infoPage) draw(); else paint();   // the row "Có bản mới" comes and goes
    });
    Core.on('resume', function () { Profile.listen(onArrivals); checkUpdate(); });
  }

  /** The service needs the setup page and the PIN before a phone can open it; none of this is urgent. */
  function boot() {
    Core.emit('update', update());   // what the last answer said
    // Sooner, and not when the page is idle: how hard the TV is at work matters most while it starts all this.
    setTimeout(function () { Profile.listen(onArrivals); }, LISTEN_MS);
    setTimeout(function () {
      Core.idle(function () { Profile.publish(); syncProfile(); checkUpdate(); });
    }, 4000);
  }

  function view() {
    return {
      open: open, setup: setup, title: stack.length ? stack[stack.length - 1].title : '', focus: focus, first: first,
      rows: rows.map(function (r) {
        return { label: r.label, value: r.tick ? (r.tick() ? '✓' : '') : r.value ? String(r.value()) : '', kind: kind(r),
          hint: hintOf(r) };
      })
    };
  }

  root.Settings = { init: init, open: show, isOpen: function () { return open; }, key: key, reset: hide, boot: boot,
    syncProfile: syncProfile, birthdays: birthdays, view: view,
    // the pieces the tests look at on their own
    windowFirst: windowFirst, thumb: thumb, newer: newer, checkUpdate: checkUpdate,
    VISIBLE: VISIBLE, ROW_PITCH: ROW_PITCH };
})(this);
