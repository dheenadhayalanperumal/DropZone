<?php
namespace DropZone\Controllers;

use DropZone\ApiException;
use DropZone\Auth;
use DropZone\Database;
use DropZone\Helpers;
use DropZone\Otp;
use DropZone\Response;

/**
 * Admin sign-in by mobile OTP (same method as customers), ported from
 * Spin-to-Win. A verified code becomes a bearer token in admin_sessions, so
 * Auth::requireAdmin() keeps working unchanged for every other admin route.
 *
 * Allowed numbers come from `admin_mobiles` in config.php (or the
 * DZ_ADMIN_MOBILES env var). When that list is empty the login runs in open
 * demo mode — any number can request a code — so set it before going live.
 */
final class AdminAuthController
{
    public function request(): void
    {
        $cfg = Auth::config();
        Helpers::rateLimit('admin_otp', 10, $cfg['rate_limit']['window']);
        $mobile = Otp::normalizeMobile(Helpers::body()['mobile'] ?? '');
        if (strlen($mobile) !== 10) throw new ApiException('bad_mobile', 'Enter a valid 10-digit mobile number.', 422);
        $allow = Otp::adminMobiles();
        if ($allow && !in_array($mobile, $allow, true)) {
            throw new ApiException('not_admin', "This number isn't registered as an admin. Ask the owner to add it.", 403);
        }
        $id = Otp::uuid();
        $otp = Otp::code();
        Database::pdo()->prepare('INSERT INTO admin_otp_sessions (id, mobile, otp, expires_at) VALUES (?,?,?,?)')
            ->execute([$id, $mobile, $otp, Otp::expiry()]);
        Otp::deliver($mobile, $otp, 'admin');
        Response::json(['sessionId' => $id, 'mobile' => $mobile, 'devOtp' => Otp::devOtp($otp)]);
    }

    public function resend(): void
    {
        $s = self::session(Helpers::body()['sessionId'] ?? null);
        $otp = Otp::code();
        Database::pdo()->prepare('UPDATE admin_otp_sessions SET otp = ?, attempts = 0, expires_at = ? WHERE id = ?')
            ->execute([$otp, Otp::expiry(), $s['id']]);
        Otp::deliver($s['mobile'], $otp, 'admin');
        Response::json(['resent' => true, 'devOtp' => Otp::devOtp($otp)]);
    }

    public function verify(): void
    {
        $b = Helpers::body();
        $s = self::session($b['sessionId'] ?? null);
        $pdo = Database::pdo();
        if (!hash_equals((string)$s['otp'], (string)($b['code'] ?? ''))) {
            $pdo->prepare('UPDATE admin_otp_sessions SET attempts = attempts + 1 WHERE id = ?')->execute([$s['id']]);
            if ((int)$s['attempts'] + 1 >= Otp::MAX_ATTEMPTS) {
                $pdo->prepare('DELETE FROM admin_otp_sessions WHERE id = ?')->execute([$s['id']]);
                throw new ApiException('too_many_attempts', 'Too many wrong tries. Request a fresh code.', 429);
            }
            throw new ApiException('bad_code', 'Incorrect code. Please try again.', 422);
        }
        $pdo->prepare('DELETE FROM admin_otp_sessions WHERE id = ?')->execute([$s['id']]);

        // Find (or create) the admin user for this mobile.
        $stmt = $pdo->prepare('SELECT * FROM admin_users WHERE mobile = ? LIMIT 1');
        $stmt->execute([$s['mobile']]);
        $admin = $stmt->fetch();
        if (!$admin) {
            $pdo->prepare('INSERT INTO admin_users (name, email, mobile, password_hash, role) VALUES (?,?,?,"","admin")')
                ->execute(['Admin ' . substr($s['mobile'], -4), $s['mobile'] . '@admin.local', $s['mobile']]);
            $adminId = (int)$pdo->lastInsertId();
        } else {
            $adminId = (int)$admin['id'];
        }

        $cfg = Auth::config();
        $token = bin2hex(random_bytes(32));
        $expires = (new \DateTimeImmutable("+{$cfg['session_ttl_hours']} hours"))->format('Y-m-d H:i:s');
        $pdo->prepare('INSERT INTO admin_sessions (token, admin_user_id, expires_at) VALUES (?,?,?)')
            ->execute([$token, $adminId, $expires]);
        Response::json(['token' => $token, 'mobile' => $s['mobile'], 'expires' => $expires]);
    }

    public function me(): void
    {
        $admin = Auth::requireAdmin();
        Response::json(['id' => (int)$admin['id'], 'name' => $admin['name'], 'mobile' => $admin['mobile'] ?? null]);
    }

    public function logout(): void
    {
        Auth::logout();
        Response::json(['ok' => true]);
    }

    private static function session(?string $id): array
    {
        if (!$id) throw new ApiException('no_session', 'Code expired or not requested. Enter your number again.', 404);
        $stmt = Database::pdo()->prepare('SELECT * FROM admin_otp_sessions WHERE id = ? LIMIT 1');
        $stmt->execute([$id]);
        $s = $stmt->fetch();
        if (!$s || new \DateTimeImmutable($s['expires_at']) < new \DateTimeImmutable()) {
            throw new ApiException('no_session', 'Code expired or not requested. Enter your number again.', 404);
        }
        return $s;
    }
}
