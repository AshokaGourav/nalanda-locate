# NALANDA Locate: book locator for NALANDA LRC, IIM Jammu

Readers click **Locate** next to a call number in the Koha OPAC and see where the book is shelved:

- the floor
- the collection
- the rack and section (for example Rack 1B, Section 5)
- the shelf range, highlighted on the floor map

Staff maintain the map, racks and call-number ranges in a browser-based admin panel.

- **Public locator** (`index.html`) works on phones, OPAC kiosks and desktops. It offers search by call number or subject, a floor directory, "You are here", Send to phone (QR) and print.
- **Admin panel** (`admin.html`) has these sections:
  - floors with plan upload
  - collections matched to Koha codes
  - a visual rack editor (draw, move, resize, split into sections, other side, next rack)
  - a ranges table with CSV import and export, plus overlap checks
  - landmarks
  - branding and messages
  - automatic backups and a usage report
- **Koha integration** (`koha/opacuserjs.js`) is one paste into OPACUserJS. It adds buttons on record pages and search results, and opens the map as a pop-up or in a new tab.
- **Call-number engine** handles Dewey with Cutter or three-letter book numbers, Library of Congress, and alphanumeric schemes. The end of a range includes everything below it in the class, as on shelf guides.

## Live site (GitHub Pages)

- Map: <https://ashokagourav.github.io/nalanda-locate/>
- Try a call number: <https://ashokagourav.github.io/nalanda-locate/?callno=330.2%20S224>
- Admin panel: <https://ashokagourav.github.io/nalanda-locate/admin.html>

The rack ranges are placeholders until the library's own lists are entered.

### Add the Locate button to Koha

1. Open [`koha/opacuserjs.js`](koha/opacuserjs.js). Its address is already set to this site.
2. In the Koha staff interface go to **Administration → System preferences → OPACUserJS**. Paste the whole file at the end of what is already there (replace any older NALANDA Locate block) and press **Save all OPAC preferences**.
3. Reload a record page in the OPAC with Ctrl+F5 and click **Locate**.

### Change racks, ranges or plans

GitHub Pages cannot run PHP, so the admin panel works in **browser-only mode**: anyone can open it, but changes stay in that browser until someone with access to this repository publishes them.

1. Open the admin panel, make the changes and press **Save**. The map in the same browser previews them under a "Preview" banner.
2. Go to **Backup & data → Download config.json**.
3. On GitHub open the [`data`](data) folder, choose **Add file → Upload files**, drop in the downloaded `config.json` and press **Commit changes**.
4. After about a minute the live map shows the changes for everyone.

To fill in many ranges at once, use **Racks & ranges → Export CSV**, edit the file in Excel, then **Import CSV** before step 2.

## Install on your own server instead

1. Copy this folder to a PHP-enabled web server (the Koha server is ideal). See **INSTALL.md**.
2. Open `admin.html`, enter the setup code from `private/setup-code.php`, and set a password.
3. Upload your floor plans, add collections, draw the racks and enter their ranges. Then press **Save**.
4. Copy the code from **Koha link** into Koha's **OPACUserJS** system preference.

The folder ships with NALANDA's Ground Floor plan (36 rack sections, placeholder ranges) and a sample First Floor, so you can try everything first. Remove them under **Backup & data → Clear floors, collections and racks**.

Requirements: any modern browser. PHP 7.4 or newer is needed for saving on the server; without PHP the admin panel runs in browser-only mode. No database is needed.

## What changed in 1.2

- The Koha pop-up now explains a missing or unreachable locator instead of showing a blank page: it says when `LOCATE_URL` is still the example address, and after 8 seconds without an answer it offers **Open it in a new tab**.

## What changed in 1.1

- NALANDA's own Ground Floor plan, with Racks 1A, 1B, 2A and 2B divided into 9 sections each (6 shelves per section) and the display areas (Reference, New Arrivals, Fiction, Indian Language Books, Must Read, Thematic Display, Faculty Publications).
- Readers are sent to the exact section ("Rack 1B · Section 5") and see a small grid of that rack face with their section highlighted.
- Map editor: **Split into sections**, **Next section**, and which end section 1 is at when facing the shelf.
- Floors: racks can be drawn as a coloured fill, an outline only, or hidden until searched, so a detailed plan stays readable.
- CSV import and export include *section* and *levels*; columns missing from a file are left as they are.

