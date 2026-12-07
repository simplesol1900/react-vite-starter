<?php
declare(strict_types=1);

require __DIR__ . '/admin-v2.php';
exit;

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: DENY');

function respond(int $status, array $payload): never
{
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_SLASHES);
    exit;
}

$documentRoot = realpath((string) ($_SERVER['DOCUMENT_ROOT'] ?? ''));
$configPath = $documentRoot === false ? '' : dirname($documentRoot) . '/paperwork-config.php';
$config = $configPath !== '' && is_file($configPath) ? require $configPath : null;
if (!is_array($config)) {
    respond(503, ['error' => 'Admin is not configured.']);
}

function setting(array $config, string $name): string
{
    $environmentValue = getenv($name);
    $value = $environmentValue !== false && trim($environmentValue) !== ''
        ? $environmentValue
        : ($config[$name] ?? '');
    if (!is_string($value) || trim($value) === '') {
        respond(503, ['error' => 'Admin is not configured.']);
    }
    return $value;
}

$allowedOrigin = rtrim(trim(setting($config, 'PAPERWORK_ALLOWED_ORIGIN')), '/');
$requestOrigin = rtrim((string) ($_SERVER['HTTP_ORIGIN'] ?? ''), '/');
if ($requestOrigin === '' || !hash_equals($allowedOrigin, $requestOrigin)) {
    respond(403, ['error' => 'Request origin is not allowed.']);
}
if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    header('Allow: POST');
    respond(405, ['error' => 'Method not allowed.']);
}

session_name('paperwork_admin');
session_set_cookie_params([
    'lifetime' => 0,
    'path' => '/',
    'secure' => true,
    'httponly' => true,
    'samesite' => 'Strict',
]);
session_start();

$payload = json_decode((string) file_get_contents('php://input'), true);
if (!is_array($payload)) {
    respond(400, ['error' => 'Invalid request.']);
}
$action = (string) ($payload['action'] ?? '');

if ($action === 'status') {
    respond(200, [
        'authenticated' => !empty($_SESSION['authenticated']),
        'csrfToken' => !empty($_SESSION['authenticated']) ? ($_SESSION['csrf_token'] ?? '') : '',
    ]);
}

$database = new PDO(
    setting($config, 'PAPERWORK_DB_DSN'),
    setting($config, 'PAPERWORK_DB_USER'),
    setting($config, 'PAPERWORK_DB_PASSWORD'),
    [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ],
);

if ($action === 'login') {
    $ipHash = hash_hmac(
        'sha256',
        (string) ($_SERVER['REMOTE_ADDR'] ?? 'unknown'),
        setting($config, 'PAPERWORK_INVITE_PEPPER'),
    );
    $attemptStatement = $database->prepare(
        'SELECT attempts, window_started_at, blocked_until
         FROM paperwork_admin_login_attempts
         WHERE ip_hash = :ip_hash'
    );
    $attemptStatement->execute(['ip_hash' => $ipHash]);
    $attempt = $attemptStatement->fetch();
    $now = time();
    if ($attempt && is_string($attempt['blocked_until']) && strtotime($attempt['blocked_until']) > $now) {
        respond(429, ['error' => 'Too many login attempts. Try again later.']);
    }

    $usernameValid = hash_equals(
        setting($config, 'PAPERWORK_ADMIN_USERNAME'),
        trim((string) ($payload['username'] ?? '')),
    );
    $passwordValid = password_verify(
        (string) ($payload['password'] ?? ''),
        setting($config, 'PAPERWORK_ADMIN_PASSWORD_HASH'),
    );
    if (!$usernameValid || !$passwordValid) {
        $windowStartedAt = $attempt && is_string($attempt['window_started_at'])
            ? strtotime($attempt['window_started_at'])
            : false;
        $attempts = $windowStartedAt !== false && $windowStartedAt > $now - 900
            ? (int) $attempt['attempts'] + 1
            : 1;
        $blockedUntil = $attempts >= 5 ? date('Y-m-d H:i:s', $now + 900) : null;
        $saveAttempt = $database->prepare(
            'INSERT INTO paperwork_admin_login_attempts
                (ip_hash, attempts, window_started_at, blocked_until)
             VALUES (:ip_hash, :attempts_insert, CURRENT_TIMESTAMP, :blocked_insert)
             ON DUPLICATE KEY UPDATE
                attempts = :attempts_update,
                window_started_at = IF(:attempts_window = 1, CURRENT_TIMESTAMP, window_started_at),
                blocked_until = :blocked_update'
        );
        $saveAttempt->execute([
            'ip_hash' => $ipHash,
            'attempts_insert' => $attempts,
            'blocked_insert' => $blockedUntil,
            'attempts_update' => $attempts,
            'attempts_window' => $attempts,
            'blocked_update' => $blockedUntil,
        ]);
        respond(401, ['error' => 'The username or password is incorrect.']);
    }

    $deleteAttempts = $database->prepare(
        'DELETE FROM paperwork_admin_login_attempts WHERE ip_hash = :ip_hash'
    );
    $deleteAttempts->execute(['ip_hash' => $ipHash]);
    session_regenerate_id(true);
    $_SESSION['authenticated'] = true;
    $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
    respond(200, ['authenticated' => true, 'csrfToken' => $_SESSION['csrf_token']]);
}

if (empty($_SESSION['authenticated'])) {
    respond(401, ['error' => 'Administrator login is required.']);
}
$csrfToken = (string) ($payload['csrfToken'] ?? '');
if (
    empty($_SESSION['csrf_token'])
    || $csrfToken === ''
    || !hash_equals((string) $_SESSION['csrf_token'], $csrfToken)
) {
    respond(403, ['error' => 'The security token is invalid. Refresh and sign in again.']);
}

if ($action === 'logout') {
    $_SESSION = [];
    session_destroy();
    respond(200, ['authenticated' => false]);
}
if ($action !== 'generate') {
    respond(400, ['error' => 'Unknown admin action.']);
}

$count = filter_var($payload['count'] ?? null, FILTER_VALIDATE_INT, [
    'options' => ['min_range' => 1, 'max_range' => 100],
]);
if ($count === false) {
    respond(400, ['error' => 'Generate between 1 and 100 codes.']);
}

$alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
$pepper = setting($config, 'PAPERWORK_INVITE_PEPPER');
$insert = $database->prepare(
    'INSERT INTO paperwork_invites (code_hash, usage_limit) VALUES (:code_hash, 1)'
);
$codes = [];
while (count($codes) < $count) {
    $characters = '';
    for ($index = 0; $index < 12; $index++) {
        $characters .= $alphabet[random_int(0, strlen($alphabet) - 1)];
    }
    $code = 'PPR-' . implode('-', str_split($characters, 4));
    try {
        $insert->execute(['code_hash' => hash_hmac('sha256', $code, $pepper)]);
        $codes[] = $code;
    } catch (PDOException $error) {
        if ($error->getCode() !== '23000') throw $error;
    }
}

$_SESSION['csrf_token'] = bin2hex(random_bytes(32));
respond(200, ['codes' => $codes, 'csrfToken' => $_SESSION['csrf_token']]);
