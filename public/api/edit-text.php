<?php
declare(strict_types=1);

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const RETYPE_ENDPOINT = 'https://type-magic-retouch.lovable.app/api/public/v1/edit-text';

if (function_exists('set_time_limit')) {
    @set_time_limit(190);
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
    echo json_encode($payload, JSON_UNESCAPED_SLASHES);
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
        respond(503, ['error' => 'The editing service is not configured.']);
    }

    return (string) $value;
}

function release_document_lock(PDO $database, int $inviteId, ?string $documentHash = null): void
{
    if ($documentHash === null) {
        $statement = $database->prepare(
            'UPDATE paperwork_invites SET processing_started_at = NULL WHERE id = :id'
        );
        $statement->execute(['id' => $inviteId]);
        return;
    }

    $statement = $database->prepare(
        'UPDATE paperwork_invites
         SET document_hash = :document_hash, processing_started_at = NULL
         WHERE id = :id'
    );
    $statement->execute([
        'document_hash' => $documentHash,
        'id' => $inviteId,
    ]);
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
$changesJson = (string) ($_POST['changes'] ?? '');
$upload = $_FILES['image'] ?? null;

if ($inviteCode === '' || strlen($inviteCode) > 128) {
    respond(400, ['error' => 'Enter a valid invite code.']);
}

$changes = json_decode($changesJson, true);
if (!is_array($changes) || count($changes) < 1 || count($changes) > 12) {
    respond(400, ['error' => 'Provide valid original and replacement text.']);
}

$validatedChanges = [];
$seenOriginals = [];
foreach ($changes as $change) {
    if (
        !is_array($change)
        || !isset($change['from'], $change['to'])
        || !is_string($change['from'])
        || !is_string($change['to'])
    ) {
        respond(400, ['error' => 'Provide valid original and replacement text.']);
    }

    $original = trim($change['from']);
    $replacement = trim($change['to']);
    $originalKey = mb_strtolower($original);
    if (
        $original === ''
        || $replacement === ''
        || mb_strlen($original) > 500
        || mb_strlen($replacement) > 500
        || isset($seenOriginals[$originalKey])
    ) {
        respond(400, ['error' => 'Each text change must be complete and use a unique original.']);
    }

    $seenOriginals[$originalKey] = true;
    $validatedChange = ['from' => $original, 'to' => $replacement];
    // Optional hint from text detection that tells Retype where the text sits.
    if (isset($change['location'])) {
        if (!is_string($change['location']) || mb_strlen(trim($change['location'])) > 120) {
            respond(400, ['error' => 'Provide valid original and replacement text.']);
        }
        if (trim($change['location']) !== '') {
            $validatedChange['location'] = trim($change['location']);
        }
    }
    $validatedChanges[] = $validatedChange;
}
$changes = $validatedChanges;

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

    $codeHash = hash_hmac('sha256', $inviteCode, $invitePepper);
    $database->beginTransaction();
    $statement = $database->prepare(
        'SELECT id, document_hash, active, processing_started_at
         FROM paperwork_invites
         WHERE code_hash = :code_hash
         FOR UPDATE'
    );
    $statement->execute(['code_hash' => $codeHash]);
    $invite = $statement->fetch();

    if (!$invite) {
        $database->rollBack();
        respond(403, ['error' => 'This invite code is not valid.']);
    }
    if ((int) $invite['active'] !== 1) {
        $database->rollBack();
        respond(403, ['error' => 'This invite code is not active.']);
    }
    if (
        is_string($invite['document_hash'])
        && $invite['document_hash'] !== ''
        && !hash_equals($invite['document_hash'], $inputDocumentHash)
    ) {
        $database->rollBack();
        respond(403, ['error' => 'This invite code is linked to a different document.']);
    }

    $processingStartedAt = is_string($invite['processing_started_at'])
        ? strtotime($invite['processing_started_at'])
        : false;
    if ($processingStartedAt !== false && $processingStartedAt > time() - 300) {
        $database->rollBack();
        respond(409, ['error' => 'An edit is already processing for this document.']);
    }

    $update = $database->prepare(
        'UPDATE paperwork_invites
         SET document_hash = COALESCE(document_hash, :document_hash),
             usage_count = usage_count + 1,
             edit_count = edit_count + 1,
             last_used_at = CURRENT_TIMESTAMP,
             processing_started_at = CURRENT_TIMESTAMP
         WHERE id = :id'
    );
    $update->execute([
        'document_hash' => $inputDocumentHash,
        'id' => $invite['id'],
    ]);
    $inviteId = (int) $invite['id'];
    $database->commit();
} catch (Throwable $error) {
    if (isset($database) && $database->inTransaction()) {
        $database->rollBack();
    }
    respond(503, ['error' => 'Invite validation is temporarily unavailable.']);
}

$request = curl_init(RETYPE_ENDPOINT);
$forwardImage = new CURLFile(
    $temporaryPath,
    $mimeType,
    'image.' . $allowedTypes[$mimeType],
);
curl_setopt_array($request, [
    CURLOPT_POST => true,
    CURLOPT_POSTFIELDS => [
        'image' => $forwardImage,
        'changes' => json_encode($changes, JSON_UNESCAPED_SLASHES),
    ],
    CURLOPT_HTTPHEADER => [
        'Accept: */*',
        'Authorization: Bearer ' . $apiKey,
        'User-Agent: Paperwork/1.0',
    ],
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_CONNECTTIMEOUT => 15,
    CURLOPT_TIMEOUT => 180,
    CURLOPT_FOLLOWLOCATION => false,
    CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
]);

$responseBody = curl_exec($request);
$responseStatus = (int) curl_getinfo($request, CURLINFO_RESPONSE_CODE);
$curlError = curl_errno($request);
curl_close($request);

if ($responseBody === false || $curlError !== 0) {
    release_document_lock($database, $inviteId);
    respond(504, ['error' => 'Retype did not respond within 180 seconds. The edit was not retried.']);
}

$retypeResponse = json_decode($responseBody, true);
if ($responseStatus < 200 || $responseStatus >= 300) {
    release_document_lock($database, $inviteId);
    $message = is_array($retypeResponse) && isset($retypeResponse['error'])
        ? (string) $retypeResponse['error']
        : 'Retype could not complete the edit.';
    respond($responseStatus >= 400 && $responseStatus < 500 ? $responseStatus : 502, ['error' => $message]);
}

$image = null;
if (is_array($retypeResponse)) {
    $image = $retypeResponse['image']
        ?? $retypeResponse['imageDataUrl']
        ?? $retypeResponse['data']['image']
        ?? $retypeResponse['data']['imageDataUrl']
        ?? null;
}
if (!is_string($image) || !preg_match('#^data:image/(?:jpeg|png|webp);base64,#', $image)) {
    release_document_lock($database, $inviteId);
    respond(502, ['error' => 'Retype returned an invalid image.']);
}

$separatorPosition = strpos($image, ',');
$imageBytes = $separatorPosition === false
    ? false
    : base64_decode(substr($image, $separatorPosition + 1), true);
if ($imageBytes === false) {
    release_document_lock($database, $inviteId);
    respond(502, ['error' => 'Retype returned an invalid image.']);
}

release_document_lock($database, $inviteId, hash('sha256', $imageBytes));
respond(200, ['image' => $image]);
