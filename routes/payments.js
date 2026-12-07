const express = require('express');
const router = express.Router();
const Razorpay = require('razorpay');
const crypto = require('crypto');
const db = require('../config/db');
const { sendAdminPaymentAlert } = require('../utils/email');
const authenticate = require('../middleware/auth');

const razorpay = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID || 'rzp_test_mock',
    key_secret: process.env.RAZORPAY_KEY_SECRET || 'rzp_secret_mock'
});

// Real Razorpay Subscription Plan IDs (only valid plan_<random> IDs; others fall back to Razorpay Orders)
const RAZORPAY_PLAN_MAP = {
    'starter_monthly': process.env.RAZORPAY_PLAN_STARTER_MONTHLY || 'plan_T7ABVQzZOkv6yw',
    'starter_yearly': process.env.RAZORPAY_PLAN_STARTER_YEARLY || 'plan_T7ADlThxObSlhW',
    'supporter_monthly': process.env.RAZORPAY_PLAN_SUPPORTER_MONTHLY || '',
    'supporter_yearly': process.env.RAZORPAY_PLAN_SUPPORTER_YEARLY || '',
    'professional_monthly': process.env.RAZORPAY_PLAN_PROFESSIONAL_MONTHLY || '',
    'professional_yearly': process.env.RAZORPAY_PLAN_PROFESSIONAL_YEARLY || '',
    'business_monthly': process.env.RAZORPAY_PLAN_BUSINESS_MONTHLY || '',
    'business_yearly': process.env.RAZORPAY_PLAN_BUSINESS_YEARLY || '',
};

const USD_TO_INR_MAP = {
    9: 750,
    19: 1600,
    49: 4100,
    90: 7500,
    99: 8300,
    190: 16000,
    199: 16600,
    490: 41000,
    499: 41500,
    999: 83000,
    1990: 166000,
};

function convertUsdToInr(usdAmount) {
    const val = parseFloat(usdAmount) || 0;
    return USD_TO_INR_MAP[val] || Math.round(val * 84);
}

// Ensure payments table accepts Razorpay-only rows without legacy Stripe constraints failing
let schemaReadyPromise = null;
function ensurePaymentSchema() {
    if (!schemaReadyPromise) {
        schemaReadyPromise = db.query(`
            ALTER TABLE payments ALTER COLUMN stripe_session_id DROP NOT NULL;
            ALTER TABLE payments ADD COLUMN IF NOT EXISTS razorpay_order_id VARCHAR(255);
            ALTER TABLE users DROP CONSTRAINT IF EXISTS users_plan_check;
        `).catch(err => {
            console.warn('[Payments] Schema check warning:', err.message);
        });
    }
    return schemaReadyPromise;
}

function getValidRazorpayPlanId(planCode, interval) {
    const envKey = `RAZORPAY_PLAN_${planCode.toUpperCase()}_${interval.toUpperCase()}`;
    const candidate = process.env[envKey] || RAZORPAY_PLAN_MAP[`${planCode}_${interval}`] || '';
    // Reject empty or placeholder strings like plan_professional_monthly
    if (!candidate || candidate.includes(planCode)) return null;
    return candidate;
}

async function applyPlanUpgrade({ userId, plan, interval, paymentId, subscriptionId = null, orderId = null, signature = null, amount, currency }) {
    await ensurePaymentSchema();

    const durationInterval = interval === 'yearly' ? '1 year' : '1 month';
    await db.query(`
        UPDATE users
        SET plan = $1,
            razorpay_subscription_id = COALESCE($2, razorpay_subscription_id),
            plan_starts_at = NOW(),
            plan_expires_at = NOW() + INTERVAL '${durationInterval}'
        WHERE id = $3
    `, [plan.code, subscriptionId, userId]);

    await db.query(`
        UPDATE api_keys SET daily_limit = $1 WHERE user_id = $2 AND is_active = true
    `, [plan.daily_limit, userId]);

    const insertRes = await db.query(`
        INSERT INTO payments (
            user_id, stripe_session_id, razorpay_payment_id, razorpay_subscription_id,
            razorpay_order_id, razorpay_signature, plan_code, amount, currency, status
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'paid')
        ON CONFLICT (razorpay_payment_id) DO NOTHING
        RETURNING id
    `, [
        userId,
        paymentId, // Populate legacy unique column safely if constraint exists
        paymentId,
        subscriptionId,
        orderId,
        signature,
        plan.code,
        amount,
        currency,
    ]);

    if (insertRes.rowCount > 0) {
        console.log(`[Razorpay Verify] Upgraded user ${userId} to ${plan.code} (${interval})`);
        try {
            const userRes = await db.query('SELECT email FROM users WHERE id = $1', [userId]);
            if (userRes.rows.length > 0) {
                await sendAdminPaymentAlert(
                    userRes.rows[0].email,
                    plan.name,
                    parseFloat(amount).toFixed(2),
                    currency
                );
            }
        } catch (e) {
            console.error('[Payments] Alert email error:', e.message);
        }
    }
}

// ─── 1. Create Checkout (Subscription if Plan ID exists, otherwise Razorpay Order) ───
async function handleCreateCheckout(req, res) {
    try {
        await ensurePaymentSchema();
        const { planCode, interval = 'monthly', currency: requestedCurrency } = req.body;

        if (!planCode || planCode === 'free') {
            return res.status(400).json({ status: 'error', message: 'Cannot checkout for a free plan.' });
        }
        if (!['monthly', 'yearly'].includes(interval)) {
            return res.status(400).json({ status: 'error', message: 'Invalid billing interval.' });
        }

        const planRes = await db.query('SELECT * FROM plans WHERE code = $1 AND is_active = true', [planCode]);
        if (planRes.rows.length === 0) {
            return res.status(400).json({ status: 'error', message: 'Invalid or inactive plan selected.' });
        }
        const plan = planRes.rows[0];

        const baseUsd = parseFloat(interval === 'yearly' ? (plan.price_yearly || plan.price_monthly * 10) : plan.price_monthly);
        if (!baseUsd || baseUsd <= 0) {
            return res.status(400).json({ status: 'error', message: 'Selected plan has no valid price configured.' });
        }

        const isMock = !process.env.RAZORPAY_KEY_ID || process.env.RAZORPAY_KEY_ID.includes('mock');
        const razorpayPlanId = getValidRazorpayPlanId(planCode, interval);

        // Local sandbox mode
        if (isMock) {
            return res.json({
                status: 'success',
                mode: razorpayPlanId ? 'subscription' : 'order',
                subscription_id: razorpayPlanId ? 'sub_mock_123' : undefined,
                order_id: razorpayPlanId ? undefined : 'order_mock_123',
                amount: Math.round(baseUsd * 100),
                currency: 'USD',
                key_id: 'rzp_test_mock'
            });
        }

        // If a real Razorpay Subscription Plan ID is configured, create a recurring subscription
        if (razorpayPlanId) {
            try {
                const subscription = await razorpay.subscriptions.create({
                    plan_id: razorpayPlanId,
                    total_count: interval === 'yearly' ? 10 : 120,
                    customer_notify: 1,
                    notes: {
                        user_id: req.userId,
                        plan_code: planCode,
                        interval,
                    }
                });
                return res.json({
                    status: 'success',
                    mode: 'subscription',
                    subscription_id: subscription.id,
                    key_id: process.env.RAZORPAY_KEY_ID,
                });
            } catch (subErr) {
                console.warn(`[Payments] Subscription create failed for ${razorpayPlanId}, falling back to Order:`, subErr.message);
            }
        }

        // Otherwise create a one-time Razorpay Order for the selected billing period (works for all plans & UPI/Cards)
        const userRes = await db.query('SELECT currency, country_code FROM users WHERE id = $1', [req.userId]);
        const userCurrency = (requestedCurrency || userRes.rows[0]?.currency || (userRes.rows[0]?.country_code === 'IN' ? 'INR' : 'USD')).toUpperCase();
        const checkoutCurrency = userCurrency === 'INR' ? 'INR' : 'USD';
        const chargeAmount = checkoutCurrency === 'INR' ? convertUsdToInr(baseUsd) : baseUsd;

        const order = await razorpay.orders.create({
            amount: Math.round(chargeAmount * 100),
            currency: checkoutCurrency,
            receipt: `cs_${req.userId.slice(0, 8)}_${Date.now()}`,
            notes: {
                user_id: req.userId,
                plan_code: planCode,
                interval,
                base_usd: baseUsd,
            }
        });

        return res.json({
            status: 'success',
            mode: 'order',
            order_id: order.id,
            amount: order.amount,
            currency: order.currency,
            key_id: process.env.RAZORPAY_KEY_ID,
        });
    } catch (err) {
        console.error('[Payments] Checkout error:', err);
        return res.status(500).json({ status: 'error', message: 'Internal server error during checkout.' });
    }
}

router.post('/create-subscription', authenticate, handleCreateCheckout);
router.post('/create-checkout', authenticate, handleCreateCheckout);

// ─── 2. Verify Payment (Supports both Subscriptions and Orders) ──────────────
async function handleVerifyPayment(req, res) {
    try {
        const {
            razorpay_payment_id,
            razorpay_subscription_id,
            razorpay_order_id,
            razorpay_signature,
            planCode,
            interval = 'monthly',
            currency = 'USD',
        } = req.body;

        if (!razorpay_payment_id || !planCode) {
            return res.status(400).json({ status: 'error', message: 'Missing payment verification details.' });
        }

        let verifiedPlanCode = planCode;
        let verifiedInterval = interval;
        let verifiedAmount = null;
        let verifiedCurrency = currency;

        const isMock = !process.env.RAZORPAY_KEY_ID || process.env.RAZORPAY_KEY_ID.includes('mock');
        if (!isMock) {
            const payload = razorpay_order_id
                ? `${razorpay_order_id}|${razorpay_payment_id}`
                : `${razorpay_payment_id}|${razorpay_subscription_id}`;

            const expectedSignature = crypto
                .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
                .update(payload)
                .digest('hex');

            if (expectedSignature !== razorpay_signature) {
                return res.status(400).json({ status: 'error', message: 'Invalid payment signature.' });
            }

            // Read authoritative plan_code & amount from Razorpay so client cannot tamper with planCode
            if (razorpay_order_id) {
                const order = await razorpay.orders.fetch(razorpay_order_id);
                if (order.notes?.user_id && order.notes.user_id !== req.userId) {
                    return res.status(403).json({ status: 'error', message: 'Order does not belong to this user.' });
                }
                if (order.notes?.plan_code) verifiedPlanCode = order.notes.plan_code;
                if (order.notes?.interval) verifiedInterval = order.notes.interval;
                verifiedAmount = (order.amount || 0) / 100;
                verifiedCurrency = (order.currency || currency).toUpperCase();
            } else if (razorpay_subscription_id) {
                const sub = await razorpay.subscriptions.fetch(razorpay_subscription_id);
                if (sub.notes?.user_id && sub.notes.user_id !== req.userId) {
                    return res.status(403).json({ status: 'error', message: 'Subscription does not belong to this user.' });
                }
                if (sub.notes?.plan_code) verifiedPlanCode = sub.notes.plan_code;
                if (sub.notes?.interval) verifiedInterval = sub.notes.interval;
            }
        }

        const planRes = await db.query('SELECT * FROM plans WHERE code = $1', [verifiedPlanCode]);
        if (planRes.rows.length === 0) {
            return res.status(400).json({ status: 'error', message: 'Plan not found.' });
        }
        const plan = planRes.rows[0];
        const baseUsd = parseFloat(verifiedInterval === 'yearly' ? (plan.price_yearly || plan.price_monthly * 10) : plan.price_monthly);
        const normalizedCurrency = (verifiedCurrency || 'USD').toUpperCase() === 'INR' ? 'INR' : 'USD';
        const recordedAmount = verifiedAmount !== null ? verifiedAmount : (normalizedCurrency === 'INR' ? convertUsdToInr(baseUsd) : baseUsd);

        await applyPlanUpgrade({
            userId: req.userId,
            plan,
            interval: verifiedInterval,
            paymentId: razorpay_payment_id,
            subscriptionId: razorpay_subscription_id || null,
            orderId: razorpay_order_id || null,
            signature: razorpay_signature || null,
            amount: recordedAmount,
            currency: normalizedCurrency,
        });

        return res.json({ status: 'success', message: 'Payment verified and applied.' });
    } catch (err) {
        console.error('[Payments] Verify session error:', err);
        return res.status(500).json({ status: 'error', message: 'Failed to verify payment.' });
    }
}

router.post('/verify-subscription', authenticate, handleVerifyPayment);
router.post('/verify-payment', authenticate, handleVerifyPayment);

// ─── 3. Razorpay Webhook (Raw body mounted in server.js) ─────────────────────
router.post('/webhook', async (req, res) => {
    try {
        const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
        const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : JSON.stringify(req.body);

        if (webhookSecret) {
            const signature = req.headers['x-razorpay-signature'];
            const expected = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
            if (!signature || signature !== expected) {
                return res.status(400).json({ status: 'error', message: 'Invalid webhook signature.' });
            }
        }

        const event = typeof req.body === 'object' && !Buffer.isBuffer(req.body) ? req.body : JSON.parse(rawBody);
        const eventType = event.event;

        if (eventType === 'subscription.charged') {
            const sub = event.payload?.subscription?.entity;
            const payment = event.payload?.payment?.entity;
            const userId = sub?.notes?.user_id;
            const planCode = sub?.notes?.plan_code;
            const interval = sub?.notes?.interval || 'monthly';

            if (userId && planCode && payment?.id) {
                const planRes = await db.query('SELECT * FROM plans WHERE code = $1', [planCode]);
                if (planRes.rows.length > 0) {
                    await applyPlanUpgrade({
                        userId,
                        plan: planRes.rows[0],
                        interval,
                        paymentId: payment.id,
                        subscriptionId: sub.id,
                        amount: (payment.amount || 0) / 100,
                        currency: (payment.currency || 'INR').toUpperCase(),
                    });
                }
            }
        } else if (eventType === 'subscription.cancelled' || eventType === 'subscription.halted') {
            const sub = event.payload?.subscription?.entity;
            if (sub?.id) {
                await db.query(
                    `UPDATE users SET plan = 'free', razorpay_subscription_id = NULL WHERE razorpay_subscription_id = $1`,
                    [sub.id]
                );
                await db.query(
                    `UPDATE api_keys SET daily_limit = 100 WHERE user_id IN (SELECT id FROM users WHERE razorpay_subscription_id IS NULL AND plan = 'free')`
                );
            }
        }

        res.json({ status: 'ok' });
    } catch (err) {
        console.error('[Payments] Webhook error:', err);
        res.status(500).json({ status: 'error', message: 'Webhook processing failed.' });
    }
});

module.exports = router;
