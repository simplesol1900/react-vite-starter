<?php
declare(strict_types=1);

// Copy this file to /home/YOUR_CPANEL_USERNAME/paperwork-config.php on Namecheap.
// Keep the real file outside public_html and never commit it.
return [
    'RETYPE_API_KEY' => 'PASTE_A_NEWLY_ROTATED_KEY_HERE',
    'PAPERWORK_ALLOWED_ORIGIN' => 'https://your-domain.example',
    'PAPERWORK_DB_DSN' => 'mysql:host=localhost;dbname=CPANEL_USER_paperwork;charset=utf8mb4',
    'PAPERWORK_DB_USER' => 'CPANEL_USER_paperwork',
    'PAPERWORK_DB_PASSWORD' => 'YOUR_DATABASE_PASSWORD',
    'PAPERWORK_INVITE_PEPPER' => 'GENERATE_A_LONG_RANDOM_VALUE',
    'PAPERWORK_ADMIN_USERNAME' => 'paperwork-admin',
    'PAPERWORK_ADMIN_PASSWORD_HASH' => 'PASTE_A_PASSWORD_HASH_HERE',
    'PAPERWORK_ADMIN_2FA_EMAIL' => 'websitetoappinnovations@gmail.com',
    'PAPERWORK_SMTP_USERNAME' => 'websitetoappinnovations@gmail.com',
    'PAPERWORK_SMTP_APP_PASSWORD' => 'PASTE_A_GOOGLE_APP_PASSWORD_HERE',
];
