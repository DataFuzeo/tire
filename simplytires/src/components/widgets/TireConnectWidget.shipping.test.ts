import { afterEach, describe, expect, it } from "vitest";
import {
  mergeCheckoutShippingDetails,
  persistCheckoutShippingDetails,
  readPersistedCheckoutShippingDetails,
} from "./TireConnectWidget";

describe("checkout shipping persistence", () => {
  afterEach(() => {
    window.sessionStorage.clear();
  });

  it("reuses a persisted shipping address when the current step is partial", () => {
    const merged = mergeCheckoutShippingDetails(
      {
        fullName: "",
        email: "paj@distributionfp.com",
        phone: "",
        line1: "",
        line2: "",
        city: "",
        state: "",
        postalCode: "",
        country: "",
      },
      {
        fullName: "P-A Jolicoeur",
        email: "",
        phone: "4506024524",
        line1: "3 rue miramont",
        line2: "",
        city: "st-hippolyte",
        state: "qc",
        postalCode: "j8a2x8",
        country: "ca",
      },
    );

    expect(merged.fullName).toBe("P-A Jolicoeur");
    expect(merged.email).toBe("paj@distributionfp.com");
    expect(merged.phone).toBe("4506024524");
    expect(merged.line1).toBe("3 rue miramont");
    expect(merged.city).toBe("st-hippolyte");
    expect(merged.state).toBe("qc");
    expect(merged.postalCode).toBe("j8a2x8");
    expect(merged.country).toBe("CA");
  });

  it("persists and reloads the last checkout shipping details", () => {
    persistCheckoutShippingDetails({
      fullName: "P-A Jolicoeur",
      email: "paj@distributionfp.com",
      phone: "4506024524",
      line1: "3 rue miramont",
      line2: "",
      city: "st-hippolyte",
      state: "qc",
      postalCode: "j8a2x8",
      country: "ca",
    });

    expect(readPersistedCheckoutShippingDetails()).toEqual({
      fullName: "P-A Jolicoeur",
      email: "paj@distributionfp.com",
      phone: "4506024524",
      line1: "3 rue miramont",
      line2: "",
      city: "st-hippolyte",
      state: "qc",
      postalCode: "j8a2x8",
      country: "CA",
    });
  });
});
