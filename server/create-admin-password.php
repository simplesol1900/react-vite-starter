<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

fwrite(STDOUT, 'New admin password: ');
if (function_exists('shell_exec')) shell_exec('stty -echo');
$password = trim((string) fgets(STDIN));
if (function_exists('shell_exec')) shell_exec('stty echo');
fwrite(STDOUT, PHP_EOL);

if (strlen($password) < 14) {
    fwrite(STDERR, "Use a password with at least 14 characters.\n");
    exit(1);
}

echo password_hash($password, PASSWORD_DEFAULT) . PHP_EOL;
