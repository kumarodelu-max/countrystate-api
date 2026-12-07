const cron = require('node-cron');
const db = require('../config/db');
const { sendFollowUpEmail, sendRatingEmail, sendUnverifiedNudgeEmail, sendInactiveHelpEmail, sendQuotaUpgradeEmail } = require('../utils/email');

function startEmailJobs() {
    // Run every day at 10:00 AM (server time)
    cron.schedule('0 10 * * *', async () => {
        console.log('[Cron] Running daily email jobs...');
        try {
            // 1. Follow-up for users registered exactly 1 day ago (24-48 hours) with <= 1 api call
            const inactiveUsers = await db.query(`
                SELECT u.id, u.email, u.full_name, u.email_unsubscribed,
                       (SELECT COUNT(*) FROM api_logs al WHERE al.user_id = u.id) as api_count
                FROM users u
                WHERE u.created_at >= NOW() - INTERVAL '48 hours'
                  AND u.created_at < NOW() - INTERVAL '24 hours'
                  AND u.email_unsubscribed = FALSE
            `);

            for (const user of inactiveUsers.rows) {
                if (parseInt(user.api_count) <= 1) {
                    await sendFollowUpEmail(user.email, user.full_name || 'Developer');
                }
            }

            // 2. Rating request for users registered exactly 3 days ago (72-96 hours) with > 50 api calls
            const activeUsers = await db.query(`
                SELECT u.id, u.email, u.full_name, u.email_unsubscribed,
                       (SELECT COUNT(*) FROM api_logs al WHERE al.user_id = u.id) as api_count
                FROM users u
                WHERE u.created_at >= NOW() - INTERVAL '96 hours'
                  AND u.created_at < NOW() - INTERVAL '72 hours'
                  AND u.email_unsubscribed = FALSE
            `);

            for (const user of activeUsers.rows) {
                if (parseInt(user.api_count) > 50) {
                    await sendRatingEmail(user.email, user.full_name || 'Developer');
                }
            }

            // 3. Quota upgrade nudge for free users who hit >=80% of daily limit in the last 24h (max once every 7 days)
            const highUsageUsers = await db.query(`
                SELECT u.id, u.email, u.full_name, ak.daily_limit,
                       COUNT(al.id)::int AS recent_calls
                FROM users u
                JOIN api_keys ak ON ak.user_id = u.id AND ak.is_active = TRUE
                JOIN api_logs al ON al.api_key = ak.key_value
                WHERE u.plan = 'free'
                  AND u.is_active = TRUE
                  AND u.email_unsubscribed = FALSE
                  AND COALESCE(u.alert_usage, TRUE) = TRUE
                  AND al.created_at >= NOW() - INTERVAL '24 hours'
                  AND (al.status_code != 429 OR al.status_code IS NULL)
                  AND NOT EXISTS (
                      SELECT 1 FROM user_promos up
                      WHERE up.user_id = u.id
                        AND up.type = 'quota_nudge'
                        AND up.created_at >= NOW() - INTERVAL '7 days'
                  )
                GROUP BY u.id, u.email, u.full_name, ak.daily_limit
                HAVING COUNT(al.id) >= GREATEST(1, FLOOR(ak.daily_limit * 0.8))
            `);

            for (const user of highUsageUsers.rows) {
                await sendQuotaUpgradeEmail(user.email, user.full_name || 'Developer', user.recent_calls, user.daily_limit);
                await db.query(
                    `INSERT INTO user_promos (user_id, message, type, is_active)
                     VALUES ($1, $2, 'quota_nudge', FALSE)`,
                    [user.id, `Quota upgrade reminder sent at ${user.recent_calls}/${user.daily_limit} requests.`]
                ).catch(() => {});
            }

            // --- MONDAY ONLY JOBS ---
            if (new Date().getDay() === 1) { // 1 = Monday
                console.log('[Cron] It is Monday! Running weekly inactive user nudges...');
                
                // 3. Unverified Nudge for users registered in the last 7 days who never verified
                const unverifiedUsers = await db.query(`
                    SELECT id, email, verification_token
                    FROM users
                    WHERE created_at >= NOW() - INTERVAL '7 days'
                      AND is_verified = FALSE
                      AND email_unsubscribed = FALSE
                `);

                for (const user of unverifiedUsers.rows) {
                    await sendUnverifiedNudgeEmail(user.email, user.verification_token);
                }

                // 4. Inactive Help for verified users registered in the last 7 days with 0 api calls
                const zeroCallUsers = await db.query(`
                    SELECT u.id, u.email, u.full_name, u.email_unsubscribed,
                           (SELECT COUNT(*) FROM api_logs al WHERE al.user_id = u.id) as api_count
                    FROM users u
                    WHERE u.created_at >= NOW() - INTERVAL '7 days'
                      AND u.is_verified = TRUE
                      AND u.email_unsubscribed = FALSE
                `);

                for (const user of zeroCallUsers.rows) {
                    if (parseInt(user.api_count) === 0) {
                        await sendInactiveHelpEmail(user.email, user.full_name || 'Developer');
                    }
                }
            }
            
            console.log('[Cron] Daily email jobs completed successfully.');
        } catch (error) {
            console.error('[Cron] Error running email jobs:', error);
        }
    });
    console.log('[Cron] Email jobs scheduled (runs daily at 10:00 AM).');
}

module.exports = { startEmailJobs };
