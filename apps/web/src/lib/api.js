const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000';
const API_REQUEST_TIMEOUT_MS = Number(import.meta.env.VITE_API_TIMEOUT_MS || 20000);
const TOKEN_KEY = 'avia_api_token';
const USER_KEY = 'avia_api_user';
const TENANT_CONTEXT_KEY = 'avia_tenant_context_v1';

let accessToken = localStorage.getItem(TOKEN_KEY) || '';
let activeTenantId = '';
let activeBranchId = '';

function readStoredTenantContext() {
  const raw = localStorage.getItem(TENANT_CONTEXT_KEY);
  if (!raw) {
    return { tenantId: '', branchId: '' };
  }

  try {
    const parsed = JSON.parse(raw);
    return {
      tenantId: String(parsed?.tenantId || '').trim(),
      branchId: String(parsed?.branchId || '').trim(),
    };
  } catch {
    localStorage.removeItem(TENANT_CONTEXT_KEY);
    return { tenantId: '', branchId: '' };
  }
}

{
  const initialContext = readStoredTenantContext();
  activeTenantId = initialContext.tenantId;
  activeBranchId = initialContext.branchId;
}

function normalizeRole(role) {
  return String(role || '').trim().toLowerCase();
}

function normalizeRentalStatus(status) {
  const normalized = String(status || '').trim().toLowerCase();
  const returnedStatuses = new Set(['returned', 'selesai', 'completed', 'done']);
  return returnedStatuses.has(normalized) ? 'Returned' : 'Active';
}

function normalizeMoney(value, fallback = 0) {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.max(0, Math.trunc(amount)) : fallback;
}

function normalizeRentalPayment(payment) {
  if (!payment || typeof payment !== 'object') {
    return payment;
  }

  return {
    ...payment,
    status: String(payment.status || '').trim().toUpperCase(),
    method: String(payment.method || 'TUNAI').trim().toUpperCase(),
    paidAmount: normalizeMoney(payment.paidAmount),
    remainingAmount: normalizeMoney(payment.remainingAmount),
    totalDue: normalizeMoney(payment.totalDue),
    records: Array.isArray(payment.records)
      ? payment.records.map((record) => ({
        ...record,
        amount: normalizeMoney(record?.amount),
        method: String(record?.method || 'TUNAI').trim().toUpperCase(),
      }))
      : [],
  };
}

function normalizeRentalCharge(charge) {
  return {
    ...charge,
    quantity: normalizeMoney(charge?.quantity, 1),
    unitAmount: normalizeMoney(charge?.unitAmount),
    amount: normalizeMoney(charge?.amount),
  };
}

function normalizeRentalDiscount(discount) {
  if (!discount || typeof discount !== 'object') {
    return { type: 'NOMINAL', value: 0, amount: 0 };
  }

  const normalizedType = String(discount.type || 'NOMINAL').trim().toUpperCase() === 'PERCENT'
    ? 'PERCENT'
    : 'NOMINAL';
  const rawValue = Number(discount.value);
  const value = Number.isFinite(rawValue) && rawValue >= 0 ? rawValue : 0;

  return {
    ...discount,
    type: normalizedType,
    value,
    amount: normalizeMoney(discount.amount),
  };
}

function normalizeRentalRecord(record) {
  if (!record || typeof record !== 'object') {
    return record;
  }

  const discount = normalizeRentalDiscount(record.discount);
  const rawSubtotal = record.subtotal;
  const subtotal = rawSubtotal !== undefined && rawSubtotal !== null && Number.isFinite(Number(rawSubtotal))
    ? normalizeMoney(rawSubtotal)
    : normalizeMoney(Number(record.total || 0) + Number(discount?.amount || 0));

  const normalized = {
    ...record,
    status: normalizeRentalStatus(record.status),
    subtotal,
    discount,
  };

  if (record.payment && typeof record.payment === 'object') {
    normalized.payment = normalizeRentalPayment(record.payment);
  }

  if (Array.isArray(record.charges)) {
    normalized.charges = record.charges.map(normalizeRentalCharge);
  }

  return normalized;
}

function normalizeRentalResult(result) {
  if (!result || typeof result !== 'object' || !result.rental) {
    return result;
  }

  return {
    ...result,
    rental: normalizeRentalRecord(result.rental),
  };
}

function parseStoredUser() {
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) {
    return null;
  }

  try {
    return JSON.parse(raw);
  } catch {
    localStorage.removeItem(USER_KEY);
    return null;
  }
}

function emitAuthExpired(token) {
  window.dispatchEvent(new CustomEvent('avia-auth-expired', {
    detail: { token },
  }));
}

function setSession(token, user) {
  accessToken = token || '';

  if (accessToken) {
    localStorage.setItem(TOKEN_KEY, accessToken);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }

  if (user) {
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  } else {
    localStorage.removeItem(USER_KEY);
  }
}

function setTenantContext(context = {}) {
  activeTenantId = String(context.tenantId || '').trim();
  activeBranchId = String(context.branchId || '').trim();

  localStorage.setItem(TENANT_CONTEXT_KEY, JSON.stringify({
    tenantId: activeTenantId,
    branchId: activeBranchId,
  }));
}

function shouldClearSessionOnHttpError(response, payload, config, requestToken) {
  return (
    response.status === 401
    && config.auth
    && requestToken === accessToken
    && String(payload?.message || '').trim() !== 'Invalid password'
  );
}

async function request(path, options = {}, config = { auth: false }) {
  const requestToken = config.auth ? accessToken : '';
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };

  if (config.auth) {
    if (!requestToken) {
      throw new Error('Unauthorized');
    }

    headers.Authorization = `Bearer ${requestToken}`;
  }

  if (config.auth && activeTenantId) {
    headers['x-tenant-id'] = activeTenantId;
  }

  if (config.auth && activeBranchId) {
    headers['x-branch-id'] = activeBranchId;
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => {
    controller.abort();
  }, API_REQUEST_TIMEOUT_MS);

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    cache: 'no-store',
    headers,
    signal: options.signal || controller.signal,
  }).catch((error) => {
    if (error?.name === 'AbortError') {
      throw new Error('Koneksi ke server timeout. Coba ulang beberapa saat lagi.');
    }

    throw error;
  }).finally(() => {
    window.clearTimeout(timeoutId);
  });

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    if (shouldClearSessionOnHttpError(response, payload, config, requestToken)) {
      setSession('', null);
      emitAuthExpired(requestToken);
    }

    const message = payload?.message || `Request failed with status ${response.status}`;
    throw new Error(message);
  }

  return payload?.data;
}

async function requestMultipart(path, formData, config = { auth: true }) {
  const requestToken = config.auth ? accessToken : '';
  const headers = {
    ...(config.auth && requestToken ? { Authorization: `Bearer ${requestToken}` } : {}),
    ...(config.auth && activeTenantId ? { 'x-tenant-id': activeTenantId } : {}),
    ...(config.auth && activeBranchId ? { 'x-branch-id': activeBranchId } : {}),
  };

  if (config.auth && !requestToken) {
    throw new Error('Unauthorized');
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => {
    controller.abort();
  }, API_REQUEST_TIMEOUT_MS);

  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: 'POST',
    body: formData,
    cache: 'no-store',
    headers,
    signal: controller.signal,
  }).catch((error) => {
    if (error?.name === 'AbortError') {
      throw new Error('Koneksi ke server timeout. Coba ulang beberapa saat lagi.');
    }

    throw error;
  }).finally(() => {
    window.clearTimeout(timeoutId);
  });

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    if (shouldClearSessionOnHttpError(response, payload, config, requestToken)) {
      setSession('', null);
      emitAuthExpired(requestToken);
    }

    const message = payload?.message || `Request failed with status ${response.status}`;
    throw new Error(message);
  }

  return payload?.data;
}

export function resolveApiAssetUrl(value) {
  const url = String(value || '').trim();
  if (!url) {
    return '';
  }

  if (/^(?:https?:|data:|blob:)/i.test(url)) {
    return url;
  }

  if (url.startsWith('/uploads/')) {
    return `${API_BASE_URL.replace(/\/+$/g, '')}${url}`;
  }

  return url;
}

export function getStoredSession() {
  return {
    token: accessToken,
    user: parseStoredUser(),
  };
}

export async function login(username, password) {
  const loginData = await request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });

  const normalizedUser = {
    ...loginData.user,
    role: normalizeRole(loginData?.user?.role),
  };

  setSession(loginData.token, normalizedUser);
  return normalizedUser;
}

export function fetchPublicTenants() {
  return request('/api/public/tenants');
}

export function logout() {
  setSession('', null);
}

export function getActiveTenantContext() {
  return {
    tenantId: activeTenantId,
    branchId: activeBranchId,
  };
}

export function setActiveTenantContext(context) {
  setTenantContext(context || {});
}

export function fetchCategories() {
  return request('/api/categories', {}, { auth: true });
}

export function fetchCustomers({ query = '', page = 1, limit = 50, sort = 'recent' } = {}) {
  const params = new URLSearchParams();
  const normalizedSort = String(sort || 'recent').trim().toLowerCase();
  if (String(query).trim()) params.set('q', String(query).trim());
  params.set('page', String(page));
  params.set('limit', String(limit));
  if (normalizedSort && normalizedSort !== 'recent') {
    params.set('sort', normalizedSort);
  }
  return request(`/api/customers?${params.toString()}`, {}, { auth: true }).then((result) => ({
    items: Array.isArray(result?.items) ? result.items : [],
    pagination: {
      page: Number(result?.pagination?.page || page),
      pageSize: Number(result?.pagination?.pageSize || limit),
      totalItems: Number(result?.pagination?.totalItems || 0),
      totalPages: Number(result?.pagination?.totalPages || 0),
    },
  }));
}

export function createCustomerRecord(payload) {
  return request('/api/customers', {
    method: 'POST',
    body: JSON.stringify(payload),
  }, { auth: true });
}

export function updateCustomerRecord(customerId, payload) {
  return request(`/api/customers/${encodeURIComponent(customerId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  }, { auth: true });
}

export function removeCustomerRecord(customerId) {
  return request(`/api/customers/${encodeURIComponent(customerId)}`, {
    method: 'DELETE',
  }, { auth: true });
}

export function createCategory(name) {
  return request('/api/categories', {
    method: 'POST',
    body: JSON.stringify({ name }),
  }, { auth: true });
}

export function removeCategory(name) {
  return request(`/api/categories/${encodeURIComponent(name)}`, {
    method: 'DELETE',
  }, { auth: true });
}

export function fetchItems() {
  return request('/api/items', {}, { auth: true });
}

export function fetchItemsPage({ query = '', cursor = '', limit = 50, status = 'active' } = {}) {
  const params = new URLSearchParams();
  if (query) params.set('query', query);
  if (cursor) params.set('cursor', cursor);
  params.set('limit', String(limit));
  params.set('status', status);
  return request(`/api/items/page?${params.toString()}`, {}, { auth: true });
}

export function createItem(item) {
  return request('/api/items', {
    method: 'POST',
    body: JSON.stringify(item),
  }, { auth: true });
}

export function updateItem(id, item) {
  return request(`/api/items/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(item),
  }, { auth: true });
}

export function removeItem(id) {
  return request(`/api/items/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  }, { auth: true });
}

export function restoreItem(id) {
  return request(`/api/items/${encodeURIComponent(id)}/restore`, {
    method: 'POST',
  }, { auth: true });
}

export function uploadItemImage(file) {
  const formData = new FormData();
  formData.append('image', file);
  return requestMultipart('/api/items/images', formData, { auth: true });
}

export function fetchRentals() {
  return request('/api/rentals', {}, { auth: true }).then((rentals) => (
    Array.isArray(rentals) ? rentals.map(normalizeRentalRecord) : []
  ));
}

export function fetchRentalCalendar({ startDate, endDate, search = '', status = '' } = {}) {
  const params = new URLSearchParams();
  if (startDate) params.set('startDate', startDate);
  if (endDate) params.set('endDate', endDate);
  if (search) params.set('search', search);
  if (status) params.set('status', status);

  const query = params.toString();
  return request(`/api/rentals/calendar${query ? `?${query}` : ''}`, {}, { auth: true }).then((rentals) => (
    Array.isArray(rentals) ? rentals.map(normalizeRentalRecord) : []
  ));
}

export function createRental(rental) {
  return request('/api/rentals', {
    method: 'POST',
    body: JSON.stringify(rental),
  }, { auth: true }).then(normalizeRentalRecord);
}

export function updateRental(rentalId, rental) {
  return request(`/api/rentals/${encodeURIComponent(rentalId)}`, {
    method: 'PATCH',
    body: JSON.stringify(rental),
  }, { auth: true }).then(normalizeRentalRecord);
}

export function processReturn(payload) {
  return request('/api/returns', {
    method: 'POST',
    body: JSON.stringify(payload),
  }, { auth: true }).then(normalizeRentalResult);
}

export function recordRentalPayment(rentalId, payload) {
  return request(`/api/rentals/${encodeURIComponent(rentalId)}/payments`, {
    method: 'POST',
    body: JSON.stringify(payload),
  }, { auth: true }).then(normalizeRentalResult);
}

export function verifyRentalDelete(rentalId, password) {
  return request(`/api/rentals/${encodeURIComponent(rentalId)}/delete-verify`, {
    method: 'POST',
    body: JSON.stringify({ password }),
  }, { auth: true });
}

export function deleteRentalByAdmin(rentalId, payload) {
  return request(`/api/rentals/${encodeURIComponent(rentalId)}`, {
    method: 'DELETE',
    body: JSON.stringify(payload),
  }, { auth: true });
}

export function fetchReturns() {
  return request('/api/returns', {}, { auth: true });
}

export function fetchCurrentUser() {
  return request('/api/auth/me', {}, { auth: true }).then((user) => ({
    ...user,
    role: normalizeRole(user?.role),
  }));
}

export function fetchCurrentTenantSettings() {
  return request('/api/tenants/current/settings', {}, { auth: true });
}

export function fetchCurrentTenantSubscriptionSummary() {
  return request('/api/tenants/current/subscription', {}, { auth: true });
}

export function fetchTenants() {
  return request('/api/tenants', {}, { auth: true });
}

export function updateTenant(tenantId, payload) {
  return request(`/api/tenants/${encodeURIComponent(tenantId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  }, { auth: true });
}

export function fetchDashboardSummary(recentStatus = '') {
  const params = new URLSearchParams();
  if (recentStatus) params.set('recentStatus', recentStatus);
  const suffix = params.size > 0 ? `?${params.toString()}` : '';
  return request(`/api/dashboard/summary${suffix}`, {}, { auth: true }).then((summary) => ({
    ...summary,
    recentRentals: Array.isArray(summary?.recentRentals)
      ? summary.recentRentals.map(normalizeRentalRecord)
      : [],
  }));
}

export function fetchFinancialRecapPage({ startDate = '', endDate = '', cursor = '', limit = 50 } = {}) {
  const params = new URLSearchParams();
  if (startDate) params.set('startDate', startDate);
  if (endDate) params.set('endDate', endDate);
  if (cursor) params.set('cursor', cursor);
  params.set('limit', String(limit));
  return request(`/api/financial/recap?${params.toString()}`, {}, { auth: true }).then((page) => ({
    ...page,
    items: Array.isArray(page?.items) ? page.items.map(normalizeRentalRecord) : [],
  }));
}

export function fetchExpensesPage({ startDate = '', endDate = '', query = '', cursor = '', limit = 50 } = {}) {
  const params = new URLSearchParams();
  if (startDate) params.set('startDate', startDate);
  if (endDate) params.set('endDate', endDate);
  if (query) params.set('q', query);
  if (cursor) params.set('cursor', cursor);
  params.set('limit', String(limit));

  return request(`/api/expenses?${params.toString()}`, {}, { auth: true });
}

export function createExpense(payload) {
  return request('/api/expenses', {
    method: 'POST',
    body: JSON.stringify(payload),
  }, { auth: true });
}

export function updateExpense(expenseId, payload) {
  return request(`/api/expenses/${encodeURIComponent(expenseId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  }, { auth: true });
}

export function deleteExpense(expenseId) {
  return request(`/api/expenses/${encodeURIComponent(expenseId)}`, {
    method: 'DELETE',
  }, { auth: true });
}

export function fetchRentalHistoryPage({
  status = '',
  query = '',
  startDate = '',
  endDate = '',
  cursor = '',
  limit = 50,
} = {}) {
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (query) params.set('q', query);
  if (startDate) params.set('startDate', startDate);
  if (endDate) params.set('endDate', endDate);
  if (cursor) params.set('cursor', cursor);
  params.set('limit', String(limit));

  return request(`/api/rentals/history?${params.toString()}`, {}, { auth: true }).then((page) => ({
    ...page,
    items: Array.isArray(page?.items) ? page.items.map(normalizeRentalRecord) : [],
  }));
}

export function onboardTenant(payload) {
  return request('/api/admin/tenants/onboard', {
    method: 'POST',
    body: JSON.stringify(payload),
  }, { auth: true });
}

export function deleteTenant(tenantId, payload) {
  return request(`/api/tenants/${encodeURIComponent(tenantId)}`, {
    method: 'DELETE',
    body: JSON.stringify(payload),
  }, { auth: true });
}

export function fetchPlans() {
  return request('/api/plans', {}, { auth: true });
}

export function createPlanDefinition(payload) {
  return request('/api/plans', {
    method: 'POST',
    body: JSON.stringify(payload),
  }, { auth: true });
}

export function updatePlanDefinition(planId, payload) {
  return request(`/api/plans/${encodeURIComponent(planId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  }, { auth: true });
}

export function fetchTenantSubscriptions() {
  return request('/api/subscriptions', {}, { auth: true });
}

export function updateTenantSubscription(tenantId, payload) {
  return request(`/api/subscriptions/${encodeURIComponent(tenantId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  }, { auth: true });
}

export function fetchBranches(tenantId = 'current') {
  const suffix = `?tenantId=${encodeURIComponent(tenantId)}`;
  return request(`/api/branches${suffix}`, {}, { auth: true });
}

export function createBranch(payload) {
  return request('/api/branches', {
    method: 'POST',
    body: JSON.stringify(payload),
  }, { auth: true });
}

export function updateBranch(branchId, payload) {
  return request(`/api/branches/${encodeURIComponent(branchId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  }, { auth: true });
}

export function fetchTenantMemberships(tenantId = 'current') {
  const suffix = `?tenantId=${encodeURIComponent(tenantId)}`;
  return request(`/api/tenant-memberships${suffix}`, {}, { auth: true });
}

export function createOrUpdateTenantMembership(payload) {
  return request('/api/tenant-memberships', {
    method: 'POST',
    body: JSON.stringify(payload),
  }, { auth: true });
}

export function updateTenantMembership(membershipId, payload) {
  return request(`/api/tenant-memberships/${encodeURIComponent(membershipId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  }, { auth: true });
}

export function fetchBranchAccess(tenantId = 'current') {
  const suffix = `?tenantId=${encodeURIComponent(tenantId)}`;
  return request(`/api/branch-access${suffix}`, {}, { auth: true });
}

export function createOrUpdateBranchAccess(payload) {
  return request('/api/branch-access', {
    method: 'POST',
    body: JSON.stringify(payload),
  }, { auth: true });
}

export function removeBranchAccess(accessId) {
  return request(`/api/branch-access/${encodeURIComponent(accessId)}`, {
    method: 'DELETE',
  }, { auth: true });
}

export function updateCurrentTenantSettings(payload) {
  return request('/api/tenants/current/settings', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  }, { auth: true });
}

export function fetchCurrentBranchSettings() {
  return request('/api/branches/current/settings', {}, { auth: true });
}

export function updateCurrentBranchSettings(payload) {
  return request('/api/branches/current/settings', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  }, { auth: true });
}

export function fetchUsers() {
  return request('/api/users', {}, { auth: true });
}

export function fetchTenantUsers(tenantId = 'current') {
  const suffix = `?tenantId=${encodeURIComponent(tenantId)}`;
  return request(`/api/users/tenant${suffix}`, {}, { auth: true });
}

export function createTenantUserAccount(payload) {
  return request('/api/users/tenant', {
    method: 'POST',
    body: JSON.stringify(payload),
  }, { auth: true });
}

export function createUserAccount(payload) {
  return request('/api/users', {
    method: 'POST',
    body: JSON.stringify(payload),
  }, { auth: true });
}

export function updateUserAccount(userId, payload) {
  return request(`/api/users/${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  }, { auth: true });
}

export function removeUserAccount(userId) {
  return request(`/api/users/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
  }, { auth: true });
}

export function resetUserPassword(userId, newPassword) {
  return request(`/api/users/${encodeURIComponent(userId)}/password`, {
    method: 'PATCH',
    body: JSON.stringify({ newPassword }),
  }, { auth: true });
}

export function changeMyPassword(currentPassword, newPassword) {
  return request('/api/users/me/password', {
    method: 'PATCH',
    body: JSON.stringify({ currentPassword, newPassword }),
  }, { auth: true });
}
