# ElegantFrame

A home screen for Samsung The Frame TVs: the clock, a lunar calendar, the weather and your apps on a beautiful wallpaper.

**[Installing](#installing)** · **[Make your own theme](#make-your-own-theme)** · **[Add websites](#add-websites)** · **[Quick start](#quick-start)** · **[Tiếng Việt](README.md)**

![Home: clock, lunar date, coming events, weather and the app row](docs/screens/home-en.jpg)

## Three pages side by side

*Calendar* on the left, *Home* in the middle, *Weather* on the right.

**Calendar** shows lunar dates, solar terms, auspicious hours, Vietnamese holidays, family birthdays and this day in history.

![Month calendar with lunar dates, holidays and this day in history](docs/screens/calendar-en.jpg)

**Weather** shows the next 24 hours, the next 7 days, and air quality with advice.

![Weather and air quality](docs/screens/weather-en.jpg)

## Every app in one place

Press Down on Home for all the apps on the TV, along with live TV and the HDMI inputs.

![All apps and Sources](docs/screens/drawer.jpg)

| | |
|---|---|
| ![Choosing apps for Home](docs/screens/pick.jpg) Choose up to 7 apps for Home | ![Arranging Home](docs/screens/arrange-held.jpg) Pick one up, move it, put it down |
| ![Day view](docs/screens/day-detail.jpg) A closer look at one day, with all of its history | ![Choosing a wallpaper](docs/screens/gallery.jpg) Wallpapers: Bing's daily photo or your family photos |
| ![Black background](docs/screens/home-black.jpg) Or plain black, for a quiet room | ![Settings](docs/screens/settings-en.jpg) Everything can be changed on the TV |
| ![Aero Vista theme](docs/screens/home-aero.jpg) The Aero Vista theme: frosted glass, after Windows Vista. Pick one by its picture in *Settings → Look → Theme* | ![Apple TV theme](docs/screens/home-tvos.jpg) The Apple TV theme: neutral frosted glass, large corners |
| ![Rainbow theme](docs/screens/weather-rainbow.jpg) The Rainbow theme: colours that melt into each other, after macOS Big Sur. *Night rainbow* is a darker one | ![Crystal Glass theme](docs/screens/weather-tvosCrystal.jpg) The Crystal Glass theme: clear glass with a white haze and white rims over the wallpaper |
| ![Clear Glass theme](docs/screens/home-tvosClear.jpg) The Clear Glass theme: only the rims of the glass, the wallpaper stays sharp | ![Wooden frame theme](docs/screens/weather-rainbowWood.jpg) The Wooden frame theme: dark walnut in an oak frame |

*Taken from the preview on a computer, with sample data. Some are in Vietnamese; the app itself is fully available in
English. More in [docs/screens](docs/screens/).*

## Make your own theme

Besides the 8 built-in themes, you can make your own on a phone or a computer, with no CSS:

- **Choose the colours** of the panels, the text, the accents and the selected item; set how solid the panels are, their
  round corners and their frame.
- **Use your own picture for the panels**: wood, stone, fabric… Parts that are too light are darkened, so the text stays
  readable.
- **See it before you send it**, on all three pages: Calendar, Home and Weather. The TV changes only when you press *Send
  to the TV*.
- **Save it as a file** to share, or open one that somebody sent you.

![The theme editor on a computer, previewing the Weather page](docs/screens/theme-editor-en.jpg)

The same theme on a phone, then on the TV:

<table>
<tr>
<td rowspan="2" width="38%"><img src="docs/screens/theme-phone-en.jpg" alt="The theme editor on a phone"></td>
<td><img src="docs/screens/home-own.jpg" alt="Home on the TV with the marble theme"></td>
</tr>
<tr>
<td><img src="docs/screens/weather-own.jpg" alt="Weather on the TV with the marble theme"></td>
</tr>
</table>

Open *Settings → Phone or computer* on the TV, scan the QR code (or type the address shown on the TV into a computer),
enter the PIN and go to *Your own themes*. To try it right away, download [cam-thach.json](docs/themes/cam-thach.json),
the theme in the pictures, and press *Open a theme file…*. The TV keeps up to 4 themes of your own.
[File format](docs/ky-thuat.md#chủ-đề-riêng) (in Vietnamese)

## Add websites

A website you open often can be a tile in *All apps* too, with the site's own icon, and can go on Home like any app.
Press OK and it opens in the TV's browser.

<table>
<tr>
<td rowspan="2" width="38%"><img src="docs/screens/sites-phone-en.jpg" alt="Adding websites on a phone"></td>
<td><img src="docs/screens/drawer-sites-en.jpg" alt="The website Daily in All apps"></td>
</tr>
<tr>
<td><img src="docs/screens/home-sites-en.jpg" alt="The website Daily in the app row on Home"></td>
</tr>
</table>

Open *Settings → Apps → Add a website* on the TV, scan the QR code and enter the PIN. Under *Websites*, type a name and an
address and press *Save websites*. An address at home, such as `192.168.1.5:8123`, works too. The TV keeps up to 20.

## Quick start

| Key | On Home |
|---|---|
| Left / Right, OK | choose and open an app; hold OK to rearrange the row |
| Down | open *All apps* and *Sources* |
| Up, then Left / Right | go to *Calendar* or *Weather*; Back returns |
| *Settings* tile, last in the row | wallpaper, weather location, language… |

The colour keys are shortcuts, labelled on the screen. In *All apps*:
🔴 choose apps for Home · 🟡 arrange Home · 🟢 change the sorting · 🔵 jump to *Sources*.
In *Calendar* and *Weather*: 🔵 change the theme. In *Choose a wallpaper*: 🔴 delete the selected photo.

**Setting up from a phone.** Open *Settings → Phone or computer*, scan the QR code with a phone on the same
Wi-Fi, and enter the PIN shown on the TV. You can then set the city and birthdays, send family photos, and back up or
restore the configuration as one file. This is also where you [add websites](#add-websites) and
[make your own theme](#make-your-own-theme).

![QR code and PIN for setting up from a phone](docs/screens/setup.jpg)

**On The Frame.** The home screen is written to come up when you turn the TV on or leave an app, and to stay out of the
way of Art Mode: unless it is sure Art Mode is off, it does not open. Details are in the
[technical notes](docs/ky-thuat.md#the-frame-và-art-mode) (in Vietnamese).

## Installing

Install it with **[Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung)**, a free tool for computers and phones.
You need a Samsung TV from 2020 (Tizen 5.5) or later.

1. Download `ElegantFrame-<version>.wgt`, the one **without** `-signed`, from the
   [releases page](https://github.com/alfrededison/ElegantFrame/releases).
2. Follow the [Apps2Samsung guide](https://github.com/Apps2Samsung/Apps2Samsung#how-it-works) to turn on Developer Mode
   and connect to the TV.
3. In Apps2Samsung, choose to install from a file, then pick the file you downloaded.
4. On the TV, open *Apps → ElegantFrame*.

Update the same way: installing a new version over the old one keeps your settings and photos.

Tested on **The Frame 2022**. If you have another model, please report how it went in
[Issues](https://github.com/alfrededison/ElegantFrame/issues).

To change the code, build a package or debug: [docs/ky-thuat.md](docs/ky-thuat.md) (in Vietnamese).

## Credits

**Inspired by**

- [Nhà Mình](https://github.com/meocong/prj-tv-samsung) (MIT, © 2026 Nguyễn Trọng Hoàng Việt), includes code from it
- [AeroTizen](https://github.com/helalaou/AeroTizen) (MIT, © 2026 Hamza El Alaoui), includes code from it
- [Haven](https://github.com/natureglass/haven-tizen-ha) (MIT, © 2026 natureglass): the layout of the Weather page
- [couch-tv](https://github.com/Seagey/couch-tv) (MIT, © 2026 Seagey)

**Data and components**

- Weather and air quality: [Open-Meteo](https://open-meteo.com) (CC BY 4.0)
- On this day: Wikipedia (CC BY-SA 4.0), some items translated with Google Translate
- Wallpapers: Bing's photo of the day, © the photographers
- Lunar calendar: algorithm by Hồ Ngọc Đức
- QR code: library by Kazuhiko Arase (MIT)
- Fonts: Be Vietnam Pro, Bricolage Grotesque (SIL OFL 1.1)
- Installation: [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung)

App names and icons are trademarks of their owners and are not covered by this project's MIT licence. ElegantFrame is an
independent project, not affiliated with Samsung or any company whose app appears here. Full list: [NOTICE](NOTICE).

## Licence

[MIT](LICENSE)
