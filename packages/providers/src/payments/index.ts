/**
 * Payment adapter factory.
 *
 * The application never branches on the provider: it asks for an adapter and
 * talks to the `PaymentAdapter` contract. Credentials come from the validated
 * configuration, never from `process.env`.
 */

import { ServiceUnavailableError } from "@backendos/shared";
import type { AppConfig } from "@backendos/config";
import type { PaymentAdapter } from "../contracts";
import { createRazorpayAdapter } from "./razorpay";
import { createStripeAdapter } from "./stripe";

export { createRazorpayAdapter } from "./razorpay";
export { createStripeAdapter } from "./stripe";

/** Exact environment variables that must be set for the selected provider. */
function missingCredentialVariables(config: AppConfig): string[] {
  if (config.payments.defaultProvider === "razorpay") {
    return config.payments.razorpay.mode === "live"
      ? ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET"]
      : ["RAZORPAY_TEST_KEY_ID", "RAZORPAY_TEST_KEY_SECRET"];
  }
  return config.payments.stripe.mode === "live"
    ? ["STRIPE_SECRET_KEY"]
    : ["STRIPE_TEST_SECRET_KEY"];
}

/**
 * Creates the adapter for the configured default provider.
 *
 * @throws ServiceUnavailableError when the selected provider has no
 * credentials — the application must never silently fall back to a fake
 * payment.
 */
export function createPaymentAdapter(config: AppConfig): PaymentAdapter {
  const provider = config.payments.defaultProvider;

  if (provider === "razorpay") {
    if (!config.payments.razorpay.isConfigured) {
      throw new ServiceUnavailableError(
        `Razorpay is not configured. Set ${missingCredentialVariables(config).join(" and ")}.`,
      );
    }
    return createRazorpayAdapter(config);
  }

  if (!config.payments.stripe.isConfigured) {
    throw new ServiceUnavailableError(
      `Stripe is not configured. Set ${missingCredentialVariables(config).join(" and ")}.`,
    );
  }
  return createStripeAdapter(config);
}
