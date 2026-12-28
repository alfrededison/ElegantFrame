/*
 * The stock of daily wallpapers: Bing's photos of 13 markets, today's and 15 days back. New photos are added to
 * the kept list (localStorage, the newest ARCHIVE_MAX), so there are pictures without a network too. Photos deleted in
 * the gallery are remembered (photos.hidden): Bing would hand them out again for two weeks.
 * photo: {url, title, titleEn, date: 'YYYY-MM-DD'}
 */
(function (root) {
  'use strict';

  var POOL_KEY = 'photos.pool';
  var HIDDEN_KEY = 'photos.hidden';
  var ARCHIVE_MAX = 120;
  var HIDDEN_MAX = 500;   // well over what 13 markets give in 16 days
  // Vietnam first: its caption wins when markets share a photo. titleEn is from the first English market.
  var MARKETS = [['vi-VN', '', ''], ['en-US', 'Mỹ', 'US'], ['ja-JP', 'Nhật Bản', 'Japan'], ['en-GB', 'Anh', 'UK'],
    ['de-DE', 'Đức', 'Germany'], ['fr-FR', 'Pháp', 'France'], ['zh-CN', 'Trung Quốc', 'China'], ['en-IN', 'Ấn Độ', 'India'],
    ['pt-BR', 'Brazil', 'Brazil'], ['en-CA', 'Canada', 'Canada'], ['en-AU', 'Úc', 'Australia'],
    ['es-ES', 'Tây Ban Nha', 'Spain'], ['it-IT', 'Ý', 'Italy']];
  var VIETNAMESE = /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;
  var CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;   // the UI fonts have no glyphs for these

  /** The photo behind a Bing URL ("OHR.NaejangsanNP_ROW…" and "OHR.NaejangsanNP_EN-US…" are the same). */
  function photoKey(p) {
    var m = /OHR\.([^_]+)_/.exec(p.url);
    return m ? 'bing:' + m[1] : p.url;
  }

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function isoDate(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  // ---- sources -----------------------------------------------------------------------------

  function bing(cb) {
    var out = [], pending = MARKETS.length * 2;
    MARKETS.forEach(function (mk, rank) {
      [0, 8].forEach(function (idx) {
        Platform.getJSON('https://www.bing.com/HPImageArchive.aspx?format=js&n=8&mkt=' + mk[0] + '&idx=' + idx, function (err, data) {
          if (!err && data && data.images) {
            data.images.forEach(function (im) {
              var m = /^(.*?)\s*\(©[^)]*\)\s*$/.exec(im.copyright || '');
              var sd = String(im.startdate || ''), title = m ? m[1] : (im.title || ''), titleEn = mk[0].indexOf('en-') === 0 ? title : '';
              if (CJK.test(title)) { title = 'Ảnh Bing ' + mk[1]; titleEn = 'Bing photo, ' + mk[2]; }
              out.push({
                url: 'https://www.bing.com' + im.urlbase + '_1920x1080.jpg',
                title: title,
                titleEn: titleEn,
                date: sd.slice(0, 4) + '-' + sd.slice(4, 6) + '-' + sd.slice(6, 8),
                rank: rank
              });
            });
          }
          if (--pending === 0) {
            out.sort(function (a, b) { return a.rank - b.rank; });   // the Vietnamese caption first
            cb(out);
          }
        });
      });
    });
  }

  var SOURCES = { bing: bing };

  // ---- deleted photos ----------------------------------------------------------------------

  function hiddenKeys() {
    var list = Platform.store.get(HIDDEN_KEY, null);
    return Array.isArray(list) ? list : [];
  }

  /** The photo never comes back, from whichever market. */
  function hide(p) {
    var key = photoKey(p);
    Platform.store.set(HIDDEN_KEY, hiddenKeys().filter(function (k) { return k !== key; }).concat(key).slice(-HIDDEN_MAX));
  }

  function notHidden(photos) {
    var hidden = hiddenKeys();
    return photos.filter(function (p) { return hidden.indexOf(photoKey(p)) === -1; });
  }

  // ---- pool --------------------------------------------------------------------------------

  /** Calls cb(pool) with today's photos first, the rest shuffled. Fetches at most once a day (a new day). */
  function loadPool(choice, force, cb) {
    var cached = Platform.store.get(POOL_KEY, null);
    var fresh = cached && cached.v === 2 && cached.choice === choice && cached.day === isoDate(new Date());   // once a day
    if (fresh && !force && cached.photos.length) return cb(order(notHidden(cached.photos)));

    SOURCES[choice](function (results) {
      if (results.length) {
        var archive = merge(notHidden(results), notHidden(cached && cached.choice === choice ? cached.photos : []));
        Platform.store.set(POOL_KEY, { v: 2, choice: choice, at: Date.now(), day: isoDate(new Date()), photos: archive });
        cb(order(archive));
      } else {
        cb(cached && cached.photos ? order(notHidden(cached.photos)) : []);   // offline: last known photos
      }
    });
  }

  /** New photos join the stored ones; one entry per photo, the ARCHIVE_MAX newest kept. */
  function merge(fresh, old) {
    var seen = {}, out = [];
    fresh.concat(old || []).forEach(function (p) {
      var k = photoKey(p);
      if (seen[k]) { if (p.titleEn && !seen[k].titleEn) seen[k].titleEn = p.titleEn; return; }
      seen[k] = p;
      if (p.title && CJK.test(p.title)) p.title = '';   // left over from before captions were cleaned
      out.push(p);
    });
    out.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
    return out.slice(0, ARCHIVE_MAX);
  }

  function order(photos) {
    var seen = {}, unique = photos.filter(function (p) {
      if (seen[p.url]) return false;
      seen[p.url] = true;
      return true;
    });
    unique.sort(function (a, b) { return a.date < b.date ? 1 : -1; });
    var head = unique.slice(0, 1), rest = unique.slice(1);
    for (var i = rest.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = rest[i]; rest[i] = rest[j]; rest[j] = t;
    }
    return head.concat(rest);
  }

  /** The cached pool (refreshed when stale): today's photo first, then the others shuffled. */
  function pool(choice, cb) { loadPool(choice, false, cb); }

  /** The caption in the screen's language; in English a photo with only a Vietnamese caption goes without. */
  function caption(p) {
    if (!(root.I18n && I18n.en) || p.date === '0000-00-00') return p.title || '';
    return p.titleEn || (VIETNAMESE.test(p.title || '') ? '' : p.title || '');
  }

  root.Backdrop = { isoDate: isoDate, pool: pool, hide: hide, merge: merge, caption: caption };
})(this);
