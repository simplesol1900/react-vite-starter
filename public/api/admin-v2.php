<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: DENY');

function admin_respond(int $status, array $payload): never
{
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_SLASHES);
    exit;
}

set_exception_handler(static function (Throwable $error): never {
    admin_respond(500, [
        'error' => 'The admin server setup is incomplete. Check migrations and the PHP error log.',
    ]);
});

function admin_setting(array $config, string $name): string
{
    $environmentValue = getenv($name);
    $value = $environmentValue !== false && trim($environmentValue) !== ''
        ? $environmentValue
        : ($config[$name] ?? '');
    if (!is_string($value) || trim($value) === '') {
        admin_respond(503, ['error' => 'Admin authentication is not configured.']);
    }
    return trim($value);
}

function smtp_read($socket): string
{
    $response = '';
    while (($line = fgets($socket, 515)) !== false) {
        $response .= $line;
        if (strlen($line) < 4 || $line[3] === ' ') {
            break;
        }
    }
    return $response;
}

function smtp_command($socket, string $command, array $acceptedCodes): bool
{
    fwrite($socket, $command . "\r\n");
    $response = smtp_read($socket);
    return in_array((int) substr($response, 0, 3), $acceptedCodes, true);
}

function send_admin_email(array $config, string $subject, string $body): bool
{
    if (!function_exists('stream_socket_client')) {
        return false;
    }
    $username = admin_setting($config, 'PAPERWORK_SMTP_USERNAME');
    $password = str_replace(' ', '', admin_setting($config, 'PAPERWORK_SMTP_APP_PASSWORD'));
    $recipient = admin_setting($config, 'PAPERWORK_ADMIN_2FA_EMAIL');
    $socket = @stream_socket_client(
        'ssl://smtp.gmail.com:465',
        $errorNumber,
        $errorMessage,
        20,
        STREAM_CLIENT_CONNECT,
    );
    if ($socket === false) {
        return false;
    }
    stream_set_timeout($socket, 20);

    $success = str_starts_with(smtp_read($socket), '220')
        && smtp_command($socket, 'EHLO imaginarywordsai.website', [250])
        && smtp_command($socket, 'AUTH LOGIN', [334])
        && smtp_command($socket, base64_encode($username), [334])
        && smtp_command($socket, base64_encode($password), [235])
        && smtp_command($socket, 'MAIL FROM:<' . $username . '>', [250])
        && smtp_command($socket, 'RCPT TO:<' . $recipient . '>', [250, 251])
        && smtp_command($socket, 'DATA', [354]);

    if ($success) {
        $safeSubject = str_replace(["\r", "\n"], '', $subject);
        $headers = [
            'From: Paperwork Admin <' . $username . '>',
            'To: ' . $recipient,
            'Subject: ' . $safeSubject,
            'MIME-Version: 1.0',
            'Content-Type: text/plain; charset=UTF-8',
            'Content-Transfer-Encoding: 8bit',
        ];
        $message = implode("\r\n", $headers) . "\r\n\r\n";
        $bodyLines = explode("\n", str_replace(["\r\n", "\r"], "\n", $body));
        $bodyLines = array_map(
            static fn (string $line): string => str_starts_with($line, '.') ? '.' . $line : $line,
            $bodyLines,
        );
        $message .= implode("\r\n", $bodyLines);
        $success = smtp_command($socket, $message . "\r\n.", [250]);
    }

    smtp_command($socket, 'QUIT', [221]);
    fclose($socket);
    return $success;
}

function admin_database(array $config): PDO
{
    return new PDO(
        admin_setting($config, 'PAPERWORK_DB_DSN'),
        admin_setting($config, 'PAPERWORK_DB_USER'),
        admin_setting($config, 'PAPERWORK_DB_PASSWORD'),
        [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ],
    );
}

function ensure_admin_account(PDO $database, array $config): array
{
    $account = $database->query(
        'SELECT id, username, password_hash, email, session_version
         FROM paperwork_admin_accounts WHERE id = 1'
    )->fetch();
    if ($account) {
        return $account;
    }

    $insert = $database->prepare(
        'INSERT INTO paperwork_admin_accounts (id, username, password_hash, email)
         VALUES (1, :username, :password_hash, :email)'
    );
    $insert->execute([
        'username' => admin_setting($config, 'PAPERWORK_ADMIN_USERNAME'),
        'password_hash' => admin_setting($config, 'PAPERWORK_ADMIN_PASSWORD_HASH'),
        'email' => admin_setting($config, 'PAPERWORK_ADMIN_2FA_EMAIL'),
        'session_version' => 1,
    ]);
    return [
        'id' => 1,
        'username' => admin_setting($config, 'PAPERWORK_ADMIN_USERNAME'),
        'password_hash' => admin_setting($config, 'PAPERWORK_ADMIN_PASSWORD_HASH'),
        'email' => admin_setting($config, 'PAPERWORK_ADMIN_2FA_EMAIL'),
    ];
}

function issue_email_challenge(
    PDO $database,
    array $config,
    string $purpose,
    string $ipHash,
): void {
    $recent = $database->prepare(
        'SELECT created_at,
                created_at > DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 60 SECOND) AS too_soon
         FROM paperwork_admin_email_challenges
         WHERE ip_hash = :ip_hash
         ORDER BY created_at DESC LIMIT 1'
    );
    $recent->execute(['ip_hash' => $ipHash]);
    $lastChallenge = $recent->fetch();
    if ($lastChallenge && (int) $lastChallenge['too_soon'] === 1) {
        admin_respond(429, ['error' => 'Wait one minute before requesting another email code.']);
    }

    $challengeId = bin2hex(random_bytes(32));
    $code = (string) random_int(100000, 999999);
    $codeHash = hash_hmac(
        'sha256',
        $challengeId . '|' . $code,
        admin_setting($config, 'PAPERWORK_INVITE_PEPPER'),
    );
    $insert = $database->prepare(
        'INSERT INTO paperwork_admin_email_challenges
            (challenge_id, purpose, code_hash, ip_hash, expires_at)
         VALUES (:challenge_id, :purpose, :code_hash, :ip_hash, DATE_ADD(NOW(), INTERVAL 10 MINUTE))'
    );
    $insert->execute([
        'challenge_id' => $challengeId,
        'purpose' => $purpose,
        'code_hash' => $codeHash,
        'ip_hash' => $ipHash,
    ]);

    $purposeLabel = $purpose === 'reset' ? 'password reset' : 'administrator login';
    $sent = send_admin_email(
        $config,
        'Paperwork ' . $purposeLabel . ' code',
        "Your Paperwork {$purposeLabel} code is:\n\n{$code}\n\n"
        . "This code expires in 10 minutes. If you did not request it, do not share it.",
    );
    if (!$sent) {
        $delete = $database->prepare(
            'DELETE FROM paperwork_admin_email_challenges WHERE challenge_id = :challenge_id'
        );
        $delete->execute(['challenge_id' => $challengeId]);
        admin_respond(503, ['error' => 'The authentication email could not be sent.']);
    }

    $_SESSION['pending_challenge'] = $challengeId;
    $_SESSION['pending_purpose'] = $purpose;
}

function verify_email_challenge(PDO $database, array $config, string $code): string
{
    $challengeId = (string) ($_SESSION['pending_challenge'] ?? '');
    $purpose = (string) ($_SESSION['pending_purpose'] ?? '');
    if ($challengeId === '' || !preg_match('/^\d{6}$/', $code)) {
        admin_respond(400, ['error' => 'Enter the six-digit email code.']);
    }

    $statement = $database->prepare(
        'SELECT purpose, code_hash, attempts, expires_at, consumed_at,
                expires_at < CURRENT_TIMESTAMP AS is_expired
         FROM paperwork_admin_email_challenges
         WHERE challenge_id = :challenge_id'
    );
    $statement->execute(['challenge_id' => $challengeId]);
    $challenge = $statement->fetch();
    if (
        !$challenge
        || $challenge['consumed_at'] !== null
        || (int) $challenge['is_expired'] === 1
        || (int) $challenge['attempts'] >= 5
        || !hash_equals((string) $challenge['purpose'], $purpose)
    ) {
        admin_respond(400, ['error' => 'The email code has expired. Request a new one.']);
    }

    $expectedHash = hash_hmac(
        'sha256',
        $challengeId . '|' . $code,
        admin_setting($config, 'PAPERWORK_INVITE_PEPPER'),
    );
    if (!hash_equals((string) $challenge['code_hash'], $expectedHash)) {
        $update = $database->prepare(
            'UPDATE paperwork_admin_email_challenges
             SET attempts = attempts + 1 WHERE challenge_id = :challenge_id'
        );
        $update->execute(['challenge_id' => $challengeId]);
        admin_respond(401, ['error' => 'The email code is incorrect.']);
    }

    $consume = $database->prepare(
        'UPDATE paperwork_admin_email_challenges
         SET consumed_at = CURRENT_TIMESTAMP WHERE challenge_id = :challenge_id'
    );
    $consume->execute(['challenge_id' => $challengeId]);
    unset($_SESSION['pending_challenge'], $_SESSION['pending_purpose']);
    return $purpose;
}

$documentRoot = realpath((string) ($_SERVER['DOCUMENT_ROOT'] ?? ''));
$configPath = $documentRoot === false ? '' : dirname($documentRoot) . '/paperwork-config.php';
$config = $configPath !== '' && is_file($configPath) ? require $configPath : null;
if (!is_array($config)) {
    admin_respond(503, ['error' => 'Admin authentication is not configured.']);
}

$allowedOrigin = rtrim(admin_setting($config, 'PAPERWORK_ALLOWED_ORIGIN'), '/');
$requestOrigin = rtrim((string) ($_SERVER['HTTP_ORIGIN'] ?? ''), '/');
if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    header('Allow: POST');
    admin_respond(405, ['error' => 'Method not allowed.']);
}
if ($requestOrigin === '' || !hash_equals($allowedOrigin, $requestOrigin)) {
    admin_respond(403, ['error' => 'Request origin is not allowed.']);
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
    admin_respond(400, ['error' => 'Invalid request.']);
}
$action = (string) ($payload['action'] ?? '');

$database = admin_database($config);
$account = ensure_admin_account($database, $config);
$ipHash = hash_hmac(
    'sha256',
    (string) ($_SERVER['REMOTE_ADDR'] ?? 'unknown'),
    admin_setting($config, 'PAPERWORK_INVITE_PEPPER'),
);

if ($action === 'status') {
    $authenticated = !empty($_SESSION['authenticated'])
        && (int) ($_SESSION['admin_session_version'] ?? 0) === (int) $account['session_version'];
    if (!$authenticated) {
        unset($_SESSION['authenticated'], $_SESSION['csrf_token'], $_SESSION['admin_session_version']);
    }
    admin_respond(200, [
        'authenticated' => $authenticated,
        'csrfToken' => $authenticated ? ($_SESSION['csrf_token'] ?? '') : '',
    ]);
}

if ($action === 'login') {
    $attemptStatement = $database->prepare(
        'SELECT attempts, window_started_at, blocked_until,
                blocked_until IS NOT NULL
                    AND blocked_until > CURRENT_TIMESTAMP AS is_blocked,
                window_started_at > DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 15 MINUTE) AS in_window
         FROM paperwork_admin_login_attempts WHERE ip_hash = :ip_hash'
    );
    $attemptStatement->execute(['ip_hash' => $ipHash]);
    $attempt = $attemptStatement->fetch();
    if ($attempt && (int) $attempt['is_blocked'] === 1) {
        admin_respond(429, ['error' => 'Too many login attempts. Try again later.']);
    }

    $valid = hash_equals((string) $account['username'], trim((string) ($payload['username'] ?? '')))
        && password_verify((string) ($payload['password'] ?? ''), (string) $account['password_hash']);
    if (!$valid) {
        $attempts = $attempt && (int) $attempt['in_window'] === 1
            ? (int) $attempt['attempts'] + 1
            : 1;
        $saveAttempt = $database->prepare(
            'INSERT INTO paperwork_admin_login_attempts
                (ip_hash, attempts, window_started_at, blocked_until)
             VALUES (
                :ip_hash,
                :attempts_insert,
                CURRENT_TIMESTAMP,
                IF(:block_insert = 1, DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 15 MINUTE), NULL)
             )
             ON DUPLICATE KEY UPDATE attempts = :attempts_update,
                window_started_at = IF(:attempts_window = 1, CURRENT_TIMESTAMP, window_started_at),
                blocked_until = IF(
                    :block_update = 1,
                    DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 15 MINUTE),
                    NULL
                )'
        );
        $saveAttempt->execute([
            'ip_hash' => $ipHash,
            'attempts_insert' => $attempts,
            'block_insert' => $attempts >= 5 ? 1 : 0,
            'attempts_update' => $attempts,
            'attempts_window' => $attempts,
            'block_update' => $attempts >= 5 ? 1 : 0,
        ]);
        admin_respond(401, ['error' => 'The username or password is incorrect.']);
    }

    $database->prepare(
        'DELETE FROM paperwork_admin_login_attempts WHERE ip_hash = :ip_hash'
    )->execute(['ip_hash' => $ipHash]);
    issue_email_challenge($database, $config, 'login', $ipHash);
    admin_respond(200, ['requiresTwoFactor' => true]);
}

if ($action === 'request_reset') {
    if (hash_equals((string) $account['username'], trim((string) ($payload['username'] ?? '')))) {
        issue_email_challenge($database, $config, 'reset', $ipHash);
    }
    admin_respond(200, ['requiresTwoFactor' => true]);
}

if ($action === 'verify_2fa') {
    $purpose = verify_email_challenge($database, $config, trim((string) ($payload['code'] ?? '')));
    if ($purpose === 'reset') {
        $_SESSION['reset_authorized_until'] = time() + 600;
        admin_respond(200, ['resetAuthorized' => true]);
    }
    session_regenerate_id(true);
    $_SESSION['authenticated'] = true;
    $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
    $_SESSION['admin_session_version'] = (int) $account['session_version'];
    admin_respond(200, ['authenticated' => true, 'csrfToken' => $_SESSION['csrf_token']]);
}

if ($action === 'reset_password') {
    if ((int) ($_SESSION['reset_authorized_until'] ?? 0) < time()) {
        admin_respond(403, ['error' => 'Password reset authorization has expired.']);
    }
    $newPassword = (string) ($payload['newPassword'] ?? '');
    if (strlen($newPassword) < 14) {
        admin_respond(400, ['error' => 'Use a password with at least 14 characters.']);
    }
    $update = $database->prepare(
        'UPDATE paperwork_admin_accounts
         SET password_hash = :password_hash, session_version = session_version + 1
         WHERE id = 1'
    );
    $update->execute(['password_hash' => password_hash($newPassword, PASSWORD_DEFAULT)]);
    unset($_SESSION['reset_authorized_until']);
    session_regenerate_id(true);
    $_SESSION['authenticated'] = true;
    $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
    $_SESSION['admin_session_version'] = (int) $account['session_version'] + 1;
    send_admin_email(
        $config,
        'Paperwork administrator password reset',
        "The Paperwork administrator password was reset.\n\n"
        . "If you did not make this change, contact your hosting administrator immediately.",
    );
    admin_respond(200, ['authenticated' => true, 'csrfToken' => $_SESSION['csrf_token']]);
}

if (
    empty($_SESSION['authenticated'])
    || (int) ($_SESSION['admin_session_version'] ?? 0) !== (int) $account['session_version']
) {
    admin_respond(401, ['error' => 'Administrator login is required.']);
}
$csrfToken = (string) ($payload['csrfToken'] ?? '');
if (
    empty($_SESSION['csrf_token'])
    || $csrfToken === ''
    || !hash_equals((string) $_SESSION['csrf_token'], $csrfToken)
) {
    admin_respond(403, ['error' => 'The security token is invalid. Refresh and sign in again.']);
}

if ($action === 'change_password') {
    $currentPassword = (string) ($payload['currentPassword'] ?? '');
    $newPassword = (string) ($payload['newPassword'] ?? '');
    if (!password_verify($currentPassword, (string) $account['password_hash'])) {
        admin_respond(401, ['error' => 'The current password is incorrect.']);
    }
    if (strlen($newPassword) < 14) {
        admin_respond(400, ['error' => 'Use a password with at least 14 characters.']);
    }
    $update = $database->prepare(
        'UPDATE paperwork_admin_accounts
         SET password_hash = :password_hash, session_version = session_version + 1
         WHERE id = 1'
    );
    $update->execute(['password_hash' => password_hash($newPassword, PASSWORD_DEFAULT)]);
    session_regenerate_id(true);
    $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
    $_SESSION['admin_session_version'] = (int) $account['session_version'] + 1;
    send_admin_email(
        $config,
        'Paperwork administrator password changed',
        "The Paperwork administrator password was changed.\n\n"
        . "If you did not make this change, start a password reset immediately.",
    );
    admin_respond(200, ['csrfToken' => $_SESSION['csrf_token']]);
}

if ($action === 'logout') {
    $_SESSION = [];
    session_destroy();
    admin_respond(200, ['authenticated' => false]);
}
if ($action !== 'generate') {
    admin_respond(400, ['error' => 'Unknown admin action.']);
}

$count = filter_var($payload['count'] ?? null, FILTER_VALIDATE_INT, [
    'options' => ['min_range' => 1, 'max_range' => 100],
]);
if ($count === false) {
    admin_respond(400, ['error' => 'Generate between 1 and 100 codes.']);
}

$alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
$pepper = admin_setting($config, 'PAPERWORK_INVITE_PEPPER');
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
        if ($error->getCode() !== '23000') {
            throw $error;
        }
    }
}
$_SESSION['csrf_token'] = bin2hex(random_bytes(32));
admin_respond(200, ['codes' => $codes, 'csrfToken' => $_SESSION['csrf_token']]);
