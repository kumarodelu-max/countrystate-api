// Tab switching logic for the new SaaS layout
function switchDashTab(tabId) {
    // Hide all tabs
    document.querySelectorAll('.dash-tab').forEach(tab => {
        tab.style.display = 'none';
        tab.classList.remove('active');
    });
    // Remove active class from all nav items
    document.querySelectorAll('.sidebar-nav .nav-item').forEach(btn => {
        btn.classList.remove('active');
    });

    // Show selected tab
    const selectedTab = document.getElementById(`tab-${tabId}`);
    if (selectedTab) {
        selectedTab.style.display = 'block';
        setTimeout(() => selectedTab.classList.add('active'), 10);
    }
    
    // Highlight nav button (desktop)
    const activeBtn = Array.from(document.querySelectorAll('.sidebar-nav .nav-item'))
        .find(btn => btn.getAttribute('onclick') === `switchDashTab('${tabId}')`);
    if (activeBtn) activeBtn.classList.add('active');
    
    // Highlight bottom nav button (mobile)
    document.querySelectorAll('.bottom-nav .nav-item').forEach(btn => btn.classList.remove('active'));
    const bottomActiveBtn = Array.from(document.querySelectorAll('.bottom-nav .nav-item'))
        .find(btn => btn.getAttribute('onclick')?.includes(`switchDashTab('${tabId}')`));
    if (bottomActiveBtn) bottomActiveBtn.classList.add('active');
    
    // Save state so refresh keeps you on the same tab
    localStorage.setItem('active_dash_tab', tabId);
}

// View Management
function showView(viewId) {
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    document.getElementById(`view-${viewId}`).classList.add('active');
    
    // Hide main navbar if in dashboard to create a standalone app feel
    const navbar = document.querySelector('.navbar');
    if (viewId === 'dashboard') {
        navbar.style.display = 'none';
    } else {
        navbar.style.display = 'flex';
    }
    
    // Toggle nav buttons
    const navAuth = document.getElementById('nav-auth');
    if (viewId === 'dashboard') {
        navAuth.style.display = 'none';
    } else {
        navAuth.style.display = 'flex';
    }
}

// Modal Management
function openModal(id) {
    document.getElementById(id).classList.add('active');
}

function closeModal(id) {
    document.getElementById(id).classList.remove('active');
    // Clear forms and errors
    const form = document.querySelector(`#${id} form`);
    if(form) form.reset();
    const errorMsg = document.querySelector(`#${id} .form-error`);
    if(errorMsg) errorMsg.style.display = 'none';
}

// Show Error
function showError(modalPrefix, msg) {
    const el = document.getElementById(`${modalPrefix}Error`);
    el.textContent = msg;
    el.style.display = 'block';
}

function getUserApiKey(user) {
    if (!user) return null;
    return (user.api_keys && user.api_keys.length > 0) ? user.api_keys[0].key_value : (user.api_key || null);
}

// Auth State Management
async function checkAuth() {
    // Check for verification token or upgrade intent in URL
    const urlParams = new URLSearchParams(window.location.search);
    const verifyToken = urlParams.get('verify');
    const upgradePlan = urlParams.get('upgrade');
    const upgradeInterval = urlParams.get('interval') || 'monthly';

    if (upgradePlan && upgradePlan !== 'free') {
        localStorage.setItem('pending_upgrade', JSON.stringify({ planCode: upgradePlan, interval: upgradeInterval }));
        window.history.replaceState({}, document.title, window.location.pathname);
    }
    
    if (verifyToken) {
        try {
            const res = await fetch(`/api/auth/verify/${verifyToken}`);
            const data = await res.json();
            if (data.status === 'success') {
                localStorage.setItem('cs_user', JSON.stringify(data.data));
                window.history.replaceState({}, document.title, window.location.pathname); // clear URL
                // Show temporary success banner instead of alert
                const banner = document.createElement('div');
                banner.style.cssText = 'position:fixed;top:20px;left:50%;transform:translateX(-50%);background:#10b981;color:white;padding:1rem 2rem;border-radius:8px;z-index:9999;box-shadow:0 4px 12px rgba(0,0,0,0.15);font-weight:600;';
                banner.textContent = 'Email verified successfully! Welcome to your dashboard.';
                document.body.appendChild(banner);
                setTimeout(() => banner.remove(), 4000);
            } else {
                const banner = document.createElement('div');
                banner.style.cssText = 'position:fixed;top:20px;left:50%;transform:translateX(-50%);background:#ef4444;color:white;padding:1rem 2rem;border-radius:8px;z-index:9999;box-shadow:0 4px 12px rgba(0,0,0,0.15);font-weight:600;';
                banner.textContent = data.message || 'Verification failed. Token may be expired.';
                document.body.appendChild(banner);
                setTimeout(() => banner.remove(), 4000);
            }
        } catch (err) {
            console.error(err);
        }
    }
    const user = JSON.parse(localStorage.getItem('cs_user'));
    const apiKey = getUserApiKey(user);

    if (user && apiKey) {
        showView('dashboard');
        // Always fetch fresh plan/limit data from server
        fetch('/api/auth/me', { headers: { 'Authorization': 'Bearer ' + apiKey } })
            .then(r => r.ok ? r.json() : null)
            .then(fresh => {
                if (fresh && fresh.status === 'success') {
                    const merged = Object.assign({}, user, fresh.data);
                    localStorage.setItem('cs_user', JSON.stringify(merged));
                    populateDashboard(merged);
                } else {
                    populateDashboard(user);
                }
                resumePendingUpgrade();
            })
            .catch(() => {
                populateDashboard(user);
                resumePendingUpgrade();
            });
    } else {
        showView('landing');
        if (upgradePlan && upgradePlan !== 'free') {
            openAuthForUpgrade(upgradePlan, upgradeInterval);
        }
    }
}

function resumePendingUpgrade() {
    const raw = localStorage.getItem('pending_upgrade');
    if (!raw) return;
    try {
        const pending = JSON.parse(raw);
        localStorage.removeItem('pending_upgrade');
        if (pending && pending.planCode && pending.planCode !== 'free') {
            switchDashTab('pricing');
            setTimeout(() => checkoutPlan(pending.planCode, pending.interval || 'monthly'), 300);
        }
    } catch (_) {
        localStorage.removeItem('pending_upgrade');
    }
}

function openAuthForUpgrade(planCode, interval) {
    localStorage.setItem('pending_upgrade', JSON.stringify({ planCode, interval }));
    const note = document.getElementById('regUpgradeNote');
    if (note) {
        note.textContent = `Create your free account (or sign in) to complete upgrading to the ${planCode.toUpperCase()} plan.`;
        note.style.display = 'block';
    }
    openModal('registerModal');
}

// Populate Dashboard with User Data
function populateDashboard(user) {
    if (!user) return;

    const fullName = user.full_name || (user.email ? user.email.split('@')[0] : 'User');
    const userPlan = user.plan || 'free';
    const planName = userPlan.charAt(0).toUpperCase() + userPlan.slice(1);
    const currentKey = user.api_keys && user.api_keys.length > 0 ? user.api_keys[0].key_value : user.api_key;

    // Sidebar
    document.getElementById('dash-name').textContent = fullName;
    document.getElementById('plan-display').textContent = planName;
    document.getElementById('overview-plan').textContent = planName;

    // Plan Dates Logic
    const datesEl = document.getElementById('plan-dates');
    const upgradePrompt = document.getElementById('plan-upgrade-prompt');
    if (userPlan !== 'free' && user.plan_starts_at && user.plan_expires_at) {
        datesEl.style.display = 'block';
        upgradePrompt.style.display = 'none';
        
        const opts = { year: 'numeric', month: 'short', day: 'numeric' };
        document.getElementById('plan-start-date').textContent = new Date(user.plan_starts_at).toLocaleDateString(undefined, opts);
        document.getElementById('plan-expire-date').textContent = new Date(user.plan_expires_at).toLocaleDateString(undefined, opts);
    } else {
        datesEl.style.display = 'none';
        upgradePrompt.style.display = 'block';
    }

    // Admin Button
    const adminBtn = document.getElementById('nav-adhikari');
    if (adminBtn) {
        adminBtn.style.display = user.role === 'admin' ? 'block' : 'none';
    }
    
    // Fetch and display active promos for this user
    fetch('/api/auth/promos', {
        headers: {
            'Authorization': 'Bearer ' + currentKey
        }
    })
        .then(res => res.json())
        .then(data => {
            if (data.status === 'success' && data.data.length > 0) {
                const banner = document.getElementById('broadcast-banner');
                const msg = document.getElementById('broadcast-message');
                if (banner && msg) {
                    msg.textContent = data.data[0].message; // show the most recent active promo
                    banner.style.display = 'flex';
                    
                    // Style differently based on type if needed
                    if(data.data[0].type === 'promo') {
                        banner.style.background = 'linear-gradient(135deg, #10b981, #059669)';
                        banner.style.boxShadow = '0 4px 15px rgba(16, 185, 129, 0.3)';
                    }
                }
            }
        })
        .catch(err => console.error('Failed to load promos', err));
    
    // Set sticky tab or default to overview
    const savedTab = localStorage.getItem('active_dash_tab') || 'overview';
    switchDashTab(savedTab);
    
    const welcomeName = document.getElementById('dash-welcome-name');
    if (welcomeName) welcomeName.textContent = fullName;
    
    // Populate Settings
    const settingsNameInput = document.getElementById('settings-input-name');
    if (settingsNameInput) settingsNameInput.value = user.full_name || '';
    const settingsEmailInput = document.getElementById('settings-input-email');
    if (settingsEmailInput) settingsEmailInput.value = user.email || '';
    
    const emailUpdatesToggle = document.getElementById('settings-email-updates');
    if (emailUpdatesToggle) emailUpdatesToggle.checked = !user.email_unsubscribed;

    document.getElementById('settings-initial').textContent = fullName.charAt(0).toUpperCase();
    document.getElementById('settings-name').textContent = fullName;
    document.getElementById('settings-email').textContent = user.email;
    document.getElementById('settings-plan-badge').textContent = planName + ' Plan';
    
    const usageAlert = document.getElementById('settings-alert-usage');
    if (usageAlert) usageAlert.checked = user.alert_usage !== false;
    const updatesAlert = document.getElementById('settings-alert-updates');
    if (updatesAlert) updatesAlert.checked = user.alert_updates !== false;
    // API Key handling
    const apiKeyDisplay = document.getElementById('api-key-display');
    if(apiKeyDisplay) apiKeyDisplay.textContent = currentKey || 'No active keys';
    
    const keysTabDisplay = document.getElementById('keys-tab-display');
    if(keysTabDisplay) keysTabDisplay.textContent = currentKey || 'No active keys';
    
    const dailyLimit = user.api_keys && user.api_keys.length > 0 ? user.api_keys[0].daily_limit : '100';
    const limitDisplay = document.getElementById('daily-limit');
    if(limitDisplay) limitDisplay.textContent = dailyLimit;

    // Removed duplicate Settings tab updates since they are done above

    // Fetch live API usage dynamically
    if (currentKey) {
        fetchUsage(currentKey);
    }

    // Load dynamic plans into subscription tab (pass current user plan to highlight it)
    loadDynamicPlans(userPlan);
}

function logout() {
    localStorage.removeItem('cs_user');
    localStorage.removeItem('active_dash_tab');
    window.location.reload();
}

let currentBillingInterval = 'monthly';

const CLIENT_USD_TO_INR = {
    9: 750, 19: 1600, 49: 4100, 90: 7500, 99: 8300,
    190: 16000, 199: 16600, 490: 41000, 499: 41500, 999: 83000, 1990: 166000
};

function toggleBilling(sourceToggle) {
    const dashToggle = document.getElementById('billing-interval-toggle');
    const landingToggle = document.getElementById('landing-billing-toggle');
    const isYearly = sourceToggle ? sourceToggle.checked : Boolean(dashToggle && dashToggle.checked);
    currentBillingInterval = isYearly ? 'yearly' : 'monthly';

    if (dashToggle) dashToggle.checked = isYearly;
    if (landingToggle) landingToggle.checked = isYearly;

    const slider = document.getElementById('billing-slider');
    const mLabel = document.getElementById('billing-monthly-label');
    const yLabel = document.getElementById('billing-yearly-label');
    if (slider && mLabel && yLabel) {
        if (isYearly) {
            slider.style.transform = 'translateX(24px)';
            slider.parentNode.style.backgroundColor = 'var(--accent-color)';
            mLabel.style.fontWeight = '500';
            mLabel.style.color = '#94a3b8';
            yLabel.style.fontWeight = '700';
            yLabel.style.color = '#1e293b';
        } else {
            slider.style.transform = 'translateX(0)';
            slider.parentNode.style.backgroundColor = '#e2e8f0';
            mLabel.style.fontWeight = '700';
            mLabel.style.color = '#1e293b';
            yLabel.style.fontWeight = '500';
            yLabel.style.color = '#94a3b8';
        }
    }

    if (window.apiPlans) {
        renderAllPricingGrids();
    }
}

function renderAllPricingGrids() {
    if (!window.apiPlans) return;
    const dashGrid = document.getElementById('pricing-grid');
    if (dashGrid) renderPlanCards(dashGrid, window.apiPlans, window.currentUserPlanCode || 'free', false);
    const landingGrid = document.getElementById('landing-pricing-grid');
    if (landingGrid) renderPlanCards(landingGrid, window.apiPlans, null, true);
}

async function loadDynamicPlans(currentUserPlan) {
    const dashGrid = document.getElementById('pricing-grid');
    const landingGrid = document.getElementById('landing-pricing-grid');
    if (!dashGrid && !landingGrid) return;

    if (currentUserPlan) window.currentUserPlanCode = currentUserPlan;

    try {
        const res  = await fetch('/api/auth/plans');
        const data = await res.json();
        if (data.status !== 'success' || !data.data.length) {
            if (dashGrid) dashGrid.innerHTML = '<div style="text-align:center;padding:3rem;color:#94a3b8;">No plans available.</div>';
            if (landingGrid) landingGrid.innerHTML = '<div style="text-align:center;padding:3rem;color:#94a3b8;">No plans available.</div>';
            return;
        }

        window.apiPlans = data.data;
        renderAllPricingGrids();
    } catch (err) {
        console.error('Failed to load plans:', err);
        if (dashGrid) dashGrid.innerHTML = '<div style="text-align:center;padding:3rem;color:#ef4444;">Could not load plans. Please refresh.</div>';
        if (landingGrid) landingGrid.innerHTML = '<div style="text-align:center;padding:3rem;color:#ef4444;">Could not load plans. Please refresh.</div>';
    }
}

function renderPlanCards(grid, plans, currentUserPlan, isPublicLanding) {
    if (!grid) return;

    const midIdx = Math.floor(plans.length / 2);
    grid.style.gridTemplateColumns = `repeat(auto-fit, minmax(230px, 1fr))`;

    grid.innerHTML = plans.map((p, i) => {
        const isFree    = parseFloat(p.price_monthly) === 0;
        const isPopular = i === midIdx && plans.length > 2;
        const isCurrent = !isPublicLanding && p.code === currentUserPlan;

        const currencySymbol = userCurrency === 'INR' ? '₹' : '$';
        let priceMonthlyNum = parseFloat(p.price_monthly);
        let priceYearlyNum = parseFloat(p.price_yearly);

        if (userCurrency === 'INR' && !isFree) {
            priceMonthlyNum = CLIENT_USD_TO_INR[priceMonthlyNum] || Math.round(priceMonthlyNum * 84);
            priceYearlyNum = CLIENT_USD_TO_INR[priceYearlyNum] || Math.round(priceYearlyNum * 84);
        }

        let displayPrice = priceMonthlyNum;
        let displayInterval = 'mo';
        if (currentBillingInterval === 'yearly' && !isFree && priceYearlyNum > 0) {
            displayPrice = Math.round(priceYearlyNum / 12);
            displayInterval = 'mo, billed yearly';
        }

        const priceHtml = isFree
            ? 'Free'
            : `${currencySymbol}${parseFloat(displayPrice).toLocaleString()}<span class="interval">/${displayInterval}</span>`;

        const yearlySaving = priceYearlyNum > 0 && priceMonthlyNum > 0
            ? Math.round((1 - (priceYearlyNum / (priceMonthlyNum * 12))) * 100)
            : 0;

        const translatedPlanName = (i18nDict[currentLang] && i18nDict[currentLang][`plan_${p.code}`]) || p.name;
        const translatedBtn = isFree
            ? 'Get Free Key'
            : ((i18nDict[currentLang] && i18nDict[currentLang]['btn_upgrade']) || 'Upgrade');

        let actionBtnHtml = '';
        if (isCurrent) {
            actionBtnHtml = '<div style="text-align:center;font-size:0.8rem;color:#10b981;font-weight:700;">✓ Active Plan</div>';
        } else if (isPublicLanding) {
            actionBtnHtml = isFree
                ? `<button class="btn btn-outline w-100" style="font-size:0.9rem;" onclick="openModal('registerModal')">Get Free API Key</button>`
                : `<button class="btn btn-primary w-100" style="font-size:0.9rem;" onclick="startPublicPlanUpgrade('${p.code}', '${currentBillingInterval}', this)">${translatedBtn}</button>`;
        } else {
            actionBtnHtml = isFree
                ? `<div style="text-align:center;font-size:0.8rem;color:#64748b;font-weight:600;">Included Free Tier</div>`
                : `<button class="btn btn-primary w-100" style="font-size:0.85rem;" onclick="checkoutPlan('${p.code}', '${currentBillingInterval}', this)">${translatedBtn}</button>`;
        }

        return `
            <div class="pricing-card${isPopular ? ' popular' : ''}" style="padding:1.5rem;position:relative;${isCurrent ? 'border-color:var(--accent-color);' : ''}">
                ${isPopular ? '<div class="popular-badge" style="font-size:0.7rem;top:-10px;">Popular</div>' : ''}
                ${isCurrent ? '<div style="position:absolute;top:10px;right:12px;background:#10b981;color:white;font-size:0.65rem;font-weight:700;padding:0.2rem 0.5rem;border-radius:1rem;">Your Plan</div>' : ''}
                <h3 style="font-size:1.15rem;margin:0 0 0.5rem;">${translatedPlanName}</h3>
                <div class="price" style="font-size:2rem;font-weight:800;margin-bottom:1rem;">${priceHtml}</div>
                <div style="display:flex;flex-direction:column;gap:0.4rem;">
                    <p class="text-sm" style="margin:0;">📅 Monthly: <strong>${parseInt(p.monthly_limit).toLocaleString()}</strong></p>
                    <p class="text-sm" style="margin:0;">⚡ Daily: <strong>${parseInt(p.daily_limit).toLocaleString()}</strong></p>
                    ${priceYearlyNum > 0 && yearlySaving > 0 ? `<p class="text-sm" style="margin:0;color:#10b981;">💰 ${currencySymbol}${parseFloat(priceYearlyNum).toLocaleString()}/yr (save ${yearlySaving}%)</p>` : ''}
                </div>
                <div style="margin-top:1.25rem;">
                    ${actionBtnHtml}
                </div>
            </div>`;
    }).join('');
}

function startPublicPlanUpgrade(planCode, interval, btnEl) {
    const userStr = localStorage.getItem('cs_user');
    const user = userStr ? JSON.parse(userStr) : null;
    if (getUserApiKey(user)) {
        checkoutPlan(planCode, interval, btnEl);
    } else {
        openAuthForUpgrade(planCode, interval);
    }
}

async function checkoutPlan(planCode, interval, btnEl = null) {
    const userStr = localStorage.getItem('cs_user');
    if (!userStr) {
        openAuthForUpgrade(planCode, interval);
        return;
    }
    const user = JSON.parse(userStr);
    const apiKey = getUserApiKey(user);
    if (!apiKey) {
        openAuthForUpgrade(planCode, interval);
        return;
    }

    const btn = btnEl || (typeof event !== 'undefined' && event && event.target ? event.target : null);
    const originalText = btn ? btn.innerHTML : '';

    try {
        if (btn) {
            btn.innerHTML = '<span class="spinner"></span> Processing...';
            btn.disabled = true;
        }

        // 1. Call backend to create a Razorpay Subscription or Order
        const res = await fetch('/api/payments/create-subscription', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': 'Bearer ' + apiKey
            },
            body: JSON.stringify({ planCode, interval, currency: userCurrency })
        });
        const data = await res.json();

        if (data.status === 'success') {
            // 2. Open the Razorpay Payment Modal
            const options = {
                key: data.key_id,
                name: 'CountryState API',
                description: `Upgrade to ${planCode.toUpperCase()} (${interval})`,
                image: 'https://cdn-icons-png.flaticon.com/512/8042/8042261.png',
                handler: async function (response) {
                    try {
                        const verifyRes = await fetch('/api/payments/verify-subscription', {
                            method: 'POST',
                            headers: {
                                'Content-Type': 'application/json',
                                'Authorization': 'Bearer ' + apiKey
                            },
                            body: JSON.stringify({
                                razorpay_payment_id: response.razorpay_payment_id,
                                razorpay_subscription_id: response.razorpay_subscription_id,
                                razorpay_order_id: response.razorpay_order_id,
                                razorpay_signature: response.razorpay_signature,
                                planCode: planCode,
                                interval: interval,
                                currency: data.currency || userCurrency
                            })
                        });
                        const verifyData = await verifyRes.json();
                        if (verifyData.status === 'success') {
                            const banner = document.createElement('div');
                            banner.style.cssText = 'position:fixed;top:20px;left:50%;transform:translateX(-50%);background:#10b981;color:white;padding:1rem 2rem;border-radius:8px;z-index:9999;box-shadow:0 4px 12px rgba(0,0,0,0.15);font-weight:600;';
                            banner.textContent = 'Payment successful! Your plan has been upgraded.';
                            document.body.appendChild(banner);
                            setTimeout(() => banner.remove(), 4000);

                            checkAuth();
                        } else {
                            alert('Verification failed: ' + verifyData.message);
                        }
                    } catch (e) {
                        alert('Error verifying payment.');
                    }
                },
                prefill: {
                    name: user.full_name,
                    email: user.email
                },
                theme: {
                    color: '#ea580c'
                }
            };

            if (data.subscription_id) {
                options.subscription_id = data.subscription_id;
            } else if (data.order_id) {
                options.order_id = data.order_id;
                options.amount = data.amount;
                options.currency = data.currency;
            }

            const rzp = new Razorpay(options);
            rzp.on('payment.failed', function (response) {
                alert('Payment failed. Reason: ' + response.error.description);
            });
            rzp.open();
        } else {
            alert('Checkout failed: ' + (data.message || 'Unknown error'));
        }
    } catch (err) {
        console.error('Checkout error:', err);
        alert('An error occurred during checkout. Please try again.');
    } finally {
        if (btn) {
            btn.innerHTML = originalText;
            btn.disabled = false;
        }
    }
}

function copyApiKey() {
    const key = document.getElementById('keys-tab-display').textContent;
    navigator.clipboard.writeText(key).then(() => {
        const btn = event.target;
        const originalText = btn.textContent;
        btn.textContent = 'Copied!';
        btn.style.background = '#10b981';
        btn.style.color = 'white';
        btn.style.borderColor = '#10b981';
        setTimeout(() => {
            btn.textContent = originalText;
            btn.style.background = '';
            btn.style.color = '';
            btn.style.borderColor = '';
        }, 2000);
    });
}

async function fetchUsage(apiKey) {
    try {
        const res = await fetch('/api/v1/usage', {
            headers: { 'Authorization': `Bearer ${apiKey}` }
        });
        const data = await res.json();
        if (data.status === 'success') {
            document.getElementById('usage-today').textContent = data.data.used_today;
            document.getElementById('usage-limit-today').textContent = data.data.daily_limit;
            document.getElementById('usage-month').textContent = data.data.used_this_month;
            document.getElementById('usage-limit-month').textContent = data.data.monthly_limit === 'unlimited' ? '∞' : data.data.monthly_limit;
            
            // New dynamic stats
            document.getElementById('usage-latency').textContent = data.data.avg_latency || '0.00';
            document.getElementById('usage-errors').textContent = data.data.error_count || '0';
            
            // Quota Check Banner
            const usageTab = document.getElementById('tab-usage');
            const existingBanner = document.getElementById('quota-banner');
            if (existingBanner) existingBanner.remove();
            
            if (data.data.used_today >= data.data.daily_limit) {
                const banner = document.createElement('div');
                banner.id = 'quota-banner';
                banner.className = 'alert';
                banner.style.cssText = 'background: #fef2f2; color: #991b1b; padding: 1rem; border-radius: 8px; margin-bottom: 1.5rem; border: 1px solid #fecaca; font-weight: 600; display: flex; justify-content: space-between; align-items: center;';
                banner.innerHTML = `
                    <span>🚨 Today's quota is finished. Your API will return errors until you upgrade or until tomorrow.</span>
                    <button onclick="switchDashTab('pricing')" class="btn btn-primary" style="padding: 0.5rem 1rem;">Upgrade Now</button>
                `;
                usageTab.insertBefore(banner, usageTab.children[1]); // Insert after header
            }
        }
    } catch (err) {
        console.error('Failed to fetch usage data', err);
    }
    
    // Also fetch history
    fetchUsageHistory(apiKey);
}

// Global state for history filtering
window.usageHistoryData = [];
window.showingErrorsOnly = false;

async function fetchUsageHistory(apiKey) {
    try {
        const res = await fetch('/api/v1/usage/history', {
            headers: { 'Authorization': `Bearer ${apiKey}` }
        });
        const data = await res.json();
        
        if (data.status === 'success') {
            window.usageHistoryData = data.data || [];
            renderUsageHistoryTable();
        }
    } catch (err) {
        console.error('Failed to fetch usage history', err);
    }
}

function renderUsageHistoryTable() {
    const tbody = document.getElementById('usage-history-body');
    if (!tbody) return;

    let displayData = window.usageHistoryData;
    
    // Filter if errors only is active
    if (window.showingErrorsOnly) {
        displayData = displayData.filter(log => log.status_code >= 400);
    }

    if (displayData.length === 0) {
        if (window.showingErrorsOnly) {
            tbody.innerHTML = '<tr><td colspan="4" style="padding: 1rem; text-align: center; color: var(--text-secondary);">No errors found! You have a perfect record.</td></tr>';
        } else {
            tbody.innerHTML = '<tr><td colspan="4" style="padding: 1rem; text-align: center; color: var(--text-secondary);">No requests found. Start making API calls!</td></tr>';
        }
        return;
    }
    
    let html = '';
    displayData.forEach(log => {
        const date = new Date(log.created_at).toLocaleString();
        
        let statusBadge = '<span style="color: #94a3b8;">N/A</span>';
        if (log.status_code) {
            if (log.status_code >= 400) {
                statusBadge = `<span style="color: #ef4444; font-weight: 600;">${log.status_code}</span>`;
            } else {
                statusBadge = `<span style="color: #10b981; font-weight: 600;">${log.status_code}</span>`;
            }
        }
        
        html += `<tr style="border-bottom: 1px solid var(--border-color);">
                    <td data-label="Date & Time (UTC)" style="padding: 0.75rem; font-size: 0.875rem;">${date}</td>
                    <td data-label="Endpoint" style="padding: 0.75rem; font-family: monospace; font-size: 0.875rem; color: var(--accent-color);">${log.endpoint}</td>
                    <td data-label="Status" style="padding: 0.75rem; font-size: 0.875rem;">${statusBadge}</td>
                    <td data-label="IP Address" style="padding: 0.75rem; font-size: 0.875rem; color: var(--text-secondary);">${log.ip_address || 'Unknown'}</td>
                 </tr>`;
    });
    tbody.innerHTML = html;
}

function toggleErrorFilter() {
    window.showingErrorsOnly = !window.showingErrorsOnly;
    
    const errorsCard = document.getElementById('errors-card');
    if (window.showingErrorsOnly) {
        errorsCard.style.background = '#fef2f2';
        errorsCard.style.borderColor = '#fecaca';
    } else {
        errorsCard.style.background = '';
        errorsCard.style.borderColor = '';
    }
    
    renderUsageHistoryTable();
}

// API Calls
async function handleRegister(e) {
    e.preventDefault();
    const btn = document.getElementById('regBtn');
    btn.textContent = 'Creating...';
    btn.disabled = true;

    try {
        const email = document.getElementById('regEmail').value;
        const password = document.getElementById('regPassword').value;
        const fullName = document.getElementById('regName').value;

        const res = await fetch('/api/auth/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 
                email, 
                password, 
                full_name: fullName, 
                cf_token: document.querySelector('#registerModal [name="cf-turnstile-response"]')?.value || '' 
            })
        });

        const data = await res.json();
        if (data.status === 'success') {
            const errDiv = document.getElementById('regError');
            errDiv.style.color = '#065f46';
            errDiv.style.background = '#d1fae5';
            errDiv.style.borderColor = '#a7f3d0';
            errDiv.textContent = data.message || 'Account created successfully! Please check your email to verify.';
            errDiv.style.display = 'block';
            
            setTimeout(() => {
                closeModal('registerModal');
                openModal('loginModal');
                document.getElementById('loginEmail').value = email;
            }, 5000);
        } else {
            showError('reg', data.message || 'Registration failed');
        }
    } catch (err) {
        showError('reg', 'Network error. Please try again.');
    } finally {
        btn.textContent = 'Get API Key';
        btn.disabled = false;
    }
}

async function handleLogin(e) {
    e.preventDefault();
    const btn = document.getElementById('loginBtn');
    btn.textContent = 'Signing in...';
    btn.disabled = true;

    const turnstileToken = document.querySelector('#loginModal [name="cf-turnstile-response"]')?.value || '';

    try {
        const res = await fetch('/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                email: document.getElementById('loginEmail').value,
                password: document.getElementById('loginPassword').value,
                cf_token: turnstileToken
            })
        });

        const data = await res.json();
        if (data.status === 'success') {
            localStorage.setItem('cs_user', JSON.stringify(data.data));
            localStorage.setItem('active_dash_tab', 'overview');
            closeModal('loginModal');
            
            // Auto-redirect admins to the secure portal
            if (data.data.role === 'admin') {
                window.location.href = '/adhikari.html';
                return;
            }
            
            checkAuth();
        } else {
            showError('login', data.message || 'Login failed');
        }
    } catch (err) {
        showError('login', 'Network error. Please try again.');
    } finally {
        btn.textContent = 'Sign In';
        btn.disabled = false;
    }
}

// Init
window.onload = checkAuth;


// Settings Handlers
async function saveSettings(isActive = true) {
    const user = JSON.parse(localStorage.getItem('cs_user'));
    const apiKey = getUserApiKey(user);
    if (!user || !apiKey) return;

    const fullName = document.getElementById('settings-input-name').value;
    const alertUsage = document.getElementById('settings-alert-usage').checked;
    const alertUpdates = true;

    try {
        const res = await fetch('/api/auth/settings', {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${apiKey}`
            },
            body: JSON.stringify({
                full_name: fullName,
                alert_usage: alertUsage,
                alert_updates: alertUpdates,
                is_active: isActive
            })
        });

        const data = await res.json();
        if (res.ok && data.status === 'success') {
            // Merge updated user data into local storage
            const updatedUser = { ...user, ...data.user };
            localStorage.setItem('cs_user', JSON.stringify(updatedUser));
            
            if (isActive) {
                populateDashboard(updatedUser);
                const btn = event.target;
                const originalText = btn.textContent;
                btn.textContent = 'Saved!';
                btn.style.background = '#10b981';
                btn.style.borderColor = '#10b981';
                setTimeout(() => {
                    btn.textContent = originalText;
                    btn.style.background = '';
                    btn.style.borderColor = '';
                }, 2000);
            }
        } else {
            showError('settings', data.message || 'Failed to update settings');
        }
    } catch (err) {
        console.error(err);
    }
}

async function deactivateAccount() {
    if (confirm('Are you sure you want to deactivate your account? All API keys will stop working immediately.')) {
        await saveSettings(false); // save with is_active = false
        // Log out immediately
        localStorage.removeItem('cs_user');
        window.location.reload();
    }
}


// Dynamic Domain Replacer for Docs/Code blocks
document.addEventListener('DOMContentLoaded', () => {
    const origin = window.location.origin;
    if (origin.includes('localhost')) return; // keep localhost if testing locally
    
    document.querySelectorAll('pre code').forEach(block => {
        if (block.innerHTML.includes('http://localhost:3000')) {
            block.innerHTML = block.innerHTML.replace(/http:\/\/localhost:3000/g, origin);
        }
    });
});
// --- Password Reset ----------------------------------------------
async function handleForgotPassword(e) {
    e.preventDefault();
    const btn = document.getElementById('forgotBtn');
    const err = document.getElementById('forgotError');
    const email = document.getElementById('forgotEmail').value;
    
    btn.textContent = 'Sending...';
    btn.disabled = true;
    err.textContent = '';
    
    try {
        const res = await fetch('/api/auth/forgot-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email })
        });
        const data = await res.json();
        
        if (data.status === 'success') {
            document.getElementById('forgotPasswordForm').innerHTML = '<div style="color:var(--success); text-align:center; padding: 20px;">' + data.message + '</div>';
        } else {
            err.textContent = data.message;
        }
    } catch (e) {
        err.textContent = 'Network error. Please try again.';
    }
}

async function toggleEmailSubscription(checkbox) {
    const user = JSON.parse(localStorage.getItem('cs_user'));
    const apiKey = getUserApiKey(user);
    if (!user || !apiKey) return;

    try {
        const res = await fetch('/api/auth/toggle-subscription', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${apiKey}`
            },
            body: JSON.stringify({ is_unsubscribed: !checkbox.checked })
        });
        const data = await res.json();
        if (data.status === 'success') {
            user.email_unsubscribed = !checkbox.checked;
            localStorage.setItem('cs_user', JSON.stringify(user));
        } else {
            checkbox.checked = !checkbox.checked; // Revert on failure
            alert(data.message || 'Failed to update preferences.');
        }
    } catch (err) {
        checkbox.checked = !checkbox.checked; // Revert on failure
        console.error('Network error', err);
    }
}

async function handleResetPassword(e) {
    e.preventDefault();
    const btn = document.getElementById('resetBtn');
    const err = document.getElementById('resetError');
    const token = document.getElementById('resetToken').value;
    const newPassword = document.getElementById('resetNewPassword').value;
    
    btn.textContent = 'Resetting...';
    btn.disabled = true;
    err.textContent = '';
    
    try {
        const res = await fetch('/api/auth/reset-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token, newPassword })
        });
        const data = await res.json();
        
        if (data.status === 'success') {
            document.getElementById('resetPasswordForm').innerHTML = '<div style="color:var(--success); text-align:center; padding: 20px;">' + data.message + '</div>';
            setTimeout(() => {
                closeModal('resetPasswordModal');
                openModal('loginModal');
            }, 3000);
        } else {
            err.textContent = data.message;
        }
    } catch (e) {
        err.textContent = 'Network error. Please try again.';
    }
    btn.textContent = 'Reset Password';
    btn.disabled = false;
}

// --- URL Param Checking on Load --------------------------------
document.addEventListener('DOMContentLoaded', () => {
    const urlParams = new URLSearchParams(window.location.search);
    const resetToken = urlParams.get('reset');
    if (resetToken) {
        document.getElementById('resetToken').value = resetToken;
        openModal('resetPasswordModal');
        // Clean URL without reloading page
        window.history.replaceState({}, document.title, window.location.pathname);
    }
});

// --- Support Form Handler --------------------------------------
async function handleSupportSubmit(e) {
    e.preventDefault();
    
    const subject = document.getElementById('support-subject').value;
    const message = document.getElementById('support-message').value;
    const btn = document.getElementById('support-submit-btn');
    const err = document.getElementById('support-error');
    const success = document.getElementById('support-success');
    
    err.style.display = 'none';
    success.style.display = 'none';
    
    // Auto-fill from logged in user if available
    let name = 'Dashboard User';
    let email = 'unknown@user.com';
    try {
        const u = JSON.parse(localStorage.getItem('cs_user'));
        if (u) {
            name = u.full_name || name;
            email = u.email || email;
        }
    } catch(e){}
    
    btn.disabled = true;
    btn.textContent = 'Sending...';
    
    try {
        const res = await fetch('/api/v1/contact', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, email, subject, message })
        });
        const data = await res.json();
        
        if (data.status === 'success') {
            document.getElementById('support-form').reset();
            success.textContent = 'Message sent successfully! We will get back to you soon.';
            success.style.display = 'block';
        } else {
            err.textContent = data.message || 'Failed to send message.';
            err.style.display = 'block';
        }
    } catch(e) {
        err.textContent = 'Network error. Please try again.';
        err.style.display = 'block';
    }
    
    btn.disabled = false;
    btn.textContent = 'Send Message';
}

// ==========================================
// i18n & IP Geolocation Engine
// ==========================================

const i18nDict = {
    'en': {
        'hero_badge': '🚀 Now live with 150,000+ cities',
        'hero_title_1': 'The Most Accurate ',
        'hero_title_2': 'Geo Data API',
        'hero_title_3': ' for Developers',
        'hero_subtitle': 'Lightning-fast REST API for Countries, States, and Cities. Complete worldwide coverage in JSON format. Multilingual support built-in.',
        'btn_start_free': 'Start Building for Free',
        'btn_view_features': 'View Features',
        'nav_contact': 'Contact Us',
        'nav_signin': 'Sign In',
        'nav_get_key': 'Get Free API Key',
        'pricing_title': 'Simple, Transparent Pricing',
        'pricing_subtitle': 'Choose the plan that fits your needs. No hidden fees.',
        'plan_starter': 'Starter',
        'plan_supporter': 'Supporter',
        'plan_pro': 'Professional',
        'plan_business': 'Business',
        'btn_upgrade': 'Upgrade'
    },
    'hi': {
        'hero_badge': '🚀 अब 150,000+ शहरों के साथ लाइव',
        'hero_title_1': 'डेवलपर्स के लिए सबसे सटीक ',
        'hero_title_2': 'जियो डेटा API',
        'hero_title_3': '',
        'hero_subtitle': 'देशों, राज्यों और शहरों के लिए बिजली की तरह तेज़ REST API। JSON प्रारूप में संपूर्ण विश्वव्यापी कवरेज। बहुभाषी समर्थन अंतर्निहित।',
        'btn_start_free': 'मुफ्त में निर्माण शुरू करें',
        'btn_view_features': 'सुविधाएँ देखें',
        'nav_contact': 'संपर्क करें',
        'nav_signin': 'साइन इन करें',
        'nav_get_key': 'मुफ्त API कुंजी प्राप्त करें',
        'pricing_title': 'सरल, पारदर्शी मूल्य निर्धारण',
        'pricing_subtitle': 'वह योजना चुनें जो आपकी आवश्यकताओं के अनुरूप हो। कोई छिपी हुई फीस नहीं।',
        'plan_starter': 'शुरुआती',
        'plan_supporter': 'समर्थक',
        'plan_pro': 'पेशेवर',
        'plan_business': 'व्यापार',
        'btn_upgrade': 'अपग्रेड करें'
    }
};

let currentLang = localStorage.getItem('cs_lang') || 'en';
let userCurrency = 'USD'; // Default

function setLanguage(lang) {
    if (!i18nDict[lang]) return;
    currentLang = lang;
    localStorage.setItem('cs_lang', lang);
    applyTranslations();
}

function applyTranslations() {
    const elements = document.querySelectorAll('[data-i18n]');
    elements.forEach(el => {
        const key = el.getAttribute('data-i18n');
        if (i18nDict[currentLang] && i18nDict[currentLang][key]) {
            el.textContent = i18nDict[currentLang][key];
        }
    });
}

async function detectIPAndLocalize() {
    try {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
        if (tz === 'Asia/Kolkata' || tz === 'Asia/Calcutta') {
            userCurrency = 'INR';
            renderAllPricingGrids();
        }
        const res = await fetch('https://ipapi.co/json/');
        const data = await res.json();

        userCurrency = (data && data.country_code === 'IN') ? 'INR' : 'USD';
    } catch (e) {
        // Keep timezone-detected currency or fallback to USD
    }
    updatePricingDisplay(userCurrency);
    renderAllPricingGrids();
}

function updatePricingDisplay(currency) {
    const isYearly = document.getElementById('billing-toggle') && document.getElementById('billing-toggle').checked;
    
    const prices = {
        'USD': {
            'monthly': { starter: '$9', supporter: '$19', professional: '$49', business: '$99' },
            'yearly': { starter: '$99', supporter: '$199', professional: '$499', business: '$999' }
        },
        'INR': {
            'monthly': { starter: '₹750', supporter: '₹1,600', professional: '₹4,100', business: '₹8,300' },
            'yearly': { starter: '₹8,300', supporter: '₹16,600', professional: '₹41,500', business: '₹83,000' }
        }
    };
    
    const term = isYearly ? 'yearly' : 'monthly';
    const activePrices = prices[currency][term];
    
    const updateEl = (id, val) => {
        const el = document.getElementById(id);
        if(el) el.textContent = val;
    };
    
    updateEl('price-starter', activePrices.starter);
    updateEl('price-supporter', activePrices.supporter);
    updateEl('price-pro', activePrices.professional);
    updateEl('price-business', activePrices.business);
}

// Initialize on page load
document.addEventListener('DOMContentLoaded', () => {
    applyTranslations();
    detectIPAndLocalize();
    loadDynamicPlans();
    
    // Hook into billing toggle if it exists
    const toggle = document.getElementById('billing-toggle');
    if (toggle) {
        toggle.addEventListener('change', () => {
            updatePricingDisplay(userCurrency);
        });
    }
});

// ==========================================
// Interactive API Playground Logic
// ==========================================
async function runPlaygroundRequest() {
    const endpoint = document.getElementById('pg-endpoint').value;
    const responseEl = document.getElementById('pg-response');
    const statusEl = document.getElementById('pg-status');
    const btn = document.querySelector('.playground-container button');
    
    // Check if logged in
    const userStr = localStorage.getItem('cs_user');
    if (!userStr) {
        responseEl.textContent = 'Error: You must be logged in to test the API.';
        responseEl.style.color = '#ef4444';
        return;
    }
    
    const user = JSON.parse(userStr);
    const apiKey = user.api_keys && user.api_keys.length > 0 ? user.api_keys[0].key_value : user.api_key;
    
    if (!apiKey) {
        responseEl.textContent = 'Error: No active API key found on your account.';
        responseEl.style.color = '#ef4444';
        return;
    }
    
    btn.disabled = true;
    btn.textContent = 'Loading...';
    responseEl.style.color = '#a5b4fc';
    responseEl.textContent = 'Fetching data...';
    statusEl.textContent = '';
    
    try {
        const start = performance.now();
        const res = await fetch(endpoint, {
            method: 'GET',
            headers: {
                'Authorization': `Bearer ${apiKey}`
            }
        });
        const end = performance.now();
        const data = await res.json();
        
        statusEl.textContent = `${res.status} OK • ${Math.round(end - start)}ms`;
        statusEl.style.color = res.ok ? '#10b981' : '#ef4444';
        
        responseEl.textContent = JSON.stringify(data, null, 2);
        
    } catch (e) {
        statusEl.textContent = 'Failed';
        statusEl.style.color = '#ef4444';
        responseEl.textContent = 'Network Error: Could not connect to API.';
        responseEl.style.color = '#ef4444';
    }
    
    btn.disabled = false;
    btn.textContent = 'Run Request';
}
