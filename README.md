<h1 align="center">Who Has My ID</h1>

<p align="center"><b>Every copy of your ID gets its own code. If one leaks, you'll know whose copy it was.</b></p>

<p align="center"><a href="https://fouzan09.github.io/who-has-my-id/"><b>Open the app</b></a> · works on iPhone, Android and computers · nothing to install · nothing is uploaded</p>

![Left: a clean identity card. Right: the same card with its number hidden and "Copy only for Harbour Rentals" and the code K7Q-2MX stamped all over it.](docs/before-after.png)

Landlords, hotels, employers and car hire desks all ask for a photo of your passport or licence. You send it, and it sits in their inbox for years. In 2026 alone:

- a hotel check-in system [left more than a million passports, licences and selfies open to anyone](https://techcrunch.com/2026/05/15/a-hotel-check-in-system-left-a-million-passports-and-drivers-licenses-open-for-anyone-to-see/)
- Quest Apartment Hotels in Australia [told guests to replace their passports and licences](https://www.abc.net.au/news/2026-09-23/quest-tells-customers-to-replace-passports-amid-security-breach/107177222) after a breach

When that happens, two questions matter: *who has a copy of my ID?* and *is this one theirs?* This app answers both.

## What it does

1. **Choose a photo or scanned PDF of your ID.** Front, back, as many pages as you need.
2. **Hide what they don't need.** Drag a box over the document number, signature or anything else. The pixels are replaced, not covered.
3. **Say who it's for.** The name, reason, date and a unique code are stamped across the whole picture.
4. **Send it.** Share or save a PDF or picture.

The app then remembers who has a copy:

![Demo: opening an ID, hiding its number, stamping it for Harbour Rentals and saving it. Later, typing part of the code brings up "That copy was made for Harbour Rentals."](docs/demo.gif)

- **Found a leaked copy?** Type any three or more characters of its code and see who it was made for.
- **Don't need them to have it any more?** It writes the message asking them to delete it, and you track the answer.
- **Already sent your ID to people?** Add them too, so you know who to ask the next time a breach is in the news.

The app speaks English, Spanish, French and German, and stamps in four more languages.

<img src="docs/phone.png" width="280" align="right" alt="The app on an iPhone">

## Don't trust me, check

You shouldn't put your passport into a website because it says it's private. So:

- **The browser enforces it.** The page's [security policy](index.html) sets `connect-src 'none'` and `form-action 'none'`, so the browser itself blocks it from sending data. Open the developer tools and try `fetch('/')`.
- **Turn on airplane mode** after opening it. Everything still works.
- **Read it.** It's a handful of plain JavaScript files with no dependencies, no build step, no analytics and no server. Even the PDF reader is written for this app.

Your photo is never stored, not even on your own device. The list of who has a copy is kept in your browser only.

## What the tests prove

- What you hide leaves no trace: two IDs that differ only under a hidden area produce **byte-for-byte identical files**.
- Location and camera data in your photo don't end up in the copy.
- On an ID-shaped page, any cut-out at least 40% as wide and 40% as tall still contains the complete code, so cropping doesn't get rid of it.
- Every letter of the stamp shows on light, dark, grey and striped backgrounds.
- A PDF is drawn exactly or refused. If a page has something the app doesn't fully understand, it says so, so it can't quietly skip a black box someone drew over a number.
- The browser refuses every way of sending data that the tests try.

```bash
node tests/core.test.js          # logic
python3 tests/run_browser.py     # the real app, in headless Chrome
```

You can also open `tests/browser.html` on localhost in any browser. All of it passes in Chrome and in Safari on iPhone (iOS 27 simulator).

## What it can't do

- **A stamp discourages misuse. It doesn't make it impossible.** Someone patient, or a good image editor, can still remove parts of it. The wavy, one-off pattern makes that slower and easier to spot.
- **A code tells you whose copy leaked, not who's to blame.** They may have been hacked themselves.
- **Some places are legally entitled to an unmarked copy.** Banks often are. Ask first, and ask whether showing it in person would do.
- **Your list lives in one browser.** Clearing browsing data erases it, and Safari can clear it if you don't visit for a week. Back it up, or add the app to your Home Screen.
- **It opens scanned PDFs, not every PDF.** Pages with real text, like a downloaded letter, are refused. Take a screenshot of the page instead.

## Run your own copy

It's a folder of static files, so any web server works:

```bash
git clone https://github.com/fouzan09/who-has-my-id
cd who-has-my-id
python3 -m http.server
```

To host it, fork this repository and turn on GitHub Pages in its settings.

## Help wanted

- **Stamp languages.** There are eight: English, Spanish, French, German, Italian, Portuguese, Dutch and Indonesian. If one reads oddly to you, fix it in [`js/core.js`](js/core.js). Adding a language takes about four lines.
- **App languages.** Copy the English block in [`js/i18n.js`](js/i18n.js) and translate it. The Spanish, French and German haven't been checked by native speakers yet, so corrections are very welcome.
- **PDFs that should open but don't.** Please say which app made the file. Don't attach a real ID.

Found a way to recover something that was hidden, or to make the page send data? Please open an issue. That's the most useful bug you could report.

## Others doing this well

The Dutch government's [KopieID](https://www.government.nl/topics/identity-fraud/question-and-answer/how-do-i-make-a-secure-copy-of-my-id-with-the-kopieid-app) app inspired this one. [Cachety](https://github.com/cachety/cachety) stamps PDFs in the browser and comes in many languages. This app's own addition is the code on each copy and the list of who has one.

## License

[MIT](LICENSE). The ID card in the pictures is invented, and so is Utopia.
