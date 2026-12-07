# Paperwork Namecheap cPanel setup

The Vite build copies `public/api/edit-text.php` to `dist/api/edit-text.php`. Upload the contents
of `dist` to `public_html` so the browser and PHP endpoint stay on the same origin.

## Requirements

- PHP 8.1+ with cURL, Fileinfo, mbstring, and PDO MySQL
- MySQL or MariaDB with InnoDB support
- PHP limits of at least `upload_max_filesize=8M`, `post_max_size=9M`, and
  `max_execution_time=190`

## Private server configuration

In Namecheap File Manager, copy `server/paperwork-config.example.php` to:

```text
/home/YOUR_CPANEL_USERNAME/paperwork-config.php
```

This is one level above `public_html`, so visitors cannot download it. Fill in the values there,
including a newly rotated Retype key. Never put the real file or its values in Vite variables,
client code, this repository, or `public_html`. The handler also supports server environment
variables with the same names if your Namecheap plan provides them; environment values take
precedence over the private file.

In cPanel, create a MySQL database and user under **MySQL Databases**, grant that user **All
Privileges**, and use the cPanel-prefixed database and user names in the private configuration.
The MySQL host is normally `localhost`.

Open **phpMyAdmin**, select the new database, and import `server/schema.sql` once. Invite codes are
credentials and are never stored directly.

For an existing Paperwork database, import
`server/migrations/002_unlimited_document_edits.sql` once instead. Generate new codes after the
migration; codes deactivated by an older one-use deployment remain inactive.

Upload `server/create-invites.php` to the same private home directory as the configuration:

```text
/home/YOUR_CPANEL_USERNAME/create-invites.php
```

Generate one random, single-document code:

```bash
php /home/YOUR_CPANEL_USERNAME/create-invites.php
```

Generate ten random, single-document codes:

```bash
php /home/YOUR_CPANEL_USERNAME/create-invites.php 10
```

The generator creates cryptographically random codes in `PPR-XXXX-XXXX-XXXX` format, inserts only
their keyed hashes into MySQL, and prints each plaintext code once. Save the printed codes so they
can be distributed to users. Every generated code binds to its first document and can then edit the
latest returned version of that document an unlimited number of times. A different document is
rejected. The generator is command-line-only and should remain outside `public_html`.

Each invite code acts as the user's access credential. The document binding and processing
timestamp are transactionally locked before each paid API call, preventing concurrent edits or
switching to another image. After a successful edit, the binding advances to the returned image.
Failed or timed-out calls release the processing lock and can be retried with the same image; paid
API billing behavior is controlled by Retype.

## Secure administrator portal

Import `server/migrations/003_admin_login.sql` once through phpMyAdmin. Upload
`server/create-admin-password.php` to `/home/YOUR_CPANEL_USERNAME/create-admin-password.php`, then
generate a password hash:

```bash
php /home/YOUR_CPANEL_USERNAME/create-admin-password.php
```

Use a password with at least 14 characters. Add only the resulting hash to the private
`paperwork-config.php`:

```php
'PAPERWORK_ADMIN_USERNAME' => 'paperwork-admin',
'PAPERWORK_ADMIN_PASSWORD_HASH' => 'PASTE_THE_GENERATED_HASH',
```

Never store the plaintext password. The setup script can be deleted after configuration. Open the
portal at `https://www.imaginarywordsai.website/#admin`.

Admin sessions use secure HTTP-only SameSite cookies, CSRF tokens, session ID rotation, and
database-backed login throttling. Five failed attempts from the same network trigger a 15-minute
lockout. Generated plaintext codes are shown only in the current browser session.

### Email 2FA and password reset

Import `server/migrations/004_admin_2fa_password_reset.sql` once through phpMyAdmin. This adds the
administrator account and short-lived email challenge tables.

In the Google Account for `websitetoappinnovations@gmail.com`, enable 2-Step Verification, then
open **Security → App passwords** and create an app password for Paperwork. Add these values only to
the private `/home/YOUR_CPANEL_USERNAME/paperwork-config.php` file:

```php
'PAPERWORK_ADMIN_2FA_EMAIL' => 'websitetoappinnovations@gmail.com',
'PAPERWORK_SMTP_USERNAME' => 'websitetoappinnovations@gmail.com',
'PAPERWORK_SMTP_APP_PASSWORD' => 'PASTE_THE_GOOGLE_APP_PASSWORD',
```

Never use the normal Gmail password and never commit or share the App Password in chat. The server
connects directly to Gmail SMTP over TLS. After the username/password check, every login requires a
six-digit email code that expires after 10 minutes and allows at most five attempts. Email requests
are throttled to one per minute per network address.

The admin page includes **Forgot or reset password** before login and **Change password** after
login. Password reset requires a valid email code. Changing or resetting the password increments a
server-side session version, invalidating other administrator sessions.

After uploading the ZIP contents, confirm the selected PHP version is 8.1 or newer in **Select PHP
Version**, enable `curl`, `fileinfo`, `mbstring`, and `pdo_mysql`, and set the PHP limits listed
above. Some Namecheap plans cap script execution below 190 seconds; if cPanel will not accept the
required limit, this integration needs Namecheap VPS hosting or an external serverless backend.
