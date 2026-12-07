<?php
namespace DropZone\Controllers;

use DropZone\Auth;
use DropZone\Database;
use DropZone\DropEngine;
use DropZone\Helpers;
use DropZone\Otp;
use DropZone\WhatsApp;
use DropZone\Response;
use DropZone\ApiException;

/** All /api/admin/* endpoints (Bearer token, except /login). */
final class AdminController
{
    // ---- Branding ----
    public function getBrand(): void
    {
        Auth::requireAdmin();
        Response::json(PublicController::brand());
    }

    public function updateBrand(): void
    {
        Auth::requireAdmin();
        $b = Helpers::body();
        $fields = ['name','logo','logo_text','tagline','favicon','primary_color','accent_color','background_color',
            'box_closed_image','box_opened_image','box_missed_image','reveal_style',
            'welcome_headline','opened_message','missed_message','active_festival_id'];
        $set = [];
        $vals = [];
        foreach ($fields as $f) {
            if (array_key_exists($f, $b)) { $set[] = "$f = ?"; $vals[] = $b[$f] === '' && $f === 'active_festival_id' ? null : $b[$f]; }
        }
        if (array_key_exists('festivals', $b)) {
            $list = is_array($b['festivals']) ? array_values($b['festivals']) : [];
            $json = json_encode($list, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
            if (strlen($json) > 12_000_000) throw new ApiException('too_large', 'Festival images are too large.', 413);
            $set[] = 'festivals = ?';
            $vals[] = $json;
        }
        if ($set) {
            $vals[] = 1;
            Database::pdo()->prepare('UPDATE brand_profile SET ' . implode(',', $set) . ' WHERE id = ?')->execute($vals);
        }
        Response::json(PublicController::brand());
    }

    /** Accept a base64 image data URL, store it in this front controller's uploads/ dir, return its URL. */
    public function upload(): void
    {
        Auth::requireAdmin();
        $b = Helpers::body();
        $data = $b['data'] ?? '';
        if (!preg_match('#^data:(image/(png|jpe?g|webp|gif|svg\+xml));base64,(.+)$#s', $data, $m)) {
            throw new ApiException('bad_file', 'Expected a base64 image data URL', 422);
        }
        $extMap = [
            'image/png' => 'png', 'image/jpeg' => 'jpg', 'image/jpg' => 'jpg',
            'image/webp' => 'webp', 'image/gif' => 'gif', 'image/svg+xml' => 'svg',
        ];
        $ext = $extMap[$m[1]] ?? 'png';
        $bytes = base64_decode($m[3], true);
        if ($bytes === false) throw new ApiException('bad_file', 'Invalid base64 data', 422);
        if (strlen($bytes) > 3_000_000) throw new ApiException('too_large', 'Image exceeds 3MB', 413);

        $dir = DZ_PUBLIC_DIR . '/uploads';
        if (!is_dir($dir)) @mkdir($dir, 0775, true);
        $name = 'img_' . bin2hex(random_bytes(6)) . '.' . $ext;
        if (file_put_contents("$dir/$name", $bytes) === false) {
            throw new ApiException('write_failed', 'Could not store the file', 500);
        }
        Response::json(['url' => DZ_BASE_PATH . '/uploads/' . $name], 201);
    }

    // ---- Vouchers ----
    public function listVouchers(): void
    {
        Auth::requireAdmin();
        $rows = Database::pdo()->query(
            'SELECT v.*,
                (SELECT COUNT(*) FROM reward_issues ri WHERE ri.reward_id = v.id) AS issued,
                (SELECT COUNT(*) FROM reward_issues ri WHERE ri.reward_id = v.id AND ri.status = "redeemed") AS redeemed,
                (SELECT COUNT(*) FROM reward_issues ri WHERE ri.reward_id = v.id AND ri.status = "expired") AS expired
             FROM vouchers v ORDER BY v.created_at DESC'
        )->fetchAll();
        Response::json(['vouchers' => $rows]);
    }

    public function createVoucher(): void
    {
        Auth::requireAdmin();
        $b = Helpers::body();
        if (empty($b['title'])) throw new ApiException('missing_fields', 'title required', 422);
        $pdo = Database::pdo();
        $pdo->prepare(
            'INSERT INTO vouchers (title, description, image, type, value, code_mode, shared_code, stock, validity_days, validity_hours, active, is_rare)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?)'
        )->execute([
            $b['title'], $b['description'] ?? null, $b['image'] ?? null,
            $b['type'] ?? 'coupon', $b['value'] ?? null,
            $b['code_mode'] ?? 'shared', $b['shared_code'] ?? null,
            $b['stock'] ?? null, $b['validity_days'] ?? null, $b['validity_hours'] ?? null,
            isset($b['active']) ? (int)!!$b['active'] : 1,
            !empty($b['is_rare']) ? 1 : 0,
        ]);
        $id = (int)$pdo->lastInsertId();
        if (($b['code_mode'] ?? '') === 'unique' && !empty($b['codes']) && is_array($b['codes'])) {
            $ins = $pdo->prepare('INSERT IGNORE INTO voucher_codes (voucher_id, code) VALUES (?,?)');
            foreach ($b['codes'] as $c) { $ins->execute([$id, trim($c)]); }
        }
        Response::json($this->voucher($id), 201);
    }

    public function updateVoucher(array $a): void
    {
        Auth::requireAdmin();
        $id = (int)$a['id'];
        $b = Helpers::body();
        $fields = ['title','description','image','type','value','code_mode','shared_code','stock','validity_days','validity_hours','active','is_rare'];
        $set = []; $vals = [];
        foreach ($fields as $f) {
            if (array_key_exists($f, $b)) { $set[] = "$f = ?"; $vals[] = $b[$f]; }
        }
        if ($set) {
            $vals[] = $id;
            Database::pdo()->prepare('UPDATE vouchers SET ' . implode(',', $set) . ' WHERE id = ?')->execute($vals);
        }
        if (!empty($b['codes']) && is_array($b['codes'])) {
            $ins = Database::pdo()->prepare('INSERT IGNORE INTO voucher_codes (voucher_id, code) VALUES (?,?)');
            foreach ($b['codes'] as $c) { $ins->execute([$id, trim($c)]); }
        }
        Response::json($this->voucher($id));
    }

    public function deleteVoucher(array $a): void
    {
        Auth::requireAdmin();
        Database::pdo()->prepare('DELETE FROM vouchers WHERE id = ?')->execute([(int)$a['id']]);
        Response::json(['ok' => true]);
    }

    private function voucher(int $id): array
    {
        $stmt = Database::pdo()->prepare('SELECT * FROM vouchers WHERE id = ?');
        $stmt->execute([$id]);
        $v = $stmt->fetch();
        if (!$v) throw new ApiException('not_found', 'Voucher not found', 404);
        $c = Database::pdo()->prepare('SELECT COUNT(*) n, SUM(used) used FROM voucher_codes WHERE voucher_id = ?');
        $c->execute([$id]);
        $v['code_pool'] = $c->fetch();
        return $v;
    }

    // ---- Campaigns ----
    public function listCampaigns(): void
    {
        Auth::requireAdmin();
        $rows = Database::pdo()->query(
            'SELECT c.*, (SELECT COUNT(*) FROM drops d WHERE d.campaign_id = c.id) AS drop_count,
                    (SELECT COUNT(*) FROM enrollments e WHERE e.campaign_id = c.id) AS enrolled
             FROM campaigns c ORDER BY c.created_at DESC'
        )->fetchAll();
        Response::json(['campaigns' => $rows]);
    }

    public function createCampaign(): void
    {
        Auth::requireAdmin();
        $b = Helpers::body();
        if (empty($b['name']) || empty($b['start_date'])) {
            throw new ApiException('missing_fields', 'name and start_date required', 422);
        }
        $pdo = Database::pdo();
        $pdo->prepare(
            'INSERT INTO campaigns (name, description, type, duration_days, custom_duration_days, grace_hours, timezone, start_date, active)
             VALUES (?,?,?,?,?,?,?,?,?)'
        )->execute([
            $b['name'], $b['description'] ?? null, $b['type'] ?? 'daily',
            (int)($b['duration_days'] ?? 30), $b['custom_duration_days'] ?? null,
            (int)($b['grace_hours'] ?? 0), $b['timezone'] ?? 'UTC',
            $b['start_date'], isset($b['active']) ? (int)!!$b['active'] : 1,
        ]);
        $id = (int)$pdo->lastInsertId();
        DropEngine::generateDrops($id);
        Response::json($this->campaignFull($id), 201);
    }

    public function getCampaign(array $a): void
    {
        Auth::requireAdmin();
        Response::json($this->campaignFull((int)$a['id']));
    }

    public function updateCampaign(array $a): void
    {
        Auth::requireAdmin();
        $id = (int)$a['id'];
        $b = Helpers::body();
        $fields = ['name','description','type','duration_days','custom_duration_days','grace_hours','timezone','start_date','end_date','active'];
        $set = []; $vals = [];
        foreach ($fields as $f) {
            if (array_key_exists($f, $b)) { $set[] = "$f = ?"; $vals[] = $b[$f]; }
        }
        if ($set) {
            $vals[] = $id;
            Database::pdo()->prepare('UPDATE campaigns SET ' . implode(',', $set) . ' WHERE id = ?')->execute($vals);
        }
        // Regenerate drops if cadence/duration/start changed.
        if (array_intersect(['type','duration_days','custom_duration_days','start_date','grace_hours','timezone'], array_keys($b))) {
            DropEngine::generateDrops($id);
        }
        Response::json($this->campaignFull($id));
    }

    public function deleteCampaign(array $a): void
    {
        Auth::requireAdmin();
        Database::pdo()->prepare('DELETE FROM campaigns WHERE id = ?')->execute([(int)$a['id']]);
        Response::json(['ok' => true]);
    }

    public function listDrops(array $a): void
    {
        Auth::requireAdmin();
        $stmt = Database::pdo()->prepare(
            'SELECT d.*, v.title AS reward_title, v.type AS reward_type, v.value AS reward_value, v.is_rare AS reward_is_rare
             FROM drops d LEFT JOIN vouchers v ON v.id = d.reward_id
             WHERE d.campaign_id = ? ORDER BY d.drop_index'
        );
        $stmt->execute([(int)$a['id']]);
        Response::json(['drops' => $stmt->fetchAll()]);
    }

    public function updateDrop(array $a): void
    {
        Auth::requireAdmin();
        $id = (int)$a['id'];
        $b = Helpers::body();
        $fields = ['reward_id','title','image','open_at','close_at'];
        $set = []; $vals = [];
        foreach ($fields as $f) {
            if (array_key_exists($f, $b)) { $set[] = "$f = ?"; $vals[] = $b[$f] === '' ? null : $b[$f]; }
        }
        if (!$set) throw new ApiException('nothing_to_update', 'No fields provided', 422);
        $vals[] = $id;
        Database::pdo()->prepare('UPDATE drops SET ' . implode(',', $set) . ' WHERE id = ?')->execute($vals);
        $stmt = Database::pdo()->prepare('SELECT * FROM drops WHERE id = ?');
        $stmt->execute([$id]);
        Response::json($stmt->fetch());
    }

    public function bulkDrops(array $a): void
    {
        Auth::requireAdmin();
        $campaignId = (int)$a['id'];
        $b = Helpers::body();
        $action = $b['action'] ?? 'fill';        // fill | clear
        $from = (int)($b['from'] ?? 1);
        $to = (int)($b['to'] ?? 1);
        $rewardId = $b['reward_id'] ?? null;
        $pdo = Database::pdo();
        if ($action === 'clear') {
            $pdo->prepare('UPDATE drops SET reward_id = NULL WHERE campaign_id = ? AND drop_index BETWEEN ? AND ?')
                ->execute([$campaignId, $from, $to]);
        } else {
            $pdo->prepare('UPDATE drops SET reward_id = ? WHERE campaign_id = ? AND drop_index BETWEEN ? AND ?')
                ->execute([$rewardId, $campaignId, $from, $to]);
        }
        $stmt = $pdo->prepare('SELECT * FROM drops WHERE campaign_id = ? ORDER BY drop_index');
        $stmt->execute([$campaignId]);
        Response::json(['drops' => $stmt->fetchAll()]);
    }

    private function campaignFull(int $id): array
    {
        $c = DropEngine::campaign($id);
        if (!$c) throw new ApiException('not_found', 'Campaign not found', 404);
        $stmt = Database::pdo()->prepare(
            'SELECT d.*, v.title AS reward_title, v.type AS reward_type
             FROM drops d LEFT JOIN vouchers v ON v.id = d.reward_id
             WHERE d.campaign_id = ? ORDER BY d.drop_index'
        );
        $stmt->execute([$id]);
        $c['drops'] = $stmt->fetchAll();
        return $c;
    }

    // ---- Users ----
    public function listUsers(): void
    {
        Auth::requireAdmin();
        $rows = Database::pdo()->query(
            'SELECT u.id, u.name, u.identifier, u.mobile, u.marketing_opt_in, u.created_at,
                (SELECT COUNT(*) FROM enrollments e WHERE e.user_id = u.id) AS campaigns,
                (SELECT COUNT(*) FROM reward_issues ri WHERE ri.user_id = u.id) AS rewards,
                (SELECT COUNT(*) FROM boxes b JOIN enrollments e ON e.id = b.enrollment_id
                  WHERE e.user_id = u.id AND b.status = "opened") AS opens
             FROM users u ORDER BY u.created_at DESC LIMIT 2000'
        )->fetchAll();
        Response::json(['users' => $rows]);
    }

    public function getUser(array $a): void
    {
        Auth::requireAdmin();
        $id = (int)$a['id'];
        $pdo = Database::pdo();
        $u = $pdo->prepare('SELECT * FROM users WHERE id = ?');
        $u->execute([$id]);
        $user = $u->fetch();
        if (!$user) throw new ApiException('not_found', 'User not found', 404);

        $boxes = $pdo->prepare(
            'SELECT b.*, d.drop_index, d.title AS drop_title, d.campaign_id, c.name AS campaign_name
             FROM boxes b
             JOIN enrollments e ON e.id = b.enrollment_id
             JOIN drops d ON d.id = b.drop_id
             JOIN campaigns c ON c.id = d.campaign_id
             WHERE e.user_id = ? ORDER BY d.campaign_id, d.drop_index'
        );
        $boxes->execute([$id]);

        $rewards = $pdo->prepare(
            'SELECT ri.*, v.title, v.type, v.value FROM reward_issues ri JOIN vouchers v ON v.id = ri.reward_id
             WHERE ri.user_id = ? ORDER BY ri.issued_at DESC'
        );
        $rewards->execute([$id]);

        // Full activity timeline for this user (every box transition).
        $events = $pdo->prepare(
            'SELECT ev.id, ev.type, ev.meta, ev.created_at,
                    d.drop_index, d.title AS drop_title, c.name AS campaign_name
             FROM box_events ev
             JOIN boxes b ON b.id = ev.box_id
             JOIN enrollments e ON e.id = b.enrollment_id
             JOIN drops d ON d.id = b.drop_id
             JOIN campaigns c ON c.id = d.campaign_id
             WHERE e.user_id = ? ORDER BY ev.id DESC LIMIT 200'
        );
        $events->execute([$id]);
        $evRows = $events->fetchAll();
        foreach ($evRows as &$ev) { $ev['meta'] = $ev['meta'] ? json_decode($ev['meta'], true) : null; }

        $user['boxes'] = $boxes->fetchAll();
        $user['rewards'] = $rewards->fetchAll();
        $user['events'] = $evRows;
        Response::json($user);
    }

    public function adjustBox(array $a): void
    {
        $admin = Auth::requireAdmin();
        $userId = (int)$a['id'];
        $b = Helpers::body();
        $boxId = (int)($b['box_id'] ?? 0);
        $newStatus = $b['status'] ?? null;   // e.g. re-open a missed box -> "available"
        if (!$boxId || !$newStatus) throw new ApiException('missing_fields', 'box_id and status required', 422);
        $pdo = Database::pdo();
        // Verify the box belongs to the user.
        $chk = $pdo->prepare(
            'SELECT b.id FROM boxes b JOIN enrollments e ON e.id = b.enrollment_id
             WHERE b.id = ? AND e.user_id = ?'
        );
        $chk->execute([$boxId, $userId]);
        if (!$chk->fetch()) throw new ApiException('not_found', 'Box not found for user', 404);

        $pdo->prepare('UPDATE boxes SET status = ? WHERE id = ?')->execute([$newStatus, $boxId]);
        DropEngine::logEvent($pdo, $boxId, 'adjust', [
            'by' => $admin['email'], 'to' => $newStatus, 'note' => $b['note'] ?? null,
        ]);
        Response::json(['ok' => true]);
    }

    public function patchRewardIssue(array $a): void
    {
        Auth::requireAdmin();
        $id = (int)$a['id'];
        $b = Helpers::body();
        $status = $b['status'] ?? null;   // redeemed | expired | issued
        if (!in_array($status, ['issued','redeemed','expired'], true)) {
            throw new ApiException('bad_status', 'status must be issued|redeemed|expired', 422);
        }
        $col = $status === 'redeemed' ? ', redeemed_at = UTC_TIMESTAMP()' : '';
        Database::pdo()->prepare("UPDATE reward_issues SET status = ?$col WHERE id = ?")->execute([$status, $id]);
        Response::json(['ok' => true]);
    }

    // ---- Stats / Analytics / Activity ----
    public function stats(): void
    {
        Auth::requireAdmin();
        $campaign = Helpers::query('campaign');
        $where = $campaign ? 'AND d.campaign_id = ' . (int)$campaign : '';
        $pdo = Database::pdo();

        $registered = (int)$pdo->query(
            'SELECT COUNT(DISTINCT e.user_id) FROM enrollments e' .
            ($campaign ? ' WHERE e.campaign_id = ' . (int)$campaign : '')
        )->fetchColumn();

        $q = fn(string $status) => (int)$pdo->query(
            "SELECT COUNT(*) FROM boxes b JOIN drops d ON d.id = b.drop_id WHERE b.status = '$status' $where"
        )->fetchColumn();
        $opened = $q('opened');
        $missed = $q('missed');
        $available = (int)$pdo->query(
            "SELECT COUNT(*) FROM boxes b JOIN drops d ON d.id = b.drop_id
             WHERE b.status IN ('opened','missed','available') $where"
        )->fetchColumn();

        $rewardsClaimed = (int)$pdo->query(
            'SELECT COUNT(*) FROM reward_issues ri JOIN boxes b ON b.id = ri.box_id
             JOIN drops d ON d.id = b.drop_id WHERE 1 ' . $where
        )->fetchColumn();

        $enrolled = (int)$pdo->query(
            'SELECT COUNT(*) FROM enrollments e' . ($campaign ? ' WHERE e.campaign_id = ' . (int)$campaign : '')
        )->fetchColumn();
        $completed = (int)$pdo->query(
            "SELECT COUNT(*) FROM enrollments e WHERE e.status = 'completed'" .
            ($campaign ? ' AND e.campaign_id = ' . (int)$campaign : '')
        )->fetchColumn();

        Response::json([
            'registered_users' => $registered,
            'boxes_opened'     => $opened,
            'rewards_claimed'  => $rewardsClaimed,
            'open_rate'        => $available ? round($opened / $available * 100, 1) : 0.0,
            'missed_drops'     => $missed,
            'completion_rate'  => $enrolled ? round($completed / $enrolled * 100, 1) : 0.0,
        ]);
    }

    public function analytics(): void
    {
        Auth::requireAdmin();
        $campaign = Helpers::query('campaign');
        $cWhere = $campaign ? 'AND d.campaign_id = ' . (int)$campaign : '';
        $pdo = Database::pdo();

        // Daily opens (last 30 days of activity).
        $dailyOpens = $pdo->query(
            "SELECT DATE(b.opened_at) AS day, COUNT(*) AS opens
             FROM boxes b JOIN drops d ON d.id = b.drop_id
             WHERE b.status = 'opened' $cWhere
             GROUP BY DATE(b.opened_at) ORDER BY day"
        )->fetchAll();

        // Reward distribution.
        $rewardDist = $pdo->query(
            "SELECT v.title, v.type, COUNT(*) AS claimed
             FROM reward_issues ri JOIN vouchers v ON v.id = ri.reward_id
             JOIN boxes b ON b.id = ri.box_id JOIN drops d ON d.id = b.drop_id
             WHERE 1 $cWhere GROUP BY ri.reward_id ORDER BY claimed DESC"
        )->fetchAll();

        // Per-drop performance table.
        $perDrop = $pdo->query(
            "SELECT d.drop_index, d.title,
                SUM(b.status IN ('opened','missed','available')) AS available,
                SUM(b.status = 'opened') AS opened,
                SUM(b.status = 'missed') AS missed
             FROM drops d LEFT JOIN boxes b ON b.drop_id = d.id
             WHERE 1 $cWhere GROUP BY d.id ORDER BY d.drop_index"
        )->fetchAll();
        foreach ($perDrop as &$row) {
            $av = (int)$row['available'];
            $row['open_rate'] = $av ? round((int)$row['opened'] / $av * 100, 1) : 0.0;
        }

        // Redemption funnel.
        $funnel = $pdo->query(
            "SELECT
                SUM(ri.status IN ('issued','redeemed','expired')) AS issued,
                SUM(ri.status = 'redeemed') AS redeemed,
                SUM(ri.status = 'expired') AS expired
             FROM reward_issues ri JOIN boxes b ON b.id = ri.box_id
             JOIN drops d ON d.id = b.drop_id WHERE 1 $cWhere"
        )->fetch();

        // Visits: daily unique visitors / unique openers, and the repeat-visit
        // rate (share of visitors who came back on more than one day).
        $vWhere = $campaign ? 'WHERE dv.campaign_id = ' . (int)$campaign : '';
        $dailyVisits = $pdo->query(
            "SELECT dv.visit_date AS day, COUNT(DISTINCT dv.user_id) AS visitors, SUM(dv.hits) AS hits,
                    SUM(EXISTS (SELECT 1 FROM daily_visits p WHERE p.user_id = dv.user_id
                         AND p.campaign_id = dv.campaign_id AND p.visit_date < dv.visit_date)) AS returning_visitors
             FROM daily_visits dv $vWhere
             GROUP BY dv.visit_date ORDER BY dv.visit_date DESC LIMIT 30"
        )->fetchAll();
        $openers = [];
        foreach ($pdo->query(
            "SELECT DATE(b.opened_at) AS day, COUNT(DISTINCT e.user_id) AS n
             FROM boxes b JOIN enrollments e ON e.id = b.enrollment_id JOIN drops d ON d.id = b.drop_id
             WHERE b.status = 'opened' $cWhere GROUP BY DATE(b.opened_at)"
        )->fetchAll() as $r) { $openers[$r['day']] = (int)$r['n']; }
        foreach ($dailyVisits as &$dv) {
            $dv['unique_opens'] = $openers[$dv['day']] ?? 0;
            $dv['visitors'] = (int)$dv['visitors'];
            $dv['hits'] = (int)$dv['hits'];
            $dv['returning_visitors'] = (int)$dv['returning_visitors'];
        }
        unset($dv);
        $per = $pdo->query(
            "SELECT COUNT(*) AS visitors, SUM(days > 1) AS repeaters FROM
               (SELECT dv.user_id, COUNT(*) AS days FROM daily_visits dv $vWhere GROUP BY dv.user_id, dv.campaign_id) t"
        )->fetch();
        $visitors = (int)($per['visitors'] ?? 0);
        $repeaters = (int)($per['repeaters'] ?? 0);

        Response::json([
            'daily_visits'       => $dailyVisits,
            'repeat_visit_rate'  => $visitors ? round($repeaters / $visitors * 100, 1) : 0.0,
            'unique_visitors'    => $visitors,
            'repeat_visitors'    => $repeaters,
            'daily_opens'        => $dailyOpens,
            'reward_distribution'=> $rewardDist,
            'per_drop'           => $perDrop,
            'redemption_funnel'  => $funnel,
        ]);
    }

    public function activity(): void
    {
        Auth::requireAdmin();
        $limit = min(100, max(1, (int)(Helpers::query('limit', 40))));
        $rows = Database::pdo()->query(
            "SELECT ev.id, ev.type, ev.meta, ev.created_at,
                    u.name AS user_name, u.identifier,
                    d.drop_index, c.name AS campaign_name
             FROM box_events ev
             JOIN boxes b ON b.id = ev.box_id
             JOIN enrollments e ON e.id = b.enrollment_id
             JOIN users u ON u.id = e.user_id
             JOIN drops d ON d.id = b.drop_id
             JOIN campaigns c ON c.id = d.campaign_id
             WHERE ev.type IN ('open','miss','complete')
             ORDER BY ev.id DESC LIMIT $limit"
        )->fetchAll();
        foreach ($rows as &$r) { $r['meta'] = $r['meta'] ? json_decode($r['meta'], true) : null; }
        Response::json(['activity' => $rows]);
    }

    // ---- WhatsApp (reused module surface) ----
    public function whatsappSettings(): void
    {
        Auth::requireAdmin();
        if ($_SERVER['REQUEST_METHOD'] === 'PUT') {
            $b = Helpers::body();
            $fields = ['mode','phone_number_id','access_token','verify_token','business_acct_id','enabled','reward_template_name','reward_notify'];
            $set = []; $vals = [];
            foreach ($fields as $f) { if (array_key_exists($f, $b)) { $set[] = "$f = ?"; $vals[] = $b[$f]; } }
            if ($set) { $vals[] = 1; Database::pdo()->prepare('UPDATE whatsapp_settings SET ' . implode(',', $set) . ' WHERE id = ?')->execute($vals); }
        }
        $row = Database::pdo()->query('SELECT * FROM whatsapp_settings WHERE id = 1')->fetch();
        $row['has_access_token'] = !empty($row['access_token']);
        unset($row['access_token']); // never leak the token back
        Response::json($row);
    }

    public function whatsappStatus(): void
    {
        Auth::requireAdmin();
        $s = WhatsApp::settings();
        $live = WhatsApp::isLive($s);
        Response::json([
            'enabled'    => (bool)$s['enabled'],
            'live'       => $live,
            'mode'       => $live ? 'live' : 'simulation',
            'configured' => !empty($s['phone_number_id']) && !empty($s['access_token']),
        ]);
    }

    public function whatsappTemplates(): void
    {
        Auth::requireAdmin();
        if ($_SERVER['REQUEST_METHOD'] === 'POST') {
            $b = Helpers::body();
            $name = trim((string)($b['name'] ?? ''));
            if ($name === '') throw new ApiException('missing_name', 'Template needs a name.', 422);
            if (strlen($name) > 120) throw new ApiException('too_long', 'Template name is too long.', 422);
            if (strlen((string)($b['body'] ?? '')) > 1024) throw new ApiException('too_long', 'Template is too long (max 1024 characters).', 422);
            Database::pdo()->prepare(
                'INSERT INTO whatsapp_templates (name, language, category, body, status) VALUES (?,?,?,?,?)'
            )->execute([$name, $b['language'] ?? 'en', $b['category'] ?? 'MARKETING', $b['body'] ?? '', $b['status'] ?? 'approved']);
        }
        $rows = Database::pdo()->query('SELECT * FROM whatsapp_templates ORDER BY id DESC')->fetchAll();
        Response::json(['templates' => $rows]);
    }

    public function updateTemplate(array $a): void
    {
        Auth::requireAdmin();
        $id = (int)$a['id'];
        $b = Helpers::body();
        $set = []; $vals = [];
        if (array_key_exists('status', $b)) {
            if (!in_array($b['status'], ['draft','approved','rejected'], true)) {
                throw new ApiException('bad_status', 'status must be draft|approved|rejected', 422);
            }
            $set[] = 'status = ?'; $vals[] = $b['status'];
        }
        if (array_key_exists('name', $b)) {
            $name = trim((string)$b['name']);
            if ($name === '') throw new ApiException('missing_name', 'Template needs a name.', 422);
            $set[] = 'name = ?'; $vals[] = $name;
        }
        if (array_key_exists('body', $b)) {
            if (strlen((string)$b['body']) > 1024) throw new ApiException('too_long', 'Template is too long (max 1024 characters).', 422);
            $set[] = 'body = ?'; $vals[] = (string)$b['body'];
        }
        if (!$set) throw new ApiException('nothing_to_update', 'No fields provided', 422);
        $vals[] = $id;
        Database::pdo()->prepare('UPDATE whatsapp_templates SET ' . implode(',', $set) . ' WHERE id = ?')->execute($vals);
        $t = Database::pdo()->prepare('SELECT * FROM whatsapp_templates WHERE id = ?');
        $t->execute([$id]);
        Response::json($t->fetch() ?: ['ok' => true]);
    }

    /** POST /api/admin/whatsapp/broadcast {segment, message, template_id?} — promotions. */
    public function whatsappBroadcast(): void
    {
        $admin = Auth::requireAdmin();
        $b = Helpers::body();
        $pdo = Database::pdo();
        $segment = (string)($b['segment'] ?? 'all');
        if (!in_array($segment, WhatsApp::SEGMENTS, true)) throw new ApiException('bad_segment', 'Unknown audience.', 422);
        $templateId = (int)($b['template_id'] ?? 0);
        $tpl = null;
        if ($templateId) {
            $t = $pdo->prepare('SELECT * FROM whatsapp_templates WHERE id = ?');
            $t->execute([$templateId]);
            $tpl = $t->fetch() ?: null;
        }
        $message = trim((string)($b['message'] ?? $b['body'] ?? ($tpl['body'] ?? '')));
        if ($message === '') throw new ApiException('missing_body', 'Message cannot be empty.', 422);
        if (strlen($message) > 1024) throw new ApiException('too_long', 'Message is too long (max 1024 characters).', 422);

        $s = WhatsApp::settings();
        if (!$s['enabled']) throw new ApiException('wa_disabled', 'WhatsApp delivery is turned off in the WhatsApp menu.', 409);

        $brand = $pdo->query('SELECT name FROM brand_profile WHERE id = 1')->fetchColumn() ?: 'our store';
        $recipients = WhatsApp::recipients($segment);
        $tally = [];
        foreach ($recipients as $r) {
            $text = WhatsApp::render($message, [
                'name' => $r['name'] ?: 'there', 'business' => $brand, 'code' => $r['code'], 'prize' => '', 'days' => '',
            ]);
            $res = WhatsApp::sendText($r['mobile'], $text, $s);
            $tally[$res['status']] = ($tally[$res['status']] ?? 0) + 1;
        }
        $sent = $tally['sent'] ?? 0;
        $simulated = $tally['simulated'] ?? 0;
        $failed = $tally['failed'] ?? 0;
        $labels = ['all' => 'All customers', 'redeemed' => 'Redeemed', 'unused' => 'Unused coupon', 'non-redeemed' => 'Non-redeemed'];
        $pdo->prepare(
            'INSERT INTO whatsapp_messages (template_id, template_name, body, audience, recipients, status, sent_by)
             VALUES (?,?,?,?,?,?,?)'
        )->execute([
            $templateId ?: null, $tpl['name'] ?? null, $message, $labels[$segment], count($recipients),
            $sent ? 'sent' : ($failed && !$simulated ? 'failed' : 'simulated'),
            $admin['mobile'] ?? $admin['email'] ?? null,
        ]);
        Response::json([
            'segment' => $segment, 'total' => count($recipients),
            'sent' => $sent, 'simulated' => $simulated, 'failed' => $failed,
            'skipped' => ($tally['disabled'] ?? 0) + ($tally['opted-out'] ?? 0),
        ], 201);
    }

    public function whatsappMessages(): void
    {
        Auth::requireAdmin();
        $rows = Database::pdo()->query('SELECT * FROM whatsapp_messages ORDER BY id DESC LIMIT 200')->fetchAll();
        Response::json(['messages' => $rows]);
    }

    // ---- Records: every opened box (the "spins" of the box game) ----
    public function records(): void
    {
        Auth::requireAdmin();
        $rows = Database::pdo()->query(
            "SELECT b.id, b.opened_at, d.drop_index, d.title AS drop_title, c.id AS campaign_id, c.name AS campaign_name,
                    u.id AS user_id, u.name AS user_name, COALESCE(u.mobile, u.identifier) AS mobile,
                    ri.id AS issue_id, ri.code, ri.status, ri.expires_at, ri.redeemed_at, ri.wa_status, ri.is_rare,
                    v.title, v.value, v.description, v.image
             FROM boxes b
             JOIN enrollments e ON e.id = b.enrollment_id
             JOIN users u ON u.id = e.user_id
             JOIN drops d ON d.id = b.drop_id
             JOIN campaigns c ON c.id = d.campaign_id
             LEFT JOIN reward_issues ri ON ri.id = b.reward_issue_id
             LEFT JOIN vouchers v ON v.id = ri.reward_id
             WHERE b.status = 'opened'
             ORDER BY b.opened_at ASC, b.id ASC LIMIT 5000"
        )->fetchAll();
        $out = array_map(fn($r) => [
            'id'           => (int)$r['id'],
            'issueId'      => $r['issue_id'] ? (int)$r['issue_id'] : null,
            'userId'       => (int)$r['user_id'],
            'userName'     => $r['user_name'] ?: 'Guest',
            'userMobile'   => Otp::normalizeMobile($r['mobile']),
            'campaignId'   => (int)$r['campaign_id'],
            'campaignName' => $r['campaign_name'],
            'dropIndex'    => (int)$r['drop_index'],
            'dropTitle'    => $r['drop_title'],
            'isWin'        => (bool)$r['issue_id'],
            'isRare'       => (bool)($r['is_rare'] ?? false),
            'couponTitle'  => $r['title'],
            'product'      => $r['value'] ?: $r['description'],
            'image'        => $r['image'],
            'code'         => $r['code'],
            'status'       => $r['issue_id'] ? CustomerAuthController::walletStatus($r) : 'nowin',
            'waStatus'     => $r['issue_id'] ? ($r['wa_status'] ?: 'skipped') : null,
            'spunAt'       => self::ms($r['opened_at']),
            'redeemedAt'   => self::ms($r['redeemed_at']),
            'expiresAt'    => self::ms($r['expires_at']),
        ], $rows);
        Response::json(['opens' => $out]);
    }

    // ---- Counter redemption: scan a coupon QR (or type the code) ----
    public function redeemLookup(): void
    {
        Auth::requireAdmin();
        $b = Helpers::body();
        $raw = trim((string)($b['text'] ?? $b['code'] ?? Helpers::query('text', Helpers::query('code', ''))));
        if ($raw === '') throw new ApiException('missing_code', 'Enter or scan a coupon code first.', 422);

        if (preg_match('/(?:DZ1|SPIN1):(\d+):([A-Za-z0-9_-]+)/i', $raw, $m)) {
            $claim = self::claimById((int)$m[1]);
            if (!$claim) throw new ApiException('not_found', 'Coupon not found. Check the code and try again.', 404);
            if (strcasecmp((string)$claim['code'], $m[2]) !== 0) {
                throw new ApiException('mismatch', "This QR doesn't match its coupon code. Ask the customer to reopen their coupon.", 422);
            }
            Response::json(['found' => true, 'coupon' => $claim]);
        }

        $code = strtoupper(preg_replace('/\s+/', '', $raw));
        $stmt = Database::pdo()->prepare('SELECT id FROM reward_issues WHERE UPPER(code) = ? ORDER BY issued_at DESC LIMIT 50');
        $stmt->execute([$code]);
        $ids = $stmt->fetchAll(\PDO::FETCH_COLUMN);
        if (!$ids) throw new ApiException('not_found', "No coupon found for code $code. Check the code and try again.", 404);
        $matches = array_values(array_filter(array_map(fn($id) => self::claimById((int)$id), $ids)));
        if (count($matches) > 1) Response::json(['found' => true, 'ambiguous' => true, 'matches' => $matches]);
        Response::json(['found' => true, 'coupon' => $matches[0]]);
    }

    /** Approve a claim: flips issued → redeemed atomically, so a second scan reports "already redeemed". */
    public function redeemClaim(): void
    {
        Auth::requireAdmin();
        $id = (int)(Helpers::body()['issueId'] ?? Helpers::body()['spinId'] ?? 0);
        if (!$id) throw new ApiException('missing_id', 'Pick a coupon to approve first.', 422);
        $claim = self::claimById($id);
        if (!$claim) throw new ApiException('not_found', 'Coupon not found.', 404);
        if ($claim['status'] === 'expired') {
            Response::json(['error' => 'expired', 'message' => "This coupon has expired and can't be claimed.", 'coupon' => $claim], 409);
        }
        $upd = Database::pdo()->prepare(
            "UPDATE reward_issues SET status = 'redeemed', redeemed_at = UTC_TIMESTAMP()
             WHERE id = ? AND status = 'issued' AND (expires_at IS NULL OR expires_at > UTC_TIMESTAMP())"
        );
        $upd->execute([$id]);
        $claim = self::claimById($id);
        if ($upd->rowCount() === 0) {
            Response::json(['error' => 'already_redeemed', 'message' => 'This coupon was already redeemed.', 'coupon' => $claim], 409);
        }
        Response::json(['claimed' => true, 'coupon' => $claim]);
    }

    private static function claimById(int $id): ?array
    {
        $stmt = Database::pdo()->prepare(
            'SELECT ri.id, ri.code, ri.status, ri.issued_at, ri.redeemed_at, ri.expires_at, ri.is_rare,
                    v.title, v.value, v.description, v.image,
                    u.name AS user_name, COALESCE(u.mobile, u.identifier) AS mobile,
                    d.drop_index, c.name AS campaign_name
             FROM reward_issues ri
             JOIN vouchers v ON v.id = ri.reward_id
             JOIN users u ON u.id = ri.user_id
             JOIN boxes b ON b.id = ri.box_id
             JOIN drops d ON d.id = b.drop_id
             JOIN campaigns c ON c.id = d.campaign_id
             WHERE ri.id = ? LIMIT 1'
        );
        $stmt->execute([$id]);
        $r = $stmt->fetch();
        if (!$r) return null;
        return [
            'id'           => (int)$r['id'],
            'code'         => $r['code'],
            'status'       => CustomerAuthController::walletStatus($r),
            'title'        => $r['title'],
            'product'      => $r['value'] ?: $r['description'],
            'image'        => $r['image'],
            'isRare'       => (bool)$r['is_rare'],
            'userName'     => $r['user_name'] ?: 'Guest',
            'userMobile'   => Otp::normalizeMobile($r['mobile']),
            'campaignName' => $r['campaign_name'],
            'dropIndex'    => (int)$r['drop_index'],
            'spunAt'       => self::ms($r['issued_at']),
            'redeemedAt'   => self::ms($r['redeemed_at']),
            'expiresAt'    => self::ms($r['expires_at']),
        ];
    }

    private static function ms(?string $dt): ?int
    {
        if (!$dt) return null;
        $t = strtotime($dt . ' UTC');
        return $t === false ? null : $t * 1000;
    }

    // ---- WhatsApp opt-outs / templates / audiences / test ----
    public function listOptOuts(): void
    {
        Auth::requireAdmin();
        $rows = Database::pdo()->query('SELECT identifier, created_at FROM whatsapp_optouts ORDER BY id DESC')->fetchAll();
        Response::json(['optouts' => array_map(fn($r) => ['mobile' => Otp::normalizeMobile($r['identifier']), 'createdAt' => $r['created_at']], $rows)]);
    }

    public function addOptOut(): void
    {
        Auth::requireAdmin();
        $mobile = Otp::normalizeMobile(Helpers::body()['mobile'] ?? '');
        if (strlen($mobile) !== 10) throw new ApiException('bad_mobile', 'Enter a valid 10-digit number.', 422);
        Database::pdo()->prepare('INSERT IGNORE INTO whatsapp_optouts (identifier) VALUES (?)')->execute([$mobile]);
        Response::json(['mobile' => $mobile], 201);
    }

    public function removeOptOut(array $a): void
    {
        Auth::requireAdmin();
        $mobile = Otp::normalizeMobile($a['mobile'] ?? '');
        Database::pdo()->prepare('DELETE FROM whatsapp_optouts WHERE identifier IN (?, ?, ?)')
            ->execute([$mobile, '+91' . $mobile, '91' . $mobile]);
        Response::json(['removed' => true]);
    }

    public function deleteTemplate(array $a): void
    {
        Auth::requireAdmin();
        $id = (int)$a['id'];
        $pdo = Database::pdo();
        $t = $pdo->prepare('SELECT name FROM whatsapp_templates WHERE id = ?');
        $t->execute([$id]);
        if ($t->fetchColumn() === WhatsApp::settings()['reward_template_name']) {
            throw new ApiException('in_use', 'This template is used for the box reward — pick another reward template first.', 409);
        }
        $pdo->prepare('DELETE FROM whatsapp_templates WHERE id = ?')->execute([$id]);
        Response::json(['deleted' => true]);
    }

    public function whatsappRecipients(): void
    {
        Auth::requireAdmin();
        $segment = (string)Helpers::query('segment', 'all');
        if (!in_array($segment, WhatsApp::SEGMENTS, true)) throw new ApiException('bad_segment', 'Unknown audience.', 422);
        $r = WhatsApp::recipients($segment);
        Response::json(['segment' => $segment, 'count' => count($r)]);
    }

    public function whatsappTest(): void
    {
        Auth::requireAdmin();
        $b = Helpers::body();
        $mobile = Otp::normalizeMobile($b['mobile'] ?? '');
        if (strlen($mobile) !== 10) throw new ApiException('bad_mobile', 'Enter a valid 10-digit number.', 422);
        $brand = Database::pdo()->query('SELECT name FROM brand_profile WHERE id = 1')->fetchColumn() ?: 'our store';
        Response::json(WhatsApp::sendReward($mobile, [
            'name' => Otp::normalizeName($b['name'] ?? '') ?: 'there', 'business' => $brand,
            'prize' => 'Free Coffee', 'code' => 'TEST-1234', 'days' => 14,
        ]));
    }

    // ---- Daily reward pool (probability-weighted draw) ----
    public function getPool(array $a): void
    {
        Auth::requireAdmin();
        Response::json(['pool' => self::pool((int)$a['id'])]);
    }

    /** PUT {pool: [{reward_id|null, weight}]} — replaces the campaign's pool. */
    public function savePool(array $a): void
    {
        Auth::requireAdmin();
        $id = (int)$a['id'];
        if (!DropEngine::campaign($id)) throw new ApiException('not_found', 'Campaign not found', 404);
        $rows = Helpers::body()['pool'] ?? [];
        if (!is_array($rows)) throw new ApiException('bad_pool', 'pool must be a list', 422);
        $seen = [];
        $clean = [];
        foreach ($rows as $r) {
            $rid = isset($r['reward_id']) && $r['reward_id'] !== '' && $r['reward_id'] !== null ? (int)$r['reward_id'] : null;
            $w = (float)($r['weight'] ?? 0);
            if ($w < 0 || $w > 9999) throw new ApiException('bad_weight', 'Weights must be between 0 and 9999.', 422); // campaign_pool.weight is DECIMAL(7,3)
            $key = $rid ?? 'none';
            if (isset($seen[$key])) throw new ApiException('duplicate', 'Each reward can appear in the pool only once.', 422);
            $seen[$key] = true;
            $clean[] = [$rid, $w];
        }
        // Every referenced reward must exist and must not be an "empty" voucher
        // ("No reward" is represented by reward_id = null).
        $ids = array_values(array_filter(array_map(fn($c) => $c[0], $clean), fn($v) => $v !== null));
        if ($ids) {
            $ph = implode(',', array_fill(0, count($ids), '?'));
            $vs = Database::pdo()->prepare("SELECT id, type FROM vouchers WHERE id IN ($ph)");
            $vs->execute($ids);
            $types = [];
            foreach ($vs->fetchAll() as $v) $types[(int)$v['id']] = $v['type'];
            foreach ($ids as $rid) {
                if (!isset($types[$rid])) throw new ApiException('unknown_reward', "Reward #$rid does not exist.", 422);
                if ($types[$rid] === 'empty') throw new ApiException('empty_reward', 'Use "No reward" instead of an empty-type reward in the pool.', 422);
            }
        }
        if ($clean && array_sum(array_map(fn($c) => $c[1], $clean)) <= 0) {
            throw new ApiException('empty_pool', 'At least one pool entry needs a weight above 0.', 422);
        }
        Database::transaction(function ($pdo) use ($id, $clean) {
            $pdo->prepare('DELETE FROM campaign_pool WHERE campaign_id = ?')->execute([$id]);
            $ins = $pdo->prepare('INSERT INTO campaign_pool (campaign_id, reward_id, weight, position) VALUES (?,?,?,?)');
            foreach ($clean as $i => [$rid, $w]) $ins->execute([$id, $rid, $w, $i]);
        });
        Response::json(['pool' => self::pool($id)]);
    }

    /** GET — configured vs. actual reward distribution for a campaign. */
    public function rewardStats(array $a): void
    {
        Auth::requireAdmin();
        $id = (int)$a['id'];
        $c = DropEngine::campaign($id);
        if (!$c) throw new ApiException('not_found', 'Campaign not found', 404);
        $pdo = Database::pdo();

        // "Today" in the campaign timezone, expressed as a UTC [start, end) range.
        try { $tz = new \DateTimeZone($c['timezone'] ?: 'UTC'); } catch (\Exception $e) { $tz = new \DateTimeZone('UTC'); }
        $utc = new \DateTimeZone('UTC');
        $dayStart = new \DateTimeImmutable('today', $tz);
        $from = $dayStart->setTimezone($utc)->format('Y-m-d H:i:s');
        $to   = $dayStart->modify('+1 day')->setTimezone($utc)->format('Y-m-d H:i:s');

        $sum = $pdo->prepare(
            "SELECT COUNT(*) AS total,
                    COALESCE(SUM(b.reward_issue_id IS NULL), 0) AS empty_n,
                    COALESCE(SUM(b.opened_at >= ? AND b.opened_at < ?), 0) AS t_opens,
                    COALESCE(SUM(b.opened_at >= ? AND b.opened_at < ? AND b.reward_issue_id IS NULL), 0) AS t_empty,
                    COALESCE(SUM(b.opened_at >= ? AND b.opened_at < ? AND ri.is_rare = 1), 0) AS t_rare
             FROM boxes b
             JOIN drops d ON d.id = b.drop_id
             LEFT JOIN reward_issues ri ON ri.id = b.reward_issue_id
             WHERE d.campaign_id = ? AND b.status = 'opened'"
        );
        $sum->execute([$from, $to, $from, $to, $from, $to, $id]);
        $s = $sum->fetch() ?: [];
        $total  = (int)($s['total'] ?? 0);
        $tOpens = (int)($s['t_opens'] ?? 0);
        $tEmpty = (int)($s['t_empty'] ?? 0);

        // Actual wins per reward.
        $won = $pdo->prepare(
            "SELECT ri.reward_id, COUNT(*) AS n, v.title, v.type, v.is_rare
             FROM boxes b
             JOIN drops d ON d.id = b.drop_id
             JOIN reward_issues ri ON ri.id = b.reward_issue_id
             LEFT JOIN vouchers v ON v.id = ri.reward_id
             WHERE d.campaign_id = ? AND b.status = 'opened'
             GROUP BY ri.reward_id, v.title, v.type, v.is_rare"
        );
        $won->execute([$id]);
        $actual = [];
        foreach ($won->fetchAll() as $w) $actual[(int)$w['reward_id']] = $w;

        $pct = fn(int $n) => $total > 0 ? round($n / $total * 100, 1) : 0;
        $pool = self::pool($id);
        $totalWeight = array_sum(array_map(fn($p) => $p['weight'], $pool));
        $rows = [];
        $listed = [];
        foreach ($pool as $p) {
            $rid = $p['reward_id'];
            $n = $rid === null ? (int)($s['empty_n'] ?? 0) : (int)($actual[$rid]['n'] ?? 0);
            if ($rid !== null) $listed[$rid] = true;
            $rows[] = [
                'reward_id'      => $rid,
                'title'          => $p['title'] ?? ('Reward #' . $rid),
                'type'           => $p['type'] ?? 'custom',
                'is_rare'        => (bool)$p['is_rare'],
                'configured_pct' => $totalWeight > 0 ? round($p['weight'] / $totalWeight * 100, 1) : 0,
                'actual_count'   => $n,
                'actual_pct'     => $pct($n),
            ];
        }
        foreach ($actual as $rid => $w) {
            if (isset($listed[$rid])) continue;
            $rows[] = [
                'reward_id'      => $rid,
                'title'          => $w['title'] ?? ('Reward #' . $rid),
                'type'           => $w['type'] ?? 'custom',
                'is_rare'        => (bool)$w['is_rare'],
                'configured_pct' => 0,
                'actual_count'   => (int)$w['n'],
                'actual_pct'     => $pct((int)$w['n']),
            ];
        }

        Response::json([
            'campaign' => [
                'id'         => (int)$c['id'],
                'name'       => $c['name'],
                'timezone'   => $c['timezone'] ?: 'UTC',
                'type'       => $c['type'],
                'start_date' => $c['start_date'],
                'end_date'   => $c['end_date'],
            ],
            'total_opens' => $total,
            'today' => [
                'opens'   => $tOpens,
                'rewards' => $tOpens - $tEmpty,
                'empty'   => $tEmpty,
                'rare'    => (int)($s['t_rare'] ?? 0),
            ],
            'rows' => $rows,
        ]);
    }

    private static function pool(int $campaignId): array
    {
        $stmt = Database::pdo()->prepare(
            'SELECT p.reward_id, p.weight, v.title, v.value, v.type, v.is_rare, v.active, v.stock
             FROM campaign_pool p LEFT JOIN vouchers v ON v.id = p.reward_id
             WHERE p.campaign_id = ? ORDER BY p.position, p.id'
        );
        $stmt->execute([$campaignId]);
        $rows = $stmt->fetchAll();
        $total = array_sum(array_map(fn($r) => (float)$r['weight'], $rows));
        return array_map(fn($r) => [
            'reward_id' => $r['reward_id'] !== null ? (int)$r['reward_id'] : null,
            'weight'    => (float)$r['weight'],
            'chance'    => $total > 0 ? round((float)$r['weight'] / $total * 100, 2) : 0,
            'title'     => $r['reward_id'] === null ? 'No reward' : $r['title'],
            'value'     => $r['value'],
            'type'      => $r['reward_id'] === null ? 'empty' : $r['type'],
            'is_rare'   => (bool)$r['is_rare'],
        ], $rows);
    }
}
