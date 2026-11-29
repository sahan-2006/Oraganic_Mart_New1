// ====== DOM ELEMENTS ======
const loginPage = document.getElementById('login-page');
const signupPage = document.getElementById('signup-page');
const showSignupLink = document.getElementById('show-signup');
const showLoginLink = document.getElementById('show-login');
const loginForm = document.getElementById('login-form');
const signupForm = document.getElementById('signup-form');
const resetPasswordSection = document.getElementById('reset-password-section');
const forgotPasswordLinks = document.querySelectorAll('.forgot-password-link');
const backToLoginBtn = document.getElementById('back-to-login');
const successModal = document.getElementById('success-modal');
const resetSuccessModal = document.getElementById('reset-success-modal');

// Feedback System DOM Elements
const marqueeBtn = document.getElementById('feedbackBtnMarquee');
const feedbackModal = document.getElementById('feedbackModal');
const closeModalBtn = document.getElementById('closeModal');
const feedbackForm = document.getElementById('feedbackForm');
const feedbackSuccess = document.getElementById('feedbackSuccess');
const closeSuccessBtn = document.getElementById('closeSuccess');
const messageTextarea = document.getElementById('message');
const charCount = document.getElementById('charCount');
const ratingButtons = document.querySelectorAll('.rating-btn');
const ratingInput = document.getElementById('rating');
const feedbackType = document.getElementById('feedbackType');
const submitBtn = document.getElementById('submitFeedback');

// ====== STATE MANAGEMENT ======
let currentTab = 'username';
let resetStep = 1;
let otpTimer = null;
let otpTimeLeft = 600;
let resetIdentifier = '';
let resetVerificationToken = '';
let isProcessingOrder = false;

// track order id across payment flow so QR and confirmation match
let currentOrderId = null;

let deliveryCharge = null;
let deliveryQuote = null;
let deliveryQuoteFingerprint = '';
let deliveryQuoteRequestId = 0;
let deliveryQuotePending = false;
let deliveryQuotePendingFingerprint = '';
let deliveryQuoteError = '';
let deliveryQuoteRequestPromise = null;
let deliveryQuoteRequestPromiseFingerprint = '';
const MIN_ORDER_SUBTOTAL = 50;

// helper for creating/returning a consistent order id during one checkout session
function ensureOrderId() {
    if (!currentOrderId) {
        currentOrderId = 'OM' + Date.now().toString().slice(-6);
    }
    return currentOrderId;
}

// set the order id text in all known places (UPI panel, confirmation, summaries)
function displayOrderId(id) {
    if (!id) return;
    const selectors = [
        '#order-id',
        '.order-id',
        '.order-value',
        'span.order-value'
    ];
    selectors.forEach(sel => {
        document.querySelectorAll(sel).forEach(el => {
            el.textContent = id;
        });
    });
}

// ====== DELIVERY CHARGE CALCULATION ======
// Haversine formula to calculate distance between two coordinates in KM
function calculateDistance(lat1, lon1, lat2, lon2) {
    const R = 6371; // Earth's radius in KM
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
              Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
              Math.sin(dLon/2) * Math.sin(dLon/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    return R * c;
}

function calculateDeliveryCharge() {
    return deliveryQuote ? Number(deliveryQuote.shippingCost) : null;
}

function getDeliveryQuoteFingerprint(zipCode, couponCode) {
    return JSON.stringify({
        zipCode: String(zipCode || '').trim(),
        products: (window.userData?.cart || []).map(item => ({
            product: String(item.id),
            quantity: Number(item.quantity),
            variantIndex: Math.max(0, Number(item.quantityOption || 1) - 1)
        })),
        couponCode: couponCode || ''
    });
}

function setDeliveryChargeMessage(message) {
    const messageElement = document.getElementById('delivery-charge-message');
    if (messageElement) messageElement.textContent = message;
}

async function updateDeliveryChargeFromAddress(shippingAddress) {
    if (typeof window.quoteCustomerDeliveryCharge !== 'function') {
        throw new Error('Delivery pricing is unavailable. Please try again later.');
    }

    const fingerprint = getDeliveryQuoteFingerprint(shippingAddress?.zipCode, activeCoupon?.code);
    if (deliveryQuote && deliveryQuoteFingerprint === fingerprint) return deliveryCharge;
    if (deliveryQuoteRequestPromise && deliveryQuoteRequestPromiseFingerprint === fingerprint) {
        return deliveryQuoteRequestPromise;
    }

    const requestId = ++deliveryQuoteRequestId;
    deliveryQuotePending = true;
    deliveryQuotePendingFingerprint = fingerprint;
    deliveryQuoteError = '';
    setDeliveryChargeMessage('Calculating delivery charges...');
    setCheckoutQuoteMessage('Calculating delivery and final total...', 'pending');

    const requestPromise = (async () => {
        try {
            const quote = await window.quoteCustomerDeliveryCharge(shippingAddress);
            if (requestId !== deliveryQuoteRequestId) return null;
            const charge = Number(quote?.shippingCost);
            const quoteAmounts = [
                quote?.subtotal,
                quote?.taxAmount,
                quote?.discountAmount,
                quote?.totalAmount
            ].map(Number);
            if (!Number.isFinite(charge) || charge < 0 ||
                quoteAmounts.some(amount => !Number.isFinite(amount) || amount < 0)) {
                throw new Error('The delivery quote response was invalid.');
            }
            deliveryQuote = quote;
            deliveryQuoteFingerprint = fingerprint;
            deliveryCharge = charge;
            updateAllDeliveryDisplays(deliveryCharge);
            const deliveryText = charge === 0 ? 'Free' : `₹${charge.toFixed(2)}`;
            setDeliveryChargeMessage(`${quote.shippingZone || 'Delivery'}: ${deliveryText}`);
            setCheckoutQuoteMessage(
                `${quote.shippingZone || 'Delivery'} charge: ${deliveryText}. Total includes delivery, tax, and discounts.`,
                'success'
            );
            return deliveryCharge;
        } catch (error) {
            if (requestId !== deliveryQuoteRequestId) throw error;
            deliveryQuote = null;
            deliveryQuoteFingerprint = '';
            deliveryCharge = null;
            deliveryQuoteError = error.message || 'Unable to calculate delivery charges.';
            updateAllDeliveryDisplays(null);
            setDeliveryChargeMessage(deliveryQuoteError);
            setCheckoutQuoteMessage(deliveryQuoteError, 'error');
            throw error;
        } finally {
            if (requestId === deliveryQuoteRequestId) {
                deliveryQuotePending = false;
                deliveryQuotePendingFingerprint = '';
                deliveryQuoteRequestPromise = null;
                deliveryQuoteRequestPromiseFingerprint = '';
            }
        }
    })();
    deliveryQuoteRequestPromise = requestPromise;
    deliveryQuoteRequestPromiseFingerprint = fingerprint;
    return requestPromise;
}

function setCheckoutQuoteMessage(message, state) {
    const messageElement = document.getElementById('checkout-quote-message');
    if (!messageElement) return;
    messageElement.textContent = message;
    messageElement.dataset.state = state || '';
}

// Update all delivery charge displays across the application
function updateAllDeliveryDisplays(charge) {
    const deliveryText = charge == null
        ? 'Enter a delivery pincode'
        : Number(charge) === 0 ? 'Free' : `₹${Number(charge).toFixed(2)}`;
    // Update checkout page delivery
    const checkoutDelivery = document.getElementById('checkout-delivery');
    if (checkoutDelivery) {
        checkoutDelivery.textContent = deliveryText;
    }
    
    // Update cart page delivery
    const cartDelivery = document.getElementById('cart-delivery');
    if (cartDelivery) {
        cartDelivery.textContent = deliveryText;
    }
    
    // Update order summary in checkout
    const summaryDelivery = document.querySelector('.checkout-summary .summary-item span:last-child');
    if (summaryDelivery && summaryDelivery.closest('.summary-item')?.querySelector('span:first-child')?.textContent === 'Delivery') {
        summaryDelivery.textContent = deliveryText;
    }
    
    // Update cart totals
    updateCartTotalsWithDelivery(charge);
}

// Update cart totals with new delivery charge
function updateCartTotalsWithDelivery(charge) {
    const totals = calculateCartTotals();
    const delivery = charge == null ? null : charge;
    if (delivery !== null) totals.delivery = delivery;
    const total = delivery === null
        ? null
        : deliveryQuote
            ? Number(deliveryQuote.totalAmount)
            : Math.max(0, totals.subtotal + delivery + totals.tax - totals.couponDiscount);
    
    // Update cart summary
    const cartTotalElement = document.getElementById('cart-total');
    if (cartTotalElement) {
        cartTotalElement.textContent = total === null ? '—' : `₹${total.toFixed(2)}`;
    }
    
    // Update checkout summary
    const checkoutTotalElement = document.getElementById('checkout-total');
    if (checkoutTotalElement) {
        checkoutTotalElement.textContent = deliveryQuote
            ? `₹${Number(deliveryQuote.totalAmount).toFixed(2)}`
            : '—';
    }
}

// Listen for address selection/input changes
function setupDeliveryChargeListener() {
    // Listen for saved address selection in checkout
    const savedAddressesList = document.getElementById('saved-addresses-list');
    if (savedAddressesList) {
        savedAddressesList.addEventListener('change', async function(e) {
            if (e.target && e.target.type === 'radio') {
                const addressId = e.target.value;
                if (addressId !== 'new') {
                    const address = window.userData?.addresses?.find(addr => addr.id == addressId);
                    if (address) {
                        try {
                            await updateDeliveryChargeFromAddress({
                                name: address.fullName || address.name,
                                phone: address.phone,
                                street: address.street,
                                city: address.city,
                                state: address.state,
                                zipCode: address.pincode
                            });
                            updateCheckoutSummary();
                        } catch (error) {
                            console.error('Unable to quote delivery for the selected address:', error);
                        }
                    }
                }
            }
        });
    }
    
    // Listen for new address form submission
    const saveAddressBtn = document.getElementById('save-address-btn');
    if (saveAddressBtn) {
        saveAddressBtn.addEventListener('click', async function() {
            setTimeout(async () => {
                const street = document.getElementById('delivery-address')?.value;
                const city = document.getElementById('delivery-city')?.value;
                const state = document.getElementById('delivery-state')?.value;
                const pincode = document.getElementById('delivery-pincode')?.value;
                
                if (street && city && state && pincode) {
                    try {
                        await updateDeliveryChargeFromAddress({
                            name: document.getElementById('delivery-name')?.value.trim(),
                            phone: document.getElementById('delivery-phone')?.value.trim(),
                            street,
                            city,
                            state,
                            zipCode: pincode
                        });
                        updateCheckoutSummary();
                    } catch (error) {
                        console.error('Unable to quote delivery for the new address:', error);
                    }
                }
            }, 100);
        });
    }
    
    // Listen for manual address entry (if user types address)
    const addressInput = document.getElementById('delivery-address');
    if (addressInput) {
        let debounceTimer;
        addressInput.addEventListener('blur', async function() {
            const city = document.getElementById('delivery-city')?.value;
            const state = document.getElementById('delivery-state')?.value;
            const pincode = document.getElementById('delivery-pincode')?.value;
            
            if (this.value && city && state && pincode) {
                try {
                    await updateDeliveryChargeFromAddress({
                        name: document.getElementById('delivery-name')?.value.trim(),
                        phone: document.getElementById('delivery-phone')?.value.trim(),
                        street: this.value.trim(),
                        city: city.trim(),
                        state: state.trim(),
                        zipCode: pincode.trim()
                    });
                    updateCheckoutSummary();
                } catch (error) {
                    console.error('Unable to quote delivery for the entered address:', error);
                }
            }
        });
    }
}

function getCouponEligibleItems(cart, coupon) {
    const restrictions = coupon.restrictions || {};
    const productIds = (restrictions.productIds || []).map(String);
    const categoryIds = (restrictions.categoryIds || []).map(value => String(value).toLowerCase());
    const categoryNames = (restrictions.categoryNames || []).map(value => String(value).toLowerCase());
    const hasTargeting = productIds.length > 0 || categoryIds.length > 0;
    if (restrictions.applyToAll !== false || !hasTargeting) {
        return cart.filter(item => !restrictions.excludeSale ||
            Number(item.originalPrice || item.price) <= Number(item.price || 0));
    }

    return cart.filter(item => {
        if (restrictions.excludeSale && Number(item.originalPrice || item.price) > Number(item.price || 0)) {
            return false;
        }
        return productIds.includes(String(item.id)) ||
            categoryIds.includes(String(item.categoryId || '').toLowerCase()) ||
            categoryNames.includes(String(item.category || '').toLowerCase());
    });
}

function calculateCouponDiscount(cart, coupon, delivery) {
    const eligibleItems = getCouponEligibleItems(cart, coupon);
    const eligibleQuantity = eligibleItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
    if (eligibleQuantity < Number(coupon.restrictions?.minQuantity || 0)) return 0;

    const eligibleSubtotal = eligibleItems.reduce(
        (sum, item) => sum + (Number(item.price || 0) * Number(item.quantity || 0)),
        0
    );
    let discount = 0;

    if (coupon.type === 'percentage') {
        discount = Math.min((eligibleSubtotal * coupon.discount) / 100, coupon.maxDiscount);
    } else if (coupon.type === 'fixed') {
        discount = Math.min(coupon.discount, coupon.maxDiscount, eligibleSubtotal);
    } else if (coupon.type === 'shipping') {
        discount = delivery;
    } else if (coupon.type === 'bogo') {
        let freeUnits = Math.floor(eligibleQuantity / 2);
        const cheapestFirst = [...eligibleItems].sort((a, b) => Number(a.price || 0) - Number(b.price || 0));
        for (const item of cheapestFirst) {
            const freeFromItem = Math.min(freeUnits, Number(item.quantity || 0));
            discount += freeFromItem * Number(item.price || 0);
            freeUnits -= freeFromItem;
            if (!freeUnits) break;
        }
    }

    if (coupon.type !== 'shipping' && coupon.restrictions?.allowFreeShipping) {
        discount += delivery;
    }
    return discount;
}

function formatCouponValue(coupon) {
    if (coupon.type === 'percentage') return `${Number(coupon.discount)}% off`;
    if (coupon.type === 'fixed') return `₹${Number(coupon.discount).toFixed(2)} off`;
    if (coupon.type === 'shipping') return 'Free shipping';
    if (coupon.type === 'bogo') return 'Buy 1 get 1';
    return 'Discount applied';
}

// Override calculateCartTotals to use dynamic delivery charge
const originalCalculateCartTotals = calculateCartTotals;
function calculateCartTotals() {
    if (!window.userData?.cart || window.userData.cart.length === 0) {
        return {
            subtotal: 0,
            delivery: 0,
            tax: 0,
            couponDiscount: 0,
            total: 0
        };
    }
    
    const subtotal = window.userData.cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
    // Use dynamic delivery charge instead of static calculation
    const delivery = deliveryCharge ?? 0;
    const tax = subtotal * 0.05;
    
    let couponDiscount = 0;
    if (window.activeCoupon) {
        const coupon = window.couponDatabase?.[window.activeCoupon.code];
        if (coupon && subtotal >= Number(coupon.minAmount || 0)) {
            couponDiscount = calculateCouponDiscount(window.userData.cart, coupon, delivery);
        }
    }
    
    const total = Math.max(0, subtotal + delivery + tax - couponDiscount);
    
    return {
        subtotal,
        delivery,
        tax,
        couponDiscount,
        total
    };
}

// ====== INITIALIZATION ======
document.addEventListener('DOMContentLoaded', function() {
    initializeTabs();
    initializePasswordToggles();
    initializeOTPInputs();
    attachEventListeners();
    checkRememberedUser();
    initializeAddressEvents();
    setupDeliveryChargeListener(); // Initialize delivery charge listener
    
    // ===== PAGE MANAGEMENT =====
    const pages = {
        login: document.getElementById('login-page'),
        signup: document.getElementById('signup-page'),
        products: document.getElementById('products-page'),
        profile: document.getElementById('profile-page'),
        cart: document.getElementById('cart-page'),
        checkout: document.getElementById('checkout-page'),
        confirmation: document.getElementById('checkout-page')
    };

    // User Data
    let userData = {
        isLoggedIn: false,
        name: '',
        email: '',
        phone: '',
        avatar: '',
        addresses: [],
        orders: [],
        wishlist: [],
        cart: []
    };
    
    // Make userData accessible globally
    window.userData = userData;
    
    // Product data is populated from the catalog API.
    const productDatabase = Object.create(null);
    window.getCatalogProductById = (id) => productDatabase[String(id)] || null;
    const PRODUCT_API_BASE_URL = resolveProductApiBaseUrl();
    let catalogSearch = '';
    let catalogCategory = '';
    let catalogRequestId = 0;
    let categoryRequestId = 0;
    let catalogCategoriesLoaded = false;
    let productDetailsRequestId = 0;
    let activeCoupon = null;
    let razorpayCheckoutKeyId = null;
    let razorpayScriptPromise = null;
    const couponDatabase = Object.create(null);
    let couponsLoadPromise = null;
    let couponsLoaded = false;
    window.couponDatabase = couponDatabase;
    window.activeCoupon = activeCoupon;

    function resolveProductApiBaseUrl() {
        if (window.API_BASE_URL) {
            const base = String(window.API_BASE_URL).replace(/\/+$/, '');
            return base.endsWith('/api') ? base : `${base}/api`;
        }

        const { protocol, hostname, port } = window.location;
        if (['5500', '5501', '5502', '5503', '8080', '8081'].includes(port)) {
            return `${protocol}//${hostname}:5000/api`;
        }
        return `${window.location.origin}/api`;
    }

    function normalizeCoupon(rawCoupon) {
        if (!rawCoupon || typeof rawCoupon !== 'object') return null;

        const code = String(rawCoupon.code ?? rawCoupon.couponCode ?? rawCoupon.coupon_code ?? '')
            .trim()
            .toUpperCase()
            .replace(/[\s_-]+/g, '');
        const status = String(rawCoupon.status ?? '').toLowerCase();
        if (!code || rawCoupon.isActive === false || rawCoupon.active === false ||
            ['inactive', 'disabled', 'expired'].includes(status)) {
            return null;
        }

        const rawType = String(rawCoupon.type ?? rawCoupon.discountType ?? rawCoupon.discount_type ?? '')
            .toLowerCase()
            .replace(/[\s-]+/g, '_');
        const type = ['percentage', 'percent'].includes(rawType)
            ? 'percentage'
            : ['fixed', 'flat', 'amount'].includes(rawType)
                ? 'fixed'
                : ['shipping', 'free_shipping', 'freeshipping'].includes(rawType)
                    ? 'shipping'
                    : rawType === 'bogo'
                        ? 'bogo'
                    : null;
        if (!type) return null;

        const discount = Number(rawCoupon.discount ?? rawCoupon.discountValue ?? rawCoupon.discount_value ?? rawCoupon.discountPercentage ?? rawCoupon.value ?? 0);
        const minAmount = Number(rawCoupon.minAmount ?? rawCoupon.minOrderAmount ?? rawCoupon.minimumAmount ?? rawCoupon.minimumOrderAmount ?? rawCoupon.minimumPurchase ?? rawCoupon.min_order_amount ?? rawCoupon.restrictions?.minSpend ?? 0);
        const maxDiscountValue = rawCoupon.maxDiscount ?? rawCoupon.maxDiscountAmount ?? rawCoupon.maximumDiscount ?? rawCoupon.max_discount;
        const maxDiscount = maxDiscountValue == null
            ? (type === 'fixed' ? discount : Number.POSITIVE_INFINITY)
            : Number(maxDiscountValue);
        const startDate = rawCoupon.startDate ? new Date(rawCoupon.startDate) : null;
        const validUntil = rawCoupon.validUntil ? new Date(rawCoupon.validUntil) : null;
        const now = new Date();
        if (!Number.isFinite(discount) || discount < 0 ||
            !Number.isFinite(minAmount) || minAmount < 0 ||
            Number.isNaN(maxDiscount) || maxDiscount < 0 ||
            (startDate && !Number.isNaN(startDate.getTime()) && startDate > now) ||
            (validUntil && !Number.isNaN(validUntil.getTime()) && validUntil < now) ||
            (Number(rawCoupon.restrictions?.usageLimit) > 0 &&
                Number(rawCoupon.usageCount || 0) >= Number(rawCoupon.restrictions.usageLimit))) {
            return null;
        }

        return {
            code,
            type,
            discount,
            minAmount,
            maxDiscount,
            description: String(rawCoupon.description ?? rawCoupon.title ?? rawCoupon.name ?? ''),
            restrictions: {
                applyToAll: rawCoupon.restrictions?.applyToAll !== false,
                productIds: rawCoupon.restrictions?.productIds || [],
                categoryIds: rawCoupon.restrictions?.categoryIds || [],
                categoryNames: rawCoupon.restrictions?.categoryNames || [],
                minQuantity: Number(rawCoupon.restrictions?.minQuantity || 0),
                allowFreeShipping: Boolean(rawCoupon.restrictions?.allowFreeShipping),
                excludeSale: Boolean(rawCoupon.restrictions?.excludeSale),
                customerType: rawCoupon.restrictions?.customerType || 'all'
            }
        };
    }

    async function loadCoupons(forceRefresh = false) {
        if (couponsLoadPromise) {
            const pendingLoad = couponsLoadPromise;
            await pendingLoad;
            if (!forceRefresh) return;
        }
        if (couponsLoaded && !forceRefresh) return;

        const request = (async function() {
            const response = await fetch(`${PRODUCT_API_BASE_URL}/coupons/public`, { cache: 'no-store' });
            const result = await response.json();
            if (!response.ok || result.success === false) {
                throw new Error(result.message || `Unable to load coupons (${response.status})`);
            }

            const coupons = Array.isArray(result)
                ? result
                : Array.isArray(result.data)
                    ? result.data
                    : Array.isArray(result.coupons)
                        ? result.coupons
                        : Array.isArray(result.data?.coupons)
                            ? result.data.coupons
                            : null;
            if (!coupons) {
                throw new Error('Coupon API returned an unsupported response.');
            }

            Object.keys(couponDatabase).forEach(code => delete couponDatabase[code]);
            coupons.forEach(rawCoupon => {
                const coupon = normalizeCoupon(rawCoupon);
                if (coupon) couponDatabase[coupon.code] = coupon;
            });
            couponsLoaded = true;
            renderAvailableCouponOptions();
        })();

        couponsLoadPromise = request;
        try {
            await request;
        } finally {
            if (couponsLoadPromise === request) couponsLoadPromise = null;
        }
    }

    function renderAvailableCouponOptions() {
        const optionsContainer = document.getElementById('available-coupon-codes');
        if (optionsContainer) {
            optionsContainer.replaceChildren();
            Object.values(couponDatabase).forEach(coupon => {
                const option = document.createElement('option');
                option.value = coupon.code;
                option.label = coupon.description;
                optionsContainer.appendChild(option);
            });
        }

        const availability = document.getElementById('coupon-availability');
        if (availability) {
            const codes = Object.keys(couponDatabase);
            availability.textContent = codes.length
                ? `Available coupons: ${codes.join(', ')}`
                : 'No active coupons are available right now.';
        }
    }

    function catalogImageUrl(imagePath) {
        if (!imagePath) return './image.png';
        try {
            const apiOrigin = PRODUCT_API_BASE_URL.replace(/\/api\/?$/, '');
            return new URL(String(imagePath), `${apiOrigin}/`).href;
        } catch (error) {
            console.error('Unable to resolve catalog image URL:', error);
            return './image.png';
        }
    }

    async function loadCatalogCategories() {
        const grid = document.getElementById('categories-grid');
        if (!grid) return;
        const requestId = ++categoryRequestId;
        grid.replaceChildren();
        const loading = document.createElement('p');
        loading.className = 'catalog-message';
        loading.setAttribute('role', 'status');
        loading.textContent = 'Loading categories...';
        grid.appendChild(loading);

        try {
            const response = await fetch(`${PRODUCT_API_BASE_URL}/categories/public`, { cache: 'no-store' });
            const result = await response.json();
            if (!response.ok || result.success === false) {
                throw new Error(result.message || `Unable to load categories (${response.status})`);
            }
            if (!Array.isArray(result.data)) {
                throw new Error('The categories API returned an invalid response.');
            }
            if (requestId !== categoryRequestId) return;
            catalogCategoriesLoaded = true;

            if (!result.data.length) {
                const empty = document.createElement('p');
                empty.className = 'catalog-message';
                empty.setAttribute('role', 'status');
                empty.textContent = 'No categories are available right now.';
                grid.replaceChildren(empty);
                return;
            }

            const fragment = document.createDocumentFragment();
            result.data.forEach((category) => {
                const card = document.createElement('button');
                card.type = 'button';
                card.className = 'category-card';
                card.dataset.categoryName = String(category.name || '');
                card.dataset.categorySlug = String(category.slug || '');
                card.setAttribute('aria-label', `Shop ${category.name || 'category'}`);

                const image = document.createElement('img');
                image.src = catalogImageUrl(category.image);
                image.alt = category.name || 'Product category';
                image.loading = 'lazy';
                image.onerror = function() {
                    this.onerror = null;
                    this.src = './image.png';
                };
                card.appendChild(image);

                const overlay = document.createElement('div');
                overlay.className = 'category-overlay';
                const title = document.createElement('h3');
                title.textContent = category.name || 'Category';
                overlay.appendChild(title);
                if (category.description) {
                    const description = document.createElement('p');
                    description.textContent = category.description;
                    overlay.appendChild(description);
                }
                card.appendChild(overlay);
                fragment.appendChild(card);
            });
            grid.replaceChildren(fragment);
        } catch (error) {
            console.error('Unable to load storefront categories:', error);
            if (requestId !== categoryRequestId) return;
            const message = document.createElement('p');
            message.className = 'catalog-message catalog-error';
            message.setAttribute('role', 'alert');
            message.textContent = error.message || 'Unable to load categories. Please try again.';
            const retry = document.createElement('button');
            retry.type = 'button';
            retry.className = 'catalog-retry-btn';
            retry.textContent = 'Try again';
            retry.addEventListener('click', loadCatalogCategories);
            grid.replaceChildren(message, retry);
        }
    }

    function normalizeCatalogProduct(rawProduct) {
        const id = String(rawProduct.id || rawProduct._id || '');
        if (!id) return null;

        const variants = Array.isArray(rawProduct.variants)
            ? rawProduct.variants
            : Array.isArray(rawProduct.units)
                ? rawProduct.units
                    .map(unit => typeof unit === 'string' ? { label: unit } : unit)
                    .filter(unit => unit && typeof unit === 'object')
                : [];
        const prices = {};
        const originalPrices = {};
        const discounts = {};
        const weights = {};
        const stockByOption = {};
        const options = variants.length ? variants : [rawProduct];

        options.forEach((variant, index) => {
            const key = String(index + 1);
            const originalPrice = Number(variant.price ?? rawProduct.price ?? 0);
            const optionSalePrice = variants.length ? variant.salePrice : rawProduct.salePrice;
            const salePrice = Number(optionSalePrice ?? originalPrice);
            prices[key] = salePrice;
            originalPrices[key] = originalPrice;
            discounts[key] = originalPrice > salePrice
                ? Math.round((1 - salePrice / originalPrice) * 100)
                : 0;
            const explicitLabel = [variant.label, variant.displayName, variant.size, variant.weight]
                .find(value => value != null && String(value).trim());
            const amount = variant.quantity ?? variant.amount ?? variant.value;
            const unit = variant.unit ?? rawProduct.unit ?? rawProduct.weightUnit ?? rawProduct.weight;
            const amountText = amount == null ? '' : String(amount).trim();
            const unitText = unit == null ? '' : String(unit).trim();
            const optionLabel = amountText && unitText
                ? `${amountText}${amountText.toLowerCase().endsWith(unitText.toLowerCase()) ? '' : unitText}`
                : unitText;
            weights[key] = String(
                explicitLabel ?? (optionLabel || '1 item')
            );
            stockByOption[key] = Number(variant.stock ?? rawProduct.stock ?? 0);
        });

        const image = rawProduct.image || (Array.isArray(rawProduct.images) ? rawProduct.images[0] : '') || '';
        const rating = Number(
            rawProduct.rating ??
            rawProduct.averageRating ??
            rawProduct.average_rating ??
            rawProduct.ratingsAverage ??
            0
        );
        const reviewCount = Number(
            rawProduct.reviewCount ??
            rawProduct.reviewsCount ??
            rawProduct.numReviews ??
            rawProduct.totalReviews ??
            rawProduct.ratingsQuantity ??
            (typeof rawProduct.reviews === 'number' ? rawProduct.reviews : 0)
        );
        return {
            ...rawProduct,
            id,
            name: String(rawProduct.name || 'Unnamed product'),
            category: String(rawProduct.category || 'Other'),
            description: String(rawProduct.description || ''),
            price: Number(rawProduct.price || 0),
            originalPrice: originalPrices['1'],
            prices,
            originalPrices,
            discounts,
            weight: weights,
            stockByOption,
            image,
            stock: Number(rawProduct.stock || 0),
            rating: Number.isFinite(rating) ? rating : 0,
            reviews: Number.isFinite(reviewCount) ? reviewCount : 0,
            organicCertified: Boolean(rawProduct.organicCertified)
        };
    }

    function catalogPrice(product, option = '1') {
        return Number(product.prices[option] ?? product.prices['1'] ?? product.price ?? 0);
    }

    function formatCatalogPrice(price) {
        return `₹${Number(price || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
    }

    async function fetchCatalogPage(page) {
        const params = new URLSearchParams({
            page: String(page),
            limit: '100',
            sort: 'latest'
        });
        if (catalogSearch) params.set('search', catalogSearch);
        if (catalogCategory) params.set('category', catalogCategory);

        const response = await fetch(`${PRODUCT_API_BASE_URL}/products?${params.toString()}`, { cache: 'no-store' });
        const result = await response.json();
        if (!response.ok || result.success === false) {
            throw new Error(result.message || `Unable to load products (${response.status})`);
        }
        if (!Array.isArray(result.data)) {
            throw new Error('The products API returned an invalid response.');
        }
        return result;
    }

    function setCatalogMessage(message, isError = false) {
        const grid = document.getElementById('products-grid');
        if (!grid) return;
        grid.replaceChildren();
        const text = document.createElement('p');
        text.className = `catalog-message${isError ? ' catalog-error' : ''}`;
        text.setAttribute('role', isError ? 'alert' : 'status');
        text.textContent = message;
        grid.appendChild(text);

        if (isError) {
            const retry = document.createElement('button');
            retry.type = 'button';
            retry.className = 'catalog-retry-btn';
            retry.textContent = 'Try again';
            retry.addEventListener('click', loadCatalogProducts);
            grid.appendChild(retry);
        }
    }

    function updateCategoryClearButton() {
        const clearCategoryFilter = document.getElementById('clearCategoryFilter');
        if (clearCategoryFilter) {
            clearCategoryFilter.style.display = catalogCategory ? 'inline-block' : 'none';
        }
    }

    function productMatchesCategory(product) {
        if (!catalogCategory) return true;
        const productCategory = String(product.category || '').trim().toLowerCase();
        const selectedCard = Array.from(document.querySelectorAll('#categories-grid .category-card'))
            .find((card) =>
                String(card.dataset.categorySlug || '').toLowerCase() === catalogCategory.toLowerCase() ||
                String(card.dataset.categoryName || '').toLowerCase() === catalogCategory.toLowerCase()
            );
        if (!selectedCard) return productCategory === catalogCategory.toLowerCase();

        const categoryName = String(selectedCard.dataset.categoryName || '').trim().toLowerCase();
        const categorySlug = String(selectedCard.dataset.categorySlug || '').trim().toLowerCase();
        return productCategory === categoryName || productCategory === categorySlug;
    }

    function renderCatalogProduct(product) {
        const defaultStock = Number(product.stockByOption['1'] ?? product.stock);
        const card = document.createElement('article');
        card.className = 'product-card';
        card.dataset.productId = product.id;

        const badge = document.createElement('div');
        badge.className = 'product-badge';
        badge.textContent = product.organicCertified ? 'Organic' : 'Fresh';
        card.appendChild(badge);

        const imageFrame = document.createElement('button');
        imageFrame.type = 'button';
        imageFrame.className = 'product-image product-details-btn';
        imageFrame.dataset.productId = product.id;
        imageFrame.setAttribute('aria-label', `View ${product.name} details`);
        const image = document.createElement('img');
        image.src = catalogImageUrl(product.image);
        image.alt = product.name;
        image.loading = 'lazy';
        image.onerror = function() {
            this.onerror = null;
            this.src = './image.png';
        };
        imageFrame.appendChild(image);
        card.appendChild(imageFrame);

        const info = document.createElement('div');
        info.className = 'product-info';

        const category = document.createElement('div');
        category.className = 'product-category';
        category.textContent = product.category;
        info.appendChild(category);

        const title = document.createElement('h3');
        title.className = 'product-title';
        title.textContent = product.name;
        info.appendChild(title);

        const quantitySection = document.createElement('div');
        quantitySection.className = 'quantity-section';
        const quantityLabel = document.createElement('label');
        quantityLabel.textContent = 'Quantity:';
        const quantitySelect = document.createElement('select');
        quantitySelect.className = 'quantity-select';
        quantitySelect.dataset.productId = product.id;
        Object.entries(product.weight).forEach(([key, weight]) => {
            const option = document.createElement('option');
            option.value = key;
            option.textContent = weight;
            quantitySelect.appendChild(option);
        });
        quantitySelect.addEventListener('change', function() {
            updateProductPrice(this);
        });
        quantitySection.append(quantityLabel, quantitySelect);
        info.appendChild(quantitySection);

        const priceBlock = document.createElement('div');
        priceBlock.className = 'product-price';
        const currentPrice = document.createElement('span');
        currentPrice.className = 'current-price';
        currentPrice.textContent = formatCatalogPrice(catalogPrice(product));
        priceBlock.appendChild(currentPrice);

        const originalPrice = document.createElement('span');
        originalPrice.className = 'original-price';
        originalPrice.textContent = formatCatalogPrice(product.originalPrices['1']);
        originalPrice.hidden = !product.discounts['1'];
        priceBlock.appendChild(originalPrice);

        const discount = document.createElement('span');
        discount.className = 'discount';
        discount.textContent = `${product.discounts['1']}% off`;
        discount.hidden = !product.discounts['1'];
        priceBlock.appendChild(discount);
        info.appendChild(priceBlock);

        const productMeta = document.createElement('div');
        productMeta.className = 'product-meta';
        const rating = document.createElement('div');
        rating.className = 'product-rating';
        rating.setAttribute('aria-label', `Rated ${product.rating} out of 5`);
        const stars = document.createElement('span');
        stars.className = 'product-rating-stars';
        stars.setAttribute('aria-hidden', 'true');
        const ratingValue = Math.max(0, Math.min(5, Number(product.rating) || 0));
        for (let star = 1; star <= 5; star += 1) {
            const icon = document.createElement('i');
            icon.className = ratingValue >= star
                ? 'fas fa-star'
                : ratingValue >= star - 0.5
                    ? 'fas fa-star-half-alt'
                    : 'far fa-star';
            stars.appendChild(icon);
        }
        rating.appendChild(stars);
        const reviewCount = document.createElement('span');
        reviewCount.textContent = product.reviews ? `(${product.reviews})` : '(No reviews)';
        rating.appendChild(reviewCount);
        productMeta.appendChild(rating);

        info.appendChild(productMeta);

        const addButton = document.createElement('button');
        addButton.type = 'button';
        addButton.className = 'add-to-cart';
        addButton.dataset.productId = product.id;
        addButton.textContent = defaultStock > 0 ? 'Add to Cart' : 'Out of Stock';
        addButton.disabled = defaultStock <= 0;
        info.appendChild(addButton);

        card.appendChild(info);
        return card;
    }

    function renderCatalogProducts(products) {
        const grid = document.getElementById('products-grid');
        if (!grid) return;
        grid.replaceChildren();

        const categoryProducts = products.filter(productMatchesCategory);
        if (!categoryProducts.length) {
            setCatalogMessage(catalogSearch || catalogCategory
                ? 'No products match your search or filters.'
                : 'No products are available right now.');
            return;
        }

        const categoryOrder = new Map();
        const categoryLabels = new Map();
        document.querySelectorAll('#categories-grid .category-card').forEach((card, index) => {
            const categoryName = String(card.dataset.categoryName || '').trim();
            [categoryName, card.dataset.categorySlug]
                .filter(Boolean)
                .forEach((value) => {
                    const key = String(value).trim().toLowerCase();
                    categoryOrder.set(key, index);
                    if (categoryName) categoryLabels.set(key, categoryName);
                });
        });
        const groups = new Map();
        categoryProducts.forEach((product, index) => {
            const name = String(product.category || 'Other').trim() || 'Other';
            const key = name.toLowerCase();
            if (!groups.has(key)) {
                groups.set(key, { name, key, firstIndex: index, products: [] });
            }
            groups.get(key).products.push(product);
        });
        const orderedGroups = Array.from(groups.values()).sort((left, right) => {
            const leftOrder = categoryOrder.get(left.key) ?? Number.MAX_SAFE_INTEGER;
            const rightOrder = categoryOrder.get(right.key) ?? Number.MAX_SAFE_INTEGER;
            return leftOrder - rightOrder || left.firstIndex - right.firstIndex;
        });

        const fragment = document.createDocumentFragment();
        orderedGroups.forEach((group) => {
            const section = document.createElement('section');
            section.className = 'catalog-category-group';

            const heading = document.createElement('div');
            heading.className = 'section-title catalog-category-heading';
            const title = document.createElement('h2');
            const categoryName = categoryLabels.get(group.key) || group.name;
            title.textContent = /^fresh organic\b/i.test(categoryName)
                ? categoryName
                : `Fresh Organic ${categoryName}`;
            heading.appendChild(title);
            section.appendChild(heading);

            const productGrid = document.createElement('div');
            productGrid.className = 'products-grid';
            group.products.forEach((product) => productGrid.appendChild(renderCatalogProduct(product)));
            section.appendChild(productGrid);
            fragment.appendChild(section);
        });
        grid.appendChild(fragment);

    }

    async function loadCatalogProducts() {
        const requestId = ++catalogRequestId;
        updateCategoryClearButton();
        setCatalogMessage('Loading products...');
        try {
            const firstPage = await fetchCatalogPage(1);
            const pageCount = Math.max(1, Number(firstPage.pagination?.pages || 1));
            const remainingPages = await Promise.all(
                Array.from({ length: pageCount - 1 }, (_, index) => fetchCatalogPage(index + 2))
            );
            if (requestId !== catalogRequestId) return;

            const items = [firstPage, ...remainingPages].flatMap((page) => page.data);
            Object.keys(productDatabase).forEach((id) => delete productDatabase[id]);
            const products = items.map(normalizeCatalogProduct).filter(Boolean);
            products.forEach((product) => {
                productDatabase[product.id] = product;
            });
            populateReviewProductOptions(products);
            renderCatalogProducts(products);
            if (typeof window.refreshReviewProductDetails === 'function') {
                window.refreshReviewProductDetails();
            }
            if (pages.cart && pages.cart.classList.contains('active')) {
                renderCart();
            }
        } catch (error) {
            console.error('Unable to load storefront products:', error);
            if (requestId === catalogRequestId) {
                setCatalogMessage(error.message || 'Unable to load products. Please try again.', true);
            }
        }
    }

    function initializeProductCatalog() {
        window.refreshProductCatalog = loadCatalogProducts;
        setupProductFilters();
        let focusRefreshTimer = null;
        const refreshVisibleCatalog = () => {
            const productsPage = document.getElementById('products-page');
            if (document.hidden || !productsPage?.classList.contains('active')) return;
            clearTimeout(focusRefreshTimer);
            focusRefreshTimer = setTimeout(() => {
                loadCatalogProducts();
                loadCatalogCategories();
            }, 250);
        };
        window.addEventListener('focus', refreshVisibleCatalog);
        document.addEventListener('visibilitychange', refreshVisibleCatalog);

        loadCatalogProducts();
    }

    async function showProductDetails(productId) {
        if (!productId) return;
        const modal = document.getElementById('product-details-modal');
        if (!modal) return;
        const requestId = ++productDetailsRequestId;
        modal.classList.add('active');

        const title = modal.querySelector('#product-details-title');
        const description = modal.querySelector('.product-details-description');
        const category = modal.querySelector('.product-details-category');
        const price = modal.querySelector('.product-details-price');
        const stock = modal.querySelector('.product-details-stock');
        const image = modal.querySelector('.product-details-image');
        const addButton = modal.querySelector('.product-details-add');
        if (title) title.textContent = 'Loading product details...';
        if (description) description.textContent = '';
        if (addButton) addButton.disabled = true;

        try {
            const response = await fetch(`${PRODUCT_API_BASE_URL}/products/${encodeURIComponent(productId)}`, { cache: 'no-store' });
            const result = await response.json();
            if (requestId !== productDetailsRequestId) return;
            if (!response.ok || result.success === false || !result.data) {
                throw new Error(result.message || 'Unable to load product details.');
            }

            const product = normalizeCatalogProduct(result.data);
            if (!product) throw new Error('The product details response was invalid.');
            productDatabase[product.id] = product;
            if (title) title.textContent = product.name;
            if (description) description.textContent = product.description || 'No description available.';
            if (category) category.textContent = product.category;
            if (price) price.textContent = formatCatalogPrice(catalogPrice(product));
            const availableStock = Number(product.stockByOption['1'] ?? product.stock);
            if (stock) stock.textContent = availableStock > 0 ? `In stock (${availableStock})` : 'Out of stock';
            if (image) {
                image.src = catalogImageUrl(product.image);
                image.alt = product.name;
                image.hidden = false;
            }
            if (addButton) {
                addButton.dataset.productId = product.id;
                addButton.disabled = availableStock <= 0;
            }
        } catch (error) {
            if (requestId !== productDetailsRequestId) return;
            console.error('Unable to load product details:', error);
            if (title) title.textContent = 'Product details unavailable';
            if (description) description.textContent = error.message || 'Please try again.';
            if (image) image.hidden = true;
        }
    }

    // ===== REVIEWS SECTION DATA =====
    let userReviews = [];
    
    let currentEditReviewId = null;

    // ===== ADDRESS SYNCHRONIZATION =====
    function syncAddressesToCheckout() {
        console.log('Synchronizing addresses to checkout...');
        
        if (pages.checkout && pages.checkout.classList.contains('active')) {
            renderCheckoutAddresses();
            
            const savedAddressesContainer = document.getElementById('saved-addresses-container');
            if (savedAddressesContainer && userData.addresses && userData.addresses.length > 0) {
                savedAddressesContainer.innerHTML = '';
                
                userData.addresses.forEach((address, index) => {
                    const addressItem = createAddressElement(address);
                    savedAddressesContainer.appendChild(addressItem);
                });
                
                const addNewAddressItem = document.createElement('div');
                addNewAddressItem.className = 'saved-address-item add-new-item';
                addNewAddressItem.innerHTML = `
                    <input type="radio" id="address-new" name="saved-address" value="new">
                    <label for="address-new">
                        <div class="address-content">
                            <strong style="color: #4CAF50;">+ Add New Address</strong>
                            <p style="color: #666; margin-top: 5px;">Click to enter a new delivery address</p>
                        </div>
                    </label>
                `;
                
                savedAddressesContainer.appendChild(addNewAddressItem);
                
                const defaultAddress = userData.addresses.find(addr => addr.default);
                if (defaultAddress) {
                    const defaultRadio = document.getElementById(`address-${defaultAddress.id}`);
                    if (defaultRadio) {
                        defaultRadio.checked = true;
                        const addressForm = document.getElementById('address-form');
                        if (addressForm) addressForm.style.display = 'none';
                    }
                }
                
                attachAddressEventListeners();
            }
        }
    }

    function createAddressElement(address) {
        const addressItem = document.createElement('div');
        addressItem.className = 'saved-address-item';
        
        addressItem.innerHTML = `
            <input type="radio" id="address-${escapeHtml(String(address.id))}" name="saved-address" value="${escapeHtml(String(address.id))}">
            <label for="address-${escapeHtml(String(address.id))}">
                <div class="address-content">
                    <strong>${escapeHtml(String(address.name || 'Address'))} ${address.default ? '<span style="color: #4CAF50; font-size: 12px; margin-left: 8px;">(Default)</span>' : ''}</strong><br>
                    ${escapeHtml(String(address.street || ''))}<br>
                    ${escapeHtml(String(address.city || ''))}, ${escapeHtml(String(address.state || ''))} - ${escapeHtml(String(address.pincode || ''))}<br>
                    Phone: ${escapeHtml(String(address.phone || ''))}
                </div>
                <button type="button" class="btn-edit-address" data-address-id="${escapeHtml(String(address.id))}">Edit</button>
            </label>
        `;
        
        return addressItem;
    }

    function attachAddressEventListeners() {
        document.querySelectorAll('input[name="saved-address"]').forEach(radio => {
            radio.addEventListener('change', function() {
                const addressForm = document.getElementById('address-form');
                if (this.value === 'new') {
                    if (addressForm) addressForm.style.display = 'block';
                } else {
                    if (addressForm) addressForm.style.display = 'none';
                }
            });
        });
        
        document.querySelectorAll('.btn-edit-address').forEach(btn => {
            btn.addEventListener('click', function(e) {
                e.preventDefault();
                e.stopPropagation();
                const addressId = parseInt(this.getAttribute('data-address-id'));
                editAddress(addressId);
            });
        });
    }

    // ===== INFO PAGES INITIALIZATION =====
    function initializeInfoPages() {
        console.log('Initializing info pages...');
        
        // Hide all info pages initially
        document.querySelectorAll('.info-page').forEach(page => {
            page.style.display = 'none';
        });
        
        // Setup footer links for info pages
        setupInfoPageLinks();
        
        // Initialize FAQ functionality
        initializeFAQ();
    }

    // ===== SETUP INFO PAGE LINKS =====
    function setupInfoPageLinks() {
        const bindInfoLinks = (selectors, label, pageId) => {
            const links = Array.from(document.querySelectorAll(selectors));
            document.querySelectorAll('.footer-col ul li a').forEach((link) => {
                if (link.textContent.trim().includes(label)) links.push(link);
            });
            [...new Set(links)].forEach((link) => {
                link.addEventListener('click', function(e) {
                    e.preventDefault();
                    showInfoPage(pageId);
                });
            });
        };

        bindInfoLinks('a[href="#delivery-info"]', 'Delivery Information', 'delivery-info-page');
        bindInfoLinks('a[href="#faqs"], .faq-link', 'FAQs', 'faqs-page');
    }

    // ===== SHOW INFO PAGE =====
    window.showInfoPage = function(pageId) {
        console.log('Showing info page:', pageId);
        
        // Hide all main pages
        Object.keys(pages).forEach(key => {
            if (pages[key]) {
                pages[key].style.display = 'none';
                pages[key].classList.remove('active');
            }
        });
        
        // Hide all info pages
        document.querySelectorAll('.info-page').forEach(page => {
            page.style.display = 'none';
        });
        
        // Show selected info page
        const infoPage = document.getElementById(pageId);
        if (infoPage) {
            infoPage.style.display = 'block';
            infoPage.scrollIntoView({ behavior: 'smooth' });
            
            // If it's the FAQs page, initialize FAQ search
            if (pageId === 'faqs-page') {
                setTimeout(() => {
                    initializeFAQ();
                }, 100);
            }
        }
    };

    // ===== SETUP INFO PAGE BUTTONS =====
    function setupInfoPageButtons() {
        // Setup back buttons on info pages
        document.querySelectorAll('.info-page .btn-back, .info-page .btn-secondary, .info-page .btn-primary[onclick*="goBack"]').forEach(btn => {
            btn.addEventListener('click', function(e) {
                e.preventDefault();
                showPage('products');
            });
        });
        
        // Setup continue shopping buttons on info pages
        document.querySelectorAll('.info-page .btn-primary[onclick*="showPage"], .info-page .btn-primary[onclick*="Continue Shopping"]').forEach(btn => {
            btn.addEventListener('click', function(e) {
                e.preventDefault();
                showPage('products');
            });
        });
    }

    // ===== FAQ FUNCTIONALITY =====
    function initializeFAQ() {
        console.log('Initializing FAQ accordion...');
        
        // Toggle FAQ accordion
        window.toggleFAQ = function(element) {
            const faqItem = element.closest('.faq-item');
            if (faqItem) {
                faqItem.classList.toggle('active');
                
                // Close other open FAQs
                const otherItems = document.querySelectorAll('.faq-item.active');
                otherItems.forEach(item => {
                    if (item !== faqItem) {
                        item.classList.remove('active');
                    }
                });
            }
        };

        // Search FAQs
        window.searchFAQs = function() {
            const searchTerm = document.getElementById('faqSearch')?.value.toLowerCase() || '';
            const faqItems = document.querySelectorAll('.faq-item');
            
            faqItems.forEach(item => {
                const question = item.querySelector('.faq-question h3')?.textContent.toLowerCase() || '';
                const answer = item.querySelector('.answer-content')?.textContent.toLowerCase() || '';
                
                if (question.includes(searchTerm) || answer.includes(searchTerm) || searchTerm === '') {
                    item.style.display = 'block';
                } else {
                    item.style.display = 'none';
                }
            });
        };

        // Filter FAQs by Category
        const categoryBtns = document.querySelectorAll('.faq-categories .category-btn');
        categoryBtns.forEach(btn => {
            btn.addEventListener('click', function(e) {
                e.preventDefault();
                
                // Remove active class from all buttons
                categoryBtns.forEach(b => b.classList.remove('active'));
                // Add active class to clicked button
                this.classList.add('active');
                
                const category = this.getAttribute('data-category');
                const faqItems = document.querySelectorAll('.faq-item');
                
                faqItems.forEach(item => {
                    if (category === 'all' || item.getAttribute('data-category') === category) {
                        item.style.display = 'block';
                    } else {
                        item.style.display = 'none';
                    }
                });
            });
        });
    }

    // ===== GO BACK FUNCTION =====
    window.goBack = function() {
        showPage('products');
    };

    // Initialize the application
    function init() {
        console.log('Initializing Organic Mart...');
        
        // First, ensure only one page is active
        initializePages();
        
        // Prevent scrolling on login page only
        preventLoginPageScroll();
        
        // Load data and setup
        loadUserData();
        loadRazorpayAvailability();
        setupEventListeners();
        loadCoupons().catch(error => {
            console.error('Unable to load admin coupons:', error);
        });
        checkLoginStatus();
        addToastStyles();
        addNotificationStyles();
        addScrollFixStyles();
        initializeInfoPages();
        setupLegalLinks();
        window.addEventListener('organicmart:checkout-address-saved', function() {
            if (!window.returnToCheckoutAfterAddressSave) return;
            window.returnToCheckoutAfterAddressSave = false;
            showPage('checkout');
        });
        initializeCategoryFilters();
        setupInfoPageButtons();
        setupConfirmationButtons();
        addOrderPanelStyles(); // Add styles for the order details panel
        
        console.log('Initialization complete');
    }

    // ===== CATEGORY FILTERS =====
    function initializeCategoryFilters() {
        const clearCategoryFilter = document.getElementById('clearCategoryFilter');
        if (clearCategoryFilter && !clearCategoryFilter.dataset.categoryBound) {
            clearCategoryFilter.dataset.categoryBound = 'true';
            clearCategoryFilter.addEventListener('click', function() {
                catalogCategory = '';
                loadCatalogProducts();
            });
        }
        if (!catalogCategoriesLoaded) loadCatalogCategories();
    }

    function addCategoryFilterStyles() {
        if (!document.querySelector('#category-filter-styles')) {
            const style = document.createElement('style');
            style.id = 'category-filter-styles';
            style.textContent = `
               
            `;
            document.head.appendChild(style);
        }
    }

    addCategoryFilterStyles();

    // ===== FIXED SEARCH FUNCTION - HIDES CATEGORY HEADINGS =====
    function searchProducts(query) {
        catalogSearch = String(query || '').trim();
        loadCatalogProducts();
    }
    function filterCategories(selectedCategory) {
        catalogCategory = String(selectedCategory || '').trim();
        loadCatalogProducts();
    }
    // ====== TAB MANAGEMENT ======
    function initializeTabs() {
        const tabBtns = document.querySelectorAll('.tab-btn');
        const tabContents = document.querySelectorAll('.tab-content');
        
        tabBtns.forEach(btn => {
            const newBtn = btn.cloneNode(true);
            btn.parentNode.replaceChild(newBtn, btn);
        });
        
        document.querySelectorAll('.tab-btn').forEach(btn => {
            btn.addEventListener('click', function() {
                const tabName = this.getAttribute('data-tab');
                switchTab(tabName);
            });
        });
        
        switchTab('username');
    }

    function switchTab(tabName) {
        currentTab = tabName;
        
        document.querySelectorAll('.tab-btn').forEach(btn => {
            btn.classList.remove('active');
            if (btn.getAttribute('data-tab') === tabName) {
                btn.classList.add('active');
            }
        });
        
        document.querySelectorAll('.tab-content').forEach(content => {
            content.classList.remove('active');
            if (content.id === `${tabName}-tab`) {
                content.classList.add('active');
            }
        });
        
        clearErrors();
    }

    // ====== PASSWORD VISIBILITY TOGGLE ======
    function initializePasswordToggles() {
        const passwordToggles = document.querySelectorAll('.password-toggle');
        
        passwordToggles.forEach(toggle => {
            toggle.addEventListener('click', function() {
                const targetId = this.getAttribute('data-target');
                const passwordInput = document.getElementById(targetId);
                const icon = this.querySelector('i');
                
                if (passwordInput.type === 'password') {
                    passwordInput.type = 'text';
                    icon.classList.remove('fa-eye');
                    icon.classList.add('fa-eye-slash');
                } else {
                    passwordInput.type = 'password';
                    icon.classList.remove('fa-eye-slash');
                    icon.classList.add('fa-eye');
                }
            });
        });
    }

    // ====== OTP INPUT HANDLING ======
    function initializeOTPInputs() {
        const otpInputs = document.querySelectorAll('.otp-input');
        
        otpInputs.forEach(input => {
            input.addEventListener('input', function(e) {
                const value = this.value;
                const index = parseInt(this.getAttribute('data-index'));
                
                if (value && !/^\d$/.test(value)) {
                    this.value = '';
                    return;
                }
                
                if (value.length === 1 && index < 6) {
                    const nextInput = document.getElementById(`otp${index + 1}`);
                    if (nextInput) nextInput.focus();
                }
                
                checkOTPCompletion();
            });
            
            input.addEventListener('keydown', function(e) {
                const index = parseInt(this.getAttribute('data-index'));
                
                if (e.key === 'Backspace' && !this.value && index > 1) {
                    const prevInput = document.getElementById(`otp${index - 1}`);
                    if (prevInput) prevInput.focus();
                }
            });
            
            input.addEventListener('paste', function(e) {
                e.preventDefault();
                const pastedData = e.clipboardData.getData('text').trim();
                
                if (/^\d{6}$/.test(pastedData)) {
                    const digits = pastedData.split('');
                    otpInputs.forEach((input, idx) => {
                        if (digits[idx]) {
                            input.value = digits[idx];
                        }
                    });
                    checkOTPCompletion();
                }
            });
        });
    }

    function checkOTPCompletion() {
        const otpInputs = document.querySelectorAll('.otp-input');
        const allFilled = Array.from(otpInputs).every(input => input.value.length === 1);
        const verifyBtn = document.querySelector('.verify-otp-btn');
        
        if (verifyBtn) {
            verifyBtn.disabled = !allFilled;
        }
    }

    // ====== EVENT LISTENERS ======
    function attachEventListeners() {
        if (showSignupLink) {
            showSignupLink.addEventListener('click', showSignupPage);
        }
        
        if (showLoginLink) {
            showLoginLink.addEventListener('click', showLoginPage);
        }
        
        if (loginForm) {
            loginForm.addEventListener('submit', handleLogin);
        }
        
        if (signupForm) {
            signupForm.addEventListener('submit', handleSignup);
        }
        
        if (forgotPasswordLinks.length > 0) {
            forgotPasswordLinks.forEach(link => {
                link.addEventListener('click', showResetPassword);
            });
        }
        
        if (backToLoginBtn) {
            backToLoginBtn.addEventListener('click', showLoginForm);
        }
        
        const resetFormStep1 = document.getElementById('reset-form-step1');
        const resetFormStep2 = document.getElementById('reset-form-step2');
        const resetFormStep3 = document.getElementById('reset-form-step3');
        
        if (resetFormStep1) {
            resetFormStep1.addEventListener('submit', function(e) {
                e.preventDefault();
                handleResetStep1(e);
            });
        }
        
        if (resetFormStep2) {
            resetFormStep2.addEventListener('submit', function(e) {
                e.preventDefault();
                handleResetStep2(e);
            });
        }
        
        if (resetFormStep3) {
            resetFormStep3.addEventListener('submit', function(e) {
                e.preventDefault();
                handleResetStep3(e);
            });
        }
        
        const backToStep1Btn = document.getElementById('back-to-step1');
        if (backToStep1Btn) {
            backToStep1Btn.addEventListener('click', function() {
                showResetStep(1);
            });
        }
        
        const backToStep2Btn = document.getElementById('back-to-step2');
        if (backToStep2Btn) {
            backToStep2Btn.addEventListener('click', function() {
                showResetStep(2);
            });
        }
        
        const resendOtpBtn = document.getElementById('resend-otp');
        if (resendOtpBtn) {
            resendOtpBtn.addEventListener('click', function(e) {
                e.preventDefault();
                resendOTP();
            });
        }
        
        document.querySelectorAll('.social-btn').forEach(btn => {
            btn.addEventListener('click', handleSocialLogin);
        });
        
        const closeModalBtn = document.querySelector('.close-reset-modal');
        if (closeModalBtn) {
            closeModalBtn.addEventListener('click', function() {
                if (resetSuccessModal) {
                    resetSuccessModal.classList.remove('active');
                }
                showLoginForm();
            });
        }
    }

    // ====== PAGE NAVIGATION ======
    function showSignupPage(e) {
        e.preventDefault();
        if (loginPage) loginPage.classList.remove('active');
        if (signupPage) signupPage.classList.add('active');
        clearForm(signupForm);
        clearErrors();
    }

    function showLoginPage(e) {
        e.preventDefault();
        if (signupPage) signupPage.classList.remove('active');
        if (loginPage) loginPage.classList.add('active');
        clearForm(loginForm);
        clearErrors();
        showLoginForm();
    }

    function showLoginForm() {
        if (resetPasswordSection) resetPasswordSection.style.display = 'none';
        if (loginForm) loginForm.style.display = 'block';
        clearResetForm();
        resetStep = 1;
        stopOTPTimer();
        switchTab('username');
    }

    function showResetPassword(e) {
        e.preventDefault();
        resetVerificationToken = '';
        if (loginForm) loginForm.style.display = 'none';
        if (resetPasswordSection) resetPasswordSection.style.display = 'block';
        showResetStep(1);
        clearErrors();
    }

    // ====== RESET PASSWORD FLOW ======
    function showResetStep(step) {
        resetStep = step;
        
        document.getElementById('reset-step-1').style.display = 'none';
        document.getElementById('reset-step-2').style.display = 'none';
        document.getElementById('reset-step-3').style.display = 'none';
        
        document.getElementById(`reset-step-${step}`).style.display = 'block';
        
        if (step === 2) {
            startOTPTimer();
            focusOTPInput();
        }
    }

    async function handleResetStep1(e) {
        e.preventDefault();
        const input = document.getElementById('reset-input').value.trim();
        const errorElement = document.getElementById('reset-error');
        
        if (!input) {
            showError(errorElement, 'Please enter email or phone number');
            return;
        }
        
        const isEmail = validateEmail(input);
        const isPhone = validatePhone(input);
        
        if (!isEmail && !isPhone) {
            showError(errorElement, 'Please enter a valid email or phone number');
            return;
        }
        
        resetIdentifier = input;
        
        const submitBtn = e.target.querySelector('.send-otp-btn');
        showLoading(submitBtn, true);
        
        try {
            await customerApiRequest('/auth/customer/forgot-password', {
                method: 'POST',
                body: JSON.stringify({ identifier: input })
            });
            showLoading(submitBtn, false);
            const otpMessage = document.getElementById('otp-message');
            const maskedInput = isEmail ? maskEmail(input) : maskPhone(input);
            otpMessage.textContent = `Enter the 6-digit OTP sent to ${maskedInput}`;
            showResetStep(2);
        } catch (error) {
            showLoading(submitBtn, false);
            showError(errorElement, error.message);
        }
    }

    async function handleResetStep2(e) {
        e.preventDefault();
        const otpInputs = document.querySelectorAll('.otp-input');
        const enteredOTP = Array.from(otpInputs).map(input => input.value).join('');
        const errorElement = document.getElementById('otp-error');
        
        if (enteredOTP.length !== 6) {
            showError(errorElement, 'Please enter the complete 6-digit OTP');
            return;
        }
        
        const submitBtn = e.target.querySelector('.verify-otp-btn');
        showLoading(submitBtn, true);
        
        try {
            const result = await customerApiRequest('/auth/customer/verify-reset-otp', {
                method: 'POST',
                body: JSON.stringify({ identifier: resetIdentifier, otp: enteredOTP })
            });
            resetVerificationToken = result.resetToken || result.data?.resetToken || '';
            if (!resetVerificationToken) {
                throw new Error('The password reset service did not return a verification token.');
            }
            showResetStep(3);
            stopOTPTimer();
        } catch (error) {
            showError(errorElement, error.message);
            clearOTPInputs();
            focusOTPInput();
        } finally {
            showLoading(submitBtn, false);
        }
    }

    async function handleResetStep3(e) {
        e.preventDefault();
        const newPassword = document.getElementById('new-password').value;
        const confirmPassword = document.getElementById('confirm-new-password').value;
        const newPasswordError = document.getElementById('new-password-error');
        const confirmPasswordError = document.getElementById('confirm-new-password-error');
        
        let isValid = true;
        
        hideError(newPasswordError);
        hideError(confirmPasswordError);
        
        if (!newPassword) {
            showError(newPasswordError, 'Please enter new password');
            isValid = false;
        } else if (newPassword.length < 8) {
            showError(newPasswordError, 'Password must be at least 8 characters');
            isValid = false;
        }
        
        if (!confirmPassword) {
            showError(confirmPasswordError, 'Please confirm your password');
            isValid = false;
        } else if (newPassword !== confirmPassword) {
            showError(confirmPasswordError, 'Passwords do not match');
            isValid = false;
        }
        
        if (!isValid) return;
        
        const submitBtn = e.target.querySelector('.reset-password-btn');
        showLoading(submitBtn, true);
        
        try {
            await customerApiRequest('/auth/customer/reset-password', {
                method: 'POST',
                body: JSON.stringify({ resetToken: resetVerificationToken, password: newPassword })
            });
            showLoading(submitBtn, false);
            if (resetSuccessModal) {
                resetSuccessModal.classList.add('active');
            }
            clearResetForm();
            resetIdentifier = '';
            resetVerificationToken = '';
            resetStep = 1;
        } catch (error) {
            showLoading(submitBtn, false);
            showError(document.getElementById('reset-password-error') || newPasswordError, error.message);
        }
    }

    // ====== OTP TIMER ======
    function startOTPTimer() {
        otpTimeLeft = 600;
        updateOTPTimer();
        
        if (otpTimer) {
            clearInterval(otpTimer);
        }
        
        otpTimer = setInterval(() => {
            otpTimeLeft--;
            updateOTPTimer();
            
            if (otpTimeLeft <= 0) {
                stopOTPTimer();
            }
        }, 1000);
    }

    function updateOTPTimer() {
        const timerElement = document.getElementById('otp-timer');
        const resendBtn = document.getElementById('resend-otp');
        
        if (!timerElement || !resendBtn) return;
        
        const minutes = Math.floor(otpTimeLeft / 60);
        const seconds = otpTimeLeft % 60;
        timerElement.textContent = `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
        
        resendBtn.disabled = otpTimeLeft > 0;
        
        if (otpTimeLeft <= 30) {
            timerElement.style.color = '#f44336';
        } else if (otpTimeLeft <= 60) {
            timerElement.style.color = '#ff9800';
        } else {
            timerElement.style.color = '#4CAF50';
        }
    }

    function stopOTPTimer() {
        if (otpTimer) {
            clearInterval(otpTimer);
            otpTimer = null;
        }
    }

    async function resendOTP() {
        if (otpTimeLeft > 0) {
            return;
        }
        
        const resendBtn = document.getElementById('resend-otp');
        const originalText = resendBtn.textContent;
        resendBtn.textContent = 'Sending...';
        resendBtn.disabled = true;

        try {
            await customerApiRequest('/auth/customer/forgot-password', {
                method: 'POST',
                body: JSON.stringify({ identifier: resetIdentifier })
            });
            resendBtn.textContent = originalText;
            startOTPTimer();
            clearOTPInputs();
            focusOTPInput();
            showToastMessage('New OTP has been sent!');
        } catch (error) {
            resendBtn.textContent = originalText;
            resendBtn.disabled = false;
            showError(document.getElementById('otp-error'), error.message);
        }
    }

    // ====== LOGIN HANDLER ======
    async function handleLogin(e) {
        e.preventDefault();
        const authForm = document.getElementById('login-form');
        if (authForm?.dataset.authSubmitting === 'true') return;
        console.log('Login form submitted, currentTab:', currentTab);
        
        let username, password;
        
        if (currentTab === 'username') {
            username = document.getElementById('username').value.trim();
            password = document.getElementById('username-password').value;
        } else {
            username = document.getElementById('phone').value.trim();
            password = document.getElementById('phone-password').value;
        }
        
        if (!username) {
            const errorId = currentTab === 'username' ? 'username-error' : 'phone-error';
            showError(errorId, `Please enter your ${currentTab}`);
            return;
        }
        
        if (!password) {
            const errorId = currentTab === 'username' ? 'username-password-error' : 'phone-password-error';
            showError(errorId, 'Please enter your password');
            return;
        }
        
        let submitBtn;
        if (currentTab === 'username') {
            submitBtn = e.target.querySelector('.username-login-btn');
        } else {
            submitBtn = e.target.querySelector('.phone-login-btn');
        }
        
        if (submitBtn) {
            const originalHTML = submitBtn.innerHTML;
            submitBtn.innerHTML = '<div class="loader small"></div>';
            submitBtn.disabled = true;
            if (authForm) authForm.dataset.authSubmitting = 'true';
            try {
                const result = await customerApiRequest('/auth/customer/login', {
                    method: 'POST',
                    body: JSON.stringify({ identifier: username, password })
                });
                userData.isLoggedIn = true;
                userData.id = result.user.id;
                userData.name = result.user.name;
                userData.username = result.user.username || '';
                userData.email = result.user.email;
                userData.phone = result.user.phone || '';
                userData.avatar = result.user.avatar || '';
                userData.addresses = result.user.addresses || [];
                userData.token = result.token;
                saveUserData();
                try {
                    await loadCustomerOrders();
                } catch (error) {
                    console.error('Unable to load customer orders:', error);
                    showToastMessage(`Signed in, but orders could not be loaded: ${error.message}`);
                }
                showPage('products');
                showToastMessage('Login successful!');
            } catch (error) {
                showError(currentTab === 'username' ? 'username-password-error' : 'phone-password-error', error.message);
            } finally {
                submitBtn.innerHTML = originalHTML;
                submitBtn.disabled = false;
                if (authForm) delete authForm.dataset.authSubmitting;
            }
        }
    }

    // ====== SIGNUP HANDLER ======
    async function handleSignup(e) {
        e.preventDefault();
        const authForm = document.getElementById('signup-form');
        if (authForm?.dataset.authSubmitting === 'true') return;
        
        const fullname = document.getElementById('fullname').value.trim();
        const email = document.getElementById('email').value.trim();
        const username = document.getElementById('signup-username').value.trim();
        const phone = document.getElementById('signup-phone').value.trim();
        const password = document.getElementById('password').value;
        const confirmPassword = document.getElementById('confirm-password').value;
        const terms = document.getElementById('terms').checked;
        
        let isValid = true;
        
        clearErrors();
        
        if (!fullname) {
            showError('name-error', 'Please enter your full name');
            isValid = false;
        } else if (fullname.length < 2) {
            showError('name-error', 'Name must be at least 2 characters');
            isValid = false;
        }
        
        if (!email) {
            showError('email-error', 'Please enter email address');
            isValid = false;
        } else if (!validateEmail(email)) {
            showError('email-error', 'Please enter a valid email address');
            isValid = false;
        }
        
        if (!username) {
            showError('signup-username-error', 'Please choose a username');
            isValid = false;
        } else if (username.length < 3) {
            showError('signup-username-error', 'Username must be at least 3 characters');
            isValid = false;
        }
        
        if (!phone) {
            showError('signup-phone-error', 'Please enter phone number');
            isValid = false;
        } else if (!validatePhone(phone)) {
            showError('signup-phone-error', 'Please enter a valid phone number');
            isValid = false;
        }
        
        if (!password) {
            showError('password-error', 'Please create a password');
            isValid = false;
        } else if (password.length < 6) {
            showError('password-error', 'Password must be at least 6 characters');
            isValid = false;
        }
        
        if (!confirmPassword) {
            showError('confirm-password-error', 'Please confirm your password');
            isValid = false;
        } else if (password !== confirmPassword) {
            showError('confirm-password-error', 'Passwords do not match');
            isValid = false;
        }
        
        if (!terms) {
            showError('terms-error', 'Please accept the terms and conditions');
            isValid = false;
        }
        
        if (!isValid) return;
        
        const submitBtn = e.target.querySelector('#signup-btn');
        showLoading(submitBtn, true);
        if (authForm) authForm.dataset.authSubmitting = 'true';
        try {
            const result = await customerApiRequest('/auth/customer/register', {
                method: 'POST',
                body: JSON.stringify({ name: fullname, email, username, phone, password })
            });
            userData.isLoggedIn = true;
            userData.id = result.user.id;
            userData.name = result.user.name;
            userData.username = result.user.username || '';
            userData.email = result.user.email;
            userData.phone = result.user.phone || '';
            userData.avatar = result.user.avatar || '';
            userData.addresses = result.user.addresses || [];
            userData.token = result.token;
            saveUserData();
            showPage('products');
            showToastMessage('Account created successfully!');
        } catch (error) {
            showLoading(submitBtn, false);
            showError('signup-username-error', error.message);
        } finally {
            showLoading(submitBtn, false);
            if (authForm) delete authForm.dataset.authSubmitting;
        }
    }

    // ====== SOCIAL LOGIN ======
    function handleSocialLogin(e) {
        if (e.currentTarget.classList.contains('google-btn')) {
            startGoogleSignIn(e.currentTarget);
            return;
        }
        showToastMessage('Facebook sign-in is not connected yet. Please use your username or Google account or phone.');
    }

    let googleClientId = '';
    let googleClientInitialization = null;

    function loadGoogleIdentityServices() {
        if (window.google?.accounts?.oauth2) return Promise.resolve();

        return new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = 'https://accounts.google.com/gsi/client';
            script.async = true;
            script.defer = true;
            script.onload = resolve;
            script.onerror = () => reject(new Error('Google sign-in could not be loaded.'));
            document.head.appendChild(script);
        });
    }

    function prepareGoogleSignIn() {
        if (googleClientId) return Promise.resolve();
        if (!googleClientInitialization) {
            googleClientInitialization = (async () => {
                const config = await customerApiRequest('/auth/customer/google/config');
                if (!config.clientId) throw new Error('Google sign-in is not configured on the server.');
                await loadGoogleIdentityServices();
                if (!window.google?.accounts?.oauth2) {
                    throw new Error('Google sign-in could not be initialized.');
                }
                googleClientId = config.clientId;
            })().catch(error => {
                googleClientInitialization = null;
                throw error;
            });
        }
        return googleClientInitialization;
    }

    function setGoogleSignInButtonsBusy(isBusy) {
        document.querySelectorAll('.google-btn').forEach(button => {
            button.disabled = isBusy;
            button.setAttribute('aria-busy', String(isBusy));
        });
    }

    function startGoogleSignIn() {
        if (!googleClientId) {
            prepareGoogleSignIn().catch(error => {
                console.error('Unable to initialize Google sign-in:', error);
                showToastMessage(`Google sign-in is unavailable: ${error.message}`);
            });
            showToastMessage('Google sign-in is still loading. Please try again in a moment.');
            return;
        }

        setGoogleSignInButtonsBusy(true);
        try {
            const codeClient = window.google.accounts.oauth2.initCodeClient({
                client_id: googleClientId,
                scope: 'openid email profile',
                ux_mode: 'popup',
                callback: handleGoogleAuthorizationResponse,
                error_callback: error => {
                    setGoogleSignInButtonsBusy(false);
                    const message = error.type === 'popup_closed'
                        ? 'Google sign-in was cancelled.'
                        : 'Google sign-in popup could not be opened.';
                    showToastMessage(message);
                }
            });
            codeClient.requestCode();
        } catch (error) {
            setGoogleSignInButtonsBusy(false);
            console.error('Unable to open Google sign-in:', error);
            showToastMessage(`Google sign-in failed: ${error.message}`);
        }
    }

    function handleGoogleAuthorizationResponse(response) {
        if (response.error) {
            setGoogleSignInButtonsBusy(false);
            showToastMessage('Google sign-in was not completed. Please try again.');
            return;
        }
        if (!response.code) {
            setGoogleSignInButtonsBusy(false);
            showToastMessage('Google did not return an authorization code. Please try again.');
            return;
        }

        customerApiRequest('/auth/customer/google', {
            method: 'POST',
            headers: { 'X-Requested-With': 'XmlHttpRequest' },
            body: JSON.stringify({ code: response.code })
        }).then(async result => {
            if (!result.user || !result.token) {
                throw new Error('The server returned an invalid sign-in response.');
            }
            userData.isLoggedIn = true;
            userData.id = result.user.id;
            userData.name = result.user.name;
            userData.username = result.user.username || '';
            userData.email = result.user.email;
            userData.phone = result.user.phone || '';
            userData.avatar = result.user.avatar || '';
            userData.addresses = result.user.addresses || [];
            userData.token = result.token;
            saveUserData();
            try {
                await loadCustomerOrders();
            } catch (error) {
                console.error('Google sign-in succeeded, but customer order data could not be loaded:', error);
                showToastMessage(`Signed in, but account data could not be loaded: ${error.message}`);
            }
            showPage('products');
            showToastMessage('Signed in with Google successfully.');
        }).catch(error => {
            console.error('Google sign-in failed:', error);
            showToastMessage(`Google sign-in failed: ${error.message}`);
        }).finally(() => {
            setGoogleSignInButtonsBusy(false);
        });
    }

    // ====== REMEMBER ME FUNCTIONALITY ======
    function rememberUser(username, type) {
        const userData = {
            username: username,
            type: type,
            timestamp: Date.now()
        };
        localStorage.setItem('organicMartUser', JSON.stringify(userData));
    }

    function clearRememberedUser() {
        localStorage.removeItem('organicMartUser');
    }

    function checkRememberedUser() {
        const saved = localStorage.getItem('organicMartUser');
        if (saved) {
            try {
                const userData = JSON.parse(saved);
                const oneWeek = 7 * 24 * 60 * 60 * 1000;
                
                if (Date.now() - userData.timestamp < oneWeek) {
                    switchTab(userData.type);
                    document.getElementById(userData.type === 'username' ? 'username' : 'phone').value = userData.username;
                    const rememberCheckbox = document.getElementById(`remember-${userData.type}`);
                    if (rememberCheckbox) rememberCheckbox.checked = true;
                } else {
                    clearRememberedUser();
                }
            } catch (e) {
                clearRememberedUser();
            }
        }
    }

    // ====== HELPER FUNCTIONS ======
    function validateEmail(email) {
        const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        return re.test(email);
    }

    function validatePhone(phone) {
        const cleaned = phone.replace(/\D/g, '');
        const re = /^[6-9]\d{9}$/;
        return re.test(cleaned) && cleaned.length === 10;
    }

    function showError(elementOrId, message) {
        const element = typeof elementOrId === 'string' ? 
            document.getElementById(elementOrId) : elementOrId;
        
        if (element) {
            element.textContent = message;
            element.style.display = 'block';
        }
    }

    function hideError(elementOrId) {
        const element = typeof elementOrId === 'string' ? 
            document.getElementById(elementOrId) : elementOrId;
        
        if (element) {
            element.style.display = 'none';
        }
    }

    function clearErrors() {
        document.querySelectorAll('.error-message').forEach(el => {
            el.style.display = 'none';
            el.textContent = '';
        });
    }

    function clearForm(form) {
        if (form) {
            form.reset();
        }
    }

    function clearResetForm() {
        const resetInput = document.getElementById('reset-input');
        const newPassword = document.getElementById('new-password');
        const confirmNewPassword = document.getElementById('confirm-new-password');
        
        if (resetInput) resetInput.value = '';
        if (newPassword) newPassword.value = '';
        if (confirmNewPassword) confirmNewPassword.value = '';
        
        clearOTPInputs();
        clearErrors();
        
        resetVerificationToken = '';
    }

    function clearOTPInputs() {
        document.querySelectorAll('.otp-input').forEach(input => {
            input.value = '';
        });
        checkOTPCompletion();
    }

    function focusOTPInput() {
        const firstOtpInput = document.getElementById('otp1');
        if (firstOtpInput) {
            setTimeout(() => firstOtpInput.focus(), 100);
        }
    }

    function showLoading(button, show) {
        if (!button) return;
        
        const btnText = button.querySelector('.btn-text');
        const btnLoader = button.querySelector('.btn-loader');
        
        if (show) {
            if (btnText) btnText.style.visibility = 'hidden';
            if (btnLoader) btnLoader.style.display = 'block';
            button.disabled = true;
        } else {
            if (btnText) btnText.style.visibility = 'visible';
            if (btnLoader) btnLoader.style.display = 'none';
            button.disabled = false;
        }
    }

    function maskEmail(email) {
        const [local, domain] = email.split('@');
        if (local.length <= 2) return email;
        return local.charAt(0) + '*'.repeat(local.length - 2) + local.charAt(local.length - 1) + '@' + domain;
    }

    function maskPhone(phone) {
        const digits = phone.replace(/\D/g, '');
        if (digits.length <= 4) return phone;
        return '******' + digits.slice(-4);
    }

    // ====== FORM VALIDATION UTILITIES ======
    function setupRealTimeValidation() {
        const usernameInput = document.getElementById('username');
        if (usernameInput) {
            usernameInput.addEventListener('blur', function() {
                if (this.value.trim() && this.value.trim().length < 3) {
                    showError('username-error', 'Username must be at least 3 characters');
                } else {
                    hideError('username-error');
                }
            });
        }
        
        const emailInput = document.getElementById('email');
        if (emailInput) {
            emailInput.addEventListener('blur', function() {
                if (this.value.trim() && !validateEmail(this.value.trim())) {
                    showError('email-error', 'Please enter a valid email');
                } else {
                    hideError('email-error');
                }
            });
        }
        
        const phoneInput = document.getElementById('phone');
        if (phoneInput) {
            phoneInput.addEventListener('blur', function() {
                if (this.value.trim() && !validatePhone(this.value.trim())) {
                    showError('phone-error', 'Please enter a valid phone number');
                } else {
                    hideError('phone-error');
                }
            });
        }
        
        const passwordInputs = document.querySelectorAll('input[type="password"]');
        passwordInputs.forEach(input => {
            input.addEventListener('input', function() {
                if (this.value.length > 0 && this.value.length < 6) {
                    const errorId = this.id === 'password' ? 'password-error' : 
                                  this.id === 'new-password' ? 'new-password-error' :
                                  `${currentTab}-password-error`;
                    showError(errorId, 'Password must be at least 6 characters');
                } else {
                    hideError(`${currentTab}-password-error`);
                }
            });
        });
    }

    function preventLoginPageScroll() {
        const loginPage = document.getElementById('login-page');
        if (loginPage) {
            loginPage.style.overflow = 'hidden';
            loginPage.style.height = '100vh';
        }
        
        const signupPage = document.getElementById('signup-page');
        if (signupPage) {
            signupPage.style.overflow = 'auto';
            signupPage.style.height = 'auto';
        }
    }

    function initializePages() {
        console.log('Initializing pages...');
        
        Object.keys(pages).forEach(key => {
            if (pages[key]) {
                pages[key].style.display = 'none';
                pages[key].classList.remove('active');
                console.log(`Removed active class from ${key}`);
            }
        });
        
        Object.keys(pages).forEach(key => {
            if (pages[key] && pages[key].classList.contains('active')) {
                console.warn(`Page ${key} still has active class after initialization!`);
                pages[key].classList.remove('active');
            }
        });
    }

    function loadUserData() {
        const savedData = localStorage.getItem('organicMartUserData');
        if (savedData) {
            try {
                userData = JSON.parse(savedData);
                console.log('User data loaded:', userData);
            } catch (e) {
                console.error('Error loading user data:', e);
                userData = {
                    isLoggedIn: false,
                    name: '',
                    email: '',
                    phone: '',
                    addresses: [],
                    orders: [],
                    wishlist: [],
                    cart: []
                };
            }
        }
        
        userData.addresses = Array.isArray(userData.addresses) ? userData.addresses : [];
        userData.orders = Array.isArray(userData.orders) ? userData.orders : [];
        if (userData.isLoggedIn && !userData.token) userData.isLoggedIn = false;
        
        userData.cart = Array.isArray(userData.cart)
            ? userData.cart
                .filter(item => item && typeof item === 'object')
                .map(item => ({
                    ...item,
                    quantity: Math.max(1, Math.floor(Number(item.quantity) || 1))
                }))
            : [];
        
        // Update window.userData
        window.userData = userData;
    }

    let customerSyncTimer = null;

    async function customerApiRequest(endpoint, options = {}) {
        const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
        if (userData.token) headers.Authorization = `Bearer ${userData.token}`;
        const response = await fetch(`${PRODUCT_API_BASE_URL}${endpoint}`, {
            ...options,
            headers
        });
        const text = await response.text();
        let result = {};
        if (text) {
            try {
                result = JSON.parse(text);
            } catch {
                result = { message: text };
            }
        }
        if (!response.ok || result.success === false) {
            throw new Error(result.message || `Request failed (${response.status})`);
        }
        return result;
    }

    window.quoteCustomerDeliveryCharge = async function(shippingAddress) {
        const result = await customerApiRequest('/orders/shipping-quote', {
            method: 'POST',
            body: JSON.stringify({
                shippingAddress,
                products: userData.cart.map(item => ({
                    product: String(item.id),
                    quantity: Number(item.quantity),
                    variantIndex: Math.max(0, Number(item.quantityOption || 1) - 1)
                })),
                ...(activeCoupon?.code ? { couponCode: activeCoupon.code } : {})
            })
        });
        return result.data;
    };

    async function loadRazorpayAvailability() {
        const paymentRadio = document.getElementById('razorpay-payment');
        const paymentOption = document.getElementById('razorpay-payment-option');
        const statusNotice = document.getElementById('checkout-unavailable-notice');
        const statusTitle = document.getElementById('razorpay-status-title');
        const statusMessage = document.getElementById('razorpay-status-message');
        if (!paymentRadio || !paymentOption || !statusNotice || !statusTitle || !statusMessage) return;

        try {
            const result = await customerApiRequest('/payments/public-key');
            const keyId = result.data?.keyId;
            if (!keyId) throw new Error('Razorpay is not configured by the store.');
            razorpayCheckoutKeyId = keyId;
            paymentRadio.disabled = false;
            paymentOption.classList.remove('unavailable');
            const label = paymentOption.querySelector('label span');
            if (label) label.textContent = 'Razorpay (UPI, cards and net banking)';
            statusNotice.style.display = 'none';
        } catch (error) {
            console.info('Razorpay checkout is unavailable:', error.message);
            paymentRadio.disabled = true;
            paymentOption.classList.add('unavailable');
            statusTitle.textContent = 'Online payments are unavailable.';
            statusMessage.textContent = error.message || 'Check the store payment setting and backend Razorpay configuration.';
            statusNotice.style.display = '';
        }
    }

    function customerOrderForProfile(order) {
        const address = order.shippingAddress || {};
        const items = (order.products || []).map(line => {
            const product = line.product && typeof line.product === 'object' ? line.product : {};
            return {
                id: product._id || line.product,
                name: product.name || 'Product',
                image: product.images?.[0] || product.image || '',
                weight: line.variantLabel || product.unit || product.weight || '',
                price: Number(line.price || 0),
                quantity: Number(line.quantity || 0)
            };
        });
        const subtotal = items.reduce((total, item) => total + item.price * item.quantity, 0);
        const createdAt = new Date(order.createdAt || Date.now());
        return {
            id: order.orderNumber || order._id,
            databaseId: order._id,
            date: createdAt.toLocaleDateString('en-IN'),
            time: createdAt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
            createdAt: createdAt.toISOString(),
            status: order.status || 'pending',
            expectedDelivery: order.estimatedDeliveryDate || order.expectedDelivery || order.estimatedDelivery || '',
            expectedDeliveryTime: order.estimatedDeliveryTime || '',
            deliveryAgentName: order.deliveryAgent?.name || order.deliveryAgentName || '',
            deliveryAgentPhone: order.deliveryAgent?.phone || order.deliveryAgentPhone || '',
            items,
            total: Number(order.totalAmount || 0),
            subtotal,
            delivery: Number(order.shippingCost || 0),
            tax: Number(order.taxAmount || 0),
            couponDiscount: Number(order.discountAmount || 0),
            payment: order.paymentMethod === 'cash_on_delivery'
                ? 'Cash on Delivery'
                : order.paymentMethod || 'Cash on Delivery',
            paymentStatus: order.paymentStatus || 'pending',
            address: {
                name: address.name || '',
                phone: address.phone || '',
                street: address.street || '',
                address: address.street || '',
                city: address.city || '',
                state: address.state || '',
                pincode: address.zipCode || ''
            }
        };
    }

    async function loadCustomerOrders() {
        if (!userData.token) return;
        const result = await customerApiRequest('/orders/mine');
        userData.orders = (result.data || []).map(customerOrderForProfile);
        localStorage.setItem('organicMartUserData', JSON.stringify(userData));
        window.userData = userData;
        renderOrders();
    }

    async function syncCustomerProfile() {
        if (!userData.token) return;
        const defaultAddress = (userData.addresses || []).find(address => address.default) ||
            (userData.addresses || [])[0];
        const addressSummary = defaultAddress
            ? [defaultAddress.street, defaultAddress.city, defaultAddress.state, defaultAddress.pincode].filter(Boolean).join(', ')
            : '';
        try {
            await customerApiRequest('/auth/me', {
                method: 'PUT',
                body: JSON.stringify({
                    name: userData.name || '',
                    email: userData.email || '',
                    phone: userData.phone || '',
                    address: addressSummary,
                    addresses: userData.addresses || [],
                    ...(userData.avatar ? { avatar: userData.avatar } : {})
                })
            });
        } catch (error) {
            console.error('Unable to sync customer profile with the admin system:', error);
            showToastMessage(`Profile saved locally, but admin sync failed: ${error.message}`);
        }
    }

    function saveUserData() {
        try {
            localStorage.setItem('organicMartUserData', JSON.stringify(userData));
            console.log('User data saved');
            
            // Update window.userData
            window.userData = userData;
            if (userData.token) {
                clearTimeout(customerSyncTimer);
                customerSyncTimer = setTimeout(syncCustomerProfile, 300);
            }
        } catch (e) {
            console.error('Error saving user data:', e);
        }
    }

    function checkLoginStatus() {
        console.log('Checking login status:', userData.isLoggedIn);
        
        if (userData.isLoggedIn) {
            showPage('products');
        } else {
            showPage('login');
        }
    }

    function showPage(pageName) {
        console.log('Showing page:', pageName);
        
        // Hide all main pages
        Object.keys(pages).forEach(key => {
            if (pages[key]) {
                pages[key].style.display = 'none';
                pages[key].classList.remove('active');
            }
        });
        
        // Hide all info pages
        document.querySelectorAll('.info-page').forEach(page => {
            page.style.display = 'none';
        });
        
        // Show selected page
        if (pages[pageName]) {
            pages[pageName].style.display = pageName === 'login' || pageName === 'signup' ? 'flex' : 'block';
            pages[pageName].classList.add('active');

            if (pageName === 'confirmation') {
                document.querySelectorAll('#checkout-page .checkout-step').forEach(step => {
                    step.classList.remove('active');
                });
                document.getElementById('confirmation-step')?.classList.add('active');
                updateStepIndicators('confirmation');
            }
            
            // Reset order ID when leaving checkout page (except when going to confirmation)
            if (pageName !== 'checkout' && pageName !== 'confirmation') {
                resetOrderId();
            }
            
            window.scrollTo(0, 0);
            
            initializePageContent(pageName);
            
            console.log(`Page ${pageName} shown successfully`);
        } else {
            console.error(`Page ${pageName} not found`);
        }
    }

    function initializePageContent(pageName) {
        console.log('Initializing content for:', pageName);
        switch(pageName) {
            case 'products':
                updateCartCount();
                updateUserProfile();
                initializeLazyLoading();
                initializeProductQuantitySelectors();
                setupProductFilters();
                initializeProductCatalog();
                setupNavigationMenu();
                setupHeroButtons();
                setupCategoryCards();
                setupShopNowButtons();
                setupLearnMoreButtons();
                setupOurStoryButton();
                setupNewsletter();
                setupFooterLinks();
                initializeCategoryFilters();
                break;
            case 'profile':
                loadProfileData();
                initializeProfileEvents();
                initReviewsSection();
                if (userData.token) {
                    loadCustomerOrders().catch(error => {
                        console.error('Unable to refresh customer orders:', error);
                        showToastMessage(`Orders could not be refreshed: ${error.message}`);
                    });
                }
                break;
            case 'cart':
                renderCart();
                setupCartEventListeners();
                break;
            case 'checkout':
                initializeCheckout();
                initializeCheckoutSteps();
                break;
            case 'confirmation':
                initializeOrderConfirmation();
                break;
            case 'login':
                initializeLoginPage();
                break;
            case 'signup':
                initializeSignupPage();
                break;
        }
    }

    // ===== SETUP ALL NAVIGATION BUTTONS =====
  function setupNavigationMenu() {
    const navLinks = document.querySelectorAll('nav ul li a');
    navLinks.forEach(link => {
      if (link.dataset.navigationBound === 'true') return;
      link.dataset.navigationBound = 'true';
        link.addEventListener('click', function(e) {
            e.preventDefault();
            const linkText = this.textContent.trim();
            
            switch(linkText) {
                case 'Home':
                    showPage('products');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                    break;
                    
                case 'Shop':
                    showPage('products');
                    setTimeout(() => {
                        const productsGrid = document.querySelector('.products-grid');
                        if (productsGrid) {
                            const headerHeight = document.querySelector('header')?.offsetHeight || 80;
                            const elementPosition = productsGrid.getBoundingClientRect().top;
                            const offsetPosition = elementPosition + window.pageYOffset - headerHeight - 20;
                            window.scrollTo({
                                top: offsetPosition,
                                behavior: 'smooth'
                            });
                        }
                    }, 100);
                    break;
                    
                case 'Categories':
                    showPage('products');
                    
                    // Increased timeout to ensure page is fully loaded
                    setTimeout(() => {
                        // First, try to find the categories heading
                        const categoriesHeading = Array.from(document.querySelectorAll('h2, h3')).find(heading => 
                            heading.textContent.includes('Shop by Category') || 
                            heading.textContent.includes('Categories') ||
                            heading.textContent.includes('Our Categories')
                        );
                        
                        if (categoriesHeading) {
                            const headerHeight = document.querySelector('header')?.offsetHeight || 80;
                            const elementPosition = categoriesHeading.getBoundingClientRect().top;
                            const offsetPosition = elementPosition + window.pageYOffset - headerHeight - 30;
                            
                            window.scrollTo({
                                top: offsetPosition,
                                behavior: 'smooth'
                            });         
                            let categoriesSection = null;
                            for (const selector of categorySelectors) {
                                categoriesSection = document.querySelector(selector);
                                if (categoriesSection) break;
                            }
                            
                            if (categoriesSection) {
                                const headerHeight = document.querySelector('header')?.offsetHeight || 80;
                                const elementPosition = categoriesSection.getBoundingClientRect().top;
                                const offsetPosition = elementPosition + window.pageYOffset - headerHeight - 20;
                                
                                window.scrollTo({
                                    top: offsetPosition,
                                    behavior: 'smooth'
                                });
                              
                                if (categoryCards.length > 0) {
                                    const firstCard = categoryCards[0];
                                    const container = firstCard.closest('section, div');
                                    
                                    if (container) {
                                        const headerHeight = document.querySelector('header')?.offsetHeight || 80;
                                        const elementPosition = container.getBoundingClientRect().top;
                                        const offsetPosition = elementPosition + window.pageYOffset - headerHeight - 20;
                                        
                                        window.scrollTo({
                                            top: offsetPosition,
                                            behavior: 'smooth'
                                        });
                                    }
                                } else {
                                    // Fallback to products grid
                                    const productsGrid = document.querySelector('.products-grid');
                                    if (productsGrid) {
                                        const headerHeight = document.querySelector('header')?.offsetHeight || 80;
                                        const elementPosition = productsGrid.getBoundingClientRect().top;
                                        const offsetPosition = elementPosition + window.pageYOffset - headerHeight - 20;
                                        
                                        window.scrollTo({
                                            top: offsetPosition,
                                            behavior: 'smooth'
                                        });
                                        
                                        showToastMessage('Categories section not found. Scroll down to browse products.');
                                    }
                                }
                            }
                        }
                    }, 300); // Increased timeout for reliability
                    break;
                    
                case 'About':
                    showPage('products');
                    setTimeout(() => {
                        const about = document.querySelector('.about');
                        if (about) {
                            const headerHeight = document.querySelector('header')?.offsetHeight || 80;
                            const elementPosition = about.getBoundingClientRect().top;
                            const offsetPosition = elementPosition + window.pageYOffset - headerHeight - 20;
                            window.scrollTo({
                                top: offsetPosition,
                                behavior: 'smooth'
                            });
                        }
                    }, 100);
                    break;
                    
                case 'Contact':
                    showPage('products');
                    setTimeout(() => {
                        const footer = document.querySelector('footer');
                        if (footer) {
                            const headerHeight = document.querySelector('header')?.offsetHeight || 80;
                            const elementPosition = footer.getBoundingClientRect().top;
                            const offsetPosition = elementPosition + window.pageYOffset - headerHeight - 20;
                            window.scrollTo({
                                top: offsetPosition,
                                behavior: 'smooth'
                            });
                        }
                    }, 100);
                    break;
            }
        });
    });
}
    function setupHeroButtons() {
        const heroShopNow = document.querySelector('.hero-buttons .btn:first-child');
        if (heroShopNow && heroShopNow.dataset.heroBound !== 'true') {
            heroShopNow.dataset.heroBound = 'true';
            heroShopNow.addEventListener('click', function(e) {
                e.preventDefault();
                showPage('products');
                setTimeout(() => {
                    const productsGrid = document.querySelector('.products-grid');
                    if (productsGrid) {
                        const headerHeight = document.querySelector('header')?.offsetHeight || 80;
                        const elementPosition = productsGrid.getBoundingClientRect().top;
                        const offsetPosition = elementPosition + window.pageYOffset - headerHeight - 20;
                        window.scrollTo({
                            top: offsetPosition,
                            behavior: 'smooth'
                        });
                    }
                }, 100);
            });
        }

        const heroLearnMore = document.querySelector('.hero-buttons .btn:nth-child(2)');
        if (heroLearnMore && heroLearnMore.dataset.heroBound !== 'true') {
            heroLearnMore.dataset.heroBound = 'true';
            heroLearnMore.addEventListener('click', function(e) {
                e.preventDefault();
                showPage('products');
                setTimeout(() => {
                    const about = document.querySelector('.about');
                    if (about) {
                        const headerHeight = document.querySelector('header')?.offsetHeight || 80;
                        const elementPosition = about.getBoundingClientRect().top;
                        const offsetPosition = elementPosition + window.pageYOffset - headerHeight - 20;
                        window.scrollTo({
                            top: offsetPosition,
                            behavior: 'smooth'
                        });
                    }
                }, 100);
            });
        }
    }

    function setupCategoryCards() {
        const categoriesGrid = document.getElementById('categories-grid');
        if (!categoriesGrid || categoriesGrid.dataset.categoryCardsBound) return;
        categoriesGrid.dataset.categoryCardsBound = 'true';
        categoriesGrid.addEventListener('click', function(event) {
            const card = event.target.closest('.category-card');
            if (!card) return;
            event.preventDefault();
            catalogCategory = card.dataset.categoryName || card.dataset.categorySlug || '';
            showPage('products');

            setTimeout(() => {
                const productsGrid = document.querySelector('.products-grid');
                if (productsGrid) {
                    const headerHeight = document.querySelector('header')?.offsetHeight || 80;
                    const elementPosition = productsGrid.getBoundingClientRect().top;
                    const offsetPosition = elementPosition + window.pageYOffset - headerHeight - 20;
                    window.scrollTo({ top: offsetPosition, behavior: 'smooth' });
                }
            }, 100);
        });
    }

    function setupShopNowButtons() {
        const shopNowButtons = document.querySelectorAll('.btn:not(.hero-buttons .btn)');
        shopNowButtons.forEach(btn => {
            if (btn.dataset.shopBound !== 'true' &&
                (btn.textContent.includes('Shop Now') || btn.textContent.includes('Start Shopping'))) {
                btn.dataset.shopBound = 'true';
                btn.addEventListener('click', function(e) {
                    e.preventDefault();
                    showPage('products');
                });
            }
        });
    }

    function setupLearnMoreButtons() {
        const learnMoreButtons = document.querySelectorAll('.btn');
        learnMoreButtons.forEach(btn => {
            if (btn.dataset.learnBound !== 'true' && btn.textContent.includes('Learn More')) {
                btn.dataset.learnBound = 'true';
                btn.addEventListener('click', function(e) {
                    e.preventDefault();
                    showPage('products');
                    setTimeout(() => {
                        const about = document.querySelector('.about');
                        if (about) {
                            const headerHeight = document.querySelector('header')?.offsetHeight || 80;
                            const elementPosition = about.getBoundingClientRect().top;
                            const offsetPosition = elementPosition + window.pageYOffset - headerHeight - 20;
                            window.scrollTo({
                                top: offsetPosition,
                                behavior: 'smooth'
                            });
                        }
                    }, 100);
                });
            }
        });
    }

    function setupOurStoryButton() {
        const ourStoryBtn = document.querySelector('button.btn');
        
        if (ourStoryBtn && ourStoryBtn.textContent.trim() === 'Our Story' &&
            ourStoryBtn.dataset.storyBound !== 'true') {
            ourStoryBtn.dataset.storyBound = 'true';
            ourStoryBtn.addEventListener('click', function(e) {
                e.preventDefault();
                showOurStoryPage();
            });
        }
    }

    // Add this new function to show the Our Story page
    window.showOurStoryPage = function() {
        // Check if Our Story page already exists in the DOM
        let ourStoryPage = document.getElementById('our-story-page');
        
        if (!ourStoryPage) {
            // Create the Our Story page if it doesn't exist
            ourStoryPage = document.createElement('div');
            ourStoryPage.id = 'our-story-page';
            ourStoryPage.className = 'info-page'; // Use same class as other info pages
            
            // Get the story content
            const storyContent = document.getElementById('storyContent');
            const storyText = storyContent ? storyContent.innerText || storyContent.textContent : '';
            
            // Create the HTML structure
            ourStoryPage.innerHTML = `
                <div class="info-container">
                    <div class="info-header">
                        <h1>Our Story</h1>
                        <button class="btn-back" onclick="showPage('products')">
                            <i class="fas fa-arrow-left"></i> Back to Shopping
                        </button>
                    </div>
                    <div class="info-content our-story-content">
                        ${storyText.split('\n').map(para => `<p>${para}</p>`).join('')}
                    </div>
                    <div class="info-footer">
                        <button class="btn-primary" onclick="showPage('products')">
                            <i class="fas fa-shopping-bag"></i> Continue Shopping
                        </button>
                    </div>
                </div>
            `;
          
            // Insert after the checkout page or at the end of body
            const checkoutPage = document.getElementById('checkout-page');
            if (checkoutPage) {
                checkoutPage.insertAdjacentElement('afterend', ourStoryPage);
            } else {
                document.body.appendChild(ourStoryPage);
            }
        }
        
        // Hide all other pages
        const pages = ['login-page', 'signup-page', 'products-page', 'profile-page', 'cart-page', 'checkout-page', 'confirmation-page'];
        pages.forEach(pageId => {
            const page = document.getElementById(pageId);
            if (page) {
                page.style.display = 'none';
                page.classList.remove('active');
            }
        });
        
        // Hide all other info pages
        document.querySelectorAll('.info-page').forEach(page => {
            if (page.id !== 'our-story-page') {
                page.style.display = 'none';
            }
        });
        
        // Show Our Story page
        ourStoryPage.style.display = 'block';
        window.scrollTo(0, 0);
    };

    // Add this to your initializeInfoPages function
    function initializeInfoPages() {
        console.log('Initializing info pages...');
        
        // Hide all info pages initially
        document.querySelectorAll('.info-page').forEach(page => {
            page.style.display = 'none';
        });
        
        // Setup footer links for info pages
        setupInfoPageLinks();
        
        // Initialize FAQ functionality
        initializeFAQ();
        
        // Setup Our Story button
        setupOurStoryButton(); // Add this line
    }

    function setupLegalLinks() {
        [
            ['termsLink', 'termsContent'],
            ['privacyLink', 'privacyContent']
        ].forEach(([linkId, contentId]) => {
            const link = document.getElementById(linkId);
            if (!link || link.dataset.legalBound === 'true') return;
            link.dataset.legalBound = 'true';
            link.addEventListener('click', function(event) {
                event.preventDefault();
                const source = document.getElementById(contentId);
                if (!source) {
                    showToastMessage('Legal information is unavailable.');
                    return;
                }

                const dialog = document.createElement('dialog');
                dialog.className = 'legal-dialog';
                dialog.setAttribute('aria-label', link.textContent.trim());
                const closeButton = document.createElement('button');
                closeButton.type = 'button';
                closeButton.className = 'legal-dialog-close';
                closeButton.textContent = 'Close';
                closeButton.addEventListener('click', () => dialog.close());
                const legalContent = source.cloneNode(true);
                legalContent.removeAttribute('id');
                dialog.append(closeButton, legalContent);
                document.body.appendChild(dialog);
                dialog.addEventListener('close', () => dialog.remove(), { once: true });
                dialog.addEventListener('click', function(dialogEvent) {
                    if (dialogEvent.target === dialog) dialog.close();
                });
                dialog.showModal();
            });
        });
    }

    // Initialize
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', setupOurStoryButton);
    } else {
        setupOurStoryButton();
    }

    function setupNewsletter() {
        const newsletterForm = document.querySelector('.newsletter-form');
        if (newsletterForm && newsletterForm.dataset.newsletterBound !== 'true') {
            newsletterForm.dataset.newsletterBound = 'true';
            newsletterForm.addEventListener('submit', async function(e) {
                e.preventDefault();
                const emailInput = this.querySelector('input[type="email"]');
                const email = emailInput.value.trim();
                
                if (!email || !validateEmail(email)) {
                    showToastMessage('Please enter a valid email address.');
                    return;
                }

                const submitButton = this.querySelector('button[type="submit"]');
                if (submitButton) submitButton.disabled = true;
                try {
                    await customerApiRequest('/newsletter/subscribe', {
                        method: 'POST',
                        body: JSON.stringify({ email })
                    });
                    showToastMessage('Thanks for subscribing.');
                    emailInput.value = '';
                } catch (error) {
                    console.error('Unable to subscribe to the newsletter:', error);
                    showToastMessage(`Subscription failed: ${error.message}`);
                } finally {
                    if (submitButton) submitButton.disabled = false;
                }
            });
        }
    }

function setupFooterLinks() {
    const footerLinks = document.querySelectorAll('.footer-col ul li a');
    footerLinks.forEach(link => {
        if (link.dataset.footerBound === 'true') return;
        link.dataset.footerBound = 'true';
        link.addEventListener('click', function(e) {
            e.preventDefault();
            const linkText = this.textContent.trim();
            
            switch(linkText) {
                case 'Home':
                    showPage('products');
                    break;
                case 'Shop':
                    showPage('products');
                    setTimeout(() => {
                        const productsGrid = document.querySelector('.products-grid');
                        if (productsGrid) {
                            const headerHeight = document.querySelector('header')?.offsetHeight || 80;
                            const elementPosition = productsGrid.getBoundingClientRect().top;
                            const offsetPosition = elementPosition + window.pageYOffset - headerHeight - 20;
                            window.scrollTo({
                                top: offsetPosition,
                                behavior: 'smooth'
                            });
                        }
                    }, 100);
                    break;
                case 'About Us':
                    showPage('products');
                    setTimeout(() => {
                        const about = document.querySelector('.about');
                        if (about) {
                            const headerHeight = document.querySelector('header')?.offsetHeight || 80;
                            const elementPosition = about.getBoundingClientRect().top;
                            const offsetPosition = elementPosition + window.pageYOffset - headerHeight - 20;
                            window.scrollTo({
                                top: offsetPosition,
                                behavior: 'smooth'
                            });
                        }
                    }, 100);
                    break;
                case 'Contact':
                    showPage('products');
                    setTimeout(() => {
                        const footer = document.querySelector('footer');
                        if (footer) {
                            const headerHeight = document.querySelector('header')?.offsetHeight || 80;
                            const elementPosition = footer.getBoundingClientRect().top;
                            const offsetPosition = elementPosition + window.pageYOffset - headerHeight - 20;
                            window.scrollTo({
                                top: offsetPosition,
                                behavior: 'smooth'
                            });
                        }
                    }, 100);
                    break;
                case 'My Account':
                    if (userData.isLoggedIn) {
                        showPage('profile');
                    } else {
                        showPage('login');
                    }
                    break;
                case 'My Orders': // Changed from 'Order Tracking' to 'My Orders'
                    if (userData.isLoggedIn) {
                        showPage('profile');
                        setTimeout(() => {
                            // Switch to orders tab
                            const ordersTab = document.querySelector('.profile-nav-item[data-tab="orders"]');
                            if (ordersTab) {
                                ordersTab.click();
                                
                                // Scroll to orders section
                                const ordersSection = document.getElementById('orders');
                                if (ordersSection) {
                                    ordersSection.scrollIntoView({ behavior: 'smooth' });
                                }
                            }
                        }, 100);
                    } else {
                        alert('Please login to view your orders.');
                        showPage('login');
                    }
                    break;
                case 'Delivery Information':
                    showInfoPage('delivery-info-page');
                    break;
                case 'FAQs':
                    showInfoPage('faqs-page');
                    break;
            }
        });
    });
    
}
    function initializeProductQuantitySelectors() {
        const quantitySelects = document.querySelectorAll('.quantity-select');
        
        quantitySelects.forEach(select => {
            const productId = String(select.getAttribute('data-product-id') || '');
            if (productId && productDatabase[productId]) updateProductPrice(select);
        });
    }

    function setupProductFilters() {
        const searchInput = document.querySelector('.search-input');
        if (searchInput && !searchInput.dataset.catalogBound) {
            searchInput.dataset.catalogBound = 'true';
            let searchTimer;
            searchInput.addEventListener('input', function() {
                clearTimeout(searchTimer);
                searchTimer = setTimeout(() => searchProducts(this.value), 250);
            });
        }
    }
    function filterProductsByCategory(category) {
        catalogCategory = category === 'all' ? '' : String(category || '');
        loadCatalogProducts();
    }
    function updateProductPrice(selectElement) {
        const productId = String(selectElement.getAttribute('data-product-id') || '');
        const selectedValue = String(selectElement.value || '1');
        const productCard = selectElement.closest('.product-card');
        const product = productDatabase[productId];
        if (!product || !productCard) return;

        const currentPriceElement = productCard.querySelector('.current-price');
        const originalPriceElement = productCard.querySelector('.original-price');
        const discountElement = productCard.querySelector('.discount');
        const selectedPrice = catalogPrice(product, selectedValue);
        const selectedOriginalPrice = Number(product.originalPrices[selectedValue] || selectedPrice);
        const selectedDiscount = Number(product.discounts[selectedValue] || 0);

        if (currentPriceElement) currentPriceElement.textContent = formatCatalogPrice(selectedPrice);
        if (originalPriceElement) {
            originalPriceElement.textContent = formatCatalogPrice(selectedOriginalPrice);
            originalPriceElement.hidden = !selectedDiscount;
        }
        if (discountElement) {
            discountElement.textContent = `${selectedDiscount}% off`;
            discountElement.hidden = !selectedDiscount;
        }

        const availableStock = Number(product.stockByOption[selectedValue] ?? product.stock);
        const stockElement = productCard.querySelector('.product-stock');
        const addButton = productCard.querySelector('.add-to-cart');
        if (stockElement) {
            stockElement.textContent = availableStock > 0 ? `In stock (${availableStock})` : 'Out of stock';
            stockElement.classList.toggle('in-stock', availableStock > 0);
            stockElement.classList.toggle('out-of-stock', availableStock <= 0);
        }
        if (addButton) {
            addButton.disabled = availableStock <= 0;
            addButton.textContent = availableStock > 0 ? 'Add to Cart' : 'Out of Stock';
        }
    }
    function initializeLoginPage() {
        console.log('Initializing login page...');
        
        switchTab('username');
        
        const otpSection = document.getElementById('otp-section');
        const getOtpBtn = document.getElementById('get-otp-btn');
        const loginBtn = document.getElementById('login-btn');
        
        if (otpSection) otpSection.style.display = 'none';
        if (getOtpBtn) getOtpBtn.style.display = 'block';
        if (loginBtn) loginBtn.style.display = 'none';
        
        const otpInputs = document.querySelectorAll('.otp-input');
        otpInputs.forEach(input => input.value = '');
        
        document.querySelectorAll('.error-message').forEach(error => {
            error.textContent = '';
            error.style.display = 'none';
        });
    }

    function initializeSignupPage() {
        console.log('Initializing signup page...');
        const signupForm = document.getElementById('signup-form');
        if (signupForm) signupForm.reset();
        
        document.querySelectorAll('.error-message').forEach(error => {
            error.textContent = '';
            error.style.display = 'none';
        });
    }

    function setupEventListeners() {
        console.log('Setting up event listeners...');
        setupLoginEvents();
        setupSignupEvents();
        setupNavigationEvents();
        setupProductEvents();
        setupModalEvents();
        setupLazyLoading();
        setupCouponEvents();
        setupCheckoutEvents();
        setupUPIPaymentEvents();
        setupFeedbackEvents();
        setupEmptyCartButtons(); // Add this line
    }

    // ===== LOGIN FUNCTIONALITY =====
    function setupLoginEvents() {
        const showSignupLink = document.getElementById('show-signup');
        const loginForm = document.getElementById('login-form');

        if (showSignupLink) {
            showSignupLink.addEventListener('click', function(e) {
                e.preventDefault();
                console.log('Switching to signup page');
                showPage('signup');
            });
        }

        if (loginForm) {
            loginForm.addEventListener('submit', function(e) {
                e.preventDefault();
                handleLogin(e);
            });
        }

        const otpRequestButton = document.getElementById('customer-otp-request');
        const otpResendButton = document.getElementById('customer-otp-resend');
        const otpVerifyButton = document.getElementById('customer-otp-verify');
        const otpEmailInput = document.getElementById('customer-otp-email');
        const otpCodeInput = document.getElementById('customer-otp-code');
        const otpCodeStep = document.getElementById('customer-otp-code-step');
        const otpMessage = document.getElementById('customer-otp-message');

        const requestCustomerCode = async button => {
            const email = otpEmailInput?.value.trim();
            if (!email || !validateEmail(email)) {
                if (otpMessage) otpMessage.textContent = 'Enter a valid email address.';
                return;
            }
            if (button.disabled) return;
            const originalText = button.textContent;
            button.disabled = true;
            button.textContent = 'Sending...';
            try {
                await customerApiRequest('/auth/customer/request-login-otp', {
                    method: 'POST',
                    body: JSON.stringify({ email })
                });
                if (otpCodeStep) otpCodeStep.hidden = false;
                if (otpMessage) otpMessage.textContent = 'If the account exists, a sign-in code has been emailed. It expires in 10 minutes.';
            } catch (error) {
                if (otpMessage) otpMessage.textContent = error.message || 'Unable to send a sign-in code.';
            } finally {
                setTimeout(() => {
                    button.disabled = false;
                    button.textContent = originalText;
                }, 30000);
            }
        };
        otpRequestButton?.addEventListener('click', () => requestCustomerCode(otpRequestButton));
        otpResendButton?.addEventListener('click', () => requestCustomerCode(otpResendButton));
        otpVerifyButton?.addEventListener('click', async () => {
            const email = otpEmailInput?.value.trim();
            const otp = otpCodeInput?.value.trim();
            if (!email || !validateEmail(email) || !/^\d{6}$/.test(otp || '')) {
                if (otpMessage) otpMessage.textContent = 'Enter a valid email address and 6-digit code.';
                return;
            }
            if (otpVerifyButton.disabled) return;
            otpVerifyButton.disabled = true;
            const originalText = otpVerifyButton.textContent;
            otpVerifyButton.textContent = 'Verifying...';
            try {
                const result = await customerApiRequest('/auth/customer/verify-login-otp', {
                    method: 'POST',
                    body: JSON.stringify({ email, otp })
                });
                userData.isLoggedIn = true;
                userData.id = result.user.id;
                userData.name = result.user.name;
                userData.username = result.user.username || '';
                userData.email = result.user.email;
                userData.phone = result.user.phone || '';
                userData.avatar = result.user.avatar || '';
                userData.addresses = result.user.addresses || [];
                userData.token = result.token;
                saveUserData();
                try {
                    await loadCustomerOrders();
                } catch (error) {
                    console.error('Signed in, but customer order data could not be loaded:', error);
                    showToastMessage(`Signed in, but account data could not be loaded: ${error.message}`);
                }
                showPage('products');
                showToastMessage('Signed in successfully.');
            } catch (error) {
                if (otpMessage) otpMessage.textContent = error.message || 'The sign-in code could not be verified.';
            } finally {
                otpVerifyButton.disabled = false;
                otpVerifyButton.textContent = originalText;
            }
        });

        prepareGoogleSignIn().catch(error => {
            console.error('Unable to prepare Google sign-in:', error);
        });

        document.addEventListener('click', function(e) {
            const target = e.target instanceof Element ? e.target : null;
            const loginButton = target?.closest('.username-login-btn, .phone-login-btn');
            if (loginButton) {
                currentTab = loginButton.classList.contains('username-login-btn') ? 'username' : 'phone';
            }
        });
    }

    // ===== SIGNUP FUNCTIONALITY =====
    function setupSignupEvents() {
        const showLoginLink = document.getElementById('show-login');
        const signupForm = document.getElementById('signup-form');

        if (showLoginLink) {
            showLoginLink.addEventListener('click', function(e) {
                e.preventDefault();
                console.log('Switching to login page');
                showPage('login');
            });
        }

        if (signupForm) {
            signupForm.addEventListener('submit', function(e) {
                e.preventDefault();
                handleSignup(e);
            });
        }
    }

    // ===== NAVIGATION FUNCTIONALITY =====
    function setupNavigationEvents() {
        const userIcon = document.getElementById('user-icon');
        if (userIcon) {
            userIcon.addEventListener('click', function(e) {
                e.preventDefault();
                if (userData.isLoggedIn) {
                    showPage('profile');
                } else {
                    showPage('login');
                }
            });
        }

        const cartIcon = document.querySelector('.cart-icon');
        if (cartIcon) {
            cartIcon.addEventListener('click', function(e) {
                e.preventDefault();
                showPage('cart');
            });
        }

        const profileCartIcon = document.getElementById('profile-cart-icon');
        if (profileCartIcon) {
            profileCartIcon.addEventListener('click', function(e) {
                e.preventDefault();
                showPage('cart');
            });
        }

        const cartUserIcon = document.getElementById('cart-user-icon');
        if (cartUserIcon) {
            cartUserIcon.addEventListener('click', function(e) {
                e.preventDefault();
                showPage('profile');
            });
        }

        const backToProductsBtns = document.querySelectorAll('#back-to-products, #cart-back-to-products, #empty-cart-shop, #start-shopping, #browse-products, #continue-shopping');
        backToProductsBtns.forEach(btn => {
            if (btn) {
                btn.addEventListener('click', function(e) {
                    e.preventDefault();
                    showPage('products');
                });
            }
        });

        const checkoutBackToCart = document.getElementById('checkout-back-to-cart');
        if (checkoutBackToCart) {
            checkoutBackToCart.addEventListener('click', function(e) {
                e.preventDefault();
                showPage('cart');
            });
        }

        const searchForm = document.querySelector('.search-form');
        if (searchForm) {
            searchForm.addEventListener('submit', function(e) {
                e.preventDefault();
                const searchInput = this.querySelector('.search-input');
                const searchTerm = searchInput.value.trim();
                
                if (searchTerm) {
                    showPage('products');
                    setTimeout(() => {
                        searchProducts(searchTerm);
                        searchInput.value = searchTerm;
                        showToastMessage(`Search results for: ${searchTerm}`);
                    }, 100);
                }
            });
        }
    }

    // ===== PRODUCT FUNCTIONALITY =====
    function setupProductEvents() {
        document.addEventListener('click', function(e) {
            const target = e.target instanceof Element ? e.target : null;
            if (!target) return;

            const detailAddButton = target.closest('.product-details-add');
            if (detailAddButton) {
                const productId = String(detailAddButton.dataset.productId || '');
                if (productId) {
                    addToCart(productId, 1);
                    document.getElementById('product-details-modal')?.classList.remove('active');
                }
                return;
            }

            const detailsButton = target.closest('.product-details-btn');
            if (detailsButton) {
                showProductDetails(String(detailsButton.dataset.productId || ''));
                return;
            }

            const addButton = target.closest('.product-card .add-to-cart');
            if (addButton) {
                const productCard = addButton.closest('.product-card');
                const productId = String(productCard?.getAttribute('data-product-id') || '');
                const quantitySelect = productCard?.querySelector('.quantity-select');
                if (productId) addToCart(productId, Number(quantitySelect?.value || 1));
            }
            
            if (target.classList.contains('wishlist-btn')) {
                const productCard = target.closest('.product-card');
                if (productCard) {
                    const productId = String(productCard.getAttribute('data-product-id') || '');
                    addToWishlist(productId);
                }
            }
            
            if (target.classList.contains('quick-view-btn')) {
                const productCard = target.closest('.product-card');
                if (productCard) {
                    const productId = String(productCard.getAttribute('data-product-id') || '');
                    showQuickView(productId);
                }
            }
        });
    }

    // ===== PROFILE FUNCTIONALITY =====
    function initializeProfileEvents() {
        const profileNavItems = document.querySelectorAll('.profile-nav-item');
        profileNavItems.forEach(item => {
            if (!item.classList.contains('logout-btn')) {
                item.addEventListener('click', function(e) {
                    e.preventDefault();
                    const tab = this.getAttribute('data-tab');
                    
                    profileNavItems.forEach(navItem => navItem.classList.remove('active'));
                    this.classList.add('active');
                    
                    const profileTabs = document.querySelectorAll('.profile-tab');
                    profileTabs.forEach(tabElement => tabElement.classList.remove('active'));
                    
                    const activeTab = document.getElementById(tab);
                    if (activeTab) {
                        activeTab.classList.add('active');
                    }
                });
            }
        });

        const logoutBtn = document.querySelector('.logout-btn');
        if (logoutBtn) {
            logoutBtn.addEventListener('click', function(e) {
                e.preventDefault();
                handleLogout();
            });
        }

        const profileForm = document.getElementById('profile-form');
        if (profileForm) {
            profileForm.addEventListener('submit', function(e) {
                e.preventDefault();
                saveProfile();
            });
        }

        const addAddressBtn = document.getElementById('add-new-address-btn');
        if (addAddressBtn) {
            addAddressBtn.addEventListener('click', function() {
                resetAddressForm();
                showAddressForm();
            });
        }

        const cancelAddressBtn = document.getElementById('cancel-address-btn');
        if (cancelAddressBtn) {
            cancelAddressBtn.addEventListener('click', function() {
                const addressFormContainer = document.getElementById('address-form-container');
                if (addressFormContainer) {
                    addressFormContainer.style.display = 'none';
                }
            });
        }

        const modalCloseBtns = document.querySelectorAll('.modal-close, .modal-cancel');
        modalCloseBtns.forEach(btn => {
            btn.addEventListener('click', function() {
                hideAddAddressModal();
            });
        });
        
        document.addEventListener('click', function(e) {
            if (e.target.classList.contains('btn-edit-address')) {
                e.preventDefault();
                const addressId = parseInt(e.target.getAttribute('data-address-id'));
                editAddress(addressId);
            }
            
            if (e.target.classList.contains('btn-delete-address')) {
                e.preventDefault();
                const addressId = parseInt(e.target.getAttribute('data-address-id'));
                deleteAddress(addressId);
            }
            
            if (e.target.classList.contains('btn-set-default')) {
                e.preventDefault();
                const addressId = parseInt(e.target.getAttribute('data-address-id'));
                setDefaultAddress(addressId);
            }
        });
        
        document.addEventListener('click', function(e) {
            if (e.target.classList.contains('btn-track-order') || e.target.classList.contains('track-order-btn')) {
                e.preventDefault();
                const orderId = e.target.getAttribute('data-order-id') || 
                               e.target.closest('.order-card')?.querySelector('h4')?.textContent?.replace('Order #', '');
                
                if (userData.orders && userData.orders.length > 0) {
                    if (orderId) {
                        showOrderTracking(orderId);
                    } else {
                        showOrderTracking(userData.orders[userData.orders.length - 1].id);
                    }
                } else {
                    alert('No orders found! Please place an order first.');
                }
            }
        });
    }
let legacyAvatarMigrationPending = false;

async function saveCustomerAvatar(file) {
    const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
    if (!allowedTypes.has(file.type)) {
        throw new Error('Choose a JPEG, PNG, WebP, or GIF image.');
    }
    if (file.size > 5 * 1024 * 1024) {
        throw new Error('The image must be smaller than 5 MB.');
    }
    if (!userData.token) {
        throw new Error('Please sign in before uploading a profile image.');
    }

    const formData = new FormData();
    const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }[file.type];
    formData.append('image', file, file.name || `customer-avatar.${extension}`);
    const response = await fetch(`${PRODUCT_API_BASE_URL}/upload/avatar`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${userData.token}` },
        body: formData
    });
    const responseText = await response.text();
    let result = {};
    if (responseText) {
        try {
            result = JSON.parse(responseText);
        } catch {
            result = { message: responseText };
        }
    }
    if (!response.ok || result.success === false) {
        throw new Error(result.message || `Image upload failed (${response.status})`);
    }
    const avatarPath = result.data?.url;
    if (!avatarPath) throw new Error('The upload did not return an image URL.');

    const profileResult = await customerApiRequest('/auth/me', {
        method: 'PUT',
        body: JSON.stringify({ avatar: avatarPath })
    });
    userData.avatar = profileResult.data?.avatar || avatarPath;
    localStorage.removeItem('profileAvatar');
    localStorage.setItem('organicMartUserData', JSON.stringify(userData));
    window.userData = userData;

    const avatarImage = document.getElementById('profile-avatar-img');
    if (avatarImage) avatarImage.src = catalogImageUrl(userData.avatar);
    showToastMessage('Profile image saved successfully!');
}

function handleCustomerAvatarFile(file) {
    if (!file) return;
    saveCustomerAvatar(file).catch(error => {
        console.error('Unable to save customer profile image:', error);
        showToastMessage(`Profile image was not saved: ${error.message}`);
    });
}

async function migrateLegacyCustomerAvatar(dataUrl) {
    if (legacyAvatarMigrationPending) return;
    legacyAvatarMigrationPending = true;
    try {
        const response = await fetch(dataUrl);
        const blob = await response.blob();
        const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }[blob.type];
        if (!extension) throw new Error('The saved profile image format is not supported.');
        const file = new File([blob], `customer-avatar.${extension}`, { type: blob.type });
        await saveCustomerAvatar(file);
    } finally {
        legacyAvatarMigrationPending = false;
    }
}

const avatarUpload = document.getElementById('avatar-upload');
if (avatarUpload) {
    avatarUpload.addEventListener('change', function(event) {
        handleCustomerAvatarFile(event.target.files?.[0]);
    });
}

window.addEventListener('load', function() {
    const savedAvatar = userData.avatar || localStorage.getItem('profileAvatar');
    const avatarImage = document.getElementById('profile-avatar-img');
    if (savedAvatar && avatarImage) {
        avatarImage.src = savedAvatar.startsWith('data:') ? savedAvatar : catalogImageUrl(savedAvatar);
    }
});

// Optional: Handle drag and drop
const profileAvatar = document.querySelector('.profile-avatar');

profileAvatar.addEventListener('dragover', function(e) {
    e.preventDefault();
    this.classList.add('drag-over');
});

profileAvatar.addEventListener('dragleave', function() {
    this.classList.remove('drag-over');
});

profileAvatar.addEventListener('drop', function(e) {
    e.preventDefault();
    this.classList.remove('drag-over');
    
    handleCustomerAvatarFile(e.dataTransfer.files[0]);
});

// Add this function to handle empty cart buttons
function setupEmptyCartButtons() {
    // Handle "Start Shopping" button in empty cart
    const startShoppingBtn = document.getElementById('start-shopping');
    if (startShoppingBtn) {
        // Remove any existing listeners
        const newBtn = startShoppingBtn.cloneNode(true);
        startShoppingBtn.parentNode.replaceChild(newBtn, startShoppingBtn);
        
        newBtn.addEventListener('click', function(e) {
            e.preventDefault();
            console.log('Start Shopping button clicked');
            showPage('products');
        });
    }
    
    // Handle "Browse Products" button in empty wishlist
    const browseProductsBtn = document.getElementById('browse-products');
    if (browseProductsBtn) {
        const newBtn = browseProductsBtn.cloneNode(true);
        browseProductsBtn.parentNode.replaceChild(newBtn, browseProductsBtn);
        
        newBtn.addEventListener('click', function(e) {
            e.preventDefault();
            showPage('products');
        });
    }
    
    // Handle "Continue Shopping" button in confirmation page
    const continueShoppingBtn = document.getElementById('continue-shopping');
    if (continueShoppingBtn) {
        const newBtn = continueShoppingBtn.cloneNode(true);
        continueShoppingBtn.parentNode.replaceChild(newBtn, continueShoppingBtn);
        
        newBtn.addEventListener('click', function(e) {
            e.preventDefault();
            showPage('products');
        });
    }
}

// Call this function whenever cart is rendered
function renderCart() {
    console.log('Rendering cart...');
    const cartItemsContainer = document.querySelector('.cart-items');
    const cartSummary = document.querySelector('.cart-summary');
    
    if (!cartItemsContainer || !cartSummary) {
        console.error('Cart container elements not found');
        return;
    }
    
    cartItemsContainer.innerHTML = '';
    cartSummary.innerHTML = '';
    
    if (!userData.cart || userData.cart.length === 0) {
        console.log('Cart is empty');
        cartItemsContainer.innerHTML = `
            <div class="empty-cart">
                <i class="fas fa-shopping-cart"></i>
                <h3>Your Cart is Empty</h3>
                <p>Add some organic goodness to your cart!</p>
                <a href="#products-grid" class="btn" id="empty-cart-shop">Start Shopping</a>
            </div>
        `;
        
        cartSummary.innerHTML = `
            <h3>Order Summary</h3>
            <div class="summary-row">
                <span>Subtotal</span>
                <span id="cart-subtotal">₹0</span>
            </div>
            <div class="summary-row">
                <span>Delivery</span>
                <span id="cart-delivery">₹0</span>
            </div>
            <div class="summary-row">
                <span>Tax</span>
                <span id="cart-tax">₹0</span>
            </div>
            <div class="summary-row total">
                <span>Total</span>
                <span id="cart-total">₹0</span>
            </div>
            <button class="btn btn-checkout" id="checkout-btn" disabled>Proceed to Checkout</button>
        `;
        
        // Setup empty cart buttons after rendering
        setTimeout(setupEmptyCartButtons, 50);
        return;
    }
    
    // ... rest of your cart rendering code ...
    
    // Setup empty cart buttons after rendering (in case there are any)
    setTimeout(setupEmptyCartButtons, 50);
}

// Also add this to your setupEventListeners function
function setupEventListeners() {
    console.log('Setting up event listeners...');
    setupLoginEvents();
    setupSignupEvents();
    setupNavigationEvents();
    setupProductEvents();
    setupModalEvents();
    setupLazyLoading();
    setupCouponEvents();
    setupCheckoutEvents();
    setupUPIPaymentEvents();
    setupFeedbackEvents();
    setupEmptyCartButtons(); // Add this line
}

// Add a global click handler as a fallback
document.addEventListener('click', function(e) {
    // Handle any "Start Shopping" buttons
    if (e.target.id === 'start-shopping' || 
        e.target.id === 'empty-cart-shop' || 
        e.target.id === 'browse-products' ||
        e.target.id === 'continue-shopping' ||
        e.target.closest('#start-shopping') ||
        e.target.closest('#empty-cart-shop') ||
        e.target.closest('#browse-products') ||
        e.target.closest('#continue-shopping')) {
        
        e.preventDefault();
        console.log('Shopping button clicked via global handler');
        showPage('products');
    }
});
    // ===== CART FUNCTIONALITY =====
    function setupCartEventListeners() {
        if (document.body.dataset.cartEventsBound === 'true') return;
        document.body.dataset.cartEventsBound = 'true';
        console.log('Setting up cart event listeners...');

        document.addEventListener('change', function(e) {
            const select = e.target.closest('.cart-item .quantity-select');
            if (!select) return;

            const cartItem = select.closest('.cart-item');
            const productId = String(cartItem?.getAttribute('data-product-id') || '');
            const currentOption = String(cartItem?.getAttribute('data-quantity-option') || '1');
            if (productId) {
                updateCartItemOption(productId, currentOption, String(select.value || '1'));
            }
        });
        
        document.addEventListener('click', function(e) {
            if (e.target.classList.contains('quantity-decrease')) {
                const cartItem = e.target.closest('.cart-item');
                if (cartItem) {
                    const productId = String(cartItem.getAttribute('data-product-id') || '');
                    const quantityOption = String(cartItem.getAttribute('data-quantity-option') || '1');
                    console.log('Decreasing quantity for product:', productId);
                    if (productId) {
                        updateCartQuantity(productId, quantityOption, -1);
                    }
                }
            }
            
            if (e.target.classList.contains('quantity-increase')) {
                const cartItem = e.target.closest('.cart-item');
                if (cartItem) {
                    const productId = String(cartItem.getAttribute('data-product-id') || '');
                    const quantityOption = String(cartItem.getAttribute('data-quantity-option') || '1');
                    console.log('Increasing quantity for product:', productId);
                    if (productId) {
                        updateCartQuantity(productId, quantityOption, 1);
                    }
                }
            }
            
            if (e.target.classList.contains('remove-item') || 
                e.target.closest('.remove-item')) {
                console.log('Remove item button clicked');
                const removeBtn = e.target.classList.contains('remove-item') ? 
                    e.target : e.target.closest('.remove-item');
                const cartItem = removeBtn.closest('.cart-item');
                if (cartItem) {
                    const productId = String(cartItem.getAttribute('data-product-id') || '');
                    const quantityOption = String(cartItem.getAttribute('data-quantity-option') || '1');
                    console.log('Removing product from cart:', productId);
                    if (productId) {
                        removeFromCart(productId, quantityOption);
                    }
                }
            }
            
            if (e.target.classList.contains('move-to-wishlist')) {
                const cartItem = e.target.closest('.cart-item');
                if (cartItem) {
                    const productId = String(cartItem.getAttribute('data-product-id') || '');
                    moveToWishlist(productId);
                }
            }
            
            if (e.target.classList.contains('save-for-later')) {
                const cartItem = e.target.closest('.cart-item');
                if (cartItem) {
                    const productId = String(cartItem.getAttribute('data-product-id') || '');
                    saveForLater(productId);
                }
            }
        });
        
        document.addEventListener('click', function(e) {
            if (e.target.id === 'checkout-btn' || e.target.closest('#checkout-btn')) {
                e.preventDefault();
                if (userData.cart.length > 0) {
                    showPage('checkout');
                }
            }
            
            if (e.target.id === 'empty-cart-shop' || e.target.closest('#empty-cart-shop')) {
                e.preventDefault();
                showPage('products');
            }
        });
    }

    // ===== CHECKOUT FUNCTIONALITY =====
   // Add this to your setupCheckoutEvents function
function setupCheckoutEvents() {
    if (document.body.dataset.checkoutEventsBound === 'true') return;
    document.body.dataset.checkoutEventsBound = 'true';
    document.addEventListener('click', async function(e) {
        const target = e.target instanceof Element ? e.target.closest('.btn-next, .btn-prev') : null;
        if (!target) return;
        e.preventDefault();
        const nextStep = target.getAttribute('data-next');
        const prevStep = target.getAttribute('data-prev');
        const step = nextStep || prevStep;
        if (!step) return;
        const wasDisabled = target.disabled;
        target.disabled = true;
        try {
            await navigateToStep(step);
        } catch (error) {
            console.error('Unable to continue checkout:', error);
            showToastMessage(error.message || 'Unable to continue checkout. Please try again.');
        } finally {
            target.disabled = wasDisabled;
        }
    });
}
    function initializeCheckout() {
        updateCheckoutSummary();
        setupAddressManagement();
        setupDeliveryOptions();
        setupPaymentMethods();
        setupCheckoutSteps();
        fixCheckoutStepsDisplay();
    }

    function initializeCheckoutSteps() {
        console.log('Initializing checkout steps...');
        
        let activeStep = 'delivery';
        const visibleStep = document.querySelector('.checkout-step.active');
        if (visibleStep) {
            activeStep = visibleStep.id.replace('-step', '');
        }
        
        updateStepIndicators(activeStep);
    }

    function updateStepIndicators(activeStep) {
        console.log('Updating step indicators for:', activeStep);
        
        const steps = document.querySelectorAll('.checkout-steps .step');
        if (!steps || steps.length === 0) {
            console.log('No step indicators found');
            return;
        }
        
        // Add step numbers if they're empty
        steps.forEach((step, index) => {
            const stepNumber = step.querySelector('.step-number');
            if (stepNumber && !stepNumber.textContent.trim()) {
                stepNumber.textContent = index + 1;
            }
        });
        
        const stepIndexMap = {
            'delivery': 0,
            'payment': 1,
            'confirmation': 2
        };
        
        const activeIndex = stepIndexMap[activeStep] !== undefined ? stepIndexMap[activeStep] : 0;
        
        steps.forEach((step, index) => {
            step.classList.remove('active');
            step.classList.remove('completed');
            
            if (index === activeIndex) {
                step.classList.add('active');
            } else if (index < activeIndex) {
                step.classList.add('completed');
            }
            
            const stepNumber = step.querySelector('.step-number');
            if (stepNumber) {
                if (index === activeIndex) {
                    stepNumber.style.backgroundColor = '#4CAF50';
                    stepNumber.style.color = 'white';
                    stepNumber.style.transform = 'scale(1.1)';
                } else if (index < activeIndex) {
                    stepNumber.style.backgroundColor = '#4CAF50';
                    stepNumber.style.color = 'white';
                    stepNumber.style.transform = 'scale(1)';
                } else {
                    stepNumber.style.backgroundColor = '#e0e0e0';
                    stepNumber.style.color = '#666';
                    stepNumber.style.transform = 'scale(1)';
                }
            }
            
            const stepLabel = step.querySelector('.step-label');
            if (stepLabel) {
                if (index === activeIndex) {
                    stepLabel.style.color = '#4CAF50';
                    stepLabel.style.fontWeight = 'bold';
                } else if (index < activeIndex) {
                    stepLabel.style.color = '#4CAF50';
                    stepLabel.style.fontWeight = 'normal';
                } else {
                    stepLabel.style.color = '#666';
                    stepLabel.style.fontWeight = 'normal';
                }
            }
        });
        
        updateCheckoutProgressLine(activeIndex, steps.length);
    }

    function updateCheckoutProgressLine(activeIndex, totalSteps) {
        const checkoutSteps = document.querySelector('.checkout-steps');
        if (!checkoutSteps) return;
        
        const existingLine = checkoutSteps.querySelector('.progress-line');
        if (existingLine) existingLine.remove();
        
        const progressLine = document.createElement('div');
        progressLine.className = 'progress-line';
        progressLine.style.cssText = `
            
        `;
        
        const progressPercentage = activeIndex / (totalSteps - 1) * 100;
        
        const filledLine = document.createElement('div');
        filledLine.className = 'progress-filled';
        filledLine.style.cssText = `
          
        `;
        
        progressLine.appendChild(filledLine);
        checkoutSteps.style.position = 'relative';
        checkoutSteps.appendChild(progressLine);
    }

    function fixCheckoutStepsDisplay() {
        const checkoutSteps = document.querySelector('.checkout-steps');
        if (checkoutSteps) {
            checkoutSteps.style.display = 'flex';
            checkoutSteps.style.visibility = 'visible';
            checkoutSteps.style.opacity = '1';
            
            const steps = checkoutSteps.querySelectorAll('.step');
            steps.forEach(step => {
                step.style.display = 'flex';
                step.style.alignItems = 'center';
                step.style.gap = '8px';
                step.style.position = 'relative';
                step.style.zIndex = '2';
            });
        }
    }
    
    function setupCheckoutSteps() {
        console.log('Checkout steps setup complete');
        
        const trackOrderBtn = document.getElementById('track-order');
        if (trackOrderBtn) {
            trackOrderBtn.addEventListener('click', function() {
                if (userData.orders && userData.orders.length > 0) {
                    showOrderTracking(userData.orders[userData.orders.length - 1].id);
                } else {
                    alert('No orders found! Please place an order first.');
                }
            });
        }
    }

    // ===== ADDRESS MANAGEMENT =====
    function setupAddressManagement() {
        const addressForm = document.getElementById('address-form');
        
        if (!addressForm) return;
        
        const formInputs = addressForm.querySelectorAll('input, textarea');
        
        addressForm.style.display = 'none';
        
        const savedAddressesSection = document.querySelector('.saved-addresses-section');
        if (savedAddressesSection) {
            savedAddressesSection.style.display = 'block';
            const firstAddressRadio = savedAddressesSection.querySelector('input[type="radio"]');
            if (firstAddressRadio) {
                firstAddressRadio.checked = true;
                const addressId = parseInt(firstAddressRadio.value);
                const address = userData.addresses.find(addr => addr.id === addressId);
                if (address) {
                    fillFormWithAddress(address);
                }
            }
        }

        const addAddressForCheckout = document.getElementById('checkout-add-address');
        if (addAddressForCheckout && addAddressForCheckout.dataset.bound !== 'true') {
            addAddressForCheckout.dataset.bound = 'true';
            addAddressForCheckout.addEventListener('click', function() {
                if (!userData.token) {
                    showToastMessage('Please sign in before adding a delivery address.');
                    showPage('login');
                    return;
                }
                window.returnToCheckoutAfterAddressSave = true;
                showPage('profile');
                const addressesTab = document.querySelector('.profile-nav-item[data-tab="addresses"]');
                if (addressesTab) addressesTab.click();
                const addAddressButton = document.getElementById('add-new-address-btn');
                if (addAddressButton) addAddressButton.click();
            });
        }
        
        const savedAddressRadios = document.querySelectorAll('input[name="saved-address"]');
        if (savedAddressRadios.length > 0) {
            savedAddressRadios.forEach(radio => {
                radio.addEventListener('change', function() {
                    if (this.value === 'new') {
                        addressForm.style.display = 'block';
                        clearForm(formInputs);
                        const saveAddressCheckbox = document.getElementById('save-address');
                        if (saveAddressCheckbox) saveAddressCheckbox.checked = true;
                    } else {
                        addressForm.style.display = 'none';
                        const addressId = parseInt(this.value);
                        const address = userData.addresses.find(addr => addr.id === addressId);
                        if (address) {
                            fillFormWithAddress(address);
                        }
                    }
                });
            });
        }
        
        document.addEventListener('click', function(e) {
            if (e.target.classList.contains('btn-edit-address-checkout')) {
                e.preventDefault();
                const addressId = parseInt(e.target.getAttribute('data-address-id'));
                
                const newAddressRadio = document.getElementById('address-new');
                if (newAddressRadio) {
                    newAddressRadio.checked = true;
                    addressForm.style.display = 'block';
                    
                    const address = userData.addresses.find(addr => addr.id === addressId);
                    if (address) {
                        fillFormWithAddress(address);
                    }
                }
            }
        });
        
        renderCheckoutAddresses();
    }

    function fillFormWithAddress(address) {
        const elements = {
            'delivery-name': address.fullName || address.name || '',
            'delivery-phone': address.phone || '',
            'delivery-address': address.street || '',
            'delivery-city': address.city || '',
            'delivery-pincode': address.pincode || '',
            'delivery-state': address.state || ''
        };
        
        Object.keys(elements).forEach(id => {
            const element = document.getElementById(id);
            if (element) {
                element.value = elements[id];
            }
        });
    }

    function clearForm(formInputs) {
        formInputs.forEach(input => {
            if (input.type !== 'checkbox') {
                input.value = '';
            }
        });
    }

    function renderCheckoutAddresses() {
        const savedAddressesList = document.getElementById('saved-addresses-list');
        if (!savedAddressesList) return;
        if (!userData.addresses || userData.addresses.length === 0) {
            const emptyMessage = document.createElement('p');
            emptyMessage.className = 'catalog-message';
            emptyMessage.textContent = 'No saved delivery addresses yet. Add one to continue.';
            savedAddressesList.replaceChildren(emptyMessage);
            return;
        }
        
        savedAddressesList.innerHTML = '';
        const preferredAddress = userData.addresses.find(
            address => String(address.id) === String(window.preferredCheckoutAddressId)
        );
        const selectedAddressId = String(
            (preferredAddress || userData.addresses.find(address => address.default) || userData.addresses[0]).id
        );
        window.preferredCheckoutAddressId = null;
        
        userData.addresses.forEach(address => {
            const addressItem = document.createElement('div');
            addressItem.className = 'address-option';
            addressItem.innerHTML = `
                <input type="radio" name="saved-address" id="address-${escapeHtml(String(address.id))}" value="${escapeHtml(String(address.id))}" ${String(address.id) === selectedAddressId ? 'checked' : ''}>
                <label for="address-${escapeHtml(String(address.id))}">
                    <div class="address-option-content">
                        <div class="address-option-header">
                            <strong>${escapeHtml(String(address.name || 'Address'))}</strong>
                            ${address.default ? '<span class="default-badge">Default</span>' : ''}
                        </div>
                        <div class="address-option-details">
                            <p>${escapeHtml(String(address.fullName || address.name || ''))}</p>
                            <p>${escapeHtml(String(address.street || ''))}</p>
                            <p>${escapeHtml(String(address.city || ''))}, ${escapeHtml(String(address.state || ''))} - ${escapeHtml(String(address.pincode || ''))}</p>
                            <p>Phone: ${escapeHtml(String(address.phone || ''))}</p>
                        </div>
                    </div>
                </label>
            `;
            savedAddressesList.appendChild(addressItem);
        });
          document.querySelectorAll('.btn-edit-address-checkout').forEach(btn => {
            btn.addEventListener('click', function(e) {
                e.preventDefault();
                e.stopPropagation();
                const addressId = parseInt(this.getAttribute('data-address-id'));
                
                const newAddressRadio = document.getElementById('address-new');
                if (newAddressRadio) {
                    newAddressRadio.checked = true;
                    newAddressRadio.dispatchEvent(new Event('change'));
                    
                    const address = userData.addresses.find(addr => addr.id === addressId);
                    if (address) {
                        fillFormWithAddress(address);
                    }
                }
            });
        });    
        document.querySelectorAll('input[name="saved-address"]').forEach(radio => {
            radio.addEventListener('change', function() {
                const addressForm = document.getElementById('address-form');
                if (this.value !== 'new') {
                    if (addressForm) {
                        addressForm.style.display = 'none';
                    }
                } else {
                    if (addressForm) {
                        addressForm.style.display = 'block';
                    }
                }
            });
        });
    }

    // ===== DELIVERY OPTIONS =====
    function setupDeliveryOptions() {
        const deliveryOptions = document.querySelectorAll('.delivery-option input');
        deliveryOptions.forEach(option => {
            option.addEventListener('change', function() {
                updateDeliveryOption(this.value);
            });
        });
    }

    function updateDeliveryOption(option) {
        const deliveryOptions = document.querySelectorAll('.delivery-option');
        deliveryOptions.forEach(opt => opt.classList.remove('active'));
        
        const selectedOption = document.querySelector(`.delivery-option input[value="${option}"]`)?.closest('.delivery-option');
        if (selectedOption) {
            selectedOption.classList.add('active');
        }
        
        updateCheckoutSummary();
    }

    // ===== PAYMENT METHODS =====
    function setupPaymentMethods() {
        console.log('Setting up payment listeners...');
        
        // First, ensure all payment forms are hidden initially
        document.querySelectorAll('.payment-form').forEach(form => {
            form.classList.remove('active');
        });
        
        // Show the default selected payment form (usually card)
        const defaultPayment = document.querySelector('input[name="payment"]:checked');
        if (defaultPayment) {
            const defaultForm = document.getElementById(`${defaultPayment.value}-form`);
            if (defaultForm) {
                defaultForm.classList.add('active');
            }
        }
        
        // Add change event listeners to payment radio buttons
        document.querySelectorAll('input[name="payment"]').forEach(radio => {
            if (radio.dataset.paymentBound === 'true') return;
            radio.dataset.paymentBound = 'true';
            radio.addEventListener('change', function() {
                console.log('Payment method changed to:', this.value);
                
                // Update active class on payment options
                document.querySelectorAll('.payment-option').forEach(option => {
                    option.classList.remove('active');
                });
                this.closest('.payment-option').classList.add('active');
                
                // Hide all payment forms
                document.querySelectorAll('.payment-form').forEach(form => {
                    form.classList.remove('active');
                });
                
                // Show the selected payment form
                const selectedForm = document.getElementById(`${this.value}-form`);
                if (selectedForm) {
                    selectedForm.classList.add('active');
                    console.log(`Showing ${this.value} form`);
                } else {
                    console.error(`Payment form for ${this.value} not found`);
                }
                const placeOrderButton = document.getElementById('place-order-btn');
                if (placeOrderButton) {
                    placeOrderButton.textContent = this.value === 'razorpay' ? 'Pay with Razorpay' : 'Place Order';
                }
                
                // Special handling for UPI
                if (this.value === 'upi') {
                    setTimeout(() => {
                        if (!isQRGenerated) {
                            initializeUPIPayment();
                        }
                    }, 100);
                }
            });
        });

        // Add click event listeners to payment buttons
        if (document.body.dataset.paymentClickBound === 'true') return;
        document.body.dataset.paymentClickBound = 'true';
        document.addEventListener('click', function(e) {
            if (e.target.id === 'card-pay-btn' || e.target.closest('#card-pay-btn')) {
                e.preventDefault();
                const cardForm = document.getElementById('card-form');
                if (validateCardForm(cardForm)) {
                    processPayment('card');
                }
            }
            
            if (e.target.id === 'upi-pay-btn' || e.target.closest('#upi-pay-btn')) {
                e.preventDefault();
                
                if (upiPaymentInProgress) {
                    console.log('UPI payment already in progress');
                    return;
                }
                
                upiPaymentInProgress = true;
                processPayment('upi');
            }
            
            if (e.target.id === 'cod-confirm-btn' || e.target.closest('#cod-confirm-btn')) {
                e.preventDefault();
                processPayment('cod');
            }
        });
    }

    // ===== UPI QR CODE PAYMENT SYSTEM =====
    function setupUPIPaymentEvents() {
        document.addEventListener('DOMContentLoaded', function() {
            if (document.getElementById('upi-payment') && document.getElementById('upi-payment').checked) {
                initializeUPIPayment();
            }
        });

        const upiPaymentRadio = document.getElementById('upi-payment');
        if (upiPaymentRadio) {
            upiPaymentRadio.addEventListener('change', function() {
                if (this.checked && !isQRGenerated) {
                    initializeUPIPayment();
                }
            });
        }
    }

    function initializeUPIPayment() {
        updateOrderAmounts();
        
        // Ensure order ID exists before generating QR
        ensureOrderId();
        
        generateQRCode();
        startTimer();
        updateGenerationTime();
        
        isQRGenerated = true;
        qrExpired = false;
        
        const qrOverlay = document.getElementById('qr-overlay');
        if (qrOverlay) {
            qrOverlay.style.display = 'none';
        }
        
        const qrCodeElement = document.querySelector('.qr-code');
        if (qrCodeElement) {
            qrCodeElement.style.opacity = '1';
            qrCodeElement.style.pointerEvents = 'auto';
        }
    }

    function updateOrderAmounts() {
        const totals = calculateCartTotals();
        
        const elements = {
            'subtotal': totals.subtotal.toFixed(2),
            'tax': totals.tax.toFixed(2),
            'shipping': totals.delivery.toFixed(2),
            'total-amount': totals.total.toFixed(2),
            'display-amount': totals.total.toFixed(2)
        };
        
        Object.keys(elements).forEach(id => {
            const element = document.getElementById(id);
            if (element) {
                element.textContent = id === 'display-amount' ? elements[id] : `₹${elements[id]}`;
            }
        });
        
        return totals.total;
    }

    function generateQRCode() {
        const amount = updateOrderAmounts();
        const merchantUPI = 'organicmart@upi';
        // ensure a consistent id is available
        ensureOrderId();
        console.log('generateQRCode - currentOrderId =', currentOrderId);
        // update all order-id displays
        displayOrderId(currentOrderId);
        // include order id in transaction note of upi link
        const upiLink = `upi://pay?pa=${merchantUPI}&pn=OrganicMart&am=${amount}&cu=INR&tn=Order%20${currentOrderId}`;
        
        const qrContainer = document.getElementById('qr-code');
        if (!qrContainer) return;
        
        qrContainer.innerHTML = '';
        
        const transactionId = 'TXN' + Math.floor(Math.random() * 1000000000).toString().padStart(10, '0');
        const txnIdElement = document.getElementById('txn-id');
        if (txnIdElement) {
            txnIdElement.textContent = transactionId;
        }
        
        try {
            // Check if QRCode library is available
            if (typeof QRCode !== 'undefined') {
                const qrCode = new QRCode(qrContainer, {
                    text: upiLink,
                    width: 250,
                    height: 250,
                    colorDark: "#000000",
                    colorLight: "#ffffff",
                    correctLevel: QRCode.CorrectLevel.H
                });
            } else {
                // Fallback to simple QR code representation
                qrContainer.innerHTML = `
                    <div class="qr-error">
                        <img src="./qr.jpeg" alt="QR Code" id="contact-qr">
                    </div>
                `;
            }
        } catch (error) {
            console.error('QR Code generation error:', error);
            qrContainer.innerHTML = `
                <div class="qr-error">
                    <div style="background: #f8d7da; width: 250px; height: 250px; display: flex; align-items: center; justify-content: center; border: 2px dashed #f44336; border-radius: 10px;">
                        <div style="text-align: center;">
                            <i class="fas fa-exclamation-triangle" style="font-size: 50px; color: #f44336; margin-bottom: 10px;"></i>
                            <p style="margin: 0; font-size: 14px; color: #721c24;">UPI ID: ${merchantUPI}</p>
                            <p style="margin: 5px 0 0; font-size: 12px; color: #721c24;">Amount: ₹${amount}</p>
                        </div>
                    </div>
                </div>
            `;
        }
    }

    function startTimer() {
        clearInterval(qrTimer);
        timeLeft = 300;
        
        qrTimer = setInterval(function() {
            timeLeft--;
            
            const minutes = Math.floor(timeLeft / 60);
            const seconds = timeLeft % 60;
            
            const timerMinutes = document.getElementById('timer-minutes');
            const timerSeconds = document.getElementById('timer-seconds');
            const progressBar = document.getElementById('progress-bar');
            const timerCountdown = document.querySelector('.timer-countdown');
            
            if (timerMinutes) timerMinutes.textContent = minutes.toString().padStart(2, '0');
            if (timerSeconds) timerSeconds.textContent = seconds.toString().padStart(2, '0');
            
            if (progressBar) {
                const progress = ((300 - timeLeft) / 300) * 100;
                progressBar.style.width = `${progress}%`;
                
                if (timeLeft < 60) {
                    progressBar.style.backgroundColor = '#f44336';
                    if (timerCountdown) timerCountdown.style.color = '#f44336';
                } else if (timeLeft < 120) {
                    progressBar.style.backgroundColor = '#ff9800';
                    if (timerCountdown) timerCountdown.style.color = '#ff9800';
                } else {
                    progressBar.style.backgroundColor = '#4CAF50';
                    if (timerCountdown) timerCountdown.style.color = '#333';
                }
            }
            
            if (timeLeft <= 0) {
                clearInterval(qrTimer);
                qrExpired = true;
                showQRExpired();
            }
        }, 1000);
    }

    function showQRExpired() {
        const overlay = document.getElementById('qr-overlay');
        if (overlay) {
            overlay.style.display = 'flex';
            overlay.style.opacity = '1';
        }
        
        const qrCodeElement = document.querySelector('.qr-code');
        if (qrCodeElement) {
            qrCodeElement.style.opacity = '0.3';
            qrCodeElement.style.pointerEvents = 'none';
        }
    }

    function generateNewQR() {
        timeLeft = 300;
        const timerMinutes = document.getElementById('timer-minutes');
        const timerSeconds = document.getElementById('timer-seconds');
        const progressBar = document.getElementById('progress-bar');
        const timerCountdown = document.querySelector('.timer-countdown');
        
        if (timerMinutes) timerMinutes.textContent = '05';
        if (timerSeconds) timerSeconds.textContent = '00';
        if (progressBar) {
            progressBar.style.width = '0%';
            progressBar.style.backgroundColor = '#4CAF50';
        }
        if (timerCountdown) timerCountdown.style.color = '#333';
        
        const overlay = document.getElementById('qr-overlay');
        if (overlay) overlay.style.display = 'none';
        
        const qrCodeElement = document.querySelector('.qr-code');
        if (qrCodeElement) {
            qrCodeElement.style.opacity = '1';
            qrCodeElement.style.pointerEvents = 'auto';
        }
        
        const transactionId = 'TXN' + Math.floor(Math.random() * 1000000000).toString().padStart(10, '0');
        const txnIdElement = document.getElementById('txn-id');
        if (txnIdElement) {
            txnIdElement.textContent = transactionId;
        }
        
        updateGenerationTime();
        generateQRCode();
        startTimer();
        
        qrExpired = false;
    }

    function updateGenerationTime() {
        const now = new Date();
        const timeString = now.toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        });
        const qrTimeElement = document.getElementById('qr-time');
        if (qrTimeElement) qrTimeElement.textContent = timeString;
    }

    function copyUPI() {
        const upiId = 'organicmart@upi';
        navigator.clipboard.writeText(upiId).then(() => {
            const copyBtn = event.target.closest('.copy-btn-small') || event.target;
            const originalHTML = copyBtn.innerHTML;
            copyBtn.innerHTML = '<i class="fas fa-check"></i>';
            copyBtn.style.backgroundColor = '#4CAF50';
            
            setTimeout(() => {
                copyBtn.innerHTML = originalHTML;
                copyBtn.style.backgroundColor = '';
            }, 2000);
            
            showToastMessage('UPI ID copied to clipboard!');
        }).catch(err => {
            console.error('Failed to copy UPI ID:', err);
            showToastMessage('Failed to copy UPI ID');
        });
    }

    function downloadQR() {
        if (qrExpired) {
            alert('Please generate a new QR code first');
            return;
        }
        
        const canvas = document.querySelector('#qr-code canvas');
        if (canvas) {
            const link = document.createElement('a');
            link.download = `OrganicMart-Payment-QR-${Date.now()}.png`;
            link.href = canvas.toDataURL('image/png');
            link.click();
            showToastMessage('QR code downloaded!');
        } else {
            showToastMessage('QR code not available');
        }
    }

    function shareQR() {
        if (qrExpired) {
            alert('QR code has expired. Please generate a new one.');
            return;
        }
        
        const amountElement = document.getElementById('display-amount');
        const amount = amountElement ? amountElement.textContent : '0';
        
        if (navigator.share) {
            navigator.share({
                title: 'OrganicMart Payment QR Code',
                text: `Scan to pay ₹${amount} to OrganicMart`,
                url: window.location.href
            });
        } else {
            downloadQR();
        }
    }

    function checkPaymentStatus() {
        showToastMessage('Checking payment status...');
        
        const overlay = document.createElement('div');
        overlay.className = 'status-overlay';
        overlay.innerHTML = `
            <div class="status-modal">
                <div class="status-loader">
                    <i class="fas fa-spinner fa-spin"></i>
                </div>
                <h4>Verifying Payment</h4>
                <p>Please wait while we verify your payment...</p>
            </div>
        `;
        document.body.appendChild(overlay);
        
        setTimeout(() => {
            document.body.removeChild(overlay);
            showToastMessage('Payment verification complete!');
        }, 2000);
    }

    function validateCardForm(form) {
        const cardNumber = form.querySelector('#card-number').value;
        const cardExpiry = form.querySelector('#card-expiry').value;
        const cardCvv = form.querySelector('#card-cvv').value;
        const cardName = form.querySelector('#card-name').value;
        
        if (!cardNumber || cardNumber.replace(/\s/g, '').length !== 16) {
            alert('Please enter a valid 16-digit card number');
            return false;
        }
        
        if (!cardExpiry || !/^\d{2}\/\d{2}$/.test(cardExpiry)) {
            alert('Please enter a valid expiry date (MM/YY)');
            return false;
        }
        
        if (!cardCvv || cardCvv.length !== 3) {
            alert('Please enter a valid 3-digit CVV');
            return false;
        }
        
        if (!cardName) {
            alert('Please enter the name on card');
            return false;
        }
        
        return true;
    }

    function checkoutAddress() {
        const selected = document.querySelector('input[name="saved-address"]:checked');
        if (!selected) throw new Error('Select a delivery address before placing your order.');
        if (selected.value !== 'new') {
            const address = (userData.addresses || []).find(item => String(item.id) === selected.value);
            if (!address) throw new Error('The selected delivery address is no longer available.');
            return {
                name: address.fullName || address.name,
                phone: address.phone,
                street: address.street,
                city: address.city,
                state: address.state,
                zipCode: address.pincode
            };
        }
        return {
            name: document.getElementById('delivery-name')?.value.trim(),
            phone: document.getElementById('delivery-phone')?.value.trim(),
            street: document.getElementById('delivery-address')?.value.trim(),
            city: document.getElementById('delivery-city')?.value.trim(),
            state: document.getElementById('delivery-state')?.value.trim(),
            zipCode: document.getElementById('delivery-pincode')?.value.trim()
        };
    }

    async function placeCashOnDeliveryOrder() {
        if (isProcessingOrder) return;
        if (!userData.token) {
            showToastMessage('Please sign in before placing your order.');
            showPage('login');
            return;
        }
        if (!Array.isArray(userData.cart) || !userData.cart.length) {
            showToastMessage('Your cart is empty.');
            return;
        }
        const orderSubtotal = userData.cart.reduce((sum, item) => sum + Number(item.price || 0) * Number(item.quantity || 0), 0);
        if (orderSubtotal < MIN_ORDER_SUBTOTAL) {
            showToastMessage(`Your order must be at least ₹${MIN_ORDER_SUBTOTAL}.`);
            return;
        }
        isProcessingOrder = true;
        const submitButton = document.getElementById('place-order-btn');
        const submitLabel = submitButton?.textContent || 'Place Order';
        if (submitButton) {
            submitButton.disabled = true;
            submitButton.textContent = 'Placing order...';
        }
        try {
            const shippingAddress = checkoutAddress();
            const result = await customerApiRequest('/orders/customer', {
                method: 'POST',
                body: JSON.stringify({
                    shippingAddress,
                    products: userData.cart.map(item => ({
                        product: String(item.id),
                        quantity: Number(item.quantity),
                        variantIndex: Math.max(0, Number(item.quantityOption || 1) - 1)
                    })),
                    ...(activeCoupon?.code ? { couponCode: activeCoupon.code } : {})
                })
            });
            const serverOrder = result.data;
            const productLines = serverOrder.products.map((line, index) => ({
                ...line,
                product: productDatabase[String(line.product)] || {},
                variantLabel: userData.cart[index]?.weight || line.variantLabel
            }));
            const order = customerOrderForProfile({ ...serverOrder, products: productLines });
            userData.orders = [order, ...(userData.orders || []).filter(existing => existing.id !== order.id)];
            userData.cart = [];
            activeCoupon = null;
            window.activeCoupon = null;
            currentOrderId = order.id;
            saveUserData();
            localStorage.setItem('currentOrder', JSON.stringify(order));
            try {
                await loadCustomerOrders();
            } catch (error) {
                console.error('Order placed but order history refresh failed:', error);
            }
            showOrderConfirmation(order);
            showToastMessage('Cash-on-delivery order placed successfully.');
        } catch (error) {
            console.error('Unable to place customer order:', error);
            showToastMessage(`Order was not placed: ${error.message}`);
        } finally {
            isProcessingOrder = false;
            if (submitButton) {
                submitButton.disabled = false;
                submitButton.textContent = submitLabel;
            }
        }
    }

    function loadRazorpayCheckoutScript() {
        if (window.Razorpay) return Promise.resolve();
        if (razorpayScriptPromise) return razorpayScriptPromise;
        razorpayScriptPromise = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = 'https://checkout.razorpay.com/v1/checkout.js';
            script.async = true;
            script.onload = () => {
                if (window.Razorpay) {
                    resolve();
                    return;
                }
                razorpayScriptPromise = null;
                reject(new Error('Razorpay Checkout did not initialize.'));
            };
            script.onerror = () => {
                razorpayScriptPromise = null;
                reject(new Error('Could not load Razorpay Checkout.'));
            };
            document.head.appendChild(script);
        });
        return razorpayScriptPromise;
    }

    function openRazorpayCheckout(paymentData, order) {
        return new Promise((resolve, reject) => {
            let settled = false;
            const settle = (callback, value) => {
                if (settled) return;
                settled = true;
                callback(value);
            };
            const refreshProviderStatus = async () => {
                const result = await customerApiRequest('/payments/customer/refresh-status', {
                    method: 'POST',
                    body: JSON.stringify({ orderId: String(order._id) })
                });
                return result.data;
            };
            const settleAsVerifiedIfPaid = status => {
                if (status?.paymentStatus !== 'paid' ||
                    !status.razorpayOrderId ||
                    !status.razorpayPaymentId) return false;
                settle(resolve, {
                    paymentResponse: {
                        razorpay_order_id: status.razorpayOrderId,
                        razorpay_payment_id: status.razorpayPaymentId
                    },
                    verification: { order: { paymentStatus: 'paid' } }
                });
                return true;
            };
            const options = {
                key: paymentData.keyId || razorpayCheckoutKeyId,
                amount: Number(paymentData.amountPaise),
                currency: paymentData.currency || 'INR',
                name: 'OrganicMart',
                description: `Order ${order.orderNumber || ''}`,
                order_id: paymentData.razorpayOrderId,
                prefill: {
                    name: paymentData.customer?.name || userData.name || '',
                    email: paymentData.customer?.email || userData.email || '',
                    contact: paymentData.customer?.contact || userData.phone || ''
                },
                handler: async (paymentResponse) => {
                    try {
                        const verification = await customerApiRequest('/payments/customer/verify', {
                            method: 'POST',
                            body: JSON.stringify({
                                orderId: String(order._id),
                                razorpay_order_id: paymentResponse.razorpay_order_id,
                                razorpay_payment_id: paymentResponse.razorpay_payment_id,
                                razorpay_signature: paymentResponse.razorpay_signature
                            })
                        });
                        if (verification.data?.order?.paymentStatus !== 'paid') {
                            throw new Error('The server could not confirm the payment.');
                        }
                        settle(resolve, { paymentResponse, verification: verification.data });
                    } catch (error) {
                        settle(reject, error);
                    }
                },
                modal: {
                    ondismiss: async () => {
                        if (settled) return;
                        try {
                            if (settleAsVerifiedIfPaid(await refreshProviderStatus())) return;
                        } catch (error) {
                            console.error('Unable to refresh payment status after checkout closed:', error);
                        }
                        try {
                            await customerApiRequest('/payments/customer/cancel', {
                                method: 'POST',
                                body: JSON.stringify({ orderId: String(order._id) })
                            });
                        } catch (error) {
                            console.error('Unable to record payment cancellation:', error);
                        }
                        settle(reject, new Error('Checkout was closed or cancelled. No successful payment was confirmed.'));
                    }
                }
            };

            const checkout = new window.Razorpay(options);
            checkout.on('payment.failed', async (response) => {
                try {
                    if (settleAsVerifiedIfPaid(await refreshProviderStatus())) return;
                } catch (error) {
                    console.error('Unable to refresh payment status after provider failure:', error);
                }
                const message = response?.error?.description || response?.error?.reason || 'Payment failed.';
                settle(reject, new Error(message));
            });
            checkout.open();
        });
    }

    function getRazorpayOrderFingerprint(shippingAddress) {
        const orderDetails = JSON.stringify({
            shippingAddress,
            couponCode: activeCoupon?.code || '',
            products: userData.cart.map(item => ({
                product: String(item.id),
                quantity: Number(item.quantity),
                variantIndex: Math.max(0, Number(item.quantityOption || 1) - 1)
            }))
        });
        let hash = 2166136261;
        for (let index = 0; index < orderDetails.length; index += 1) {
            hash = Math.imul(hash ^ orderDetails.charCodeAt(index), 16777619);
        }
        return (hash >>> 0).toString(16);
    }

    async function findPendingRazorpayOrder(fingerprint) {
        let pending;
        try {
            pending = JSON.parse(localStorage.getItem('organicMartPendingRazorpayOrder') || 'null');
        } catch (error) {
            console.warn('Discarding invalid saved Razorpay order reference:', error);
            localStorage.removeItem('organicMartPendingRazorpayOrder');
            return null;
        }
        if (!pending?.orderId || pending.fingerprint !== fingerprint) return null;

        const result = await customerApiRequest('/orders/mine');
        const order = (result.data || []).find(item =>
            String(item._id) === String(pending.orderId) &&
            item.paymentMethod === 'razorpay' &&
            item.paymentStatus !== 'paid' &&
            item.status !== 'cancelled'
        );
        if (!order) localStorage.removeItem('organicMartPendingRazorpayOrder');
        return order || null;
    }

    async function placeRazorpayOrder() {
        if (isProcessingOrder) return;
        if (!userData.token) {
            showToastMessage('Please sign in before placing your order.');
            showPage('login');
            return;
        }
        if (!Array.isArray(userData.cart) || !userData.cart.length) {
            showToastMessage('Your cart is empty.');
            return;
        }
        const orderSubtotal = userData.cart.reduce((sum, item) => sum + Number(item.price || 0) * Number(item.quantity || 0), 0);
        if (orderSubtotal < MIN_ORDER_SUBTOTAL) {
            showToastMessage(`Your order must be at least ₹${MIN_ORDER_SUBTOTAL}.`);
            return;
        }

        isProcessingOrder = true;
        const submitButton = document.getElementById('place-order-btn');
        const submitLabel = submitButton?.textContent || 'Pay with Razorpay';
        if (submitButton) {
            submitButton.disabled = true;
            submitButton.textContent = 'Preparing secure payment...';
        }
        try {
            if (!razorpayCheckoutKeyId) {
                await loadRazorpayAvailability();
            }
            if (!razorpayCheckoutKeyId) {
                throw new Error('Razorpay is not enabled or configured by the store.');
            }
            await loadRazorpayCheckoutScript();

            const shippingAddress = checkoutAddress();
            const fingerprint = getRazorpayOrderFingerprint(shippingAddress);
            let serverOrder = await findPendingRazorpayOrder(fingerprint);
            if (!serverOrder) {
                const orderResult = await customerApiRequest('/orders/customer', {
                    method: 'POST',
                    body: JSON.stringify({
                        shippingAddress,
                        paymentMethod: 'razorpay',
                        products: userData.cart.map(item => ({
                            product: String(item.id),
                            quantity: Number(item.quantity),
                            variantIndex: Math.max(0, Number(item.quantityOption || 1) - 1)
                        })),
                        ...(activeCoupon?.code ? { couponCode: activeCoupon.code } : {})
                    })
                });
                serverOrder = orderResult.data;
                if (serverOrder?._id) {
                    localStorage.setItem('organicMartPendingRazorpayOrder', JSON.stringify({
                        orderId: String(serverOrder._id),
                        fingerprint
                    }));
                }
            }
            if (!serverOrder?._id) {
                throw new Error('The server did not create an order for payment.');
            }

            const paymentResult = await customerApiRequest('/payments/customer/create-order', {
                method: 'POST',
                body: JSON.stringify({ orderId: String(serverOrder._id) })
            });
            const paymentData = paymentResult.data || {};
            if (!paymentData.keyId || !paymentData.razorpayOrderId ||
                !Number.isSafeInteger(Number(paymentData.amountPaise)) || Number(paymentData.amountPaise) < 100) {
                throw new Error('The server returned invalid Razorpay order details.');
            }

            const { paymentResponse } = await openRazorpayCheckout(paymentData, serverOrder);
            const paidOrder = {
                ...serverOrder,
                paymentStatus: 'paid',
                paymentMethod: 'razorpay',
                razorpayOrderId: paymentResponse.razorpay_order_id,
                razorpayPaymentId: paymentResponse.razorpay_payment_id
            };
            const productLines = paidOrder.products.map((line, index) => ({
                ...line,
                product: line.product && typeof line.product === 'object'
                    ? line.product
                    : productDatabase[String(line.product)] || {},
                variantLabel: userData.cart[index]?.weight || line.variantLabel
            }));
            const order = customerOrderForProfile({ ...paidOrder, products: productLines });
            userData.orders = [order, ...(userData.orders || []).filter(existing => existing.id !== order.id)];
            userData.cart = [];
            activeCoupon = null;
            window.activeCoupon = null;
            localStorage.removeItem('organicMartPendingRazorpayOrder');
            currentOrderId = order.id;
            saveUserData();
            localStorage.setItem('currentOrder', JSON.stringify(order));
            try {
                await loadCustomerOrders();
            } catch (error) {
                console.error('Payment verified but order history refresh failed:', error);
            }
            showOrderConfirmation(order);
            showToastMessage('Payment verified and order placed successfully.');
        } catch (error) {
            console.error('Unable to complete Razorpay checkout:', error);
            showToastMessage(`Payment was not confirmed: ${error.message}`);
        } finally {
            isProcessingOrder = false;
            if (submitButton) {
                submitButton.disabled = false;
                submitButton.textContent = submitLabel;
            }
        }
    }

    function processPayment(paymentType) {
        if (paymentType === 'cod') {
            placeCashOnDeliveryOrder();
            return;
        }
        console.warn("Payment blocked because secure checkout is not connected:", paymentType);
        upiPaymentInProgress = false;
        isProcessingOrder = false;

        const message = 'Secure checkout is not connected yet. No payment was taken and no order was placed.';
        const modal = document.getElementById('payment-modal');
        if (!modal) {
            alert(message);
            return;
        }

        const loader = modal.querySelector('.payment-loader');
        const success = modal.querySelector('.payment-success');
        const failed = modal.querySelector('.payment-failed');
        if (loader) loader.style.display = 'none';
        if (success) success.style.display = 'none';
        if (failed) failed.style.display = 'block';
        const errorMessage = document.getElementById('payment-error-message');
        if (errorMessage) errorMessage.textContent = message;
        modal.style.display = 'flex';
    }

    function closePaymentModal() {
        const modal = document.getElementById('payment-modal');
        if (modal) {
            modal.style.display = 'none';
        }
    }

    // ===== ORDER DETAILS AND TRACKING WITHIN ORDERS SECTION =====
// Make these functions globally accessible
window.showOrderDetails = function(orderId) {
    console.log('showOrderDetails called with orderId:', orderId);
    
    const userData = window.userData;
    
    if (!userData || !userData.orders || userData.orders.length === 0) {
        alert('No orders found!');
        return;
    }
    
    const order = userData.orders.find(o => o.id == orderId);
    if (!order) {
        alert('Order not found!');
        return;
    }
    
    // Hide orders list and show order details
    const ordersList = document.querySelector('.orders-list');
    const orderDetailsContainer = document.getElementById('order-details-container');
    
    if (ordersList) {
        ordersList.style.display = 'none';
    }
    
    if (!orderDetailsContainer) {
        // Create order details container if it doesn't exist
        const container = document.createElement('div');
        container.id = 'order-details-container';
        container.className = 'order-details-container';
        
        const ordersTab = document.getElementById('orders');
        if (ordersTab) {
            ordersTab.appendChild(container);
        }
    }
    
    const container = document.getElementById('order-details-container');
    if (container) {
        container.style.display = 'block';
        container.innerHTML = generateOrderDetailsHTML(order);
    }
}

window.showOrderTracking = function(orderId) {
    console.log('showOrderTracking called with orderId:', orderId);
    
    const userData = window.userData;
    
    if (!userData || !userData.orders || userData.orders.length === 0) {
        alert('No orders found!');
        return;
    }
    
    const order = userData.orders.find(o => o.id == orderId);
    if (!order) {
        alert('Order not found!');
        return;
    }
    
    // Hide orders list and show tracking details
    const ordersList = document.querySelector('.orders-list');
    const orderDetailsContainer = document.getElementById('order-details-container');
    
    if (ordersList) {
        ordersList.style.display = 'none';
    }
    
    if (!orderDetailsContainer) {
        // Create order details container if it doesn't exist
        const container = document.createElement('div');
        container.id = 'order-details-container';
        container.className = 'order-details-container';
        
        const ordersTab = document.getElementById('orders');
        if (ordersTab) {
            ordersTab.appendChild(container);
        }
    }
    
    const container = document.getElementById('order-details-container');
    if (container) {
        container.style.display = 'block';
        container.innerHTML = generateOrderTrackingHTML(order);
        container.querySelectorAll('.order-view-button').forEach(button => {
            button.addEventListener('click', function() {
                const targetOrderId = this.dataset.orderId;
                if (this.dataset.orderView === 'details') {
                    window.showOrderDetails(targetOrderId);
                } else {
                    window.showOrderTracking(targetOrderId);
                }
            });
        });
    }
}

window.backToOrders = function() {
    console.log('backToOrders called');
    
    const ordersList = document.querySelector('.orders-list');
    const orderDetailsContainer = document.getElementById('order-details-container');
    
    if (ordersList) {
        ordersList.style.display = 'block';
    }
    
    if (orderDetailsContainer) {
        orderDetailsContainer.style.display = 'none';
        orderDetailsContainer.innerHTML = '';
    }
}

function generateOrderDetailsHTML(order) {
    // Fix image URLs
    const itemsHTML = order.items.map(item => {
        const imageUrl = item.image
            ? catalogImageUrl(item.image)
            : 'https://via.placeholder.com/60x60/4CAF50/ffffff?text=🍎';
        
        return `
            <div class="order-item-full">
                <img src="${escapeHtml(String(imageUrl))}" 
                     alt="${escapeHtml(String(item.name || ''))}"
                     onerror="this.src='https://via.placeholder.com/60x60/4CAF50/ffffff?text=🍎'">
                <div class="item-details">
                    <div class="item-name">${escapeHtml(String(item.name || ''))}</div>
                    <div class="item-meta">${escapeHtml(String(item.weight || '500g'))} × ${Number(item.quantity || 0)}</div>
                </div>
                <div class="item-price">₹${(item.price * item.quantity).toFixed(2)}</div>
            </div>
        `;
    }).join('');
    
    return `
        <div class="order-details-header">
            <h3>Order #${order.id}</h3>
            <button class="btn-back-to-orders" onclick="backToOrders()">
                <i class="fas fa-arrow-left"></i> Back to Orders
            </button>
        </div>
        
        <div class="order-details-tabs">
            <button class="tab-btn active" onclick="showOrderDetails('${order.id}')">Order Details</button>
            <button class="tab-btn" onclick="showOrderTracking('${order.id}')">Track Order</button>
        </div>
        
        <div class="order-details-content">
            <div class="details-section">
                <h4>Order Status</h4>
                <div class="status-badge" style="background: ${order.status === 'delivered' ? '#e8f5e9' : '#fff3e0'}; color: ${order.status === 'delivered' ? '#2e7d32' : '#f57c00'};">
                    ${order.status ? order.status.charAt(0).toUpperCase() + order.status.slice(1) : 'Confirmed'}
                </div>
            </div>
            
            <div class="details-section">
                <h4>Order Items</h4>
                <div class="order-items-full">
                    ${itemsHTML}
                </div>
            </div>
            
            <div class="details-section">
                <h4>Delivery Address</h4>
                <div class="address-card">
                    <p><strong>${order.address?.name || 'Customer'}</strong></p>
                    <p>${order.address?.address || order.address?.street || ''}</p>
                    <p>${order.address?.city || ''}, ${order.address?.state || ''} - ${order.address?.pincode || ''}</p>
                    <p>Phone: ${order.address?.phone || ''}</p>
                </div>
            </div>
            
            <div class="details-section">
                <h4>Payment Summary</h4>
                <div class="payment-summary">
                    <div class="summary-row">
                        <span>Payment Method:</span>
                        <span>${order.payment || 'Not specified'}</span>
                    </div>
                    <div class="summary-row">
                        <span>Subtotal:</span>
                        <span>₹${(order.subtotal || 0).toFixed(2)}</span>
                    </div>
                    <div class="summary-row">
                        <span>Delivery:</span>
                        <span>₹${(order.delivery || 0).toFixed(2)}</span>
                    </div>
                    <div class="summary-row">
                        <span>Tax:</span>
                        <span>₹${(order.tax || 0).toFixed(2)}</span>
                    </div>
                    ${order.couponDiscount > 0 ? `
                    <div class="summary-row discount">
                        <span>Discount:</span>
                        <span>-₹${order.couponDiscount.toFixed(2)}</span>
                    </div>
                    ` : ''}
                    <div class="summary-row total">
                        <span>Total:</span>
                        <span>₹${(order.total || 0).toFixed(2)}</span>
                    </div>
                </div>
            </div>
            
            <div class="details-section">
                <h4>Order Date</h4>
                <p>${order.date || ''} ${order.time || ''}</p>
            </div>
        </div>
    `;
}

function generateOrderTrackingHTML(order) {
    const deliveryDetails = generateDeliveryDetails(order);
    
    // Fix image URLs for items in tracking view
    const itemsHTML = order.items.map(item => {
        const imageUrl = item.image
            ? catalogImageUrl(item.image)
            : 'https://via.placeholder.com/40x40/4CAF50/ffffff?text=🍎';
        
        return `
            <div class="summary-item">
                <div style="display: flex; align-items: center; gap: 10px;">
                    <img src="${escapeHtml(String(imageUrl))}" 
                         alt="${escapeHtml(String(item.name || ''))}" 
                         style="width: 40px; height: 40px; object-fit: cover; border-radius: 4px;"
                         onerror="this.src='https://via.placeholder.com/40x40/4CAF50/ffffff?text=🍎'">
                    <span>${escapeHtml(String(item.name || ''))} × ${Number(item.quantity || 0)}</span>
                </div>
                <span>₹${(item.price * item.quantity).toFixed(2)}</span>
            </div>
        `;
    }).join('');
    
    return `
        <div class="order-details-header">
            <h3>Track Order #${escapeHtml(String(order.id || ''))}</h3>
            <button class="btn-back-to-orders" onclick="backToOrders()">
                <i class="fas fa-arrow-left"></i> Back to Orders
            </button>
        </div>
        
        <div class="order-details-tabs">
            <button type="button" class="tab-btn order-view-button" data-order-view="details" data-order-id="${escapeHtml(String(order.id || ''))}">Order Details</button>
            <button type="button" class="tab-btn order-view-button active" data-order-view="tracking" data-order-id="${escapeHtml(String(order.id || ''))}">Track Order</button>
        </div>
        
        <div class="order-details-content">
            <div class="details-section">
                <h4>Delivery Information</h4>
                <div class="delivery-info-grid">
                    <div class="info-item">
                        <span class="info-label">Order Status</span>
                        <span class="info-value">${escapeHtml(String(order.status || 'pending'))}</span>
                    </div>
                    <div class="info-item">
                        <span class="info-label">Expected Delivery</span>
                        <span class="info-value">${escapeHtml(deliveryDetails.deliveryDate)}${deliveryDetails.deliveryTime ? ` at ${escapeHtml(deliveryDetails.deliveryTime)}` : ''}</span>
                    </div>
                    <div class="info-item">
                        <span class="info-label">Delivery Agent</span>
                        <span class="info-value">${escapeHtml(deliveryDetails.agentName)}</span>
                    </div>
                    <div class="info-item">
                        <span class="info-label">Contact</span>
                        <span class="info-value">${escapeHtml(deliveryDetails.agentContact)}</span>
                    </div>
                </div>
            </div>
            
            <div class="details-section">
                <h4>Order Items</h4>
                <div class="order-items-summary">
                    ${itemsHTML}
                </div>
                <div class="total-row">
                    <span>Total Amount</span>
                    <span>₹${(order.total || 0).toFixed(2)}</span>
                </div>
            </div>
            
            <div class="details-section">
                <h4>Delivery Address</h4>
                <p>${escapeHtml(String(order.address?.address || order.address?.street || ''))}, ${escapeHtml(String(order.address?.city || ''))}, ${escapeHtml(String(order.address?.state || ''))} - ${escapeHtml(String(order.address?.pincode || ''))}</p>
                <p><strong>Phone:</strong> ${escapeHtml(String(order.address?.phone || ''))}</p>
            </div>
        </div>
    `;
}

function generateDeliveryDetails(order) {
    const expectedDelivery = order.expectedDelivery ? new Date(order.expectedDelivery) : null;
    const validExpectedDelivery = expectedDelivery && !Number.isNaN(expectedDelivery.getTime());
    const deliveryAgent = order.deliveryAgent || {};
    return {
        deliveryDate: validExpectedDelivery
            ? expectedDelivery.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' })
            : 'Not provided by the store',
        deliveryTime: order.expectedDeliveryTime || '',
        agentName: deliveryAgent.name || order.deliveryAgentName || 'Not assigned',
        agentContact: deliveryAgent.phone || order.deliveryAgentPhone || 'Not provided',
    };
}

// Update the renderOrders function with fixed images
function renderOrders() {
    const ordersList = document.querySelector('.orders-list');
    if (!ordersList) return;
    
    const userData = window.userData;
    
    if (!userData || !userData.orders || userData.orders.length === 0) {
        ordersList.innerHTML = `
            <div class="empty-state">
                <i class="fas fa-shopping-bag"></i>
                <h3>No Orders Yet</h3>
                <p>You haven't placed any orders yet.</p>
                <a href="#products-grid" class="btn" id="start-shopping">Start Shopping</a>
            </div>
        `;
        return;
    }
    
    let ordersHTML = '';
    
    userData.orders.forEach(order => {
        let itemsHTML = '';
        
        // Show only first 2 items with a count for more
        const displayItems = order.items.slice(0, 2);
        const remainingCount = order.items.length - 2;
        
        displayItems.forEach(item => {
            const imageUrl = item.image
                ? catalogImageUrl(item.image)
                : 'https://via.placeholder.com/50x50/4CAF50/ffffff?text=🍎';
            
            itemsHTML += `
                <div class="order-item-preview">
                    <img src="${escapeHtml(String(imageUrl))}" 
                         alt="${escapeHtml(String(item.name || ''))}"
                         onerror="this.src='https://via.placeholder.com/50x50/4CAF50/ffffff?text=🍎'">
                    <div class="item-info">
                        <div class="item-name">${escapeHtml(String(item.name || ''))}</div>
                        <div class="item-meta">${escapeHtml(String(item.weight || '500g'))} × ${Number(item.quantity || 0)}</div>
                    </div>
                    <div class="item-price">₹${(item.price * item.quantity).toFixed(2)}</div>
                </div>
            `;
        });
        
        if (remainingCount > 0) {
            itemsHTML += `
                <div class="more-items">
                    +${remainingCount} more item${remainingCount > 1 ? 's' : ''}
                </div>
            `;
        }
        
        ordersHTML += `
            <div class="order-card" data-order-id="${order.id}">
                <div class="order-header">
                    <div>
                        <h4>Order #${order.id}</h4>
                        <span class="order-date">${order.date || ''} ${order.time || ''}</span>
                    </div>
                    <div class="order-status" style="background: ${order.status === 'delivered' ? '#e8f5e9' : '#fff3e0'}; color: ${order.status === 'delivered' ? '#2e7d32' : '#f57c00'};">
                        ${order.status ? order.status.charAt(0).toUpperCase() + order.status.slice(1) : 'Confirmed'}
                    </div>
                </div>
                
                <div class="order-items">
                    ${itemsHTML}
                </div>
                
                <div class="order-footer">
                    <div class="order-total">
                        Total: <span>₹${(order.total || 0).toFixed(2)}</span>
                    </div>
                    <div class="order-actions">
                        <button class="btn-view-order" onclick="showOrderDetails('${order.id}')">
                            View Details
                        </button>
                        <button class="btn-track-order" onclick="showOrderTracking('${order.id}')">
                            Track Order
                        </button>
                    </div>
                </div>
            </div>
        `;
    });
    
    ordersList.innerHTML = ordersHTML;
}

// Add CSS styles for the order details view with fixed tracking timeline
function addOrderDetailsStyles() {
    if (!document.querySelector('#order-details-styles')) {
        const style = document.createElement('style');
        style.id = 'order-details-styles';
        style.textContent = `
            
        `;
        document.head.appendChild(style);
    }
}

// Call addOrderDetailsStyles in your initialization
addOrderDetailsStyles();

// Make sure renderOrders is called when orders are updated
function refreshOrdersDisplay() {
    renderOrders();
}

    // Update renderOrders function to use the panel
    function renderOrders() {
        const ordersList = document.querySelector('.orders-list');
        if (!ordersList) return;
        
        if (!userData.orders || userData.orders.length === 0) {
            ordersList.innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-shopping-bag"></i>
                    <h3>No Orders Yet</h3>
                    <p>You haven't placed any orders yet.</p>
                    <a href="#products-grid" class="btn" id="start-shopping">Start Shopping</a>
                </div>
            `;
            return;
        }
        
        let ordersHTML = '';
        
        userData.orders.forEach(order => {
            let itemsHTML = '';
            
            // Show only first 2 items with a count for more
            const displayItems = order.items.slice(0, 2);
            const remainingCount = order.items.length - 2;
            
            displayItems.forEach(item => {
                itemsHTML += `
                    <div style="display: flex; align-items: center; padding: 10px; border-bottom: 1px solid #eee;">
                        <img src="${escapeHtml(item.image ? catalogImageUrl(item.image) : 'https://via.placeholder.com/50x50')}"
                             alt="${escapeHtml(String(item.name || ''))}" 
                             style="width: 50px; height: 50px; object-fit: cover; border-radius: 8px; margin-right: 15px;"
                             onerror="this.onerror=null; this.src='https://via.placeholder.com/50x50'">
                        <div style="flex: 1;">
                            <div style="font-weight: 500;">${escapeHtml(String(item.name || ''))}</div>
                            <div style="color: #666; font-size: 14px;">
                                ${escapeHtml(String(item.weight || '500g'))} × ${Number(item.quantity || 0)}
                            </div>
                        </div>
                        <div style="font-weight: bold; color: #2e7d32;">
                            ₹${(item.price * item.quantity).toFixed(2)}
                        </div>
                    </div>
                `;
            });
            
            if (remainingCount > 0) {
                itemsHTML += `
                    <div style="padding: 10px; text-align: center; color: #666; font-style: italic;">
                        +${remainingCount} more item${remainingCount > 1 ? 's' : ''}
                    </div>
                `;
            }

            ordersHTML += `
                <div class="order-card" data-order-key="${escapeHtml(String(order.id))}" style="border: 1px solid #ddd; border-radius: 8px; margin-bottom: 20px; overflow: hidden;">
                    <div style="background: #f5f5f5; padding: 15px; display: flex; justify-content: space-between; align-items: center;">
                        <div>
                            <h4 style="margin: 0; color: #2e7d32;">Order #${order.id}</h4>
                            <span style="color: #666; font-size: 14px;">${order.date} ${order.time || ''}</span>
                        </div>
                        <div style="padding: 5px 15px; border-radius: 20px; font-weight: bold; background: ${order.status === 'delivered' ? '#e8f5e9' : '#fff3e0'}; color: ${order.status === 'delivered' ? '#2e7d32' : '#f57c00'};">
                            ${order.status.charAt(0).toUpperCase() + order.status.slice(1)}
                        </div>
                    </div>
                    
                    <div style="padding: 15px;">
                        ${itemsHTML}
                    </div>
                    
                    <div style="display: flex; justify-content: space-between; align-items: center; padding: 15px; background: #f9f9f9; border-top: 1px solid #ddd;">
                        <div style="font-size: 16px;">
                            Total: <span style="font-weight: bold; color: #2e7d32;">₹${order.total.toFixed(2)}</span>
                        </div>
                        <div>
                        </div>
                            <button class="btn-view-order" 
                                data-order-id="${order.id}" 
                                style="padding: 8px 16px; border: none; border-radius: 4px; cursor: pointer; background: #4CAF50; color: white; margin-right: 8px; outline: none; box-shadow: none;">
                                View Details
                            </button>
                          
                    </div>
                </div>
            `;
        });
        
        ordersList.innerHTML = ordersHTML;
        
        // Add event listeners for view details buttons
        document.querySelectorAll('.btn-view-order').forEach(button => {
            button.addEventListener('click', function(e) {
                e.preventDefault();
                const orderId = this.getAttribute('data-order-id');
                showOrderTracking(orderId);
            });
        });
        
        // Add event listeners for track order buttons
        document.querySelectorAll('.btn-track-order').forEach(button => {
            button.addEventListener('click', function(e) {
                e.preventDefault();
                const orderId = this.getAttribute('data-order-id');
                // Set URL parameter to show tracking view
                const url = new URL(window.location.href);
                url.searchParams.set('view', 'tracking');
                window.history.pushState({}, '', url);
                showOrderTracking(orderId);
            });
        });
    }

    // Add styles for the order panel
    function addOrderPanelStyles() {
        if (!document.querySelector('#order-panel-styles')) {
            const style = document.createElement('style');
            style.id = 'order-panel-styles';
            style.textContent = `
               
            `;
            document.head.appendChild(style);
        }
    }

    // ===== COUPON FUNCTIONALITY =====
    function setupCouponEvents() {
        window.applyCoupon = applyCoupon;
        window.removeCoupon = removeCoupon;

        document.addEventListener('click', function(e) {
            if (e.target.id === 'apply-coupon' || e.target.closest('#apply-coupon')) {
                applyCoupon();
            }
            
            if (e.target.id === 'remove-coupon' || e.target.closest('#remove-coupon')) {
                removeCoupon();
            }
        });

        document.addEventListener('keydown', function(e) {
            if (e.key === 'Enter' && e.target.id === 'coupon-code') {
                e.preventDefault();
                applyCoupon();
            }
        });
    }

    // ===== LAZY LOADING FUNCTIONALITY =====
    function setupLazyLoading() {
        initializeLazyLoading();
    }

    function initializeLazyLoading() {
        const lazyImages = [].slice.call(document.querySelectorAll("img.lazy-img"));
        
        if ("IntersectionObserver" in window) {
            let lazyImageObserver = new IntersectionObserver(function(entries, observer) {
                entries.forEach(function(entry) {
                    if (entry.isIntersecting) {
                        let lazyImage = entry.target;
                        const dataSrc = lazyImage.getAttribute('data-src');
                        if (dataSrc) {
                            lazyImage.src = dataSrc;
                            lazyImage.classList.remove("lazy-img");
                            lazyImage.onload = function() {
                                lazyImage.classList.add("loaded");
                            };
                            lazyImage.onerror = function() {
                                lazyImage.classList.add("error");
                            };
                            lazyImageObserver.unobserve(lazyImage);
                        }
                    }
                });
            }, {
                rootMargin: "200px 0px"
            });

            lazyImages.forEach(function(lazyImage) {
                lazyImageObserver.observe(lazyImage);
            });
        } else {
            lazyImages.forEach(function(lazyImage) {
                const dataSrc = lazyImage.getAttribute('data-src');
                if (dataSrc) {
                    lazyImage.src = dataSrc;
                    lazyImage.classList.remove("lazy-img");
                    lazyImage.onload = function() {
                        lazyImage.classList.add("loaded");
                    };
                    lazyImage.onerror = function() {
                        lazyImage.classList.add("error");
                    };
                }
            });
        }

        const hero = document.querySelector('.hero');
        if (hero) {
            hero.style.backgroundImage = 'linear-gradient(rgba(0,0,0,0.5), rgba(0,0,0,0.5)), url("https://images.unsplash.com/photo-1542838132-92c53300491e?ixlib=rb-4.0.3&auto=format&fit=crop&w=1600&q=80")';
        }
    }

    // ===== LOGOUT HANDLING =====
    function handleLogout() {
        userData.isLoggedIn = false;
        userData.token = '';
        userData.id = '';
        saveUserData();
        showPage('login');
        showToastMessage('Logged out successfully!');
    }

    // ===== CART FUNCTIONALITY =====
    function addToCart(productId, selectedQuantity) {
        const id = String(productId || '');
        const option = String(selectedQuantity || '1');
        const product = productDatabase[id];
        if (!product) {
            console.error(`Product ID ${productId} not found`);
            return;
        }
        const availableStock = Number(product.stockByOption[option] ?? product.stock);
        if (availableStock <= 0) {
            showToastMessage(`${product.name} is currently out of stock.`);
            return;
        }

        const existingItemIndex = userData.cart.findIndex(
            item => String(item.id) === id && String(item.quantityOption || '1') === option
        );
        
        if (existingItemIndex > -1) {
            if (userData.cart[existingItemIndex].quantity >= availableStock) {
                showToastMessage(`Only ${availableStock} available for ${product.name}.`);
                return;
            }
            userData.cart[existingItemIndex].quantity += 1;
        } else {
            userData.cart.push({
                id,
                name: product.name,
                category: product.category,
                price: catalogPrice(product, option),
                quantity: 1,
                quantityOption: option,
                weight: product.weight[option],
                image: product.image,
                originalPrice: product.originalPrices[option],
                discount: product.discounts[option]
            });
        }
        
        saveUserData();
        updateCartCount();
        showToastMessage(`${product.name} (${product.weight[option]}) added to cart!`);
        
        if (pages.cart && pages.cart.classList.contains('active')) {
            renderCart();
        }
    }

    function updateCartQuantity(productId, quantityOption, change) {
        const itemIndex = userData.cart.findIndex(item =>
            String(item.id) === String(productId) &&
            String(item.quantityOption || '1') === String(quantityOption || '1')
        );
        if (itemIndex === -1) return;
        
        const item = userData.cart[itemIndex];
        const currentQuantity = Math.max(1, Math.floor(Number(item.quantity) || 1));
        const product = productDatabase[String(productId)];
        const availableStock = Number(product?.stockByOption?.[quantityOption] ?? product?.stock);

        if (change > 0 && Number.isFinite(availableStock) && currentQuantity >= availableStock) {
            showToastMessage(`Only ${availableStock} available for ${item.name}.`);
            return;
        }
        
        if (currentQuantity + change < 1) {
            removeFromCart(productId, quantityOption);
            return;
        }
        
        item.quantity = currentQuantity + change;
        saveUserData();
        renderCart();
        updateCartCount();
        showToastMessage(`${item.name} quantity updated to ${item.quantity}`);
    }

    function removeFromCart(productId, quantityOption) {
        console.log('Attempting to remove product from cart:', productId);
        
        const itemIndex = userData.cart.findIndex(item =>
            String(item.id) === String(productId) &&
            String(item.quantityOption || '1') === String(quantityOption || '1')
        );
        if (itemIndex === -1) {
            console.error('Product not found in cart:', productId);
            return;
        }
        
        const removedItem = userData.cart[itemIndex];
        userData.cart.splice(itemIndex, 1);
        
        console.log('Removed item:', removedItem);
        console.log('Cart after removal:', userData.cart);
        
        saveUserData();
        renderCart();
        updateCartCount();
        showToastMessage(`${removedItem.name} removed from cart`);
    }

    function updateCartItemOption(productId, currentOption, nextOption) {
        if (currentOption === nextOption) return;

        const itemIndex = userData.cart.findIndex(item =>
            String(item.id) === productId &&
            String(item.quantityOption || '1') === currentOption
        );
        const product = productDatabase[productId];
        if (itemIndex === -1 || !product || !product.weight[nextOption]) {
            renderCart();
            return;
        }

        const item = userData.cart[itemIndex];
        const availableStock = Number(product.stockByOption[nextOption] ?? product.stock);
        const itemQuantity = Math.max(1, Math.floor(Number(item.quantity) || 1));
        if (availableStock <= 0 || itemQuantity > availableStock) {
            showToastMessage(`Only ${availableStock} available for ${item.name} in this size.`);
            renderCart();
            return;
        }

        const matchingItemIndex = userData.cart.findIndex((cartItem, index) =>
            index !== itemIndex &&
            String(cartItem.id) === productId &&
            String(cartItem.quantityOption || '1') === nextOption
        );

        if (matchingItemIndex !== -1) {
            const matchingItem = userData.cart[matchingItemIndex];
            const combinedQuantity = Number(matchingItem.quantity || 0) + itemQuantity;
            if (combinedQuantity > availableStock) {
                showToastMessage(`Only ${availableStock} available for ${item.name} in this size.`);
                renderCart();
                return;
            }
            matchingItem.quantity = combinedQuantity;
            userData.cart.splice(itemIndex, 1);
        } else {
            item.quantity = itemQuantity;
            item.quantityOption = nextOption;
            item.weight = product.weight[nextOption];
            item.price = catalogPrice(product, nextOption);
            item.originalPrice = Number(product.originalPrices[nextOption] || item.price);
            item.discount = Number(product.discounts[nextOption] || 0);
        }

        saveUserData();
        renderCart();
        updateCartCount();
    }

    function updateCartCount() {
        const cartCountElements = document.querySelectorAll('.cart-count');
        const totalItems = userData.cart.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
        
        cartCountElements.forEach(element => {
            element.textContent = totalItems;
        });
    }

    function renderCart() {
        console.log('Rendering cart...');
        const cartItemsContainer = document.querySelector('.cart-items');
        const cartSummary = document.querySelector('.cart-summary');
        
        if (!cartItemsContainer || !cartSummary) {
            console.error('Cart container elements not found');
            return;
        }
        
        cartItemsContainer.innerHTML = '';
        cartSummary.innerHTML = '';
        
        if (!userData.cart || userData.cart.length === 0) {
            console.log('Cart is empty');
            cartItemsContainer.innerHTML = `
                <div class="empty-cart">
                    <i class="fas fa-shopping-cart"></i>
                    <h3>Your Cart is Empty</h3>
                    <p>Add some organic goodness to your cart!</p>
                    <a href="#products-grid" class="btn" id="empty-cart-shop">Start Shopping</a>
                </div>
            `;
            
            cartSummary.innerHTML = `
                <h3>Order Summary</h3>
                <div class="summary-row">
                    <span>Subtotal</span>
                    <span id="cart-subtotal">₹0</span>
                </div>
                <div class="summary-row">
                    <span>Delivery</span>
                    <span id="cart-delivery">₹0</span>
                </div>
                <div class="summary-row">
                    <span>Tax</span>
                    <span id="cart-tax">₹0</span>
                </div>
                <div class="summary-row total">
                    <span>Total</span>
                    <span id="cart-total">₹0</span>
                </div>
                <button class="btn btn-checkout" id="checkout-btn" disabled>Proceed to Checkout</button>
            `;
            
            return;
        }
        
        console.log(`Rendering ${userData.cart.length} cart items`);

        userData.cart.forEach((item, index) => {
            const product = productDatabase[item.id] || {};
            const weight = product.weight ? product.weight[item.quantityOption] || item.weight || '' : item.weight || '';
            const itemTotal = Number(item.price || 0) * Number(item.quantity || 0);
            const quantityOption = String(item.quantityOption || '1');
            const quantityOptions = Object.entries(product.weight || {});
            const quantitySelector = `
                <div class="quantity-section">
                    <label for="cart-quantity-${index}">Quantity:</label>
                    <select id="cart-quantity-${index}" class="quantity-select" data-product-id="${escapeHtml(String(item.id || ''))}">
                        ${quantityOptions.length
                            ? quantityOptions.map(([optionKey, optionWeight]) => {
                                const availableStock = Number(product.stockByOption[optionKey] ?? product.stock);
                                const selected = optionKey === quantityOption ? ' selected' : '';
                                const disabled = availableStock <= 0 && optionKey !== quantityOption ? ' disabled' : '';
                                return `<option value="${escapeHtml(optionKey)}"${selected}${disabled}>${escapeHtml(String(optionWeight))}</option>`;
                            }).join('')
                            : `<option value="${escapeHtml(quantityOption)}" selected>${escapeHtml(String(weight || '1 item'))}</option>`}
                    </select>
                </div>
            `;
            
            const cartItemHTML = `
                <div class="cart-item" data-product-id="${escapeHtml(String(item.id || ''))}" data-quantity-option="${escapeHtml(String(item.quantityOption || '1'))}">
                    <img src="${escapeHtml(String(item.image || './image.png'))}" alt="${escapeHtml(String(item.name || ''))}" class="cart-item-image">
                    <div class="cart-item-details">
                        <div class="cart-item-header">
                            <div>
                                <div class="cart-item-category">${escapeHtml(String(item.category || ''))}</div>
                                <h3 class="cart-item-title">${escapeHtml(String(item.name || ''))}</h3>
                                ${quantitySelector}
                            </div>
                            <div class="cart-item-price">₹${itemTotal}</div>
                        </div>
                        <div class="cart-item-actions">
                            <div class="quantity-controls">
                                <button class="quantity-btn quantity-decrease">-</button>
                                <span class="quantity">${Number(item.quantity || 0)}</span>
                                <button class="quantity-btn quantity-increase">+</button>
                            </div>
                            <span class="item-unit-price">₹${Number(item.price || 0)} per unit</span>
                            <button class="remove-item">Remove</button>
                        </div>
                    </div>
                </div>
            `;
            cartItemsContainer.innerHTML += cartItemHTML;
        });
        
        const totals = calculateCartTotals();
        
        cartSummary.innerHTML = `
            <h3>Order Summary</h3>
            <div class="summary-row">
                <span>Subtotal</span>
                <span id="cart-subtotal">₹${totals.subtotal}</span>
            </div>
            <div class="summary-row">
                <span>Delivery</span>
                <span id="cart-delivery">${deliveryCharge === 0 ? 'Free' : `₹${totals.delivery.toFixed(2)}`}</span>
            </div>
            <div class="summary-row">
                <span>Tax</span>
                <span id="cart-tax">₹${totals.tax.toFixed(2)}</span>
            </div>
            ${activeCoupon ? `
                <div class="summary-row coupon-applied">
                    <span>Coupon Discount (${escapeHtml(activeCoupon.code)} · ${escapeHtml(formatCouponValue(activeCoupon))})</span>
                    <span>-₹${totals.couponDiscount.toFixed(2)}</span>
                </div>
            ` : ''}
            <div class="coupon-section" style="margin-top: 16px;">
                <div class="coupon-input" style="display: flex; align-items: center; gap: 10px;">
                    <input 
                        type="text"
                        id="coupon-code"
                        list="available-coupon-codes"
                        placeholder="Enter an available coupon code"
                        value="${activeCoupon ? activeCoupon.code : ''}"
                        style="
                          
                        "
                    >
                    <datalist id="available-coupon-codes"></datalist>
                    <button 
                        id="apply-coupon"
                        style="
                           
                        "
                    >
                        ${activeCoupon ? 'Change' : 'Apply'}
                    </button>
                    ${activeCoupon ? `
                    <button 
                        id="remove-coupon"
                        style="
                          
                        "
                    >
                        Remove
                    </button>` : ''}
                </div>
                <div id="coupon-message" class="coupon-message"></div>
                <small id="coupon-availability" class="coupon-availability"></small>
            </div>
            <div class="summary-row total">
                <span>Total</span>
                <span id="cart-total">₹${totals.total.toFixed(2)}</span>
            </div>
            <button class="btn btn-checkout" id="checkout-btn">Proceed to Checkout</button>
        `;
        renderAvailableCouponOptions();
        
        const cartItemsCount = document.getElementById('cart-items-count');
        if (cartItemsCount) {
            const totalItems = userData.cart.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
            cartItemsCount.textContent = `${totalItems} ${totalItems === 1 ? 'item' : 'items'}`;
        }
        
        console.log('Cart rendered successfully');
    }

    function calculateCartTotals() {
        if (!userData.cart || userData.cart.length === 0) {
            return {
                subtotal: 0,
                delivery: 0,
                tax: 0,
                couponDiscount: 0,
                total: 0
            };
        }
        
        const subtotal = userData.cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
        const delivery = deliveryCharge ?? 0;
        const tax = subtotal * 0.05;
        
        let couponDiscount = 0;
        if (activeCoupon) {
            const coupon = couponDatabase[activeCoupon.code];
            if (coupon && subtotal >= Number(coupon.minAmount || 0)) {
                couponDiscount = calculateCouponDiscount(userData.cart, coupon, delivery);
            }
        }
        
        const total = Math.max(0, subtotal + delivery + tax - couponDiscount);
        
        return {
            subtotal,
            delivery,
            tax,
            couponDiscount,
            total
        };
    }

    // ===== COUPON HANDLING =====
    async function applyCoupon() {
        const couponCodeInput = document.getElementById('coupon-code');
        if (!couponCodeInput) return;

        const couponCode = couponCodeInput.value
            .trim()
            .toUpperCase()
            .replace(/[\s_-]+/g, '');
        const messageEl = document.getElementById('coupon-message');
        
        if (!couponCode) {
            showCouponMessage('Please enter a coupon code', 'error');
            return;
        }

        try {
            await loadCoupons(true);
        } catch (error) {
            console.error('Unable to verify coupon:', error);
            showCouponMessage('Could not load coupons from the admin panel. Please try again.', 'error');
            return;
        }
        
        if (couponDatabase[couponCode]) {
            const coupon = couponDatabase[couponCode];
            const subtotal = userData.cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
            
            if (subtotal >= coupon.minAmount) {
                const hasPreviousOrders = Array.isArray(userData.orders) && userData.orders.length > 0;
                if (coupon.restrictions.customerType === 'new' && hasPreviousOrders) {
                    showCouponMessage('This coupon is available to new customers only', 'error');
                    return;
                }
                if (coupon.restrictions.customerType === 'existing' && !hasPreviousOrders) {
                    showCouponMessage('This coupon is available to existing customers only', 'error');
                    return;
                }

                const eligibleItems = getCouponEligibleItems(userData.cart, coupon);
                const eligibleQuantity = eligibleItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
                if (!eligibleItems.length) {
                    showCouponMessage('This coupon does not apply to the items in your cart', 'error');
                    return;
                }
                if (eligibleQuantity < Math.max(Number(coupon.restrictions.minQuantity || 0), coupon.type === 'bogo' ? 2 : 0)) {
                    showCouponMessage(`Add more eligible items to use this coupon`, 'error');
                    return;
                }

                activeCoupon = {
                    code: couponCode,
                    discount: coupon.discount,
                    type: coupon.type,
                    minAmount: coupon.minAmount,
                    maxDiscount: coupon.maxDiscount,
                    description: coupon.description
                };
                window.activeCoupon = activeCoupon;

                if (pages.cart && pages.cart.classList.contains('active')) {
                    renderCart();
                }
                if (pages.checkout && pages.checkout.classList.contains('active')) {
                    updateCheckoutSummary();
                }
                const appliedDiscount = calculateCartTotals().couponDiscount;
                showCouponMessage(
                    `Coupon "${couponCode}" applied: ${formatCouponValue(coupon)}. You save ₹${appliedDiscount.toFixed(2)}.`,
                    'success'
                );
            } else {
                showCouponMessage(`Minimum order amount ₹${coupon.minAmount} required for this coupon`, 'error');
            }
        } else {
            showCouponMessage('Invalid coupon code', 'error');
        }
    }

    function removeCoupon() {
        activeCoupon = null;
        window.activeCoupon = null;

        if (pages.cart && pages.cart.classList.contains('active')) {
            renderCart();
        }
        if (pages.checkout && pages.checkout.classList.contains('active')) {
            updateCheckoutSummary();
        }
        showCouponMessage('Coupon removed', 'info');
    }

    function showCouponMessage(message, type) {
        const messageEl = document.getElementById('coupon-message');
        if (messageEl) {
            messageEl.textContent = message;
            messageEl.className = `coupon-message ${type}`;
            
            setTimeout(() => {
                messageEl.textContent = '';
                messageEl.className = 'coupon-message';
            }, 4000);
        }
    }

    // ===== WISHLIST FUNCTIONALITY =====
    function addToWishlist(productId) {
        const id = String(productId || '');
        if (!productDatabase[id]) {
            console.error(`Product ID ${productId} not found`);
            return;
        }
        
        const product = productDatabase[id];
        const existingItemIndex = userData.wishlist.findIndex(item => String(item.id) === id);
        
        if (existingItemIndex === -1) {
            userData.wishlist.push({
                id,
                name: product.name,
                category: product.category,
                price: catalogPrice(product),
                image: product.image,
                originalPrice: product.originalPrice,
                discount: product.discounts['1'],
                addedDate: new Date().toISOString()
            });
            
            saveUserData();
            showToastMessage(`${product.name} added to wishlist!`);
        } else {
            showToastMessage(`${product.name} is already in your wishlist`);
        }
    }

    function moveToWishlist(productId) {
        const id = String(productId || '');
        const cartItemIndex = userData.cart.findIndex(item => String(item.id) === id);
        if (cartItemIndex === -1) return;
        
        const cartItem = userData.cart[cartItemIndex];
        const product = productDatabase[id];
        
        if (product) addToWishlist(id);
        else userData.wishlist.push({ ...cartItem, addedDate: new Date().toISOString() });
        
        userData.cart.splice(cartItemIndex, 1);
        
        saveUserData();
        renderCart();
        updateCartCount();
        showToastMessage(`${cartItem.name} moved to wishlist`);
    }

    function saveForLater(productId) {
        const product = productDatabase[productId];
        if (product) {
            showToastMessage(`${product.name} saved for later`);
        }
    }

    // ===== PROFILE FUNCTIONALITY =====
    function loadProfileData() {
        if (!userData.isLoggedIn) return;
        
        const profileName = document.getElementById('profile-name');
        const profileEmail = document.getElementById('profile-email-display');
        
        if (profileName) profileName.textContent = userData.name;
        if (profileEmail) profileEmail.textContent = userData.email;

        const avatarImage = document.getElementById('profile-avatar-img');
        const avatar = userData.avatar || localStorage.getItem('profileAvatar');
        if (avatarImage && avatar) {
            avatarImage.src = avatar.startsWith('data:') ? avatar : catalogImageUrl(avatar);
        }
        if (!userData.avatar && userData.token && avatar?.startsWith('data:')) {
            migrateLegacyCustomerAvatar(avatar).catch(error => {
                console.error('Unable to migrate saved customer avatar:', error);
                showToastMessage(`Profile image was not synced: ${error.message}`);
            });
        }
        
        const fullnameInput = document.getElementById('profile-fullname');
        const phoneInput = document.getElementById('profile-phone');
        const emailInput = document.querySelector('#profile-form #profile-email');
        
        if (fullnameInput) fullnameInput.value = userData.name;
        if (phoneInput) phoneInput.value = userData.phone;
        if (emailInput) emailInput.value = userData.email;
        
        renderAddresses();
        renderOrders();
        renderWishlist();
    }

    function saveProfile() {
        const name = document.getElementById('profile-fullname').value;
        const phone = document.getElementById('profile-phone').value;
        const email = document.getElementById('profile-email').value;
        
        userData.name = name;
        userData.phone = phone;
        userData.email = email;
        
        saveUserData();
        updateUserProfile();
        showToastMessage('Profile updated successfully!');
    }

    function updateUserProfile() {
        const profileName = document.getElementById('profile-name');
        const profileEmail = document.getElementById('profile-email-display');
        
        if (profileName) profileName.textContent = userData.name;
        if (profileEmail) profileEmail.textContent = userData.email;
    }

    function showAddAddressModal() {
        const modal = document.getElementById('add-address-modal');
        if (modal) {
            modal.style.display = 'flex';
        }
    }

    function hideAddAddressModal() {
        const modal = document.getElementById('add-address-modal');
        if (modal) {
            modal.style.display = 'none';
            const form = document.getElementById('add-address-form');
            if (form) form.reset();
        }
    }

    function saveAddress() {
        const name = document.getElementById('address-name').value;
        const fullName = document.getElementById('address-fullname').value;
        const phone = document.getElementById('address-phone').value;
        const street = document.getElementById('address-street').value;
        const city = document.getElementById('address-city').value;
        const pincode = document.getElementById('address-pincode').value;
        const state = document.getElementById('address-state').value;
        const isDefault = document.getElementById('default-address').checked;
        
        const newAddress = {
            id: Date.now(),
            name,
            fullName,
            phone,
            street,
            city,
            pincode,
            state,
            default: isDefault
        };
        
        if (isDefault) {
            userData.addresses.forEach(addr => addr.default = false);
        }
        
        userData.addresses.push(newAddress);
        saveUserData();
        hideAddAddressModal();
        renderAddresses();
        syncAddressesToCheckout();
        showToastMessage('Address saved successfully!');
    }
// ===== ADDRESS MANAGEMENT FIXES =====

// Variable to track if we're editing an address
let isEditingAddress = false;
let editingAddressId = null;

// Fix the editAddress function to use the existing form
function editAddress(addressId) {
    const address = userData.addresses.find(addr => addr.id === addressId);
    if (!address) {
        console.error('Address not found:', addressId);
        return;
    }
    
    // Store editing state
    isEditingAddress = true;
    editingAddressId = addressId; // Fixed: Changed from EditingAddressId to editingAddressId
    
    // Get the address form container
    const addressFormContainer = document.getElementById('address-form-container');
    const addressForm = document.getElementById('address-form');
    
    if (!addressFormContainer || !addressForm) {
        console.error('Address form container not found');
        return;
    }
    
    // Change the heading to indicate editing
    const formHeading = addressFormContainer.querySelector('h3');
    if (formHeading) {
        formHeading.textContent = 'Edit Address';
    }
    
    // Change the save button text
    const saveBtn = document.getElementById('save-address-btn');
    if (saveBtn) {
        saveBtn.textContent = 'Update Address';
    }
    
    // Populate form with address data
    document.getElementById('delivery-name').value = address.fullName || address.name || '';
    document.getElementById('delivery-phone').value = address.phone || '';
    document.getElementById('delivery-address').value = address.street || '';
    document.getElementById('delivery-city').value = address.city || '';
    document.getElementById('delivery-pincode').value = address.pincode || '';
    document.getElementById('delivery-state').value = address.state || '';
    
    // Set address type radio based on address name
    const addressTypeRadios = document.querySelectorAll('input[name="address_type"]');
    addressTypeRadios.forEach(radio => {
        if (radio.value.toLowerCase() === (address.name || '').toLowerCase()) {
            radio.checked = true;
        } else if (address.name === 'Home' && radio.value === 'Home') {
            radio.checked = true;
        } else if (address.name === 'Office' && radio.value === 'Office') {
            radio.checked = true;
        }
    });
    
    showAddressForm();
}

// Update the save address function to handle both add and edit
function saveAddress() {
    // Get form values
    const name = document.getElementById('delivery-name').value.trim();
    const phone = document.getElementById('delivery-phone').value.trim();
    const street = document.getElementById('delivery-address').value.trim();
    const city = document.getElementById('delivery-city').value.trim();
    const pincode = document.getElementById('delivery-pincode').value.trim();
    const state = document.getElementById('delivery-state').value.trim();
    
    // Get address type
    const addressTypeRadio = document.querySelector('input[name="address_type"]:checked');
    const addressType = addressTypeRadio ? addressTypeRadio.value : 'Home';
    
    // Validate form
    if (!name || !phone || !street || !city || !pincode || !state) {
        showToastMessage('Please fill all address fields');
        return false;
    }
    
    // Validate phone
    const phoneDigits = phone.replace(/\D/g, '');
    if (phoneDigits.length !== 10) {
        showToastMessage('Please enter a valid 10-digit phone number');
        return false;
    }
    
    // Validate pincode
    const pincodeDigits = pincode.replace(/\D/g, '');
    if (pincodeDigits.length !== 6) {
        showToastMessage('Please enter a valid 6-digit pincode');
        return false;
    }
    
    let savedAddressId;
    if (isEditingAddress && editingAddressId) {
        // Update existing address
        const addressIndex = userData.addresses.findIndex(addr => addr.id === editingAddressId);
        if (addressIndex !== -1) {
            // Preserve the default status
            const wasDefault = userData.addresses[addressIndex].default;
            
            userData.addresses[addressIndex] = {
                ...userData.addresses[addressIndex],
                name: addressType,
                fullName: name,
                phone: phoneDigits,
                street: street,
                city: city,
                pincode: pincodeDigits,
                state: state,
                default: wasDefault
            };
            savedAddressId = editingAddressId;
            
            showToastMessage('Address updated successfully!');
        }
    } else {
        // Add new address
        const newAddress = {
            id: Date.now(),
            name: addressType,
            fullName: name,
            phone: phoneDigits,
            street: street,
            city: city,
            pincode: pincodeDigits,
            state: state,
            default: userData.addresses.length === 0 // First address is default
        };
        
        userData.addresses.push(newAddress);
        savedAddressId = newAddress.id;
        showToastMessage('Address saved successfully!');
    }
    
    // Save to localStorage
    saveUserData();
    
    // Refresh displays
    renderAddresses();
    syncAddressesToCheckout();

    if (savedAddressId != null) {
        window.preferredCheckoutAddressId = savedAddressId;
        if (window.returnToCheckoutAfterAddressSave) {
            window.dispatchEvent(new Event('organicmart:checkout-address-saved'));
        }
    }
    
    // Reset form and hide after successful save
    resetAddressForm();
    hideAddressForm();
    
    return true;
}

// Function to reset address form
function resetAddressForm() {
    const addressForm = document.getElementById('address-form');
    if (addressForm) {
        if (typeof addressForm.reset === 'function') {
            addressForm.reset();
        } else {
            addressForm.querySelectorAll('input, textarea').forEach(input => {
                if (input.type === 'radio') {
                    input.checked = input.value === 'Home';
                } else {
                    input.value = '';
                }
            });
        }
    }
    
    // Reset editing state
    isEditingAddress = false;
    editingAddressId = null;
    
    // Reset heading
    const formHeading = document.querySelector('#address-form-container h3');
    if (formHeading) {
        formHeading.textContent = 'Add New Address';
    }
    
    // Reset save button text
    const saveBtn = document.getElementById('save-address-btn');
    if (saveBtn) {
        saveBtn.textContent = 'Save Address';
    }
}

// Function to hide address form
function hideAddressForm() {
    const addressFormContainer = document.getElementById('address-form-container');
    if (addressFormContainer) {
        addressFormContainer.style.display = 'none';
    }
}

function showAddressForm() {
    const addressFormContainer = document.getElementById('address-form-container');
    const addressForm = document.getElementById('address-form');
    if (addressFormContainer) {
        addressFormContainer.style.display = 'block';
        if (addressForm) addressForm.style.display = 'block';
        addressFormContainer.scrollIntoView({ behavior: 'smooth' });
    }
}

// Cancel address function
window.cancelAddressForm = function() {
    console.log('Cancel address form called');
    window.returnToCheckoutAfterAddressSave = false;
    resetAddressForm();
    hideAddressForm();
}

// Delete address function with confirmation
function deleteAddress(addressId) {
    // Create delete confirmation if it doesn't exist
    if (!document.getElementById('delete-address-confirm')) {
        const confirmDiv = document.createElement('div');
        confirmDiv.id = 'delete-address-confirm';
        confirmDiv.className = 'delete-confirm-overlay';
        confirmDiv.innerHTML = `
            <div class="delete-confirm-box">
                <i class="fas fa-exclamation-triangle" style="font-size: 48px; color: #f44336; margin-bottom: 15px;"></i>
                <h3>Delete Address</h3>
                <p>Are you sure you want to delete this address?</p>
                <p style="color: #666; font-size: 14px; margin-bottom: 20px;">This action cannot be undone.</p>
                <div class="delete-confirm-actions">
                    <button class="btn-danger" onclick="confirmDeleteAddress(${addressId})">Delete</button>
                    <button class="btn-secondary" onclick="closeDeleteConfirm()">Cancel</button>
                </div>
            </div>
        `;
        document.body.appendChild(confirmDiv);
        
        // Add styles for delete confirmation
        addDeleteConfirmStyles();
    } else {
        // Update the confirm button with the new address ID
        const confirmBtn = document.querySelector('#delete-address-confirm .btn-danger');
        if (confirmBtn) {
            confirmBtn.setAttribute('onclick', `confirmDeleteAddress(${addressId})`);
        }
    }
    
    // Show confirmation
    document.getElementById('delete-address-confirm').style.display = 'flex';
    document.body.style.overflow = 'hidden';
}

// Function to confirm delete
window.confirmDeleteAddress = function(addressId) {
    userData.addresses = userData.addresses.filter(addr => addr.id !== addressId);
    saveUserData();
    
    // Refresh displays
    renderAddresses();
    syncAddressesToCheckout();
    
    // Close confirmation
    closeDeleteConfirm();
    
    showToastMessage('Address deleted successfully!');
}

// Function to close delete confirmation
window.closeDeleteConfirm = function() {
    const confirmDiv = document.getElementById('delete-address-confirm');
    if (confirmDiv) {
        confirmDiv.style.display = 'none';
        document.body.style.overflow = 'auto';
    }
}

// Add styles for delete confirmation
function addDeleteConfirmStyles() {
    if (!document.querySelector('#delete-confirm-styles')) {
        const style = document.createElement('style');
        style.id = 'delete-confirm-styles';
        style.textContent = `
           
        `;
        document.head.appendChild(style);
    }
}

// Event handler functions
function handleEditClick(e) {
    e.preventDefault();
    e.stopPropagation();
    const addressId = parseInt(this.getAttribute('data-address-id'));
    editAddress(addressId);
}

function handleDeleteClick(e) {
    e.preventDefault();
    e.stopPropagation();
    const addressId = parseInt(this.getAttribute('data-address-id'));
    deleteAddress(addressId);
}

function handleSetDefaultClick(e) {
    e.preventDefault();
    e.stopPropagation();
    const addressId = parseInt(this.getAttribute('data-address-id'));
    setDefaultAddress(addressId);
}

function handleAddNewClick(e) {
    e.preventDefault();
    e.stopPropagation();
    console.log('Add new address button clicked');
    resetAddressForm();
    showAddressForm();
}

function handleCancelClick(e) {
    e.preventDefault();
    e.stopPropagation();
    console.log('Cancel button clicked');
    window.cancelAddressForm();
}

// Function to attach all address action listeners
function attachAddressActionListeners() {
    console.log('Attaching address action listeners');
    
    // Edit address buttons
    document.querySelectorAll('.btn-edit-address').forEach(btn => {
        btn.removeEventListener('click', handleEditClick);
        btn.addEventListener('click', handleEditClick);
    });
    
    // Delete address buttons
    document.querySelectorAll('.btn-delete-address').forEach(btn => {
        btn.removeEventListener('click', handleDeleteClick);
        btn.addEventListener('click', handleDeleteClick);
    });
    
    // Set default address buttons
    document.querySelectorAll('.btn-set-default').forEach(btn => {
        btn.removeEventListener('click', handleSetDefaultClick);
        btn.addEventListener('click', handleSetDefaultClick);
    });
    
    // Add new address button
    const addNewAddressBtn = document.getElementById('add-new-address-btn');
    if (addNewAddressBtn) {
        console.log('Add new address button found, attaching listener');
        addNewAddressBtn.removeEventListener('click', handleAddNewClick);
        addNewAddressBtn.addEventListener('click', handleAddNewClick);
    } else {
        console.log('Add new address button not found');
    }
    
    // Cancel address button
    const cancelAddressBtn = document.getElementById('cancel-address-btn');
    if (cancelAddressBtn) {
        console.log('Cancel button found, attaching listener');
        cancelAddressBtn.removeEventListener('click', handleCancelClick);
        cancelAddressBtn.addEventListener('click', handleCancelClick);
    }
}

// Make functions globally available
window.editAddress = editAddress;
window.deleteAddress = deleteAddress;
window.setDefaultAddress = setDefaultAddress;
window.saveAddress = saveAddress;

// Update the renderAddresses function to ensure proper button styling
function renderAddresses() {
    console.log('Rendering addresses');
    
    // Find all possible address containers
    const profileAddressesContainer = document.querySelector('.profile-tab#addresses .addresses-list');
    const addressesContainer = document.getElementById('addresses-container');
    
    // Use the container that exists (prefer profile addresses container)
    const container = profileAddressesContainer || addressesContainer;
    
    if (!container) {
        console.warn('Addresses container not found');
        return;
    }
    
    if (!userData.addresses || userData.addresses.length === 0) {
        container.innerHTML = `
            <div class="empty-state">
                <i class="fas fa-map-marker-alt"></i>
                <h3>No Addresses Saved</h3>
                <p>You haven't saved any addresses yet.</p>
                <button id="add-new-address-btn" class="btn-secondary">
                    <i class="fas fa-plus"></i> Add New Address
                </button>
            </div>
        `;
        
        // Attach listener to the new button after a short delay
        setTimeout(() => {
            const newBtn = document.getElementById('add-new-address-btn');
            if (newBtn) {
                console.log('Attaching listener to new add button');
                newBtn.removeEventListener('click', handleAddNewClick);
                newBtn.addEventListener('click', handleAddNewClick);
            }
        }, 100);
        
        return;
    }
    
    container.innerHTML = '';
    
    // Create address cards
    userData.addresses.forEach(address => {
        const addressCard = document.createElement('div');
        addressCard.className = `address-card ${address.default ? 'default-address' : ''}`;
        addressCard.dataset.addressId = String(address.id);
        
        // Determine icon based on address name
        let icon = '🏠';
        if (address.name === 'Office' || address.name === 'Work') {
            icon = '🏢';
        } else if (address.name === 'Other') {
            icon = '📍';
        }
        
        addressCard.innerHTML = `
            <div class="address-header">
                <h3 style="font-size: 1.3rem; margin-bottom: 12px; display: flex; align-items: center; gap: 8px;">
                    <span>${icon}</span> ${escapeHtml(String(address.name || 'Address'))}
                    ${address.default ? '<span class="default-badge" style="font-size: 0.9rem; padding: 4px 12px; background: #4CAF50; color: white; border-radius: 20px; margin-left: 10px;">Default</span>' : ''}
                </h3>
                <div class="address-actions" style="display: flex; gap: 10px; margin-bottom: 15px;">
                    <button class="btn-edit-address" data-address-id="${escapeHtml(String(address.id))}" style="padding: 8px 16px; background: #4CAF50; color: white; border: none; border-radius: 4px; cursor: pointer;">
                        <i class="fas fa-edit"></i> Edit
                    </button>
                    <button class="btn-delete-address" data-address-id="${escapeHtml(String(address.id))}" style="padding: 8px 16px; background: #f44336; color: white; border: none; border-radius: 4px; cursor: pointer;">
                        <i class="fas fa-trash"></i> Delete
                    </button>
                    ${!address.default ? `
                    <button class="btn-set-default" data-address-id="${escapeHtml(String(address.id))}" style="padding: 8px 16px; background: #ff9800; color: white; border: none; border-radius: 4px; cursor: pointer;">
                        <i class="fas fa-check-circle"></i> Set Default
                    </button>
                    ` : ''}
                </div>
            </div>
            <div class="address-details" style="font-size: 1.1rem; line-height: 1.8; padding: 0 10px;">
                <p style="margin-bottom: 8px;"><strong style="font-size: 1.2rem;">${escapeHtml(String(address.fullName || address.name || ''))}</strong></p>
                <p style="margin-bottom: 8px;">📍 ${escapeHtml(String(address.street || ''))}</p>
                <p style="margin-bottom: 8px;">🏙️ ${escapeHtml(String(address.city || ''))}, ${escapeHtml(String(address.state || ''))} - ${escapeHtml(String(address.pincode || ''))}</p>
                <p style="margin-bottom: 8px;">📞 Phone: ${escapeHtml(String(address.phone || ''))}</p>
            </div>
        `;
        
        container.appendChild(addressCard);
    });
    
    // Add "Add New Address" button at the bottom
    const addButtonContainer = document.createElement('div');
    addButtonContainer.className = 'add-address-container';
    addButtonContainer.style.marginTop = '20px';
    addButtonContainer.style.textAlign = 'center';
    addButtonContainer.innerHTML = `
        <button id="add-new-address-btn" class="btn-primary">
    <span class="plus-icon">+</span>
    <span>Add New Address</span>
</button>
    `;
    container.appendChild(addButtonContainer);
    
    // Re-attach event listeners after a short delay to ensure DOM is updated
    setTimeout(() => {
        attachAddressActionListeners();
    }, 100);
}

// Update the setDefaultAddress function
function setDefaultAddress(addressId) {
    userData.addresses.forEach(addr => {
        addr.default = (addr.id === addressId);
    });
    saveUserData();
    
    // Refresh displays
    renderAddresses();
    syncAddressesToCheckout();
    
    showToastMessage('Default address updated!');
}

// Combined global click handler using event delegation
document.addEventListener('click', function(e) {
    const target = e.target;
    const id = target.id || (target.closest('button') ? target.closest('button').id : null);
    
    // Save button
    if (id === 'save-address-btn' || target.closest('#save-address-btn')) {
        e.preventDefault();
        e.stopPropagation();
        console.log('Save/Update button clicked');
        saveAddress();
    }
    
    // Cancel button
    if (id === 'cancel-address-btn' || target.closest('#cancel-address-btn')) {
        e.preventDefault();
        e.stopPropagation();
        console.log('Cancel button clicked via global handler');
        window.cancelAddressForm();
    }
    
    // Add new address button
    if (id === 'add-new-address-btn' || target.closest('#add-new-address-btn')) {
        e.preventDefault();
        e.stopPropagation();
        console.log('Add new address button clicked via global handler');
        resetAddressForm();
        showAddressForm();
    }
});

// Initialize on DOM load
document.addEventListener('DOMContentLoaded', function() {
    console.log('DOM loaded, initializing address management');
    
    // Add styles
    addDeleteConfirmStyles();
    
    // Initial attachment of listeners
    setTimeout(function() {
        attachAddressActionListeners();
        console.log('Initial address action listeners attached');
    }, 500);
});

// Function to call when profile tab is shown
window.onProfileTabShown = function() {
    console.log('Profile tab shown, re-attaching address listeners');
    setTimeout(function() {
        attachAddressActionListeners();
    }, 200);
}
    function renderWishlist() {
        const wishlistContainer = document.getElementById('wishlist-container');
        if (!wishlistContainer) return;
        
        if (!userData.wishlist || userData.wishlist.length === 0) {
            wishlistContainer.innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-heart"></i>
                    <h3>Your Wishlist is Empty</h3>
                    <p>Add items you love to your wishlist</p>
                    <a href="#products-grid" class="btn" id="browse-products">Browse Products</a>
                </div>
            `;
            return;
        }
        
        wishlistContainer.innerHTML = userData.wishlist.map(item => {
            return `
                <div class="wishlist-item">
                    <img src="${escapeHtml(String(item.image || './image.png'))}" alt="${escapeHtml(String(item.name || ''))}">
                    <div class="wishlist-item-details">
                        <h4>${escapeHtml(String(item.name || ''))}</h4>
                        <div class="wishlist-item-price">
                            <span class="current-price">₹${Number(item.price || 0)}</span>
                            <span class="original-price">₹${Number(item.originalPrice || 0)}</span>
                            <span class="discount">${Number(item.discount || 0)}% off</span>
                        </div>
                        <div class="wishlist-item-actions">
                            <button class="btn-add-to-cart" data-product-id="${escapeHtml(String(item.id || ''))}">Add to Cart</button>
                            <button class="btn-remove-wishlist" data-product-id="${escapeHtml(String(item.id || ''))}">Remove</button>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
    }

    // ===== CHECKOUT FUNCTIONS =====
    function updateCheckoutSummary() {
        let quoteIsCurrent = false;
        let currentAddress = null;
        try {
            currentAddress = checkoutAddress();
            quoteIsCurrent = Boolean(
                deliveryQuote &&
                deliveryQuoteFingerprint === getDeliveryQuoteFingerprint(currentAddress.zipCode, activeCoupon?.code)
            );
        } catch {
            quoteIsCurrent = false;
        }
        if (!quoteIsCurrent) {
            deliveryQuote = null;
            deliveryCharge = null;
            updateAllDeliveryDisplays(null);
        }
        const currentFingerprint = currentAddress?.zipCode
            ? getDeliveryQuoteFingerprint(currentAddress.zipCode, activeCoupon?.code)
            : '';
        if (!quoteIsCurrent && currentFingerprint &&
            deliveryQuotePendingFingerprint !== currentFingerprint) {
            updateDeliveryChargeFromAddress(currentAddress)
                .then(() => updateCheckoutSummary())
                .catch(error => console.warn('Delivery quote could not be refreshed:', error.message));
        }

        const totals = calculateCartTotals();
        const summary = quoteIsCurrent ? {
            subtotal: Number(deliveryQuote.subtotal),
            delivery: Number(deliveryQuote.shippingCost),
            tax: Number(deliveryQuote.taxAmount),
            couponDiscount: Number(deliveryQuote.discountAmount),
            total: Number(deliveryQuote.totalAmount)
        } : totals;
        
        const summaryElements = [
            { id: 'checkout-subtotal', value: `₹${summary.subtotal.toFixed(2)}` },
            {
                id: 'checkout-delivery',
                value: quoteIsCurrent
                    ? (summary.delivery === 0 ? 'Free' : `₹${summary.delivery.toFixed(2)}`)
                    : deliveryQuotePending && deliveryQuotePendingFingerprint === currentFingerprint
                        ? 'Calculating...'
                        : currentAddress?.zipCode ? 'Unavailable' : 'Enter delivery pincode'
            },
            { id: 'checkout-tax', value: `₹${summary.tax.toFixed(2)}` },
            { id: 'checkout-coupon', value: activeCoupon ? `-₹${summary.couponDiscount.toFixed(2)}` : '₹0' },
            { id: 'checkout-total', value: quoteIsCurrent ? `₹${summary.total.toFixed(2)}` : '—' },
            { id: 'confirm-total', value: quoteIsCurrent ? `₹${summary.total.toFixed(2)}` : '—' }
        ];
        
        summaryElements.forEach(item => {
            const element = document.getElementById(item.id);
            if (element) {
                element.textContent = item.value;
            }
        });
        
        const couponRow = document.getElementById('checkout-coupon-row');
        if (couponRow) {
            couponRow.style.display = activeCoupon ? 'flex' : 'none';
        }
        if (quoteIsCurrent) {
            setCheckoutQuoteMessage(
                `${deliveryQuote.shippingZone || 'Delivery'} charge: ${summary.delivery === 0 ? 'Free' : `₹${summary.delivery.toFixed(2)}`}. Total includes delivery, tax, and discounts.`,
                'success'
            );
        } else if (deliveryQuotePending && deliveryQuotePendingFingerprint === currentFingerprint) {
            setCheckoutQuoteMessage('Calculating delivery and final total...', 'pending');
        } else if (deliveryQuoteError && currentFingerprint) {
            setCheckoutQuoteMessage(deliveryQuoteError, 'error');
        } else {
            setCheckoutQuoteMessage(
                currentFingerprint
                    ? 'Delivery pricing is not available yet. Check the delivery pincode.'
                    : 'Select or enter a delivery address to calculate delivery and the final total.',
                'pending'
            );
        }
    }

    function validateCurrentAddress() {
        const selectedAddress = document.querySelector('input[name="saved-address"]:checked');
        if (!selectedAddress) {
            showError('address-error', 'Please select a delivery address');
            return false;
        }
        
        if (selectedAddress.value === 'new') {
            const name = document.getElementById('delivery-name').value;
            const phone = document.getElementById('delivery-phone').value;
            const address = document.getElementById('delivery-address').value;
            const city = document.getElementById('delivery-city').value;
            const pincode = document.getElementById('delivery-pincode').value;
            const state = document.getElementById('delivery-state').value;
            
            if (!name || !phone || !address || !city || !pincode || !state) {
                showError('address-error', 'Please fill all address fields');
                return false;
            }
            
            if (!validatePhone(phone.replace(/\D/g, ''))) {
                showError('address-error', 'Please enter a valid phone number');
                return false;
            }
            
            hideError('address-error');
            return true;
        } else {
            hideError('address-error');
            return true;
        }
    }

    function processOrder() {
        const cashOnDelivery = document.getElementById('cod-payment');
        if (cashOnDelivery?.checked) {
            placeCashOnDeliveryOrder();
            return;
        }
        const razorpayPayment = document.getElementById('razorpay-payment');
        if (razorpayPayment?.checked && !razorpayPayment.disabled) {
            placeRazorpayOrder();
            return;
        }
        showToastMessage('Online payments are unavailable. Select Cash on Delivery to place this order.');
    }

    async function navigateToStep(step) {
        console.log('Navigating to step:', step);
        
        if (step === 'payment') {
            if (!validateCurrentAddress()) {
                showError('address-error', 'Please select or enter a valid address');
                return;
            }
            try {
                const address = checkoutAddress();
                const fingerprint = getDeliveryQuoteFingerprint(address.zipCode, activeCoupon?.code);
                if (!deliveryQuote || deliveryQuoteFingerprint !== fingerprint) {
                    await updateDeliveryChargeFromAddress(address);
                }
                if (!deliveryQuote || deliveryQuoteFingerprint !== fingerprint) {
                    throw new Error('A valid delivery quote is required before payment.');
                }
            } catch (error) {
                showError('address-error', error.message || 'Unable to calculate delivery charges.');
                return;
            }

            ensureOrderId();
            displayOrderId(currentOrderId);
            updateCheckoutSummary();

            const upiPaymentRadio = document.getElementById('upi-payment');
            if (upiPaymentRadio && upiPaymentRadio.checked) {
                setTimeout(() => {
                    if (!isQRGenerated) {
                        initializeUPIPayment();
                    } else {
                        generateQRCode();
                    }
                }, 100);
            }
        }
        
        if (step === 'confirmation') {
            // Process order before showing confirmation
            processOrder();
            return;
        }
        
        const checkoutSteps = document.querySelectorAll('.checkout-step');
        checkoutSteps.forEach(stepElement => {
            stepElement.classList.remove('active');
        });
        
        const currentStepElement = document.getElementById(`${step}-step`);
        if (currentStepElement) {
            currentStepElement.classList.add('active');
            updateStepIndicators(step);
            currentStepElement.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    }

    // Update initializeUPIPayment to ensure order ID is set
    function initializeUPIPayment() {
        updateOrderAmounts();
        
        // Ensure order ID exists before generating QR
        ensureOrderId();
        
        generateQRCode();
        startTimer();
        updateGenerationTime();
        
        isQRGenerated = true;
        qrExpired = false;
        
        const qrOverlay = document.getElementById('qr-overlay');
        if (qrOverlay) {
            qrOverlay.style.display = 'none';
        }
        
        const qrCodeElement = document.querySelector('.qr-code');
        if (qrCodeElement) {
            qrCodeElement.style.opacity = '1';
            qrCodeElement.style.pointerEvents = 'auto';
        }
    }

    // Add this function to reset order ID when starting a new checkout
    function resetOrderId() {
        currentOrderId = null;
        deliveryQuoteRequestId += 1;
        deliveryCharge = null;
        deliveryQuote = null;
        deliveryQuoteFingerprint = '';
        deliveryQuotePending = false;
        deliveryQuotePendingFingerprint = '';
        deliveryQuoteError = '';
        deliveryQuoteRequestPromise = null;
        deliveryQuoteRequestPromiseFingerprint = '';
        updateAllDeliveryDisplays(null);
        setCheckoutQuoteMessage('Select or enter a delivery address to calculate delivery and the final total.', 'pending');
    }

    function showPage(pageName) {
        console.log('Showing page:', pageName);
        
        // Hide all main pages
        Object.keys(pages).forEach(key => {
            if (pages[key]) {
                pages[key].style.display = 'none';
                pages[key].classList.remove('active');
            }
        });
        
        // Hide all info pages
        document.querySelectorAll('.info-page').forEach(page => {
            page.style.display = 'none';
        });
        
        // Show selected page
        if (pages[pageName]) {
            pages[pageName].style.display = pageName === 'login' || pageName === 'signup' ? 'flex' : 'block';
            pages[pageName].classList.add('active');

            if (pageName === 'confirmation') {
                document.querySelectorAll('#checkout-page .checkout-step').forEach(step => {
                    step.classList.remove('active');
                });
                document.getElementById('confirmation-step')?.classList.add('active');
                updateStepIndicators('confirmation');
            }
            
            // Reset order ID when leaving checkout page (except when going to confirmation)
            if (pageName !== 'checkout' && pageName !== 'confirmation') {
                resetOrderId();
            }
            
            window.scrollTo(0, 0);
            
            initializePageContent(pageName);
            
            console.log(`Page ${pageName} shown successfully`);
        } else {
            console.error(`Page ${pageName} not found`);
        }
    }

    // ===== NEW FUNCTION TO SHOW ORDER CONFIRMATION =====
    function showOrderConfirmation(order) {
        console.log('Showing order confirmation with order:', order);

        if (pages.checkout) {
            pages.checkout.style.display = 'block';
            pages.checkout.classList.add('active');
        }
        
        // Hide all checkout steps
        document.querySelectorAll('.checkout-step').forEach(step => {
            step.classList.remove('active');
        });
        
        // Show the confirmation step
        const confirmationStep = document.getElementById('confirmation-step');
        if (confirmationStep) {
            confirmationStep.classList.add('active');
            
            // Update confirmation page with order details
            updateConfirmationDetails(order);
            
            // Update step indicators
            updateStepIndicators('confirmation');
            
            // Scroll to top
            window.scrollTo(0, 0);
        } else {
            console.error('Confirmation step element not found');
        }
    }

// ===== UPDATED FUNCTION TO UPDATE CONFIRMATION DETAILS =====
function updateConfirmationDetails(order) {
    if (!order) return;
    
    console.log('Updating confirmation details with order:', order);

    // debug: confirm order id values
    console.log('updateConfirmationDetails - order.id =', order.id, ' currentOrderId =', currentOrderId);
    
    // Find all possible order ID elements
    const orderIdElement = document.getElementById('order-id');
    const orderIdElements = document.querySelectorAll('[id*="order-id"], [class*="order-id"]');
    
    const confirmedOrderId = order.id || 'Unavailable';
    currentOrderId = order.id || null;

    // update all order id displays
    if (typeof displayOrderId === 'function') {
        displayOrderId(confirmedOrderId);
    }
    
    // Update specific element by ID
    if (orderIdElement) {
        orderIdElement.textContent = confirmedOrderId;
        console.log('Updated #order-id element');
    }
    
    // Update any element containing order-id in class or id
    orderIdElements.forEach(el => {
        if (el !== orderIdElement) {
            el.textContent = confirmedOrderId;
        }
    });
    
    // Also look for spans that might contain the placeholder
    document.querySelectorAll('.order-info span, .confirmation-details span, .order-summary span').forEach(el => {
        if (el.textContent.includes('OM123456') || el.textContent.includes('Order #') || el.textContent.match(/OM\d{6}/)) {
            el.textContent = confirmedOrderId;
            console.log('Updated element with placeholder:', el);
        }
    });
    
    // ===== FIXED: Update Order Date - Using correct ID =====
    const orderDateElement = document.getElementById('order-date-display'); // Changed from 'order-date' to 'order-date-display'
    if (orderDateElement) {
        const orderDate = new Date(order.createdAt || Date.now());
        const formattedDateTime = orderDate.toLocaleDateString('en-IN', {
            day: '2-digit',
            month: 'short',
            year: 'numeric'
        }) + ' at ' + orderDate.toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: true
        });
        
        // Set the date
        orderDateElement.textContent = formattedDateTime;
        console.log('Updated order date to:', formattedDateTime);
    } else {
        console.log('Order date element not found with ID: order-date-display');
    }
    
    // Update Shipping Details
    const shippingDetails = document.getElementById('shipping-details');
    if (shippingDetails && order.address) {
        shippingDetails.innerHTML = `
            <div class="shipping-info">
                <p><strong>${escapeHtml(order.address.name || 'Customer')}</strong></p>
                <p>${escapeHtml(order.address.address || order.address.street || '')}</p>
                <p>${escapeHtml(order.address.city || '')}, ${escapeHtml(order.address.state || '')} - ${escapeHtml(order.address.pincode || '')}</p>
                <p>Phone: ${escapeHtml(order.address.phone || '')}</p>
                
            </div>
        `;
    }
    
    // Update Payment Details
    const paymentDetails = document.getElementById('payment-details');
    if (paymentDetails) {
        const paymentDate = new Date(order.createdAt || Date.now()).toLocaleDateString('en-US', {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
        const paymentDateLabel = order.payment === 'Cash on Delivery' ? 'Order Date' : 'Payment Date';
        
        const paymentStatus = order.paymentStatus === 'pending'
            ? 'Pending — due on delivery'
            : order.paymentStatus || 'Confirmed';
        paymentDetails.innerHTML = `
            <div class="payment-info">
                <p><strong>Payment Method:</strong> ${escapeHtml(order.payment || 'Not specified')}</p>
                <p><strong>${paymentDateLabel}:</strong> ${paymentDate}</p>
                <p><strong>Payment Status:</strong> <span>${escapeHtml(paymentStatus)}</span></p>
            </div>
        `;
    }
    
    // Update Order Items
    const confirmationItems = document.querySelector('.confirmation-items');
    if (confirmationItems && order.items && order.items.length > 0) {
        confirmationItems.innerHTML = '';
        
        order.items.forEach(item => {
            const totalPrice = item.price * item.quantity;
            const displayName = `${item.name} ${item.weight ? '(' + item.weight + ')' : ''} × ${item.quantity}`;
            
            const itemElement = document.createElement('div');
            itemElement.className = 'confirmation-item';
            itemElement.innerHTML = `
                <img src="${escapeHtml(item.image ? catalogImageUrl(item.image) : 'https://via.placeholder.com/60x60/cccccc/666666?text=📦')}" alt="${escapeHtml(String(item.name || ''))}" class="item-image" 
                     onerror="this.src='https://via.placeholder.com/60x60/cccccc/666666?text=📦'">
                <div class="item-info">
                    <span class="item-name">${escapeHtml(displayName)}</span>
                    <span class="item-price">₹${totalPrice.toFixed(2)}</span>
                </div>
            `;
            confirmationItems.appendChild(itemElement);
        });
    }
    
    // Update Order Totals
    const confirmationTotals = document.querySelector('.confirmation-totals');
    if (confirmationTotals) {
        confirmationTotals.innerHTML = `
            <h2 class="order-summary-heading">🛒 Order Summary</h2>
            <div class="total-row">
                <span>Subtotal</span>
                <span>₹${(order.subtotal || 0).toFixed(2)}</span>
            </div>
            <div class="total-row">
                <span>Shipping</span>
                <span>₹${(order.delivery || 0).toFixed(2)}</span>
            </div>
            <div class="total-row">
                <span>Tax</span>
                <span>₹${(order.tax || 0).toFixed(2)}</span>
            </div>
            ${(order.couponDiscount || 0) > 0 ? `
            <div class="total-row discount">
                <span>Discount</span>
                <span>-₹${(order.couponDiscount || 0).toFixed(2)}</span>
            </div>
            ` : ''}
            <div class="total-row grand-total">
                <span>Total</span>
                <span>₹${(order.total || 0).toFixed(2)}</span>
            </div>
        `;
    }
    
    // Force a re-check after a short delay
    setTimeout(() => {
        const orderIdSpan = document.getElementById('order-id');
        if (orderIdSpan && orderIdSpan.textContent === 'OM123456') {
            orderIdSpan.textContent = confirmedOrderId;
            console.log('Force updated order ID after delay');
        }
        
        // Double-check order date
        const dateSpan = document.getElementById('order-date-display');
        if (dateSpan && !dateSpan.textContent) {
            const now = new Date();
            dateSpan.textContent = now.toLocaleDateString('en-IN', {
                day: '2-digit',
                month: 'short',
                year: 'numeric'
            }) + ' at ' + now.toLocaleTimeString('en-IN', {
                hour: '2-digit',
                minute: '2-digit',
                hour12: true
            });
            console.log('Force updated order date after delay');
        }
    }, 100);
    
    // Set up the action buttons for confirmation page
    if (typeof setupConfirmationButtons === 'function') {
        setupConfirmationButtons();
    }
}
// ===== SETUP CONFIRMATION PAGE BUTTONS =====
function setupConfirmationButtons() {
    // Look for the actual button IDs in your HTML
    const showOrdersBtn = document.getElementById('show-orders-btn');
    const continueShoppingBtn = document.getElementById('continue-shopping-btn');
    
    console.log('Setting up confirmation buttons:', {
        showOrdersBtn: !!showOrdersBtn,
        continueShoppingBtn: !!continueShoppingBtn
    });
    
    if (showOrdersBtn) {
        // Remove any existing listeners by cloning
        const newShowOrdersBtn = showOrdersBtn.cloneNode(true);
        showOrdersBtn.parentNode.replaceChild(newShowOrdersBtn, showOrdersBtn);
        
        newShowOrdersBtn.addEventListener('click', function(e) {
            e.preventDefault();
            console.log('Show Your Orders button clicked');
            
            // Navigate to profile orders tab
            showPage('profile');
            
            setTimeout(() => {
                const ordersTab = document.querySelector('.profile-nav-item[data-tab="orders"]');
                if (ordersTab) {
                    ordersTab.click();
                    
                    // Scroll to orders section
                    const ordersSection = document.getElementById('orders');
                    if (ordersSection) {
                        ordersSection.scrollIntoView({ behavior: 'smooth' });
                    }
                }
            }, 100);
            
            showToastMessage('Viewing your orders');
        });
    } else {
        console.warn('Show Your Orders button not found');
    }
    
    if (continueShoppingBtn) {
        // Remove any existing listeners by cloning
        const newContinueBtn = continueShoppingBtn.cloneNode(true);
        continueShoppingBtn.parentNode.replaceChild(newContinueBtn, continueShoppingBtn);
        
        newContinueBtn.addEventListener('click', function(e) {
            e.preventDefault();
            console.log('Continue Shopping button clicked');
            
            // Navigate to products page
            showPage('products');
            showToastMessage('Thank you for your order!');
        });
    } else {
        console.warn('Continue Shopping button not found');
    }
}
    // ===== QUICK VIEW FUNCTIONALITY =====
    function showQuickView(productId) {
        showProductDetails(String(productId || ''));
    }

    function hideQuickView() {
        document.getElementById('product-details-modal')?.classList.remove('active');
    }

    // ===== MODAL FUNCTIONALITY =====
    function setupModalEvents() {
        document.addEventListener('click', function(e) {
            if (e.target.classList.contains('modal-close') || e.target.classList.contains('modal-cancel')) {
                const modal = e.target.closest('.modal');
                if (modal) {
                    if (modal.id === 'product-details-modal') modal.classList.remove('active');
                    else modal.style.display = 'none';
                    e.stopPropagation();
                }
            }
            
            if (e.target.classList.contains('quick-view-close')) {
                hideQuickView();
            }
            
            if (e.target.classList.contains('modal')) {
                if (!e.target.classList.contains('no-close-outside')) {
                    if (e.target.id === 'product-details-modal') e.target.classList.remove('active');
                    else e.target.style.display = 'none';
                }
            }
        });
        
        document.addEventListener('click', function(e) {
            if (e.target.classList.contains('close-payment-modal')) {
                const modal = document.getElementById('payment-modal');
                if (modal) {
                    modal.style.display = 'none';
                }
            }
        });
    }
  // ===== REVIEWS SECTION FUNCTIONALITY - INLINE EDIT/DELETE VERSION =====

// Use a flag to prevent multiple initializations
let reviewsInitialized = false;
let currentlyEditingId = null;
let currentlyDeletingId = null;

function populateReviewProductOptions(products) {
    const select = document.getElementById('review-product');
    if (!select) return;
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Select a product to review';
    select.replaceChildren(placeholder);

    const categories = new Map();
    products.forEach(product => {
        const category = product.category || 'Products';
        if (!categories.has(category)) categories.set(category, []);
        categories.get(category).push(product);
    });
    categories.forEach((items, category) => {
        const group = document.createElement('optgroup');
        group.label = category;
        items.forEach(product => {
            const option = document.createElement('option');
            option.value = String(product.id);
            option.textContent = product.name;
            group.appendChild(option);
        });
        select.appendChild(group);
    });
}

function mapCustomerReview(review) {
    const productReference = review.product ?? review.productId ?? review.product_id;
    const product = productReference && typeof productReference === 'object' ? productReference : {};
    const productId = String(
        product._id || product.id || (typeof productReference === 'object' ? '' : productReference) || ''
    );
    const catalogProduct = typeof window.getCatalogProductById === 'function'
        ? window.getCatalogProductById(productId)
        : null;
    const createdAt = new Date(review.createdAt || Date.now());
    return {
        id: String(review._id || review.id),
        productId,
        productName: product.name || review.productName || catalogProduct?.name || 'Product',
        productImage: product.images?.[0] || product.image || review.productImage || catalogProduct?.image || '',
        rating: Number(review.rating || 0),
        title: review.title || '',
        content: review.comment || '',
        recommend: false,
        purchaseDate: '',
        reviewDate: createdAt.toLocaleDateString('en-IN')
    };
}

window.refreshReviewProductDetails = function() {
    userReviews = userReviews.map(review => {
        const product = typeof window.getCatalogProductById === 'function'
            ? window.getCatalogProductById(review.productId)
            : null;
        if (!product) return review;
        return {
            ...review,
            productName: review.productName === 'Product' ? product.name : review.productName,
            productImage: review.productImage || product.image || ''
        };
    });
    renderReviews();
};

function refreshCatalogReviewSummary() {
    if (typeof window.refreshProductCatalog === 'function') {
        window.refreshProductCatalog();
    }
}

async function loadCustomerReviews() {
    if (!userData.token) {
        userReviews = [];
        renderReviews();
        updateReviewStats();
        return;
    }
    const result = await customerApiRequest('/reviews/mine');
    userReviews = (result.data || []).map(mapCustomerReview);
    renderReviews();
    updateReviewStats();
}

function initReviewsSection() {
    // Prevent multiple initializations
    if (reviewsInitialized) {
        loadCustomerReviews().catch(error => {
            console.error('Unable to refresh customer reviews:', error);
            showToastMessage(`Reviews could not be refreshed: ${error.message}`);
        });
        return;
    }
    
    console.log('Initializing reviews section...');
    
    // Set up event delegation once
    setupReviewEventDelegation();
    
    // Initialize form elements - use debounced events
    initializeReviewForms();
    
    // Initial render
    renderReviews();
    updateReviewStats();
    loadCustomerReviews().catch(error => {
        console.error('Unable to load customer reviews:', error);
        showToastMessage(`Reviews could not be loaded: ${error.message}`);
    });
    
    reviewsInitialized = true;
    console.log('Reviews initialized successfully');
}

// Separate form initialization
function initializeReviewForms() {
    // Write review form
    const writeReviewBtn = document.getElementById('write-review-btn');
    const writeFirstReviewBtn = document.getElementById('write-first-review');
    const closeReviewBtn = document.querySelector('.btn-close-review');
    const cancelReviewBtn = document.querySelector('.cancel-review');
    const reviewForm = document.getElementById('review-form');
    const reviewContent = document.getElementById('review-content');
    
    if (writeReviewBtn) {
        writeReviewBtn.addEventListener('click', showWriteReviewForm);
    }
    
    if (writeFirstReviewBtn) {
        writeFirstReviewBtn.addEventListener('click', showWriteReviewForm);
    }
    
    if (closeReviewBtn) {
        closeReviewBtn.addEventListener('click', hideWriteReviewForm);
    }
    
    if (cancelReviewBtn) {
        cancelReviewBtn.addEventListener('click', hideWriteReviewForm);
    }
    
    if (reviewForm) {
        reviewForm.addEventListener('submit', handleReviewSubmit);
    }
    
    // Use debounced input handlers for better performance
    if (reviewContent) {
        reviewContent.addEventListener('input', debounce(updateCharCount, 100));
    }
    
    // Initial updates
    updateCharCount();
}

// Set up event delegation for dynamic review buttons
function setupReviewEventDelegation() {
    const reviewsList = document.querySelector('.reviews-list');
    if (!reviewsList) return;
    
    // Use a single event listener for all review actions
    reviewsList.addEventListener('click', handleReviewActions);
}

// Handle all review actions via event delegation
function handleReviewActions(event) {
    const target = event.target;
    
    // Handle Edit button click
    if (target.classList.contains('btn-edit-review') || target.closest('.btn-edit-review')) {
        event.preventDefault();
        event.stopPropagation();
        
        const editBtn = target.classList.contains('btn-edit-review') ? target : target.closest('.btn-edit-review');
        const reviewItem = editBtn.closest('.review-item');
        
        if (reviewItem) {
            const reviewId = reviewItem.dataset.reviewId;
            openInlineEditForm(reviewId);
        }
    }
    
    // Handle Delete button click
    if (target.classList.contains('btn-delete-review') || target.closest('.btn-delete-review')) {
        event.preventDefault();
        event.stopPropagation();
        
        const deleteBtn = target.classList.contains('btn-delete-review') ? target : target.closest('.btn-delete-review');
        const reviewItem = deleteBtn.closest('.review-item');
        
        if (reviewItem) {
            const reviewId = reviewItem.dataset.reviewId;
            openInlineDeleteConfirm(reviewId);
        }
    }
    
    // Handle Cancel Edit button
    if (target.classList.contains('cancel-edit') || target.closest('.cancel-edit')) {
        event.preventDefault();
        cancelInlineEdit();
    }
    
    // Handle Save Edit button
    if (target.classList.contains('save-edit') || target.closest('.save-edit')) {
        event.preventDefault();
        saveInlineEdit();
    }
    
    // Handle Cancel Delete button
    if (target.classList.contains('cancel-delete') || target.closest('.cancel-delete')) {
        event.preventDefault();
        cancelInlineDelete();
    }
    
    // Handle Confirm Delete button
    if (target.classList.contains('confirm-delete') || target.closest('.confirm-delete')) {
        event.preventDefault();
        confirmInlineDelete();
    }
}

// Open inline edit form
function openInlineEditForm(reviewId) {
    const review = userReviews.find(r => r.id === reviewId);
    if (!review) return;
    
    // Cancel any ongoing edit/delete
    cancelInlineEdit();
    cancelInlineDelete();
    
    currentlyEditingId = reviewId;
    
    const reviewItem = document.querySelector(`.review-item[data-review-id="${reviewId}"]`);
    if (!reviewItem) return;
    
    // Hide the original content and show edit form
    const reviewContent = reviewItem.querySelector('.review-content');
    const reviewActions = reviewItem.querySelector('.review-actions');
    
    // Create edit form if it doesn't exist
    let editForm = reviewItem.querySelector('.inline-edit-form');
    if (!editForm) {
        editForm = createInlineEditForm(review);
        reviewItem.appendChild(editForm);
    }
    
    // Toggle visibility
    if (reviewContent) reviewContent.style.display = 'none';
    if (reviewActions) reviewActions.style.display = 'none';
    editForm.style.display = 'block';
}

// Create inline edit form
function createInlineEditForm(review) {
    const editForm = document.createElement('div');
    editForm.className = 'inline-edit-form';
    editForm.innerHTML = `
        <div class="edit-form-content">
            <h4>Edit Review</h4>
            
            <div class="rating-input">
                <label>Rating:</label>
                <div class="star-rating">
                    ${[5,4,3,2,1].map(num => `
                        <input type="radio" name="edit-rating-${review.id}" id="edit-star${num}-${review.id}" value="${num}" ${review.rating === num ? 'checked' : ''}>
                        <label for="edit-star${num}-${review.id}" class="star-label"><i class="fas fa-star"></i></label>
                    `).join('')}
                </div>
            </div>
            
            <div class="form-group">
                <label for="edit-title-${review.id}">Review Title (Optional)</label>
                <input type="text" id="edit-title-${review.id}" class="edit-review-title" placeholder="Summarize your review" value="${escapeHtml(review.title || '')}">
            </div>
            
            <div class="form-group">
                <label for="edit-content-${review.id}">Review Details</label>
                <textarea id="edit-content-${review.id}" class="edit-review-content" placeholder="Share your experience with this product..." minlength="50" maxlength="500" required>${escapeHtml(review.content || '')}</textarea>
                <div class="char-counter">
                    <span class="edit-char-count-${review.id}">${(review.content || '').length}</span>/500
                </div>
            </div>
            
            <div class="form-group checkbox">
                <input type="checkbox" id="edit-recommend-${review.id}" class="edit-recommend-product" ${review.recommend ? 'checked' : ''}>
                <label for="edit-recommend-${review.id}">I recommend this product</label>
            </div>
            
            <div class="edit-form-actions">
                <button type="button" class="btn-primary save-edit">Save Changes</button>
                <button type="button" class="btn-outline cancel-edit">Cancel</button>
            </div>
        </div>
    `;
    
    // Add input event listener for char count
    const textarea = editForm.querySelector(`#edit-content-${review.id}`);
    const charCountSpan = editForm.querySelector(`.edit-char-count-${review.id}`);
    
    if (textarea && charCountSpan) {
        textarea.addEventListener('input', function() {
            const count = this.value.length;
            charCountSpan.textContent = count;
            charCountSpan.style.color = count < 50 || count > 500 ? '#f44336' : '#4CAF50';
        });
    }
    
    return editForm;
}

// Save inline edit
async function saveInlineEdit() {
    if (!currentlyEditingId) return;
    
    const reviewItem = document.querySelector(`.review-item[data-review-id="${currentlyEditingId}"]`);
    if (!reviewItem) return;
    
    const editForm = reviewItem.querySelector('.inline-edit-form');
    const rating = editForm.querySelector(`input[name="edit-rating-${currentlyEditingId}"]:checked`)?.value;
    const title = editForm.querySelector(`#edit-title-${currentlyEditingId}`).value;
    const content = editForm.querySelector(`#edit-content-${currentlyEditingId}`).value;
    const recommend = editForm.querySelector(`#edit-recommend-${currentlyEditingId}`).checked;
    
    if (!rating) {
        alert('Please provide a rating');
        return;
    }
    
    if (content.length < 50 || content.length > 500) {
        alert(content.length < 50 ? 'Minimum 50 characters required' : 'Maximum 500 characters allowed');
        return;
    }
    
    const reviewIndex = userReviews.findIndex(r => r.id === currentlyEditingId);
    if (reviewIndex !== -1) {
        try {
            const result = await customerApiRequest(`/reviews/mine/${encodeURIComponent(currentlyEditingId)}`, {
                method: 'PUT',
                body: JSON.stringify({
                    rating: Number(rating),
                    title,
                    comment: content,
                    recommend
                })
            });
            userReviews[reviewIndex] = mapCustomerReview(result.data);
            requestAnimationFrame(() => {
                updateReviewItem(reviewItem, userReviews[reviewIndex]);
                updateReviewStats();
            });
            refreshCatalogReviewSummary();
            showNotification('Review updated successfully!', 'success');
            cancelInlineEdit();
        } catch (error) {
            console.error('Unable to update customer review:', error);
            showNotification(`Review update failed: ${error.message}`, 'error');
        }
    }
}

// Cancel inline edit
function cancelInlineEdit() {
    if (!currentlyEditingId) return;
    
    const reviewItem = document.querySelector(`.review-item[data-review-id="${currentlyEditingId}"]`);
    if (reviewItem) {
        const reviewContent = reviewItem.querySelector('.review-content');
        const reviewActions = reviewItem.querySelector('.review-actions');
        const editForm = reviewItem.querySelector('.inline-edit-form');
        
        if (reviewContent) reviewContent.style.display = 'block';
        if (reviewActions) reviewActions.style.display = 'flex';
        if (editForm) editForm.style.display = 'none';
    }
    
    currentlyEditingId = null;
}

// Open inline delete confirmation
function openInlineDeleteConfirm(reviewId) {
    const review = userReviews.find(r => r.id === reviewId);
    if (!review) return;
    
    // Cancel any ongoing edit/delete
    cancelInlineEdit();
    cancelInlineDelete();
    
    currentlyDeletingId = reviewId;
    
    const reviewItem = document.querySelector(`.review-item[data-review-id="${reviewId}"]`);
    if (!reviewItem) return;
    
    // Hide the original content and show delete confirmation
    const reviewContent = reviewItem.querySelector('.review-content');
    const reviewActions = reviewItem.querySelector('.review-actions');
    
    // Create delete confirmation if it doesn't exist
    let deleteConfirm = reviewItem.querySelector('.inline-delete-confirm');
    if (!deleteConfirm) {
        deleteConfirm = createInlineDeleteConfirm(review);
        reviewItem.appendChild(deleteConfirm);
    }
    
    // Toggle visibility
    if (reviewContent) reviewContent.style.display = 'none';
    if (reviewActions) reviewActions.style.display = 'none';
    deleteConfirm.style.display = 'block';
}

// Create inline delete confirmation
function createInlineDeleteConfirm(review) {
    const deleteConfirm = document.createElement('div');
    deleteConfirm.className = 'inline-delete-confirm';
    deleteConfirm.innerHTML = `
        <div class="delete-confirm-content">
            <i class="fas fa-exclamation-triangle" style="color: #f44336; font-size: 2rem; margin-bottom: 1rem;"></i>
            <h4>Delete Review?</h4>
            <p>Are you sure you want to delete your review for "${escapeHtml(review.productName)}"?</p>
            <p class="warning-text">This action cannot be undone.</p>
            <div class="delete-confirm-actions">
                <button type="button" class="btn-primary confirm-delete">Yes, Delete</button>
                <button type="button" class="btn-outline cancel-delete">Cancel</button>
            </div>
        </div>
    `;
    
    return deleteConfirm;
}

// Confirm inline delete
async function confirmInlineDelete() {
    if (!currentlyDeletingId) return;
    
    const index = userReviews.findIndex(r => r.id === currentlyDeletingId);
    if (index !== -1) {
        try {
            await customerApiRequest(`/reviews/mine/${encodeURIComponent(currentlyDeletingId)}`, {
                method: 'DELETE'
            });
            userReviews.splice(index, 1);
            requestAnimationFrame(() => {
                renderReviews();
                updateReviewStats();
            });
            refreshCatalogReviewSummary();
            showNotification('Review deleted successfully!', 'success');
        } catch (error) {
            console.error('Unable to delete customer review:', error);
            showNotification(`Review deletion failed: ${error.message}`, 'error');
        }
    }
    
    currentlyDeletingId = null;
}

// Cancel inline delete
function cancelInlineDelete() {
    if (!currentlyDeletingId) return;
    
    const reviewItem = document.querySelector(`.review-item[data-review-id="${currentlyDeletingId}"]`);
    if (reviewItem) {
        const reviewContent = reviewItem.querySelector('.review-content');
        const reviewActions = reviewItem.querySelector('.review-actions');
        const deleteConfirm = reviewItem.querySelector('.inline-delete-confirm');
        
        if (reviewContent) reviewContent.style.display = 'block';
        if (reviewActions) reviewActions.style.display = 'flex';
        if (deleteConfirm) deleteConfirm.style.display = 'none';
    }
    
    currentlyDeletingId = null;
}

// Update a single review item instead of re-rendering all
function updateReviewItem(reviewItem, review) {
    const starsHtml = generateStarsHtml(review.rating);
    const recommendIcon = review.recommend ? 'check' : 'times';
    const recommendText = review.recommend ? 'Recommends' : 'Doesn\'t recommend';
    
    const reviewContent = reviewItem.querySelector('.review-content');
    if (reviewContent) {
        reviewContent.innerHTML = `
            <h5>${escapeHtml(review.title)}</h5>
            <p>${escapeHtml(review.content)}</p>
            <div class="review-recommend">
                <i class="fas fa-${recommendIcon}-circle"></i>
                <span>${recommendText} this product</span>
            </div>
        `;
    }
    
    const reviewHeader = reviewItem.querySelector('.review-header .review-rating');
    if (reviewHeader) {
        reviewHeader.innerHTML = `
            <div class="stars">${starsHtml}</div>
            <span class="review-date">${escapeHtml(review.reviewDate)}</span>
        `;
    }
    
    // Hide any open forms
    const editForm = reviewItem.querySelector('.inline-edit-form');
    const deleteConfirm = reviewItem.querySelector('.inline-delete-confirm');
    if (editForm) editForm.style.display = 'none';
    if (deleteConfirm) deleteConfirm.style.display = 'none';
}

// Optimized render function
function renderReviews() {
    const reviewsList = document.querySelector('.reviews-list');
    if (!reviewsList) return;
    
    const noReviewsState = document.getElementById('no-reviews-state');
    
    // Use document fragment for better performance
    const fragment = document.createDocumentFragment();
    
    // Clear existing reviews (but keep the container)
    while (reviewsList.firstChild) {
        reviewsList.removeChild(reviewsList.firstChild);
    }
    
    if (!userReviews || userReviews.length === 0) {
        if (noReviewsState) {
            noReviewsState.style.display = 'block';
            reviewsList.appendChild(noReviewsState);
        }
        return;
    }
    
    if (noReviewsState) noReviewsState.style.display = 'none';
    
    // Create all review elements
    userReviews.forEach(review => {
        fragment.appendChild(createReviewElement(review));
    });
    
    // Add all at once
    reviewsList.appendChild(fragment);
}

function createReviewElement(review) {
    const reviewItem = document.createElement('div');
    reviewItem.className = 'review-item';
    reviewItem.dataset.reviewId = review.id;
    
    const starsHtml = generateStarsHtml(review.rating);
    const recommendIcon = review.recommend ? 'check' : 'times';
    const recommendText = review.recommend ? 'Recommends' : 'Doesn\'t recommend';
    const productImage = review.productImage
        ? catalogImageUrl(review.productImage)
        : 'https://via.placeholder.com/60x60';
    
    reviewItem.innerHTML = `
        <div class="review-header">
            <div class="review-product">
                <img src="${escapeHtml(productImage)}" alt="${escapeHtml(review.productName)}" loading="lazy"
                     onerror="this.onerror=null; this.src='https://via.placeholder.com/60x60'">
                <div class="product-info">
                    <h4>${escapeHtml(review.productName)}</h4>
                    <p>Purchased on: ${escapeHtml(review.purchaseDate)}</p>
                </div>
            </div>
            <div class="review-rating">
                <div class="stars">${starsHtml}</div>
                <span class="review-date">${escapeHtml(review.reviewDate)}</span>
            </div>
        </div>
        <div class="review-content">
            <h5>${escapeHtml(review.title)}</h5>
            <p>${escapeHtml(review.content)}</p>
            <div class="review-recommend">
                <i class="fas fa-${recommendIcon}-circle"></i>
                <span>${recommendText} this product</span>
            </div>
        </div>
        <div class="review-actions">
            <button class="btn-outline btn-edit-review"><i class="fas fa-edit"></i> Edit</button>
            <button class="btn-outline btn-delete-review"><i class="fas fa-trash"></i> Delete</button>
        </div>
    `;
    
    return reviewItem;
}

// Helper function to prevent XSS
function escapeHtml(unsafe) {
    if (!unsafe) return '';
    return unsafe
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function updateReviewStats() {
    if (!userReviews || userReviews.length === 0) {
        updateElementText('.rating-average', '0.0');
        updateElementText('.total-reviews', '0 reviews');
        updateElementHTML('.rating-progress', '');
        return;
    }
    
    const totalReviews = userReviews.length;
    const averageRating = (userReviews.reduce((sum, review) => sum + review.rating, 0) / totalReviews).toFixed(1);
    
    updateElementText('.rating-average', averageRating);
    updateElementText('.total-reviews', `${totalReviews} ${totalReviews === 1 ? 'review' : 'reviews'}`);
    
    // Update rating distribution
    const ratingCounts = {5:0, 4:0, 3:0, 2:0, 1:0};
    userReviews.forEach(review => {
        const rating = Math.floor(review.rating);
        if (ratingCounts.hasOwnProperty(rating)) ratingCounts[rating]++;
    });
    
    let progressHtml = '';
    for (let i = 5; i >= 1; i--) {
        const count = ratingCounts[i];
        const percentage = (count / totalReviews * 100).toFixed(1);
        progressHtml += `
            <div class="rating-bar">
                <span class="rating-label">${i} star</span>
                <div class="progress-bar">
                    <div class="progress-fill" style="width: ${percentage}%"></div>
                </div>
                <span class="rating-count">${count}</span>
            </div>
        `;
    }
    
    updateElementHTML('.rating-progress', progressHtml);
}

// Helper functions for DOM updates
function updateElementText(selector, text) {
    const element = document.querySelector(selector);
    if (element) element.textContent = text;
}

function updateElementHTML(selector, html) {
    const element = document.querySelector(selector);
    if (element) element.innerHTML = html;
}

function showWriteReviewForm() {
    toggleReviewForms(true);
}

function hideWriteReviewForm() {
    toggleReviewForms(false);
    document.getElementById('review-form')?.reset();
    updateCharCount();
}

function toggleReviewForms(showWriteForm) {
    const writeSection = document.querySelector('.write-review-section');
    const listSection = document.querySelector('.reviews-list-section');
    
    if (writeSection) writeSection.style.display = showWriteForm ? 'block' : 'none';
    if (listSection) listSection.style.display = showWriteForm ? 'none' : 'block';
}

async function handleReviewSubmit(e) {
    e.preventDefault();
    
    const rating = document.querySelector('input[name="rating"]:checked')?.value;
    const productId = document.getElementById('review-product').value;
    const title = document.getElementById('review-title').value.trim();
    const content = document.getElementById('review-content').value.trim();
    const recommend = document.getElementById('recommend-product').checked;
    
    if (!userData.token) {
        showNotification('Please sign in to submit a review.', 'error');
        return;
    }
    if (!rating) {
        alert('Please provide a rating');
        return;
    }
    if (!productId) {
        alert('Please select a product to review');
        return;
    }
    
    if (content.length < 50 || content.length > 500) {
        alert(content.length < 50 ? 'Minimum 50 characters required' : 'Maximum 500 characters allowed');
        return;
    }
    
    try {
        const result = await customerApiRequest('/reviews', {
            method: 'POST',
            body: JSON.stringify({
                product: productId,
                rating: Number(rating),
                title,
                comment: content,
                recommend
            })
        });
        userReviews.unshift(mapCustomerReview(result.data));
        requestAnimationFrame(() => {
            renderReviews();
            updateReviewStats();
        });
        refreshCatalogReviewSummary();
        hideWriteReviewForm();
        showNotification('Review submitted and sent for approval.', 'success');
    } catch (error) {
        console.error('Unable to submit customer review:', error);
        showNotification(`Review submission failed: ${error.message}`, 'error');
    }
}

// Debounced input handlers
function updateCharCount() {
    const reviewContent = document.getElementById('review-content');
    const charCount = document.getElementById('char-count');
    if (!reviewContent || !charCount) return;
    
    const count = reviewContent.value.length;
    charCount.textContent = count;
    charCount.style.color = count < 50 || count > 500 ? '#f44336' : '#4CAF50';
}

function generateStarsHtml(rating) {
    const fullStars = Math.floor(rating);
    const hasHalfStar = rating % 1 !== 0;
    let starsHtml = '';
    
    for (let i = 1; i <= 5; i++) {
        if (i <= fullStars) {
            starsHtml += '<i class="fas fa-star"></i>';
        } else if (hasHalfStar && i === fullStars + 1) {
            starsHtml += '<i class="fas fa-star-half-alt"></i>';
        } else {
            starsHtml += '<i class="far fa-star"></i>';
        }
    }
    
    return starsHtml;
}

// Debounce function
function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
        const later = () => {
            clearTimeout(timeout);
            func(...args);
        };
        clearTimeout(timeout);
        timeout = setTimeout(later, wait);
    };
}

function showNotification(message, type) {
    const notification = document.createElement('div');
    notification.className = `notification notification-${type}`;
    notification.innerHTML = `
        <i class="fas fa-${type === 'success' ? 'check-circle' : 'exclamation-circle'}"></i>
        <span>${message}</span>
    `;
    
    document.body.appendChild(notification);
    
    setTimeout(() => {
        if (notification.parentNode) {
            notification.remove();
        }
    }, 3000);
}

// Optimized page activation detection
document.addEventListener('DOMContentLoaded', function() {
    let profilePage = document.getElementById('profile-page');
    
    if (!profilePage) return;
    
    // Check if already active
    if (profilePage.classList.contains('active')) {
        setTimeout(initReviewsSection, 100);
    }
    
    // Use a single observer with throttled callback
    let timeout;
    const observer = new MutationObserver(function() {
        if (timeout) clearTimeout(timeout);
        timeout = setTimeout(() => {
            if (profilePage.classList.contains('active')) {
                console.log('Profile page activated');
                initReviewsSection();
            }
        }, 200);
    });
    
    observer.observe(profilePage, { 
        attributes: true, 
        attributeFilter: ['class'],
        attributeOldValue: false
    });
});
    // ===== FEEDBACK SYSTEM FUNCTIONALITY =====
    function setupFeedbackEvents() {
        if (marqueeBtn) {
            marqueeBtn.addEventListener('click', function(e) {
                e.preventDefault();
                e.stopPropagation();
                openFeedbackModal();
            });
        }

        if (closeModalBtn) {
            closeModalBtn.addEventListener('click', closeFeedbackModal);
        }

        if (feedbackModal) {
            feedbackModal.addEventListener('click', function(e) {
                if (e.target === feedbackModal) {
                    closeFeedbackModal();
                }
            });
        }

        document.addEventListener('keydown', function(e) {
            if (e.key === 'Escape' && feedbackModal && feedbackModal.style.display === 'block') {
                closeFeedbackModal();
            }
        });

        if (messageTextarea && charCount) {
            messageTextarea.addEventListener('input', function() {
                const length = this.value.length;
                charCount.textContent = `${length}/500 characters`;
                
                if (length > 450) {
                    charCount.style.color = '#ff9800';
                } else if (length > 480) {
                    charCount.style.color = '#f44336';
                } else {
                    charCount.style.color = '#666';
                }
                
                if (length > 500) {
                    this.value = this.value.substring(0, 500);
                    charCount.textContent = '500/500 characters (maximum reached)';
                    charCount.style.color = '#f44336';
                }
            });
        }

        if (ratingButtons.length > 0) {
            ratingButtons.forEach(button => {
                button.addEventListener('click', function() {
                    const rating = this.getAttribute('data-rating');
                    
                    ratingButtons.forEach(btn => {
                        btn.classList.remove('active');
                    });
                    
                    this.classList.add('active');
                    
                    if (ratingInput) {
                        ratingInput.value = rating;
                    }
                    
                    this.style.transform = 'scale(0.95)';
                    setTimeout(() => {
                        this.style.transform = '';
                    }, 150);
                });
            });
        }

        if (feedbackForm) {
            feedbackForm.addEventListener('submit', async function(e) {
                e.preventDefault();
                
                const message = document.getElementById('message').value.trim();
                if (!message) {
                    alert('Please enter your feedback message.');
                    document.getElementById('message').focus();
                    return;
                }
                
                const formData = {
                    name: feedbackForm.querySelector('#name').value.trim(),
                    email: feedbackForm.querySelector('#feedback-email').value.trim(),
                    type: feedbackType.value || 'general',
                    content: message,
                    rating: ratingInput ? ratingInput.value : ''
                };
                const originalButtonHTML = submitBtn?.innerHTML;
                if (submitBtn) {
                    submitBtn.disabled = true;
                    submitBtn.textContent = 'Submitting...';
                }
                try {
                    await customerApiRequest('/feedback', {
                        method: 'POST',
                        body: JSON.stringify(formData)
                    });
                    if (feedbackSuccess) {
                        document.getElementById('feedbackFormContainer').style.display = 'none';
                        feedbackSuccess.style.display = 'block';
                    }
                } catch (error) {
                    console.error('Unable to submit customer feedback:', error);
                    showToastMessage(`Feedback submission failed: ${error.message}`);
                } finally {
                    if (submitBtn) {
                        submitBtn.disabled = false;
                        submitBtn.innerHTML = originalButtonHTML;
                    }
                }
            });
        }

        if (closeSuccessBtn) {
            closeSuccessBtn.addEventListener('click', function() {
                if (feedbackSuccess) {
                    feedbackSuccess.style.display = 'none';
                }
                document.getElementById('feedbackFormContainer').style.display = 'block';
                closeFeedbackModal();
                resetForm();
            });
        }
    }

    function openFeedbackModal() {
        if (feedbackModal) {
            feedbackModal.style.display = 'block';
            document.body.style.overflow = 'hidden';
            
            resetFeedbackForm();
            
            setTimeout(() => {
                const firstInput = feedbackForm.querySelector('input, textarea, select');
                if (firstInput) firstInput.focus();
            }, 100);
        }
    }

    window.openCustomerFeedback = function(message = '') {
        openFeedbackModal();
        if (messageTextarea && message) {
            messageTextarea.value = message;
            messageTextarea.dispatchEvent(new Event('input', { bubbles: true }));
        }
    };

    function closeFeedbackModal() {
        if (feedbackModal) {
            feedbackModal.style.display = 'none';
            document.body.style.overflow = 'auto';
        }
    }

    function resetFeedbackForm() {
        if (feedbackForm) {
            feedbackForm.reset();
            if (ratingInput) {
                ratingInput.value = '';
            }
            
            ratingButtons.forEach(btn => {
                btn.classList.remove('active');
            });
            
            if (charCount) {
                charCount.textContent = '0/500 characters';
                charCount.style.color = '#666';
            }
            
            document.getElementById('feedbackFormContainer').style.display = 'block';
            if (feedbackSuccess) {
                feedbackSuccess.style.display = 'none';
            }
        }
    }

    // ===== UTILITY FUNCTIONS =====
    function scrollToSection(sectionId) {
        const section = document.getElementById(sectionId);
        if (section) {
            const headerHeight = document.querySelector('header')?.offsetHeight || 80;
            const elementPosition = section.getBoundingClientRect().top;
            const offsetPosition = elementPosition + window.pageYOffset - headerHeight - 20;
            
            window.scrollTo({
                top: offsetPosition,
                behavior: 'smooth'
            });
        }
    }

    function addToastStyles() {
        if (!document.querySelector('#toast-styles')) {
            const style = document.createElement('style');
            style.id = 'toast-styles';
            style.textContent = `
              
            `;
            document.head.appendChild(style);
        }
    }

    function addNotificationStyles() {
        if (!document.querySelector('#notification-styles')) {
            const style = document.createElement('style');
            style.id = 'notification-styles';
            style.textContent = `
                
            `;
            document.head.appendChild(style);
        }
    }

    function addScrollFixStyles() {
        if (!document.querySelector('#scroll-fix-styles')) {
            const style = document.createElement('style');
            style.id = 'scroll-fix-styles';
            style.textContent = `
              
            `;
            document.head.appendChild(style);
        }
    }

    function showToastMessage(message) {
        const existingToast = document.querySelector('.toast-notification');
        if (existingToast) {
            existingToast.remove();
        }
        
        const toast = document.createElement('div');
        toast.className = 'toast-notification';
        const content = document.createElement('div');
        content.className = 'toast-content';
        const icon = document.createElement('i');
        icon.className = 'fas fa-check-circle';
        const text = document.createElement('span');
        text.textContent = String(message);
        content.append(icon, text);
        toast.appendChild(content);
        
        document.body.appendChild(toast);
        
        setTimeout(() => {
            toast.style.animation = 'fadeOut 0.3s ease';
            setTimeout(() => {
                if (toast.parentNode) {
                    toast.parentNode.removeChild(toast);
                }
            }, 300);
        }, 3000);
    }

    function showNotification(message, type) {
        const existingNotification = document.querySelector('.notification');
        if (existingNotification) {
            existingNotification.remove();
        }
        
        const notification = document.createElement('div');
        notification.className = `notification notification-${type}`;
        notification.innerHTML = `
            <i class="fas fa-${type === 'success' ? 'check-circle' : 'exclamation-circle'}"></i>
            <span>${message}</span>
            <button class="notification-close">&times;</button>
        `;
        
        document.body.appendChild(notification);
        
        notification.querySelector('.notification-close').addEventListener('click', () => {
            notification.remove();
        });
        
        setTimeout(() => {
            if (notification.parentNode) {
                notification.remove();
            }
        }, 3000);
    }

    function debounce(func, wait) {
        let timeout;
        return function executedFunction(...args) {
            const later = () => {
                clearTimeout(timeout);
                func(...args);
            };
            clearTimeout(timeout);
            timeout = setTimeout(later, wait);
        };
    }

    function throttle(func, limit) {
        let inThrottle;
        return function() {
            const args = arguments;
            const context = this;
            if (!inThrottle) {
                func.apply(context, args);
                inThrottle = true;
                setTimeout(() => inThrottle = false, limit);
            }
        };
    }

    function initializeOrderConfirmation() {
        console.log('Initializing order confirmation page...');
        
        // Try to load order from localStorage
        const savedOrder = localStorage.getItem('currentOrder');
        if (savedOrder) {
            try {
                const order = JSON.parse(savedOrder);
                updateConfirmationDetails(order);
            } catch (e) {
                console.error('Error loading saved order:', e);
            }
        } else if (userData.orders && userData.orders.length > 0) {
            // If no saved order, use the most recent order
            const latestOrder = userData.orders[userData.orders.length - 1];
            updateConfirmationDetails(latestOrder);
        }
    }

    document.addEventListener('keydown', function(e) {
        if (e.key === 'Escape') {
            if (successModal && successModal.classList.contains('active')) {
                successModal.classList.remove('active');
            }
            if (resetSuccessModal && resetSuccessModal.classList.contains('active')) {
                resetSuccessModal.classList.remove('active');
                showLoginForm();
            }
            
            document.querySelectorAll('.modal[style*="display: flex"], .modal[style*="display: block"]').forEach(modal => {
                modal.style.display = 'none';
            });
            
            // Also close order panel if open
            const orderPanel = document.getElementById('order-details-panel');
            if (orderPanel) {
                orderPanel.classList.remove('active');
                setTimeout(() => {
                    orderPanel.remove();
                }, 300);
            }
        }
        
        if (e.key === 'Enter' && !e.target.matches('textarea, input[type="text"]')) {
            const activeForm = document.querySelector('form:not([style*="display: none"])');
            if (activeForm && activeForm.checkValidity()) {
                const submitBtn = activeForm.querySelector('button[type="submit"]');
                if (submitBtn) submitBtn.click();
            }
        }
    });

    window.addEventListener('error', function(e) {
        console.error('Application error:', e.error);
        if (e.error.message.includes('is not defined')) {
            console.log('Please check your JavaScript syntax and variable names');
        }
    });

    setupRealTimeValidation();

    init();
});

// ===== NEW FUNCTION TO INITIALIZE ADDRESS EVENTS =====
function initializeAddressEvents() {
    console.log('Initializing address events...');
    
    // This function will be called from DOMContentLoaded
    // The actual event listeners are set up in initializeProfileEvents
}

// Global Functions for HTML onclick handlers
window.goBack = function() {
    window.showPage('products');
};

window.showPage = function(pageName) {
    const pages = {
        login: document.getElementById('login-page'),
        signup: document.getElementById('signup-page'),
        products: document.getElementById('products-page'),
        profile: document.getElementById('profile-page'),
        cart: document.getElementById('cart-page'),
        checkout: document.getElementById('checkout-page'),
        confirmation: document.getElementById('checkout-page')
    };
    
    // Hide all main pages
    Object.keys(pages).forEach(key => {
        if (pages[key]) {
            pages[key].style.display = 'none';
            pages[key].classList.remove('active');
        }
    });
    
    // Hide all info pages
    document.querySelectorAll('.info-page').forEach(page => {
        page.style.display = 'none';
    });
    
    // Show selected page
    if (pages[pageName]) {
        pages[pageName].style.display = pageName === 'login' || pageName === 'signup' ? 'flex' : 'block';
        pages[pageName].classList.add('active');
        if (pageName === 'confirmation') {
            document.querySelectorAll('#checkout-page .checkout-step').forEach(step => {
                step.classList.remove('active');
            });
            document.getElementById('confirmation-step')?.classList.add('active');
        }
        if (pageName === 'products' && typeof window.refreshProductCatalog === 'function') {
            window.refreshProductCatalog();
        }
        window.scrollTo(0, 0);
    }
};

window.showInfoPage = function(pageId) {
    // Hide all main pages
    document.querySelectorAll('#login-page, #signup-page, #products-page, #profile-page, #cart-page, #checkout-page, #confirmation-page').forEach(page => {
        if (page) {
            page.style.display = 'none';
            page.classList.remove('active');
        }
    });
    
    // Hide all info pages
    document.querySelectorAll('.info-page').forEach(page => {
        page.style.display = 'none';
    });
    
    // Show selected info page
    const infoPage = document.getElementById(pageId);
    if (infoPage) {
        infoPage.style.display = 'block';
        infoPage.scrollIntoView({ behavior: 'smooth' });
    }
};

window.toggleFAQ = function(element) {
    const faqItem = element.closest('.faq-item');
    if (faqItem) {
        faqItem.classList.toggle('active');
        
        const otherItems = document.querySelectorAll('.faq-item.active');
        otherItems.forEach(item => {
            if (item !== faqItem) {
                item.classList.remove('active');
            }
        });
    }
};

window.searchFAQs = function() {
    const searchTerm = document.getElementById('faqSearch')?.value.toLowerCase() || '';
    const faqItems = document.querySelectorAll('.faq-item');
    
    faqItems.forEach(item => {
        const question = item.querySelector('.faq-question h3')?.textContent.toLowerCase() || '';
        const answer = item.querySelector('.answer-content')?.textContent.toLowerCase() || '';
        
        if (question.includes(searchTerm) || answer.includes(searchTerm) || searchTerm === '') {
            item.style.display = 'block';
        } else {
            item.style.display = 'none';
        }
    });
};

window.contactSupport = function() {
    if (typeof window.openCustomerFeedback === 'function') {
        window.openCustomerFeedback();
    }
};

window.startReturn = function() {
    const user = window.userData;
    if (!user?.token) {
        window.showPage('login');
        return;
    }

    window.showPage('profile');
    setTimeout(() => {
        document.querySelector('.profile-nav-item[data-tab="orders"]')?.click();
        const latestOrder = user.orders?.[0];
        const orderReference = latestOrder?.id ? ` for order #${latestOrder.id}` : '';
        if (typeof window.openCustomerFeedback === 'function') {
            window.openCustomerFeedback(
                `I need help with a return${orderReference}. Online return requests and return-status tracking are not available in this storefront.`
            );
        }
    }, 500);
};

window.openLiveChat = function() {
    if (typeof window.openCustomerFeedback === 'function') {
        window.openCustomerFeedback('Live chat is unavailable. Please contact me about: ');
    }
};

window.demoTracking = function() {
    const orders = window.userData?.orders || [];
    if (orders.length > 0) {
        const orderId = orders[0].id;
        if (window.showOrderTracking) {
            window.showOrderTracking(orderId);
        }
    } else {
        window.showPage(window.userData?.token ? 'profile' : 'login');
    }
};
// Export for CommonJS
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        validateEmail,
        validatePhone,
        switchTab,
        showResetStep,
        handleLogin,
        handleSignup,
        filterCategories,
        searchProducts,
        showInfoPage,
        toggleFAQ,
        searchFAQs,
        contactSupport,
        startReturn,
        openLiveChat,
        demoTracking,
        calculateDistance,
        calculateDeliveryCharge,
        updateDeliveryChargeFromAddress
    };
}