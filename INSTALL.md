# NALANDA Locate: installation and setup guide

NALANDA Locate is a shelf-finder for the library. A reader clicks **Locate** next to a call number in the Koha OPAC, and a floor map opens with the floor, rack and shelf range highlighted. Library staff keep the map up to date in an admin panel. Every floor, rack, range, colour and message can be changed there without touching any code.

It is plain HTML, CSS and JavaScript plus one small PHP file. There is no database to install.

---

## 1. What is in the folder

| Path | What it is |
|---|---|
| `index.html` | The public locator that readers see (also opened from Koha) |
| `admin.html` | The admin panel for library staff |
| `api.php` | Saves changes, uploads, backups and usage counts (needs PHP 7.4 or newer) |
| `data/config.json` | All settings: floors, collections, racks, ranges, branding. Ships with **sample data** |
| `uploads/` | Floor-plan images and logo (sample plans included) |
| `private/` | Password hash, automatic backups, usage log. **Never served to the web** |
| `koha/opacuserjs.js` | The code that adds the Locate button to the Koha OPAC |
| `koha/apache-locate.conf` | Ready-made Apache settings for the Koha server |
| `templates/racks-template.csv` | Spreadsheet layout for entering rack ranges in Excel |
| `assets/` | Styles, scripts, fonts and the QR-code library |

---

## 2. Choose where to host it

| Option | Best when | Notes |
|---|---|---|
| **A. On the Koha server** (recommended) | You have SSH access to the Koha machine | Same address as the OPAC, so the pop-up map works with no browser warnings |
| **B. On the library website** (cPanel or any PHP host) | The website already runs PHP, e.g. library.iimj.ac.in | Use HTTPS if the OPAC uses HTTPS |
| **C. Without PHP** | Only static hosting is available | The admin panel runs in "browser-only mode": you export `config.json` and upload it yourself |

---

## 3A. Install on the Koha server (Ubuntu or Debian)

Run these on the Koha server. Replace `library` with your Koha instance name (`sudo koha-list` shows it).

```bash
# 1. Install PHP for Apache (works alongside Koha's mpm_itk)
sudo apt update
sudo apt install -y php libapache2-mod-php unzip

# 2. Copy the locator into place
sudo mkdir -p /var/www/locate
sudo unzip nalanda-locate-v1.2.zip -d /tmp/locate-unzip
sudo cp -r /tmp/locate-unzip/nalanda-locate/. /var/www/locate/

# 3. Let both the Koha instance user and www-data write the three data folders
sudo chown -R root:root /var/www/locate
sudo chown -R library-koha:www-data /var/www/locate/data /var/www/locate/uploads /var/www/locate/private
sudo find /var/www/locate/data /var/www/locate/uploads /var/www/locate/private -type d -exec chmod 2775 {} \;
sudo find /var/www/locate/data /var/www/locate/uploads /var/www/locate/private -type f -exec chmod 664 {} \;

# 4. Publish it at /locate on every Koha site
sudo cp /var/www/locate/koha/apache-locate.conf /etc/apache2/conf-available/locate.conf
sudo a2enconf locate
sudo a2enmod headers
sudo apache2ctl configtest && sudo systemctl reload apache2
```

Open `https://<your-opac-address>/locate/`. You should see the sample map.

> **Why the ownership step matters.** Koha's Apache runs each instance as its own user (`library-koha`) through `mpm_itk`. PHP writes `config.json`, backups and uploads as that user. If saving fails with "The server cannot write to …", repeat step 3.

## 3B. Install on a PHP web host (cPanel, shared hosting)

1. Upload the **contents** of the `nalanda-locate` folder to a folder such as `public_html/locate/`.
2. Make `data`, `uploads` and `private` writable by the web server (permission 775 in the cPanel File Manager is usually enough).
3. The included `.htaccess` files protect `private/` and stop scripts running from `uploads/`. If the site shows *500 Internal Server Error*, your host does not allow these overrides. Ask the host to allow them, or delete the `.htaccess` files and ask the host to block web access to `private/`.
4. Open `https://<your-site>/locate/`.

## 3C. No PHP available

Upload the folder to any web server. Readers can use the locator straight away. In the admin panel, **Save** keeps changes in that browser. To publish, open **Backup & data**, choose **Download config.json**, and upload the file over `data/config.json` on the server.

### GitHub Pages

This repository is set up for GitHub Pages (the empty `.nojekyll` file makes Pages serve every file as it is). In the repository go to **Settings → Pages**, choose **Deploy from a branch**, branch **main**, folder **/ (root)**, and save. The locator appears at `https://<account>.github.io/<repository>/` about a minute later. To publish admin changes, upload the downloaded `config.json` into the `data` folder of the repository.

### Nginx

If the server runs Nginx with PHP-FPM, add this inside the `server { }` block and adjust the paths and PHP version:

```nginx
location ^~ /locate/private/ { deny all; }
location ~ ^/locate/uploads/.*\.(php|phtml|phar|html?|svg)$ { deny all; }
location ^~ /locate/ {
    alias /var/www/locate/;
    index index.html;
    location ~ ^/locate/api\.php$ {
        include fastcgi_params;
        fastcgi_param SCRIPT_FILENAME /var/www/locate/api.php;
        fastcgi_pass unix:/run/php/php8.3-fpm.sock;
    }
}
```

---

## 4. First sign-in

1. Open `…/locate/admin.html`. The first visit asks you to **set the admin password**.
2. The page asks for a **setup code**. This proves that you manage the server. Read it from the file `private/setup-code.php`:
   ```bash
   sudo cat /var/www/locate/private/setup-code.php
   ```
   (On cPanel, open the file in File Manager.) The line reads `SETUP CODE: XXXXXXXX`.
3. Enter the code and choose a password of at least 10 characters. The code file is deleted automatically.

Five wrong passwords lock sign-in for 15 minutes. Change the password later under **Password**.

---

## 5. Set up your library (in the admin panel)

The **Setup guide** page in the admin panel walks through the same steps with links.

1. **Start fresh.** The package ships with sample floors and racks. To begin from a blank map, go to **Backup & data → Clear floors, collections and racks**. Alternatively, edit the sample in place.
2. **Floors.** Add *Ground Floor* and *First Floor* and upload each floor plan.
   - Use PNG or JPG, top-down, ideally 2000 px wide or more. Export PDF or AutoCAD drawings as images first.
   - Tick **Entrance floor** on the Ground Floor and write a line on how to reach each floor.
3. **Collections.** Add one collection per shelf sequence, such as General Stacks, Reference, Book Bank, Theses or Periodicals.
   - Under *Koha codes and names*, list the shelving-location code and description exactly as in Koha, for example `GEN, General Stacks`. You find them in **Koha → Administration → Authorized values → LOC** (and **CCODE**).
   - For call numbers with a prefix such as `REF 030 BRI`, enter `REF` under *Call-number prefixes*.
4. **Map editor.** For each floor:
   - Choose **Draw rack** (R) and drag over one face of a rack. Type its label (R1), side (A) and the **From**/**To** call numbers.
   - **Other side** adds the opposite face. **Next rack** copies the rack with the next number.
   - Add **landmarks** (stairs, lift, desk, OPAC) and the blue **You are here** dot at the entrance.
5. **Check.** The **Overview** lists overlapping or invalid ranges. Test a few call numbers from your catalogue.
6. **Save.** Readers see the change immediately.

### Racks with numbered sections

Some plans divide each rack face into sections, for example 9 sections of 6 shelves. Locate readers to the exact section by giving each section its own range:

- Draw the whole face, then choose **Split into sections**. Enter the number of sections and the shelves in each; the sections are numbered 1, 2, 3… for you.
- Each section then gets a **From**/**To** range. A section with no range yet is ignored by searches and listed under problems until you fill it in.
- The result card shows the rack face as a small grid (sections across, shelves S1 at the top down to S6), with the reader's section highlighted.
- For each face, set **Facing the shelf, section 1 is on the** *Left* or *Right*. The grid is drawn the way a reader sees the shelf, so this keeps it true on faces that are read from the other side of the aisle.
- **Next section** jumps to the next section of the same face (or adds it if it is the last), so you can type the ranges one after another.
- If your plan already draws the racks, set **Floors → Racks on the public map** to *Outline only*. Your drawing then stays readable and only the reader's section is coloured.

### How ranges work

- **From** is the first call number on the rack face. **To** is the last one.
- The **To** number includes everything below it in the classification: `339.99` covers `339.99 S224`, and `330.2 M` covers every `330.2` book whose book number starts with M.
- Leave both blank for a display area such as New Arrivals or current journals.
- Three schemes are supported: **Dewey (DDC)** with Cutter or three-letter book numbers, **Library of Congress**, and **alphanumeric** (theses, accession numbers).

### Entering many racks at once

Export the racks from **Racks & ranges → Export CSV**, or start from `templates/racks-template.csv` (columns include *section* and *levels*, the shelves per section). Fill the ranges in Excel, save as CSV, then **Import CSV**; rows are matched by id, or by floor + rack + side + section. Racks without x/y/w/h columns are placed at the left edge of the floor for you to drag into position.

---

## 6. Add the Locate button to Koha

1. Install the locator first (section 3) and open its admin panel **from where it is hosted**, for example `https://opac.iimj.ac.in/locate/admin.html` or `https://ashokagourav.github.io/nalanda-locate/admin.html`. Open **Koha link**, check the locator address and choose *pop-up* or *new tab*. Do not copy the code from the online demo: its address is private and cannot be shown inside Koha.
2. Click **Copy code**.
3. In the Koha staff interface go to **Administration → System preferences** and search for **OPACUserJS**. Paste the code **at the end** of what is already there, then press **Save all OPAC preferences**.
4. Recommended: set **OPACItemLocation** to *shelving location and call number* (or *call number only*) so search results show call numbers.
5. Open any record in the OPAC. Each call number now has a **Locate** button. On phones a "Find it on the library map" strip appears above the holdings table.

The button passes the call number, shelving location, collection, item type, title and status to the map. A record shelved in Reference is therefore sent to the Reference racks even when General Stacks has the same class number.

---

## 7. When books are shifted

1. Open **Racks & ranges** and filter by floor or collection.
2. Change the **From** and **To** numbers of the racks that moved. Overlaps and invalid numbers are flagged at the top.
3. Press **Save**. A backup of the previous ranges is kept automatically (the latest 60). Restore one from **Backup & data**.

---

## 8. Extras

| Address | What it does |
|---|---|
| `index.html?callno=330.2%20S224&loc=General%20Stacks` | Opens the map at that book (this is what Koha uses) |
| `index.html?floor=ff` | Opens a floor (use the floor id from Floors) |
| `index.html?kiosk=120` | For an OPAC kiosk: returns to the start screen after 120 seconds idle |
| `index.html?here=<landmark id>` | Moves "You are here" to that landmark. Useful for QR stickers on each floor: select the landmark in the map editor and copy its sticker link |
| `index.html?embed=1` | Compact view without header and footer (used inside the Koha pop-up) |

- **Send to phone** shows a QR code so readers can carry the map to the shelf.
- **Usage** in the admin panel counts lookups and lists call numbers that could not be placed (usually a range that needs widening). No reader details are recorded. Switch counting off under *Branding & text*.

---

## 9. Troubleshooting

| Problem | Fix |
|---|---|
| Admin says **Browser-only mode** on the server | PHP is not running for this folder. Install `libapache2-mod-php` (3A step 1) and reload Apache. Visiting `…/locate/api.php?action=ping` should show `{"ok":true,…}` |
| "The server cannot write to …" | Repeat the ownership commands in 3A step 3, or set the folder to 775 on cPanel |
| The Koha pop-up shows a grey page, a cloud or "refused to connect" | The browser cannot open the locator's address. Click **Open in new tab** in the pop-up: if that also fails, `LOCATE_URL` in OPACUserJS is wrong or still the example `library.example.ac.in`; install the locator (section 3) and paste the code again from **Koha link**. If the new tab works, the server hosting the locator forbids being shown inside another site; host it under the OPAC address (3A) |
| The Koha pop-up is empty | The locator is on `http://` while the OPAC is `https://`, or Koha's security policy blocks frames. Host the locator on the Koha server over HTTPS, or choose *new browser tab* in **Koha link** |
| No Locate button in Koha | Make sure the code is in **OPACUserJS** (not OPACUserCSS) and saved. Reload the OPAC page with Ctrl+F5 |
| No buttons in search results | Set **OPACItemLocation** so results show call numbers |
| A book points to the wrong rack | Test its call number on the **Overview**. Check the collection's Koha codes and the ranges either side |
| Uploads fail for big images | Raise `upload_max_filesize` and `post_max_size` in php.ini (20M is plenty), or export the plan at about 3000 px wide |
| Forgot the admin password | Delete `private/auth.php` on the server, open admin.html, and set a new one with the new setup code from `private/setup-code.php` |

---

## 10. Security notes

- Passwords are stored only as a bcrypt hash in `private/auth.php`. Sessions expire after 4 hours of inactivity. All changes require a CSRF token.
- `private/` is blocked from the web by the Apache configuration and `.htaccess`. Its PHP files also refuse to output anything if requested.
- Uploaded files are checked to be real images and renamed. Nothing in `uploads/` can run as a script.
- Use HTTPS so that the admin password is never sent in clear text.

## 11. Credits and licences

- Fonts: Atkinson Hyperlegible Next (Braille Institute), Barlow Semi Condensed, IBM Plex Mono, all under the SIL Open Font License (see `assets/fonts`).
- QR codes: qrcode-generator by Kazuhiko Arase, MIT licence (see `assets/vendor`).
