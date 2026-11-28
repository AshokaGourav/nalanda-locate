<?php
/**
 * NALANDA Locate — backend API (PHP 7.4 or newer).
 *
 * Optional: without PHP the public locator still works from data/config.json
 * and the admin panel runs in browser-only mode.
 *
 * Actions (api.php?action=...):
 *   ping                      status, used by both pages
 *   setup     POST            first run: set the admin password (needs the setup code)
 *   login     POST            sign in
 *   logout    POST            sign out
 *   save      POST + CSRF     write data/config.json (keeps a backup)
 *   upload    POST + CSRF     store a floor-plan or logo image in uploads/
 *   backups   GET             list automatic backups
 *   backup    GET             download one backup
 *   restore   POST + CSRF     read a backup back into the editor
 *   password  POST + CSRF     change the admin password
 *   log       POST (public)   count a lookup (no reader data)
 *   stats     GET             usage summary
 *   usagecsv  GET             usage log download
 */
declare(strict_types=1);

const APP = 'nalanda-locate';
const VERSION = '1.2.0';
const MAX_CONFIG_BYTES = 8388608;      // 8 MB
const MAX_UPLOAD_BYTES = 15728640;     // 15 MB
const MAX_LOG_BYTES = 20971520;        // 20 MB per month
const KEEP_BACKUPS = 60;
const MAX_ATTEMPTS = 5;
const LOCK_SECONDS = 900;              // 15 minutes
const SESSION_IDLE = 14400;            // 4 hours

define('ROOT_DIR', __DIR__);
define('DATA_DIR', ROOT_DIR . '/data');
define('UPLOAD_DIR', ROOT_DIR . '/uploads');
define('PRIVATE_DIR', ROOT_DIR . '/private');
define('CONFIG_FILE', DATA_DIR . '/config.json');
define('AUTH_FILE', PRIVATE_DIR . '/auth.php');
define('SETUP_FILE', PRIVATE_DIR . '/setup-code.php');
define('RATE_FILE', PRIVATE_DIR . '/attempts.json');
define('BACKUP_DIR', PRIVATE_DIR . '/backups');
define('LOG_DIR', PRIVATE_DIR . '/logs');
define('SESSION_DIR', PRIVATE_DIR . '/sessions');

ini_set('display_errors', '0');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: same-origin');
header('X-Frame-Options: SAMEORIGIN');
header('Cache-Control: no-store, max-age=0');

/* ------------------------------------------------------------------ output */
function out(array $data, int $code = 200): void
{
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    exit;
}

function fail(string $message, int $code = 400): void
{
    out(['ok' => false, 'error' => $message], $code);
}

/* ------------------------------------------------------------------- files */
function ensure_dirs(): void
{
    foreach ([PRIVATE_DIR, BACKUP_DIR, LOG_DIR, SESSION_DIR] as $d) {
        if (!is_dir($d) && @mkdir($d, 0775, true)) {
            @chmod($d, 02775);   // keep group write (and the group) whatever the umask
        }
    }
    $ht = PRIVATE_DIR . '/.htaccess';
    if (is_dir(PRIVATE_DIR) && !is_file($ht)) {
        @file_put_contents($ht, "# No web access to anything in this folder\n<IfModule mod_authz_core.c>\n  Require all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\n  Order allow,deny\n  Deny from all\n</IfModule>\n");
    }
}

function write_atomic(string $file, string $content): void
{
    $dir = dirname($file);
    if (!is_dir($dir)) {
        if (!@mkdir($dir, 0775, true)) {
            fail('The server cannot create the folder "' . basename($dir) . '". Check the folder permissions.', 500);
        }
        @chmod($dir, 02775);
    }
    $tmp = $dir . '/.tmp-' . bin2hex(random_bytes(6));
    if (@file_put_contents($tmp, $content, LOCK_EX) === false) {
        fail('The server cannot write to the "' . basename($dir) . '" folder. Give the web server user write access to it.', 500);
    }
    @chmod($tmp, 0664);
    if (!@rename($tmp, $file)) {
        @unlink($tmp);
        fail('Could not replace ' . basename($file) . '. Check the folder permissions.', 500);
    }
}

function image_ext(string $mime): ?string
{
    $map = ['image/png' => 'png', 'image/jpeg' => 'jpg', 'image/gif' => 'gif', 'image/webp' => 'webp'];
    return $map[$mime] ?? null;
}

function new_image_name(string $kind, string $ext): string
{
    return $kind . '-' . gmdate('Ymd-His') . '-' . bin2hex(random_bytes(4)) . '.' . $ext;
}

/* ------------------------------------------------------------------ session */
function is_https(): bool
{
    if (!empty($_SERVER['HTTPS']) && strtolower((string) $_SERVER['HTTPS']) !== 'off') {
        return true;
    }
    return strtolower((string) ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https';
}

function start_session(): void
{
    if (session_status() === PHP_SESSION_ACTIVE) {
        return;
    }
    $path = rtrim(str_replace('\\', '/', dirname((string) ($_SERVER['SCRIPT_NAME'] ?? '/'))), '/') . '/';
    if (is_dir(SESSION_DIR) && is_writable(SESSION_DIR)) {
        session_save_path(SESSION_DIR);
        ini_set('session.gc_probability', '1');
        ini_set('session.gc_divisor', '50');
        ini_set('session.gc_maxlifetime', (string) SESSION_IDLE);
    }
    ini_set('session.use_strict_mode', '1');
    ini_set('session.use_only_cookies', '1');
    session_name('LOCATESESS');
    session_set_cookie_params([
        'lifetime' => 0,
        'path' => $path,
        'secure' => is_https(),
        'httponly' => true,
        'samesite' => 'Strict',
    ]);
    session_start();
    if (!empty($_SESSION['auth']) && (time() - (int) ($_SESSION['seen'] ?? 0)) > SESSION_IDLE) {
        $_SESSION = [];
        session_regenerate_id(true);
    }
    if (!empty($_SESSION['auth'])) {
        $_SESSION['seen'] = time();
    }
}

function has_session_cookie(): bool
{
    return isset($_COOKIE['LOCATESESS']) && is_string($_COOKIE['LOCATESESS']);
}

function login_session(): void
{
    start_session();
    session_regenerate_id(true);
    $_SESSION['auth'] = true;
    $_SESSION['seen'] = time();
    $_SESSION['csrf'] = bin2hex(random_bytes(24));
}

function require_post(): void
{
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
        fail('Use POST for this action.', 405);
    }
}

function require_auth(): void
{
    if (!has_session_cookie()) {
        fail('Please sign in.', 401);
    }
    start_session();
    if (empty($_SESSION['auth'])) {
        fail('Please sign in again.', 401);
    }
}

function require_csrf(): void
{
    require_auth();
    $token = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
    if (!is_string($token) || empty($_SESSION['csrf']) || !hash_equals((string) $_SESSION['csrf'], $token)) {
        fail('Your session has expired. Please sign in again.', 403);
    }
}

function body_json(int $max = 65536): array
{
    $raw = file_get_contents('php://input', false, null, 0, $max + 1);
    if ($raw === false || strlen($raw) > $max) {
        fail('The request is too large.', 413);
    }
    $data = json_decode($raw, true);
    if (!is_array($data)) {
        fail('The request could not be read.', 400);
    }
    return $data;
}

/* --------------------------------------------------------------------- auth */
function auth_read(): ?array
{
    if (!is_file(AUTH_FILE)) {
        return null;
    }
    $raw = (string) @file_get_contents(AUTH_FILE);
    $json = preg_replace('/^<\?php.*?\?>\s*/s', '', $raw);
    $data = json_decode((string) $json, true);
    return (is_array($data) && !empty($data['hash'])) ? $data : null;
}

function auth_write(string $password): void
{
    $data = ['hash' => password_hash($password, PASSWORD_DEFAULT), 'changed' => gmdate('c')];
    write_atomic(AUTH_FILE, "<?php http_response_code(404); exit; ?>\n" . json_encode($data) . "\n");
    @chmod(AUTH_FILE, 0660);
}

// One-time code that proves the person setting the password can read files on the server.
function setup_code(): string
{
    if (is_file(SETUP_FILE)) {
        $raw = (string) @file_get_contents(SETUP_FILE);
        if (preg_match('/SETUP CODE:\s*([A-Z0-9]{8})/', $raw, $m)) {
            return $m[1];
        }
    }
    $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    $code = '';
    for ($i = 0; $i < 8; $i++) {
        $code .= $alphabet[random_int(0, strlen($alphabet) - 1)];
    }
    ensure_dirs();
    @file_put_contents(SETUP_FILE, "<?php http_response_code(404); exit; ?>\nSETUP CODE: {$code}\n\nType this code on the admin page (admin.html) to create the admin password.\nThis file is deleted automatically once the password is set.\n");
    @chmod(SETUP_FILE, 0660);
    return $code;
}

function client_key(): string
{
    return substr(hash('sha256', (string) ($_SERVER['REMOTE_ADDR'] ?? 'unknown') . '|' . APP), 0, 24);
}

function attempts_load(): array
{
    if (!is_file(RATE_FILE)) {
        return [];
    }
    $data = json_decode((string) @file_get_contents(RATE_FILE), true);
    return is_array($data) ? $data : [];
}

function attempts_save(array $all): void
{
    $now = time();
    foreach ($all as $k => $a) {
        if (!is_array($a) || ($now - (int) ($a['t'] ?? 0)) > LOCK_SECONDS * 4) {
            unset($all[$k]);
        }
    }
    @file_put_contents(RATE_FILE, json_encode($all), LOCK_EX);
}

function attempts_check(): void
{
    $all = attempts_load();
    $a = $all[client_key()] ?? null;
    if (is_array($a) && (int) $a['n'] >= MAX_ATTEMPTS && (time() - (int) $a['t']) < LOCK_SECONDS) {
        $wait = (int) ceil((LOCK_SECONDS - (time() - (int) $a['t'])) / 60);
        fail('Too many wrong attempts. Try again in ' . $wait . ' minute' . ($wait === 1 ? '' : 's') . '.', 429);
    }
}

function attempts_fail(): void
{
    $all = attempts_load();
    $k = client_key();
    $a = $all[$k] ?? ['n' => 0, 't' => time()];
    if ((time() - (int) $a['t']) > LOCK_SECONDS) {
        $a = ['n' => 0, 't' => time()];
    }
    $a['n'] = (int) $a['n'] + 1;
    $a['t'] = time();
    $all[$k] = $a;
    attempts_save($all);
    usleep(400000);
}

function attempts_clear(): void
{
    $all = attempts_load();
    unset($all[client_key()]);
    attempts_save($all);
}

/* --------------------------------------------------------------- config io */
function backup_current(): void
{
    if (!is_file(CONFIG_FILE)) {
        return;
    }
    if (!is_dir(BACKUP_DIR)) {
        @mkdir(BACKUP_DIR, 0775, true);
    }
    $name = 'config-' . gmdate('Ymd-His') . '-' . bin2hex(random_bytes(2)) . '.json';
    @copy(CONFIG_FILE, BACKUP_DIR . '/' . $name);
    $files = glob(BACKUP_DIR . '/config-*.json') ?: [];
    rsort($files);
    foreach (array_slice($files, KEEP_BACKUPS) as $old) {
        @unlink($old);
    }
}

function backup_path(string $name): string
{
    $name = basename($name);
    if (!preg_match('/^config-\d{8}-\d{6}-[0-9a-f]{4}\.json$/', $name) || !is_file(BACKUP_DIR . '/' . $name)) {
        fail('That backup was not found.', 404);
    }
    return BACKUP_DIR . '/' . $name;
}

// Images pasted into config.json by browser-only mode become real files here.
function save_data_uri(string $uri, string $kind): ?string
{
    if (!preg_match('#^data:image/(png|jpeg|jpg|gif|webp);base64,([A-Za-z0-9+/=\s]+)$#', $uri, $m)) {
        return null;
    }
    $bin = base64_decode((string) preg_replace('/\s+/', '', $m[2]), true);
    if ($bin === false || strlen($bin) > MAX_UPLOAD_BYTES) {
        return null;
    }
    $info = @getimagesizefromstring($bin);
    $ext = $info ? image_ext((string) $info['mime']) : null;
    if (!$ext) {
        return null;
    }
    if (!is_dir(UPLOAD_DIR)) {
        @mkdir(UPLOAD_DIR, 0775, true);
    }
    $name = new_image_name($kind, $ext);
    if (@file_put_contents(UPLOAD_DIR . '/' . $name, $bin) === false) {
        return null;
    }
    @chmod(UPLOAD_DIR . '/' . $name, 0664);
    return 'uploads/' . $name;
}

function extract_inline_images(array &$cfg): bool
{
    $changed = false;
    if (isset($cfg['floors']) && is_array($cfg['floors'])) {
        foreach ($cfg['floors'] as $i => $f) {
            if (is_array($f) && isset($f['image']) && is_string($f['image']) && strpos($f['image'], 'data:image/') === 0) {
                $path = save_data_uri($f['image'], 'floor');
                if ($path !== null) {
                    $cfg['floors'][$i]['image'] = $path;
                    $changed = true;
                }
            }
        }
    }
    if (isset($cfg['profile']) && is_array($cfg['profile']) && isset($cfg['profile']['logo'])
        && is_string($cfg['profile']['logo']) && strpos($cfg['profile']['logo'], 'data:image/') === 0) {
        $path = save_data_uri($cfg['profile']['logo'], 'logo');
        if ($path !== null) {
            $cfg['profile']['logo'] = $path;
            $changed = true;
        }
    }
    return $changed;
}

function upload_error_text(int $code): string
{
    switch ($code) {
        case UPLOAD_ERR_INI_SIZE:
        case UPLOAD_ERR_FORM_SIZE:
            return 'The image is larger than this server accepts (raise upload_max_filesize and post_max_size in php.ini, or upload a smaller image).';
        case UPLOAD_ERR_PARTIAL:
            return 'The upload was interrupted. Please try again.';
        case UPLOAD_ERR_NO_FILE:
            return 'No file was received.';
        case UPLOAD_ERR_NO_TMP_DIR:
        case UPLOAD_ERR_CANT_WRITE:
            return 'The server could not store the upload (temporary folder problem).';
        default:
            return 'The upload failed.';
    }
}

/* -------------------------------------------------------------------- usage */
function usage_enabled(): bool
{
    if (!is_file(CONFIG_FILE)) {
        return false;
    }
    $cfg = json_decode((string) @file_get_contents(CONFIG_FILE), true);
    return is_array($cfg) && (!isset($cfg['profile']['logUsage']) || $cfg['profile']['logUsage']);
}

function clean_field($v, int $max): string
{
    $v = is_scalar($v) ? (string) $v : '';
    $c = preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $v);
    $v = trim($c === null ? '' : $c);
    $v = function_exists('mb_substr') ? mb_substr($v, 0, $max) : substr($v, 0, $max);
    if ($v !== '' && strpos('=+-@', $v[0]) !== false && !preg_match('/^-?\d/', $v)) {
        $v = "'" . $v;   // keep spreadsheet formulas out of the CSV
    }
    return $v;
}

function usage_rows(int $days): array
{
    $tz = new DateTimeZone(date_default_timezone_get());
    $start = new DateTime('today', $tz);
    $start->modify('-' . ($days - 1) . ' days');
    $from = $start->getTimestamp();
    $rows = [];
    $m = new DateTime($start->format('Y-m-01'), $tz);
    $end = new DateTime('first day of next month', $tz);
    while ($m < $end) {
        $file = LOG_DIR . '/usage-' . $m->format('Y-m') . '.csv';
        if (is_file($file) && ($fh = @fopen($file, 'r'))) {
            while (($r = fgetcsv($fh, 4096, ',', '"', '\\')) !== false) {
                if (count($r) < 8) {
                    continue;
                }
                $t = strtotime($r[0]);
                if ($t !== false && $t >= $from) {
                    $rows[] = [$t, $r];
                }
            }
            fclose($fh);
        }
        $m->modify('+1 month');
    }
    return [$rows, $start];
}

function top_counts(array $counts, int $n): array
{
    arsort($counts);
    $out = [];
    foreach (array_slice($counts, 0, $n, true) as $name => $count) {
        $out[] = ['name' => (string) $name, 'count' => $count];
    }
    return $out;
}

/* ------------------------------------------------------------------ actions */
ensure_dirs();
$action = isset($_GET['action']) && is_string($_GET['action']) ? $_GET['action'] : '';

try {
    switch ($action) {
        case 'ping':
            $setup = auth_read() === null;
            $logged = false;
            if (!$setup && has_session_cookie()) {
                start_session();
                $logged = !empty($_SESSION['auth']);
            }
            $res = ['ok' => true, 'app' => APP, 'version' => VERSION, 'setup' => $setup, 'loggedIn' => $logged];
            if ($setup) {
                setup_code();   // make sure the code file exists for the administrator to read
            }
            if ($logged || $setup) {
                $res['writable'] = ['data' => is_writable(DATA_DIR), 'uploads' => is_writable(UPLOAD_DIR), 'private' => is_writable(PRIVATE_DIR)];
                $res['php'] = PHP_VERSION;
            }
            if ($logged) {
                $res['csrf'] = $_SESSION['csrf'];
            }
            out($res);

        case 'setup':
            require_post();
            if (auth_read() !== null) {
                fail('A password has already been set. Please sign in.', 409);
            }
            attempts_check();
            $b = body_json();
            $code = strtoupper(trim((string) ($b['code'] ?? '')));
            if (!hash_equals(setup_code(), $code)) {
                attempts_fail();
                fail('That setup code is not right. Open private/setup-code.php on the server to read it.', 400);
            }
            $pw = (string) ($b['password'] ?? '');
            if (strlen($pw) < 10) {
                fail('Use at least 10 characters.');
            }
            if (strlen($pw) > 200) {
                fail('That password is too long.');
            }
            auth_write($pw);
            @unlink(SETUP_FILE);
            attempts_clear();
            login_session();
            out(['ok' => true, 'csrf' => $_SESSION['csrf']]);

        case 'login':
            require_post();
            attempts_check();
            $a = auth_read();
            if ($a === null) {
                fail('No admin password has been set yet. Reload the page to set one.', 409);
            }
            $b = body_json();
            $pw = (string) ($b['password'] ?? '');
            if (!password_verify($pw, (string) $a['hash'])) {
                attempts_fail();
                fail('Wrong password.', 401);
            }
            attempts_clear();
            if (password_needs_rehash((string) $a['hash'], PASSWORD_DEFAULT)) {
                auth_write($pw);
            }
            login_session();
            out(['ok' => true, 'csrf' => $_SESSION['csrf']]);

        case 'logout':
            require_post();
            if (has_session_cookie()) {
                start_session();
                $_SESSION = [];
                session_destroy();
            }
            out(['ok' => true]);

        case 'save':
            require_post();
            require_csrf();
            $raw = file_get_contents('php://input', false, null, 0, MAX_CONFIG_BYTES + 1);
            if ($raw === false || strlen($raw) > MAX_CONFIG_BYTES) {
                fail('The settings are larger than 8 MB and were not saved.', 413);
            }
            $cfg = json_decode($raw, true);
            if (!is_array($cfg) || !isset($cfg['floors'], $cfg['collections'], $cfg['shelves'])
                || !is_array($cfg['floors']) || !is_array($cfg['collections']) || !is_array($cfg['shelves'])) {
                fail('This does not look like locator settings.');
            }
            $changed = extract_inline_images($cfg);
            $cfg['updatedAt'] = gmdate('Y-m-d\TH:i:s') . '.' . sprintf('%03d', (int) (microtime(true) * 1000) % 1000) . 'Z';
            backup_current();
            write_atomic(CONFIG_FILE, json_encode($cfg, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . "\n");
            out(['ok' => true, 'updatedAt' => $cfg['updatedAt'], 'config' => $changed ? $cfg : null]);

        case 'upload':
            require_post();
            require_csrf();
            if (empty($_FILES['file']) || !is_array($_FILES['file'])) {
                fail('No file was received. It may be larger than this server accepts (upload_max_filesize in php.ini).');
            }
            $f = $_FILES['file'];
            $err = (int) ($f['error'] ?? UPLOAD_ERR_NO_FILE);
            if ($err !== UPLOAD_ERR_OK) {
                fail(upload_error_text($err));
            }
            if ((int) $f['size'] > MAX_UPLOAD_BYTES) {
                fail('The image is larger than 15 MB. Export it at a smaller size.', 413);
            }
            $info = @getimagesize((string) $f['tmp_name']);
            $ext = $info ? image_ext((string) $info['mime']) : null;
            if (!$ext) {
                fail('Use a PNG, JPG, GIF or WEBP image.');
            }
            $kind = (string) ($_POST['kind'] ?? 'img');
            if (!in_array($kind, ['floor', 'logo'], true)) {
                $kind = 'img';
            }
            if (!is_dir(UPLOAD_DIR)) {
                @mkdir(UPLOAD_DIR, 0775, true);
            }
            $name = new_image_name($kind, $ext);
            if (!@move_uploaded_file((string) $f['tmp_name'], UPLOAD_DIR . '/' . $name)) {
                fail('The server cannot write to the uploads folder. Give the web server user write access to it.', 500);
            }
            @chmod(UPLOAD_DIR . '/' . $name, 0664);
            out(['ok' => true, 'path' => 'uploads/' . $name, 'width' => (int) $info[0], 'height' => (int) $info[1], 'bytes' => (int) $f['size']]);

        case 'backups':
            require_auth();
            $list = [];
            foreach (glob(BACKUP_DIR . '/config-*.json') ?: [] as $file) {
                $list[] = ['name' => basename($file), 'size' => (int) filesize($file), 'time' => (int) filemtime($file)];
            }
            usort($list, function ($x, $y) {
                return strcmp($y['name'], $x['name']);
            });
            out(['ok' => true, 'backups' => $list]);

        case 'backup':
            require_auth();
            $path = backup_path((string) ($_GET['name'] ?? ''));
            header('Content-Type: application/json; charset=utf-8');
            header('Content-Disposition: attachment; filename="' . basename($path) . '"');
            readfile($path);
            exit;

        case 'restore':
            require_post();
            require_csrf();
            $b = body_json();
            $path = backup_path((string) ($b['name'] ?? ''));
            $cfg = json_decode((string) file_get_contents($path), true);
            if (!is_array($cfg)) {
                fail('That backup cannot be read.');
            }
            out(['ok' => true, 'config' => $cfg]);

        case 'password':
            require_post();
            require_csrf();
            attempts_check();
            $b = body_json();
            $a = auth_read();
            if ($a === null || !password_verify((string) ($b['current'] ?? ''), (string) $a['hash'])) {
                attempts_fail();
                fail('The current password is wrong.', 400);
            }
            $next = (string) ($b['next'] ?? '');
            if (strlen($next) < 10) {
                fail('Use at least 10 characters.');
            }
            if (strlen($next) > 200) {
                fail('That password is too long.');
            }
            auth_write($next);
            attempts_clear();
            session_regenerate_id(true);
            $_SESSION['csrf'] = bin2hex(random_bytes(24));
            out(['ok' => true, 'csrf' => $_SESSION['csrf']]);

        case 'log':
            if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
                fail('Use POST for this action.', 405);
            }
            if (!usage_enabled()) {
                out(['ok' => true, 'logged' => false]);
            }
            $raw = file_get_contents('php://input', false, null, 0, 4097);
            if ($raw === false || strlen($raw) > 4096) {
                fail('Too large.', 413);
            }
            $e = json_decode($raw, true);
            if (!is_array($e)) {
                fail('Invalid entry.');
            }
            $statuses = ['found', 'zone', 'collection', 'notfound', 'subject', 'empty'];
            $sources = ['koha', 'search', 'link', 'example', 'kiosk'];
            $status = in_array($e['status'] ?? '', $statuses, true) ? $e['status'] : 'other';
            $src = in_array($e['src'] ?? '', $sources, true) ? $e['src'] : 'other';
            $file = LOG_DIR . '/usage-' . date('Y-m') . '.csv';
            if (is_file($file) && filesize($file) > MAX_LOG_BYTES) {
                out(['ok' => true, 'logged' => false]);
            }
            $fh = @fopen($file, 'a');
            if ($fh) {
                if (flock($fh, LOCK_EX)) {
                    fputcsv($fh, [
                        date('c'), $status,
                        clean_field($e['q'] ?? '', 80), clean_field($e['loc'] ?? '', 80),
                        clean_field($e['floor'] ?? '', 60), clean_field($e['shelf'] ?? '', 60),
                        clean_field($e['coll'] ?? '', 80), $src,
                    ], ',', '"', '\\');
                    flock($fh, LOCK_UN);
                }
                fclose($fh);
            }
            out(['ok' => true, 'logged' => true]);

        case 'stats':
            require_auth();
            $days = max(1, min(366, (int) ($_GET['days'] ?? 30)));
            [$rows, $start] = usage_rows($days);
            $perDay = [];
            $d = clone $start;
            for ($i = 0; $i < $days; $i++) {
                $perDay[$d->format('Y-m-d')] = ['date' => $d->format('Y-m-d'), 'total' => 0, 'found' => 0];
                $d->modify('+1 day');
            }
            $total = 0; $found = 0; $notfound = 0; $koha = 0;
            $shelves = []; $colls = []; $missing = [];
            foreach ($rows as [$t, $r]) {
                $day = date('Y-m-d', $t);
                $ok = in_array($r[1], ['found', 'zone', 'subject'], true);
                $total++;
                if ($ok) {
                    $found++;
                }
                if (isset($perDay[$day])) {
                    $perDay[$day]['total']++;
                    if ($ok) {
                        $perDay[$day]['found']++;
                    }
                }
                if ($r[1] === 'notfound' || $r[1] === 'collection') {
                    $notfound++;
                    $q = $r[2] !== '' ? $r[2] : '(no call number)';
                    $missing[$q] = ($missing[$q] ?? 0) + 1;
                }
                if ($r[7] === 'koha') {
                    $koha++;
                }
                if ($r[5] !== '') {
                    $key = $r[5] . ($r[4] !== '' ? ' (' . $r[4] . ')' : '');
                    $shelves[$key] = ($shelves[$key] ?? 0) + 1;
                }
                if ($r[6] !== '') {
                    $colls[$r[6]] = ($colls[$r[6]] ?? 0) + 1;
                }
            }
            $unmatched = [];
            foreach (top_counts($missing, 20) as $x) {
                $unmatched[] = ['q' => $x['name'], 'count' => $x['count']];
            }
            out([
                'ok' => true, 'days' => array_values($perDay), 'total' => $total, 'found' => $found,
                'notfound' => $notfound, 'fromKoha' => $koha,
                'topShelves' => top_counts($shelves, 10), 'topCollections' => top_counts($colls, 10),
                'unmatched' => $unmatched,
            ]);

        case 'usagecsv':
            require_auth();
            $days = max(1, min(366, (int) ($_GET['days'] ?? 30)));
            [$rows] = usage_rows($days);
            header('Content-Type: text/csv; charset=utf-8');
            header('Content-Disposition: attachment; filename="locator-usage-' . date('Y-m-d') . '.csv"');
            $outFh = fopen('php://output', 'w');
            fwrite($outFh, "\xEF\xBB\xBF");
            fputcsv($outFh, ['time', 'result', 'call number', 'location', 'floor', 'rack', 'collection', 'source'], ',', '"', '\\');
            foreach ($rows as [, $r]) {
                fputcsv($outFh, array_slice($r, 0, 8), ',', '"', '\\');
            }
            fclose($outFh);
            exit;

        default:
            fail('Unknown action.', 404);
    }
} catch (Throwable $e) {
    error_log('[nalanda-locate] ' . $e->getMessage() . ' in ' . $e->getFile() . ':' . $e->getLine());
    fail('The server hit an error. Details are in the PHP error log.', 500);
}
