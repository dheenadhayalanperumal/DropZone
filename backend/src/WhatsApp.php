<?php
namespace DropZone;

/**
 * WhatsApp Business Cloud API (Meta), ported from the Spin-to-Win backend.
 * Runs in SIMULATION mode (message rendered + logged, nothing sent) until an
 * access token and phone-number id are configured and mode = 'live'.
 */
final class WhatsApp
{
    public const TOKENS = [
        '[Name]' => 'name', '[Business Name]' => 'business', '[Prize]' => 'prize',
        '[CODE]' => 'code', '[Days]' => 'days',
    ];

    /** Broadcast audiences — ids must match frontend/lib/wa.js SEGMENTS. */
    public const SEGMENTS = ['all', 'redeemed', 'unused', 'non-redeemed'];

    public static function settings(): array
    {
        $row = Database::pdo()->query('SELECT * FROM whatsapp_settings WHERE id = 1')->fetch() ?: [];
        $cfg = Auth::config()['whatsapp'] ?? [];
        $row['access_token'] = ($row['access_token'] ?? '') ?: ($cfg['access_token'] ?? '');
        $row['phone_number_id'] = ($row['phone_number_id'] ?? '') ?: ($cfg['phone_number_id'] ?? '');
        $row['enabled'] = (int)($row['enabled'] ?? 1);
        $row['mode'] = $row['mode'] ?? 'simulation';
        $row['reward_template_name'] = ($row['reward_template_name'] ?? '') ?: 'dropzone_reward';
        return $row;
    }

    public static function isLive(array $s): bool
    {
        return ($s['mode'] ?? '') === 'live' && !empty($s['access_token']) && !empty($s['phone_number_id']);
    }

    public static function render(string $body, array $vars): string
    {
        foreach (self::TOKENS as $token => $key) {
            $body = str_replace($token, (string)($vars[$key] ?? ''), $body);
        }
        return $body;
    }

    public static function isOptedOut(string $mobile): bool
    {
        $mobile = Otp::normalizeMobile($mobile);
        $stmt = Database::pdo()->prepare(
            'SELECT 1 FROM whatsapp_optouts WHERE identifier IN (?, ?, ?) LIMIT 1'
        );
        $stmt->execute([$mobile, '+91' . $mobile, '91' . $mobile]);
        return (bool)$stmt->fetchColumn();
    }

    private static function e164(string $mobile): string
    {
        $digits = preg_replace('/\D/', '', $mobile);
        $cc = Auth::config()['whatsapp']['country_code'] ?? '91';
        return strlen($digits) === 10 ? $cc . $digits : $digits;
    }

    private static function post(array $s, array $payload): array
    {
        $version = Auth::config()['whatsapp']['api_version'] ?? 'v21.0';
        $url = "https://graph.facebook.com/$version/{$s['phone_number_id']}/messages";
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $s['access_token'], 'Content-Type: application/json'],
            CURLOPT_POSTFIELDS => json_encode($payload),
            CURLOPT_TIMEOUT => 20,
        ]);
        curl_exec($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $err = curl_error($ch);
        curl_close($ch);
        return ['ok' => !$err && $status >= 200 && $status < 300, 'error' => $err ?: "HTTP $status"];
    }

    /** Free-form text (promotions / tests). Returns ['status' => sent|simulated|failed|disabled|opted-out, 'text' => …]. */
    public static function sendText(string $mobile, string $text, ?array $s = null): array
    {
        $s = $s ?? self::settings();
        if (!$s['enabled']) return ['status' => 'disabled', 'text' => $text];
        if (self::isOptedOut($mobile)) return ['status' => 'opted-out', 'text' => $text];
        if (!self::isLive($s)) {
            error_log('[dropzone] WhatsApp (simulated) to ' . $mobile . ': ' . $text);
            return ['status' => 'simulated', 'text' => $text];
        }
        $r = self::post($s, [
            'messaging_product' => 'whatsapp', 'to' => self::e164($mobile),
            'type' => 'text', 'text' => ['body' => $text],
        ]);
        return $r['ok'] ? ['status' => 'sent', 'text' => $text] : ['status' => 'failed', 'text' => $text, 'error' => $r['error']];
    }

    /** Reward confirmation after a box reveals a prize — uses the reward template. */
    public static function sendReward(string $mobile, array $vars): array
    {
        $s = self::settings();
        $stmt = Database::pdo()->prepare('SELECT body FROM whatsapp_templates WHERE name = ? ORDER BY id LIMIT 1');
        $stmt->execute([$s['reward_template_name']]);
        $body = $stmt->fetchColumn() ?: 'Hey [Name]! You won [Prize] at [Business Name]. Code: [CODE]';
        $text = self::render($body, $vars);

        if (!$s['enabled']) return ['status' => 'disabled', 'text' => $text];
        if (self::isOptedOut($mobile)) return ['status' => 'opted-out', 'text' => $text];
        if (!self::isLive($s)) {
            error_log('[dropzone] WhatsApp reward (simulated) to ' . $mobile . ': ' . $text);
            return ['status' => 'simulated', 'text' => $text];
        }
        $lang = Auth::config()['whatsapp']['template_lang'] ?? 'en_US';
        $r = self::post($s, [
            'messaging_product' => 'whatsapp', 'to' => self::e164($mobile), 'type' => 'template',
            'template' => [
                'name' => $s['reward_template_name'], 'language' => ['code' => $lang],
                'components' => [['type' => 'body', 'parameters' => array_map(
                    fn($v) => ['type' => 'text', 'text' => (string)$v],
                    [$vars['name'] ?? '', $vars['code'] ?? '', $vars['date'] ?? date('M j, Y')]
                )]],
            ],
        ]);
        return $r['ok'] ? ['status' => 'sent', 'text' => $text] : ['status' => 'failed', 'text' => $text, 'error' => $r['error']];
    }

    /** Recipients for a broadcast segment, opt-outs excluded. Each: [mobile, name, code]. */
    public static function recipients(string $segment): array
    {
        $pdo = Database::pdo();
        $base = 'SELECT u.id, u.name, COALESCE(u.mobile, u.identifier) AS mobile FROM users u';
        switch ($segment) {
            case 'redeemed':
                $sql = "$base WHERE EXISTS (SELECT 1 FROM reward_issues ri WHERE ri.user_id = u.id AND ri.status = 'redeemed')";
                break;
            case 'unused':
                $sql = "$base WHERE EXISTS (SELECT 1 FROM reward_issues ri WHERE ri.user_id = u.id AND ri.status = 'issued'
                        AND (ri.expires_at IS NULL OR ri.expires_at > UTC_TIMESTAMP()))";
                break;
            case 'non-redeemed':
                $sql = "$base WHERE NOT EXISTS (SELECT 1 FROM reward_issues ri WHERE ri.user_id = u.id AND ri.status = 'redeemed')";
                break;
            default:
                $sql = $base;
        }
        $rows = $pdo->query($sql)->fetchAll();
        $code = $pdo->prepare(
            "SELECT code FROM reward_issues WHERE user_id = ? AND status = 'issued'
             AND (expires_at IS NULL OR expires_at > UTC_TIMESTAMP()) ORDER BY issued_at DESC LIMIT 1"
        );
        $out = [];
        foreach ($rows as $r) {
            $mobile = Otp::normalizeMobile($r['mobile']);
            if (strlen($mobile) !== 10 || self::isOptedOut($mobile)) continue;
            $code->execute([$r['id']]);
            $out[] = ['mobile' => $mobile, 'name' => $r['name'], 'code' => $code->fetchColumn() ?: ''];
        }
        return $out;
    }
}
