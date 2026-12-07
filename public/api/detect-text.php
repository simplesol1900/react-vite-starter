<?php
declare(strict_types=1);

// Finds every word and number in an uploaded image with the Retype service.
// Only holders of an active invite code can use it; it does not count as an edit.

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_ITEMS = 200;
const RETYPE_DETECT_ENDPOINT = 'https://type-magic-retouch.lovable.app/api/public/v1/detect-text';

if (function_exists('set_time_limit')) {
    @set_time_limit(130);
}

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

$privateConfig = [];
$documentRoot = realpath((string) ($_SERVER['DOCUMENT_ROOT'] ?? ''));
if ($documentRoot !== false) {
    $privateConfigPath = dirname($documentRoot) . '/paperwork-config.php';
    if (is_file($privateConfigPath)) {
        $loadedConfig = require $privateConfigPath;
        if (is_array($loadedConfig)) {
            $privateConfig = $loadedConfig;
        }
    }
}

function respond(int $status, array $payload): never
{
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    exit;
}

function required_env(string $name): string
{
    global $privateConfig;

    $value = getenv($name);
    if (($value === false || trim($value) === '') && isset($privateConfig[$name])) {
        $value = $privateConfig[$name];
    }
    if ($value === false || trim($value) === '') {
        respond(503, ['error' => 'Text detection is not configured.']);
    }

    return (string) $value;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    header('Allow: POST');
    respond(405, ['error' => 'Method not allowed.']);
}

$allowedOrigin = required_env('PAPERWORK_ALLOWED_ORIGIN');
$requestOrigin = $_SERVER['HTTP_ORIGIN'] ?? '';
if ($requestOrigin === '' || !hash_equals(rtrim($allowedOrigin, '/'), rtrim($requestOrigin, '/'))) {
    respond(403, ['error' => 'Request origin is not allowed.']);
}

$inviteCode = trim((string) ($_POST['inviteCode'] ?? ''));
$upload = $_FILES['image'] ?? null;

if ($inviteCode === '' || strlen($inviteCode) > 128) {
    respond(400, ['error' => 'Enter a valid invite code.']);
}

if (!is_array($upload) || ($upload['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
    respond(400, ['error' => 'Upload a JPG, PNG, or WebP image.']);
}
if (($upload['size'] ?? 0) < 1 || $upload['size'] > MAX_IMAGE_BYTES) {
    respond(413, ['error' => 'The image must be 8 MiB or smaller.']);
}

$temporaryPath = (string) ($upload['tmp_name'] ?? '');
if (!is_uploaded_file($temporaryPath)) {
    respond(400, ['error' => 'The uploaded image is invalid.']);
}

$mimeType = (new finfo(FILEINFO_MIME_TYPE))->file($temporaryPath);
$allowedTypes = [
    'image/jpeg' => 'jpg',
    'image/png' => 'png',
    'image/webp' => 'webp',
];
if (!is_string($mimeType) || !isset($allowedTypes[$mimeType])) {
    respond(415, ['error' => 'Retype accepts JPG, PNG, or WebP images. PDF is not supported.']);
}
if (@getimagesize($temporaryPath) === false) {
    respond(415, ['error' => 'The uploaded file is not a valid image.']);
}
$inputDocumentHash = hash_file('sha256', $temporaryPath);
if (!is_string($inputDocumentHash)) {
    respond(400, ['error' => 'The uploaded image could not be verified.']);
}

$apiKey = required_env('RETYPE_API_KEY');
$databaseDsn = required_env('PAPERWORK_DB_DSN');
$databaseUser = required_env('PAPERWORK_DB_USER');
$databasePassword = required_env('PAPERWORK_DB_PASSWORD');
$invitePepper = required_env('PAPERWORK_INVITE_PEPPER');

try {
    $database = new PDO(
        $databaseDsn,
        $databaseUser,
        $databasePassword,
        [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ],
    );

    $statement = $database->prepare(
        'SELECT document_hash, active FROM paperwork_invites WHERE code_hash = :code_hash'
    );
    $statement->execute(['code_hash' => hash_hmac('sha256', $inviteCode, $invitePepper)]);
    $invite = $statement->fetch();
} catch (Throwable $error) {
    respond(503, ['error' => 'Invite validation is temporarily unavailable.']);
}

if (!$invite) {
    respond(403, ['error' => 'This invite code is not valid.']);
}
if ((int) $invite['active'] !== 1) {
    respond(403, ['error' => 'This invite code is not active.']);
}
if (
    is_string($invite['document_hash'])
    && $invite['document_hash'] !== ''
    && !hash_equals($invite['document_hash'], $inputDocumentHash)
) {
    respond(403, ['error' => 'This invite code is linked to a different document.']);
}

$request = curl_init(RETYPE_DETECT_ENDPOINT);
curl_setopt_array($request, [
    CURLOPT_POST => true,
    CURLOPT_POSTFIELDS => [
        'image' => new CURLFile($temporaryPath, $mimeType, 'image.' . $allowedTypes[$mimeType]),
    ],
    CURLOPT_HTTPHEADER => [
        'Accept: */*',
        'Authorization: Bearer ' . $apiKey,
        'User-Agent: Paperwork/1.0',
    ],
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_CONNECTTIMEOUT => 15,
    CURLOPT_TIMEOUT => 120,
    CURLOPT_FOLLOWLOCATION => false,
    CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
]);

$responseBody = curl_exec($request);
$responseStatus = (int) curl_getinfo($request, CURLINFO_RESPONSE_CODE);
$curlError = curl_errno($request);
curl_close($request);

if ($responseBody === false || $curlError !== 0) {
    respond(504, ['error' => 'Retype did not finish reading the image in time.']);
}

$retypeResponse = json_decode($responseBody, true);
if ($responseStatus < 200 || $responseStatus >= 300) {
    $message = is_array($retypeResponse) && isset($retypeResponse['error']) && is_string($retypeResponse['error'])
        ? $retypeResponse['error']
        : 'Retype could not read the image.';
    // A rejected key is this site's problem, not the visitor's.
    if ($responseStatus === 401 || $responseStatus === 403) {
        respond(502, ['error' => 'Retype could not read the image.']);
    }
    respond($responseStatus >= 400 && $responseStatus < 500 ? $responseStatus : 502, ['error' => $message]);
}

if (!is_array($retypeResponse) || !isset($retypeResponse['items']) || !is_array($retypeResponse['items'])) {
    $message = is_array($retypeResponse) && isset($retypeResponse['error']) && is_string($retypeResponse['error'])
        ? $retypeResponse['error']
        : 'Retype could not read the image.';
    respond(502, ['error' => $message]);
}

$items = [];
foreach ($retypeResponse['items'] as $item) {
    if (!is_array($item) || !isset($item['text']) || !is_string($item['text'])) {
        continue;
    }
    $text = trim($item['text']);
    if ($text === '' || mb_strlen($text) > 200) {
        continue;
    }
    $location = isset($item['location']) && is_string($item['location']) ? trim($item['location']) : '';
    $items[] = [
        'text' => $text,
        'location' => mb_substr($location, 0, 120),
        'kind' => ($item['kind'] ?? '') === 'number' ? 'number' : 'text',
    ];
    if (count($items) >= MAX_ITEMS) {
        break;
    }
}

respond(200, ['items' => $items]);
