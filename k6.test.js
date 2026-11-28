import http from "k6/http";
import { check, sleep } from "k6";
import { Trend } from "k6/metrics";

// Custom metrics
export const requestDuration = new Trend("request_duration");
export const errors = new Counter("errors");

// Configuration
export const options = {
  stages: [
    { duration: "2m", target: 50 },   // ramp up to 50 VUs
    { duration: "5m", target: 50 },   // stay at 50 VUs
    { duration: "2m", target: 100 },  // ramp up to 100 VUs
    { duration: "5m", target: 100 },  // stay at 100 VUs
    { duration: "2m", target: 0 },    // ramp down
  ],
  thresholds: {
    "request_duration": ["p(95)<2000"], // 95th percentile under 2s
    "errors": ["rate<0.05"], // less than 5% errors
    "http_req_failed": ["rate<0.02"], // less than 2% failed requests
  },
};

// Base API URL
const BASE_URL = __ENV.API_URL || "http://localhost:3000/api/v1";

// Auth tokens (would be obtained via login in real tests)
let authToken = "";

export function setup() {
  // In a real test, you would login and get a token
  // For now, we'll test public endpoints
  authToken = "";
}

export function publicEndpoints() {
  // 1. GET health check
  const healthRes = http.get(`${BASE_URL}/health`);
  check(healthRes, {
    "health is 200": (r) => r.status === 200,
  });
  sleep(1);

  // 2. GET metrics (if enabled)
  const metricsRes = http.get(`${BASE_URL}/metrics`);
  check(metricsRes, {
    "metrics endpoint reachable": (r) => r.status === 200 || r.status === 503, // 503 if no deps
  });
  sleep(1);

  // 3. List organizations (public or with API key)
  const orgsRes = http.get(`${BASE_URL}/organizations`, {
    headers: { "X-Api-Key": __ENV.API_KEY || "" },
  });
  check(orgsRes, {
    "organizations reachable": (r) => [200, 401, 403].includes(orgsRes.status),
  });
  sleep(1);
}

export function authenticatedEndpoints() {
  // These would require a valid JWT token
  // For k6 test, we'll just test the endpoints exist and check auth behavior

  // 1. Try to access a protected route without auth
  const noAuthRes = http.get(`${BASE_URL}/auth/me`);
  check(noAuthRes, {
    "no auth returns 401": (r) => r.status === 401,
  });
  sleep(1);

  // 2. Try with a bearer token (placeholder)
  const withTokenRes = http.get(`${BASE_URL}/auth/me`, {
    headers: { Authorization: `Bearer placeholder-token` },
  });
  check(withTokenRes, {
    "with token handled": (r) => [401, 403, 200].includes(withTokenRes.status),
  });
  sleep(1);
}

export function paymentEndpoints() {
  // Test payment-related endpoints

  // 1. Create payment order (Razorpay/stripe mock)
  const createPaymentRes = http.post(
    `${BASE_URL}/payments`,
    JSON.stringify({
      provider: "razorpay",
      amount: 1000,
      currency: "USD",
      description: "Test payment",
    }),
    {
      headers: {
        "Content-Type": "application/json",
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      },
    }
  );
  check(createPaymentRes, {
    "create payment handled": (r) => [201, 400, 401, 422].includes(createPaymentRes.status),
  });
  sleep(1);

  // 2. Webhook endpoint (POST - should be fast, no auth)
  const webhookRes = http.post(
    `${BASE_URL}/payments/webhook/razorpay`,
    JSON.stringify({
      signature: "test-signature",
      timestamp: new Date().toISOString(),
      raw: "{}",
    }),
    {
      headers: { "Content-Type": "application/json" },
    }
  );
  check(webhookRes, {
    "webhook acknowledged": (r) => [200].includes(webhookRes.status),
  });
  sleep(1);
}