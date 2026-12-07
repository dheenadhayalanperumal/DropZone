<?php
namespace DropZone\Controllers;

use DropZone\ApiException;
use DropZone\Auth;
use DropZone\Database;
use DropZone\DropEngine;
use DropZone\Helpers;
use DropZone\Otp;
use DropZone\Response;

/**
 * Customer sign-in, ported from Spin-to-Win: mobile → 4-digit OTP → a
 * long-lived device token (sent back as X-User-Token). Returning customers
 * are recognised by mobile and never asked for their name again.
 */
final class CustomerAuthController
{
    /** GET /api/lead/check?mobile= — is this number already registered? */
    public function check(): void
    {
        $mobile = Otp::normalizeMobile(Helpers::query('mobile', ''));
        if (strlen($mobile) !== 10) Response::json(['known' => false]);
        $u = self::userByMobile($mobile);
        Response::json($u ? ['known' => true, 'name' => $u['name']] : ['known' => false]);
    }

    /** POST /api/lead — capture the lead and send an OTP. */
    public function lead(): void
    {
        $cfg = Auth::config();
        Helpers::rateLimit('lead', $cfg['rate_limit']['max_enroll'], $cfg['rate_limit']['window']);
        $b = Helpers::body();
        $mobile = Otp::normalizeMobile($b['mobile'] ?? '');
        if (strlen($mobile) !== 10) throw new ApiException('bad_mobile', 'Enter a valid 10-digit mobile number.', 422);

        $existing = self::userByMobile($mobile);
        if ($existing && $existing['name']) {
            $name = $existing['name'];
        } else {
            $name = Otp::normalizeName($b['name'] ?? '');
            if ($err = Otp::validateName($name)) throw new ApiException('bad_name', $err, 422);
        }
        $optIn = !empty($b['marketingOptIn']) && $b['marketingOptIn'] !== 'false';
        $campaignId = (int)($b['campaign_id'] ?? 0) ?: null;

        $id = Otp::uuid();
        $otp = Otp::code();
        Database::pdo()->prepare(
            'INSERT INTO otp_sessions (id, name, mobile, marketing_opt_in, campaign_id, otp, expires_at)
             VALUES (?,?,?,?,?,?,?)'
        )->execute([$id, $name, $mobile, $optIn ? 1 : 0, $campaignId, $otp, Otp::expiry()]);
        Otp::deliver($mobile, $otp);

        Response::json([
            'sessionId'   => $id,
            'mobile'      => $mobile,
            'name'        => $name,
            'isReturning' => (bool)$existing,
            'devOtp'      => Otp::devOtp($otp),
        ]);
    }

    /** POST /api/resend — rotate the code on an open session. */
    public function resend(): void
    {
        $cfg = Auth::config();
        Helpers::rateLimit('lead', $cfg['rate_limit']['max_enroll'], $cfg['rate_limit']['window']);
        $s = self::session(Helpers::body()['sessionId'] ?? null);
        $otp = Otp::code();
        Database::pdo()->prepare('UPDATE otp_sessions SET otp = ?, attempts = 0, expires_at = ? WHERE id = ?')
            ->execute([$otp, Otp::expiry(), $s['id']]);
        Otp::deliver($s['mobile'], $otp);
        Response::json(['resent' => true, 'devOtp' => Otp::devOtp($otp)]);
    }

    /** POST /api/verify — check the code, create/update the user, enroll, hand back a token. */
    public function verify(): void
    {
        $b = Helpers::body();
        $s = self::session($b['sessionId'] ?? null);
        $pdo = Database::pdo();
        if (!hash_equals((string)$s['otp'], (string)($b['code'] ?? ''))) {
            $pdo->prepare('UPDATE otp_sessions SET attempts = attempts + 1 WHERE id = ?')->execute([$s['id']]);
            if ((int)$s['attempts'] + 1 >= Otp::MAX_ATTEMPTS) {
                $pdo->prepare('DELETE FROM otp_sessions WHERE id = ?')->execute([$s['id']]);
                throw new ApiException('too_many_attempts', 'Too many wrong tries. Request a fresh code.', 429);
            }
            throw new ApiException('bad_code', 'Incorrect code. Please try again.', 422);
        }

        $user = Database::transaction(function ($pdo) use ($s) {
            $u = self::userByMobile($s['mobile']);
            if ($u) {
                $pdo->prepare('UPDATE users SET name = COALESCE(name, ?), mobile = ?, marketing_opt_in = ? WHERE id = ?')
                    ->execute([$s['name'], $s['mobile'], (int)$s['marketing_opt_in'], $u['id']]);
                $id = (int)$u['id'];
                $token = $u['token'] ?: bin2hex(random_bytes(32));
            } else {
                $pdo->prepare('INSERT INTO users (name, identifier, mobile, marketing_opt_in) VALUES (?,?,?,?)')
                    ->execute([$s['name'], '+91' . $s['mobile'], $s['mobile'], (int)$s['marketing_opt_in']]);
                $id = (int)$pdo->lastInsertId();
                $token = bin2hex(random_bytes(32));
            }
            $pdo->prepare('UPDATE users SET token = ? WHERE id = ?')->execute([$token, $id]);
            $pdo->prepare('DELETE FROM otp_sessions WHERE id = ?')->execute([$s['id']]);
            $stmt = $pdo->prepare('SELECT * FROM users WHERE id = ?');
            $stmt->execute([$id]);
            return $stmt->fetch();
        });

        if ($s['campaign_id']) self::enroll((int)$user['id'], (int)$s['campaign_id']);

        Response::json(['verified' => true, 'token' => $user['token'], 'user' => self::publicUser($user)]);
    }

    /** GET /api/me — the signed-in customer (X-User-Token). */
    public function me(): void
    {
        $u = Auth::requireParticipant();
        Response::json(self::publicUser($u));
    }

    /** POST /api/me/logout — forget this device's token. */
    public function logout(): void
    {
        $u = Auth::participant();
        if ($u && !empty($_SERVER['HTTP_X_USER_TOKEN'])) {
            Database::pdo()->prepare('UPDATE users SET token = NULL WHERE id = ?')->execute([$u['id']]);
        }
        Response::json(['ok' => true]);
    }

    /** GET /api/me/coupons — every reward this customer won, for the coupon wallet. */
    public function coupons(): void
    {
        $u = Auth::requireParticipant();
        $pdo = Database::pdo();
        $store = $pdo->query('SELECT name FROM brand_profile WHERE id = 1')->fetchColumn() ?: '';
        $stmt = $pdo->prepare(
            'SELECT ri.id, ri.code, ri.status, ri.issued_at, ri.redeemed_at, ri.expires_at, ri.is_rare,
                    v.title, v.description, v.value, v.image, v.type,
                    d.drop_index, c.name AS campaign_name
             FROM reward_issues ri
             JOIN vouchers v ON v.id = ri.reward_id
             JOIN boxes b ON b.id = ri.box_id
             JOIN drops d ON d.id = b.drop_id
             JOIN campaigns c ON c.id = d.campaign_id
             WHERE ri.user_id = ? ORDER BY ri.issued_at DESC'
        );
        $stmt->execute([$u['id']]);
        $out = [];
        foreach ($stmt->fetchAll() as $r) {
            $out[] = [
                'id'           => (int)$r['id'],
                'title'        => $r['title'],
                'product'      => $r['value'] ?: $r['description'],
                'image'        => $r['image'],
                'code'         => $r['code'],
                'status'       => self::walletStatus($r),
                'isRare'       => (bool)$r['is_rare'],
                'validUntilAt' => $r['expires_at'] ? strtotime($r['expires_at'] . ' UTC') * 1000 : null,
                'store'        => $store,
                'wonOn'        => self::fmtDate($r['issued_at']),
                'validUntil'   => self::fmtDate($r['expires_at']),
                'dropIndex'    => (int)$r['drop_index'],
                'campaignName' => $r['campaign_name'],
            ];
        }
        Response::json(['coupons' => $out]);
    }

    // ---- helpers ----

    public static function userByMobile(string $mobile): ?array
    {
        $stmt = Database::pdo()->prepare(
            'SELECT * FROM users WHERE mobile = ? OR identifier IN (?, ?) ORDER BY id LIMIT 1'
        );
        $stmt->execute([$mobile, '+91' . $mobile, $mobile]);
        return $stmt->fetch() ?: null;
    }

    public static function enroll(int $userId, int $campaignId): void
    {
        $c = DropEngine::campaign($campaignId);
        if (!$c || !(int)$c['active']) return;
        $pdo = Database::pdo();
        $pdo->prepare('INSERT IGNORE INTO enrollments (user_id, campaign_id) VALUES (?,?)')->execute([$userId, $campaignId]);
        $e = $pdo->prepare('SELECT id FROM enrollments WHERE user_id = ? AND campaign_id = ?');
        $e->execute([$userId, $campaignId]);
        DropEngine::syncBoxes((int)$e->fetchColumn());
    }

    public static function publicUser(array $u): array
    {
        return [
            'id'         => (int)$u['id'],
            'name'       => $u['name'],
            'mobile'     => $u['mobile'] ?: Otp::normalizeMobile($u['identifier']),
            'identifier' => $u['identifier'],
        ];
    }

    /** issued → active, unless its validity date has passed. */
    public static function walletStatus(array $r): string
    {
        if ($r['status'] === 'redeemed') return 'redeemed';
        if ($r['status'] === 'expired') return 'expired';
        $utc = new \DateTimeZone('UTC');
        if ($r['expires_at'] && new \DateTimeImmutable($r['expires_at'], $utc) < new \DateTimeImmutable('now', $utc)) return 'expired';
        return 'active';
    }

    public static function fmtDate(?string $dt): ?string
    {
        return $dt ? (new \DateTimeImmutable($dt))->format('d M Y') : null;
    }

    private static function session(?string $id): array
    {
        if (!$id) throw new ApiException('no_session', 'Session not found. Start again.', 404);
        $stmt = Database::pdo()->prepare('SELECT * FROM otp_sessions WHERE id = ? LIMIT 1');
        $stmt->execute([$id]);
        $s = $stmt->fetch();
        if (!$s || new \DateTimeImmutable($s['expires_at']) < new \DateTimeImmutable()) {
            throw new ApiException('no_session', 'Code expired. Enter your number again.', 404);
        }
        return $s;
    }
}
