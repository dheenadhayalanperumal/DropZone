<?php
namespace DropZone;

/**
 * OTP + identity helpers shared by the customer and admin sign-in flows
 * (ported from the Spin-to-Win backend). Validation rules mirror
 * frontend/lib/validation.js — change both together.
 */
final class Otp
{
    public const NAME_MAX_LEN = 30;
    public const TTL_MINUTES = 10;
    public const MAX_ATTEMPTS = 5;

    /** Keep the last 10 digits, so "+91 98765 43210" → "9876543210". */
    public static function normalizeMobile($m): string
    {
        $digits = preg_replace('/\D/', '', (string)$m);
        return substr($digits, -10);
    }

    public static function normalizeName($n): string
    {
        $s = is_string($n) ? $n : '';
        $s = mb_substr($s, 0, self::NAME_MAX_LEN * 10);
        $s = preg_replace('/[\x{0000}-\x{001f}\x{007f}-\x{009f}]/u', ' ', $s) ?? '';
        $s = trim(preg_replace('/\s+/u', ' ', $s) ?? '');
        return trim(mb_substr($s, 0, self::NAME_MAX_LEN));
    }

    /** Returns an error message, or null when the name is acceptable. */
    public static function validateName(string $name): ?string
    {
        if ($name === '') return 'Please enter your name.';
        if (!preg_match('/\p{L}/u', $name)) return 'Name must contain at least one letter.';
        if (!preg_match("/^[\\p{L}\\p{M}][\\p{L}\\p{M}\\s.'-]*$/u", $name)) {
            return 'Name can only contain letters, spaces, apostrophes, hyphens and periods.';
        }
        return null;
    }

    public static function code(): string
    {
        return (string)random_int(1000, 9999);
    }

    public static function uuid(): string
    {
        $b = random_bytes(16);
        $b[6] = chr((ord($b[6]) & 0x0f) | 0x40);
        $b[8] = chr((ord($b[8]) & 0x3f) | 0x80);
        return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4));
    }

    public static function expiry(): string
    {
        return (new \DateTimeImmutable('+' . self::TTL_MINUTES . ' minutes'))->format('Y-m-d H:i:s');
    }

    /**
     * The demo returns the code in the API response so the flow works without
     * an SMS provider. Set expose_dev_otp => false in config.php once real
     * SMS delivery is wired in.
     */
    public static function devOtp(string $otp): ?string
    {
        $cfg = Auth::config();
        return ($cfg['expose_dev_otp'] ?? true) ? $otp : null;
    }

    /** "Send" the code. Logged server-side until an SMS provider is configured. */
    public static function deliver(string $mobile, string $otp, string $who = 'customer'): void
    {
        error_log("[dropzone] $who OTP for $mobile: $otp");
    }

    /** Admin mobiles from config (comma-separated). Empty = open demo mode. */
    public static function adminMobiles(): array
    {
        $raw = Auth::config()['admin_mobiles'] ?? '';
        $list = is_array($raw) ? $raw : explode(',', (string)$raw);
        return array_values(array_filter(array_map([self::class, 'normalizeMobile'], $list), fn($m) => strlen($m) === 10));
    }
}
