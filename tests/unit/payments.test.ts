import { PaymentStatus } from "@backendos/database";
import { describe, expect, it } from "vitest";
import { toProviderStatus } from "../../apps/api/src/modules/payments/service";

describe("provider status mapping", () => {
  it("maps successful provider statuses to CAPTURED", () => {
    for (const status of ["paid", "succeeded", "captured", "COMPLETED"]) {
      expect(toProviderStatus(status)).toBe(PaymentStatus.CAPTURED);
    }
  });

  it("maps pending and failed statuses without guessing", () => {
    expect(toProviderStatus("created")).toBe(PaymentStatus.PENDING);
    expect(toProviderStatus("past_due")).toBeUndefined();
    expect(toProviderStatus("failed")).toBe(PaymentStatus.FAILED);
  });
});
