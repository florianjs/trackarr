# Appearance

**Admin Panel → Appearance** changes the look of the whole site without touching code. Use **Save** for general appearance changes and **Publish** for the home design. Images are public as soon as they are uploaded.

## Theme

- **Presets**: 18 ready-made themes, from Trackarr and Midnight to Ocean, Neon, Coffee, Paper or Pure black (for OLED screens). Each one sets both the light and the dark theme.
- **Colours**: adjust any of the 15 colours of the light and dark themes (backgrounds, borders, text, buttons, and the meaningful colours: accent/freeleech, upload, download, errors). Picking a preset clears the colours set by hand.
- **Corners**: from square to round, for buttons, fields and cards.

Members still choose light, dark or system in their menu.

## Home design

Choose **Home design** in **Admin Panel → Appearance**. All designs keep the same sidebar, search, transfer meter and account menu. Classic keeps the original dashboard. The four other designs add a featured section above the account, upload and community tools.

| Design | Featured section | Automatic header |
| --- | --- | --- |
| Cinema | Wide artwork and a row of posters | Frosted glass |
| Crystal | Translucent panel and compact listings | Floating |
| Gallery | Overlapping posters and a grid of stills | Floating |
| Editorial | Split layout with serif headings | Solid |

Choose a header style for each design. **Full screen preview** opens the actual dashboard with the current catalogue. Use the sliders in the preview to change settings. Close the preview and click **Save draft** to store the selected design for administrators. **Publish** asks for confirmation before replacing the member home page. Each design keeps its own draft.

Cinema can show a poster over the backdrop. Crystal adjusts the blur. Gallery can layer the covers. Editorial can put the image on the left. Classic offers compact posters.

- **Automatic** uses the five latest active, approved torrents with a [local poster](./posters.md) or banner. Set the wide image in the torrent upload or edit form. An optional rotation advances every ten seconds and starts paused for visitors who prefer reduced motion. Without artwork the banner shows a greeting.
- **Manual** uses your own title and description with a selected release banner, **Images → Home banner**, or a bundled landscape. The title, description and site-wide image are public. Keep private details out of them.

The rankings compare completed downloads and comment counts among the latest 100 illustrated releases. Empty rankings disappear. Admin posts from the Announcements channel stay on the dashboard for readers of that channel. Open **Shoutbox** in the sidebar for conversations.

The designs only load images from this site. To disable external [poster searches](./posters.md), leave both TMDB keys unset and keep AniList and TVmaze off in **Administration → Integrations → Metadata**. The database on your server stores uploads.

During local development, sign in and open `/` to compare all five designs on the member dashboard. The palette button collapses the selector. Use the sliders to try a different header or reset to the site settings. The choice lasts for the browser session, including reloads. It never updates the site settings. Production builds omit these controls from the dashboard.

### Visual editor

**Open the visual editor** (from **Home design** or **Menus and top bar**) shows the real site next to its settings. Click a block to select it, drag it to move it, and switch between computer, tablet and phone. Nothing changes for members until you publish. It is the default way to edit on a computer: **Edit as a list** opens the plain list described below, which small screens show directly.

**Templates** offers eight ready-made looks. One click changes the blocks, colours, fonts and menu position; your links, texts, images and block options are kept. **Undo** brings the previous look back.

**Share this look** appears at the top of **Templates**. Choose **Export** to download the current design as a JSON file. On another Trackarr site, select **Import**, review the draft, then publish. Use the same version of Trackarr on both sites or import a file from an older version.

The file includes colours, fonts, corners, block settings, login layout and menu order. It replaces the destination's menu groups and includes the names of custom groups. Links from a group that disappears move to the first group. Each site keeps its own links, menu labels, block titles, categories, featured torrents, texts, images, currency name and account balance visibility setting.

**My templates** lets you save up to 50 named designs in your admin account without publishing them. Select **Apply** to preview a saved design. Open its **…** menu to rename it, replace it with the current design, export it or delete it. Saved templates use the same format as exported files.

**Top bar** lets you show the member's bonus balance and rename the currency. Leave the name blank for the translated default. The **Account menu** has its own balance switch.

Each block has its own options. Those left alone keep the usual look:

- **Content**: title, "See all" link, number of items, details shown (quality, platform, year, size, seeders, leechers...). Every list of torrents can be limited to one or more categories; a category includes its subcategories.
- **Movement**: poster rows scroll with arrows, by themselves, continuously, or become a grid. Moving rows stop under the pointer, have a pause button, and stay still for members who asked their system for less motion.
- **Appearance**: size, poster size (rankings: small, medium, large or very large), format, height, columns, spacing and place of the titles, depending on the block.
- **Placement**: space above, and computers or phones only.

Up to four poster rows can be shown, for example one per category. The most downloaded and most commented blocks rank the 100 latest illustrated torrents (of the chosen categories, if any).

### Blocks

**Admin Panel → Branding → Home design** lists every block of the home page. Drag them to change the order, switch them on or off, and pick **Full width** or **Half width**. Two half blocks in a row sit side by side on wide screens. The hero, account summary and poster shelf always take the whole row.

**Quests** is optional. Enable quests and trophies, then add the block in the visual editor. The preview uses sample progress. Members see their own daily and weekly quests and can claim rewards on the home page. Compact mode hides the streak and descriptions.

Under **Streak background**, choose a built-in scene, a colour, a gradient or frosted glass. Choose **Image** to preview a still PNG, JPEG or WebP up to 8 MB and adjust the framing. Publishing uploads the image and replaces any previous custom background. A template that uses a custom image uses the destination site's own upload, or keeps its current background if there is no upload.

**Members online** shows linked usernames without avatars. It is off by default. Choose how many names to show (5 to 50) and publish the layout. The editor uses sample names. On the home page the list refreshes once a minute while visible and shows members active on the site in the last two minutes. Seeding alone does not count. Private profiles, members who hide when they were last seen and members blocked in either direction are left out. The names are picked among the 150 most recently active members, so a very busy site where many of them are hidden can show fewer names.

The **Shoutbox** block puts the chat on the home page. It is off by default and not recommended on busy sites: every open home page keeps asking the server for new messages. To limit the cost, the block asks nothing until it is on screen, stops when the tab is hidden, and checks every 8 seconds instead of 4. The dedicated page stays available.

## Menus and top bar

**Admin Panel → Appearance → Menus and top bar** arranges the member area. **Full screen preview** shows the result before you save.

- **Main menu**: place it at the start, at the end or across the top. Reorder entries, move them between groups, rename them, change their icon, hide them, and add your own groups. Phones always use the side menu.
- **Top bar**: choose and order the search, site activity, freeleech badge and transfer meter.
- **Account menu**: choose and order the shop, profile and integrations links. The passkey, theme, language, security and sign out always stay.
- **Links**: add your own links in all three places, to a page of the site (`/forum/...`) or another site (`https://...`). Other sites open in a new tab. Only signed-in members receive these links.

The **Rules** entry appears once **Site Rules** is filled in the branding settings. It opens the `/rules` page, and the upload page shows the same text next to the form.

Hiding an entry only removes the link: the page behind it keeps its own permissions and stays reachable by address. **Administration** cannot be hidden from administrators, and the admin area keeps its own menu. Names you type are shown in every language. To change the name of a built-in entry language by language, leave its name empty here and use **Texts**; the names of your own links cannot be translated. An entry added by a later version appears in its default group.

## Typography

Pick the font of the body text, of the headings and of numbers and code. Fonts are bundled with Trackarr (the Content Security Policy only allows fonts from the site itself):

| Text           | Fonts                                                                  |
| -------------- | ---------------------------------------------------------------------- |
| Body, headings | IBM Plex Sans, Inter, Space Grotesk, Nunito, Source Serif 4, system    |
| Numbers, code  | IBM Plex Mono, JetBrains Mono, system monospace                        |

## Images

| Slot                | Where                                              |
| ------------------- | -------------------------------------------------- |
| Login page picture  | Split and Background login designs                 |
| Header banner       | Above the top bar, on every member page            |
| Home banner         | Top of the member dashboard                        |

PNG, JPEG or WebP, 8 MB max. Images are saved as soon as they are uploaded and stored in the database, like logos. The logo and favicon stay in **Branding**.

The header banner is at most 200 px high and fills the width of the page, so 1920 x 200 px works best. It keeps a 4:1 shape on phones, and the edges can be cropped.

## Login page

Four designs for the sign-in and sign-up pages, with a live preview:

- **Centered**: logo and form in the middle (default)
- **Split**: picture on the left, form on the right
- **Background**: full-page picture behind a translucent card
- **Minimal**: plain, left-aligned, without the logo tile

Without a picture, Split and Background use the accent colour.

## Texts

Replace any text of the interface, language by language: search a key or a text, type your version, save. An empty field restores the shipped text.

- Keep the words between braces, such as `{name}`: they are replaced by values.
- Plural forms are separated by ` | `, like in the original text.
- Texts are shown as plain text, never as HTML.

Overrides are kept across updates. A text that changes in a new release keeps your version until you reset it.
