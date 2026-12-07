<?php
declare(strict_types=1);
/**
 * seed.php — create a demo admin, brand, vouchers, a 30-day daily campaign,
 * and a couple of enrolled users. Usage: php backend/cron/seed.php
 *
 * Admin sign-in is by mobile OTP. The demo admin mobile is 9999999999
 * (any number works while `admin_mobiles` in config.php is empty).
 */

require __DIR__ . '/../src/Response.php';
spl_autoload_register(function (string $class): void {
    $prefix = 'DropZone\\';
    if (strncmp($class, $prefix, strlen($prefix)) !== 0) return;
    $file = __DIR__ . '/../src/' . str_replace('\\', '/', substr($class, strlen($prefix))) . '.php';
    if (is_file($file)) require $file;
});

use DropZone\Database;
use DropZone\DropEngine;

$pdo = Database::pdo();

// Admin (signs in with mobile OTP)
$pdo->prepare('INSERT INTO admin_users (name,email,mobile,password_hash,role) VALUES (?,?,?,"","owner")
    ON DUPLICATE KEY UPDATE mobile = VALUES(mobile)')
    ->execute(['Demo Admin', 'admin@dropzone.test', '9999999999']);

// Brand
$pdo->exec("UPDATE brand_profile SET name='DropZone Demo', welcome_headline='Open a box every day!' WHERE id=1");

// Vouchers (spec 7.2 reward types). Free Meal is flagged as a Rare Drop 🔥.
// [title, type, value, code_mode, shared_code, stock, validity_days, validity_hours, is_rare]
$vouchers = [
    'meal'    => ['Free Meal',      'free_item', 'Any main course on us', 'shared', 'FREEMEAL', 20,   null, 24, 1],
    'off20'   => ['20% Off',        'coupon',    '20% off your bill',     'shared', 'SAVE20',   null, 7,  null, 0],
    'points'  => ['50 Points',      'points',    '50 loyalty points',     'shared', null,       null, 30, null, 0],
    'cash'    => ['₹50 Cashback',   'cashback',  '₹50 back on ₹299+',     'shared', 'CASH50',   null, 3,  null, 0],
    'coffee'  => ['Free Coffee',    'free_item', 'Any regular coffee',    'shared', 'COFFEE',   null, null, 12, 0],
];
$vids = [];
$ins = $pdo->prepare('INSERT INTO vouchers (title,type,value,code_mode,shared_code,stock,validity_days,validity_hours,is_rare,active) VALUES (?,?,?,?,?,?,?,?,?,1)');
foreach ($vouchers as $key => $v) {
    $ins->execute($v);
    $vids[$key] = (int)$pdo->lastInsertId();
}

// Campaign — 30-day daily, starting a week ago so some boxes are open/past.
$start = (new DateTimeImmutable('-6 days'))->format('Y-m-d');
$pdo->prepare('INSERT INTO campaigns (name,description,type,duration_days,grace_hours,timezone,start_date,active)
    VALUES (?,?,?,?,?,?,?,1)')
    ->execute(['Daily Mystery Box', 'A new box every day for 30 days', 'daily', 30, 0, 'Asia/Kolkata', $start]);
$campaignId = (int)$pdo->lastInsertId();
DropEngine::generateDrops($campaignId);

// Probability-weighted daily reward pool (drawn server-side on every open).
// Days are left unassigned so every box draws from this pool.
$pool = [
    [$vids['meal'], 2], [$vids['off20'], 15], [$vids['points'], 30],
    [$vids['cash'], 8], [$vids['coffee'], 15], [null, 30], // null = "No reward"
];
$pi = $pdo->prepare('INSERT INTO campaign_pool (campaign_id, reward_id, weight, position) VALUES (?,?,?,?)');
foreach ($pool as $i => [$rid, $w]) $pi->execute([$campaignId, $rid, $w, $i]);

// Users + enrollments
foreach (['9876543210' => 'John', '9876501234' => 'Priya', '9123456780' => 'Rahul'] as $mobile => $name) {
    $ident = '+91' . $mobile;
    $pdo->prepare('INSERT INTO users (name,identifier,mobile,marketing_opt_in) VALUES (?,?,?,1) ON DUPLICATE KEY UPDATE name=VALUES(name), mobile=VALUES(mobile)')
        ->execute([$name, $ident, $mobile]);
    $uid = (int)$pdo->query("SELECT id FROM users WHERE identifier='" . $ident . "'")->fetchColumn();
    $pdo->prepare('INSERT IGNORE INTO enrollments (user_id,campaign_id) VALUES (?,?)')->execute([$uid, $campaignId]);
    $eid = (int)$pdo->query("SELECT id FROM enrollments WHERE user_id=$uid AND campaign_id=$campaignId")->fetchColumn();
    DropEngine::syncBoxes($eid);
}

// Close any already-elapsed windows so metrics look realistic.
DropEngine::closeElapsedDrops();

fwrite(STDOUT, "Seeded. Admin mobile: 9999999999 (OTP shown on screen in demo mode). Campaign #$campaignId.\n");
