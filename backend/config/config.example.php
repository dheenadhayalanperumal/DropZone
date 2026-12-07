<?php
// Copy to config.php and fill in. config.php is git-ignored.
return [
    'db' => [
        'host'    => getenv('DZ_DB_HOST') ?: '127.0.0.1',
        'port'    => getenv('DZ_DB_PORT') ?: '3306',
        'name'    => getenv('DZ_DB_NAME') ?: 'dropzone',
        'user'    => getenv('DZ_DB_USER') ?: 'root',
        'pass'    => getenv('DZ_DB_PASS') ?: '',
        'charset' => 'utf8mb4',
    ],
    // Comma-separated list of allowed CORS origins for the frontends.
    'cors_origins' => explode(',', getenv('DZ_CORS_ORIGINS') ?: 'http://localhost:3000'),
    'session_ttl_hours' => 24 * 7,
    // Simple in-memory-per-request rate limit fallback window (seconds).
    'rate_limit' => ['window' => 60, 'max_enroll' => 10, 'max_open' => 60],

    // Comma-separated 10-digit mobiles allowed to sign into the admin by OTP.
    // Leave empty for open demo mode (any number can request a code) — set this
    // before going live, e.g. '9876543210,9123456780'.
    'admin_mobiles' => getenv('DZ_ADMIN_MOBILES') ?: '',

    // Demo convenience: return OTP codes in API responses (shown as "Demo code"
    // in the UI). Turn off once an SMS provider delivers the codes.
    'expose_dev_otp' => (getenv('DZ_EXPOSE_DEV_OTP') ?: '1') === '1',

    // WhatsApp Cloud API fallbacks (the admin WhatsApp screen settings win).
    'whatsapp' => [
        'access_token'    => getenv('WHATSAPP_ACCESS_TOKEN') ?: '',
        'phone_number_id' => getenv('WHATSAPP_PHONE_NUMBER_ID') ?: '',
        'api_version'     => getenv('WHATSAPP_API_VERSION') ?: 'v21.0',
        'template_lang'   => getenv('WHATSAPP_TEMPLATE_LANG') ?: 'en_US',
        'country_code'    => getenv('WHATSAPP_DEFAULT_COUNTRY_CODE') ?: '91',
    ],
];
