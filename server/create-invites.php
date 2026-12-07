<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

$configPath = __DIR__ . '/paperwork-config.php';
if (!is_file($configPath)) {
    fwrite(STDERR, "Missing private configuration: {$configPath}\n");
    exit(1);
}

$config = require $configPath;
if (!is_array($config)) {
    fwrite(STDERR, "The private configuration is invalid.\n");
    exit(1);
}

$requiredKeys = [
    'PAPERWORK_DB_DSN',
    'PAPERWORK_DB_USER',
    'PAPERWORK_DB_PASSWORD',
    'PAPERWORK_INVITE_PEPPER',
];
foreach ($requiredKeys as $key) {
    if (!isset($config[$key]) || !is_string($config[$key]) || trim($config[$key]) === '') {
        fwrite(STDERR, "The private configuration is missing {$key}.\n");
        exit(1);
    }
}

$numberOfCodes = filter_var($argv[1] ?? 1, FILTER_VALIDATE_INT, [
    'options' => ['min_range' => 1, 'max_range' => 100],
]);
if ($numberOfCodes === false) {
    fwrite(STDERR, "Usage: php create-invites.php [number-of-codes: 1-100]\n");
    exit(1);
}

function generate_invite_code(): string
{
    $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    $characters = '';
    for ($index = 0; $index < 12; $index++) {
        $characters .= $alphabet[random_int(0, strlen($alphabet) - 1)];
    }

    return 'PPR-' . implode('-', str_split($characters, 4));
}

try {
    $database = new PDO(
        $config['PAPERWORK_DB_DSN'],
        $config['PAPERWORK_DB_USER'],
        $config['PAPERWORK_DB_PASSWORD'],
        [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_EMULATE_PREPARES => false,
        ],
    );
    $insert = $database->prepare(
        'INSERT INTO paperwork_invites (code_hash, usage_limit) VALUES (:code_hash, :usage_limit)'
    );

    $created = 0;
    while ($created < $numberOfCodes) {
        $code = generate_invite_code();
        $codeHash = hash_hmac('sha256', $code, $config['PAPERWORK_INVITE_PEPPER']);

        try {
            $insert->execute([
                'code_hash' => $codeHash,
                'usage_limit' => 1,
            ]);
            echo $code . PHP_EOL;
            $created++;
        } catch (PDOException $error) {
            if ($error->getCode() !== '23000') {
                throw $error;
            }
        }
    }

    fwrite(
        STDERR,
        "Created {$numberOfCodes} single-document invite code(s). Save them now; only their hashes are stored.\n",
    );
} catch (Throwable $error) {
    fwrite(STDERR, "Could not create invite codes. Check the database configuration and schema.\n");
    exit(1);
}
