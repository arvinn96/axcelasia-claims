import { afterAll, describe, expect, it } from "vitest";
import { hashPassword, matchesStartingPassword, newPasswordProblem, requirePasswordChange, startingPasswordSuffix, verifyPassword } from "./password";
import { signInStatus } from "@/lib/admin/sign-in-status";
import { firstNameOf, normaliseUsername, usernameFromName, usernameProblem } from "./username";
import { createLimiter } from "./rate-limit";
import { clientIp, loginFailureMessage, sessionState, withoutSecrets } from "./password-login";

describe("password hashing", () => {
  it("hashes with scrypt and a random salt, and verifies", async () => {
    const a = await hashPassword("Correct horse 1");
    const b = await hashPassword("Correct horse 1");
    expect(a.startsWith("scrypt$32768$8$1$")).toBe(true);
    expect(a).not.toBe(b); // different salt each time
    expect(a).not.toContain("Correct horse");
    expect(await verifyPassword("Correct horse 1", a)).toBe(true);
    expect(await verifyPassword("correct horse 1", a)).toBe(false);
    expect(await verifyPassword("", a)).toBe(false);
  });
  it("treats a malformed stored hash as no match", async () => {
    expect(await verifyPassword("x", "plaintext")).toBe(false);
    expect(await verifyPassword("x", "scrypt$0$8$1$$")).toBe(false);
  });
});

describe("starting password", () => {
  it("is username + suffix, compared exactly", () => {
    expect(matchesStartingPassword("aina", "aina#S3cret", "#S3cret")).toBe(true);
    expect(matchesStartingPassword("aina", "aina#s3cret", "#S3cret")).toBe(false);
    expect(matchesStartingPassword("aina", "aina", "#S3cret")).toBe(false);
  });
  it("has no default suffix in code", () => {
    const old = process.env.INITIAL_PASSWORD_SUFFIX;
    delete process.env.INITIAL_PASSWORD_SUFFIX;
    expect(startingPasswordSuffix()).toBeNull();
    process.env.INITIAL_PASSWORD_SUFFIX = "";
    expect(startingPasswordSuffix()).toBeNull();
    if (old === undefined) delete process.env.INITIAL_PASSWORD_SUFFIX;
    else process.env.INITIAL_PASSWORD_SUFFIX = old;
  });
  it("new password rules", () => {
    expect(newPasswordProblem("short", "short", "ben.tan", "#S")).toMatch(/at least 8/);
    expect(newPasswordProblem("longenough1", "longenough2", "ben.tan", "#S")).toMatch(/do not match/);
    expect(newPasswordProblem("ben.tan#Sx", "ben.tan#Sx", "ben.tan", "#Sx")).toMatch(/different from your starting/);
    expect(newPasswordProblem("BEN.TAN", "BEN.TAN", "ben.tan", "#S")).toMatch(/at least 8|username/);
    expect(newPasswordProblem("ben.tan.", "ben.tan.", "ben.tan.", null)).toMatch(/username/);
    expect(newPasswordProblem("a good passphrase", "a good passphrase", "ben.tan", "#S")).toBeNull();
  });
});

describe("usernames", () => {
  it("normalises and validates", () => {
    expect(normaliseUsername("  Aina ")).toBe("aina");
    expect(usernameProblem("aina")).toBeNull();
    expect(usernameProblem("a")).toMatch(/at least 2/);
    expect(usernameProblem("aina abdullah")).toMatch(/Use only/);
    expect(usernameProblem(".aina")).toMatch(/Use only/);
  });
  it("default username is the first name, lowercase", () => {
    expect(usernameFromName("Aina Abdullah")).toBe("aina");
    expect(usernameFromName("Farid Hassan")).toBe("farid");
    expect(usernameFromName("Mei Ling Chan")).toBe("mei");
    expect(usernameFromName("  AISYAH   Rahman ")).toBe("aisyah");
    expect(usernameFromName("Mary-Jane Lee")).toBe("mary-jane");
    expect(usernameFromName("Zoe")).toBe("zoe");
    expect(firstNameOf("D'Souza Ravi")).toBe("dsouza");
    expect(usernameProblem(usernameFromName("Aina Abdullah"))).toBeNull();
  });
  it("on a clash the later person gets the surname letter, then a number", () => {
    const taken = new Set<string>();
    const make = (n: string) => {
      const u = usernameFromName(n, taken);
      taken.add(u);
      return u;
    };
    expect(make("Aina Abdullah")).toBe("aina");
    expect(make("Aina Rahman")).toBe("aina.r");
    expect(make("Aina Ramli")).toBe("aina.r2");
    expect(make("Aina Ramli")).toBe("aina.r3");
    expect(make("Zoe")).toBe("zoe");
    expect(make("Zoe")).toBe("zoe2"); // no surname to use
    expect(make("J Smith")).toBe("j.s"); // a 1-letter first name is too short on its own
    expect(make("J")).toBe("j2");
  });
  it("a name with no usable letters falls back to user, user2, ...", () => {
    const taken = new Set<string>();
    expect(usernameFromName("李明", taken)).toBe("user");
    taken.add("user");
    expect(usernameFromName("王", taken)).toBe("user2");
  });
});

describe("rate limiter", () => {
  it("blocks after max hits within the window and forgets old hits", () => {
    const l = createLimiter({ max: 3, windowMs: 1000 });
    l.record("ip", 0);
    l.record("ip", 10);
    expect(l.blocked("ip", 20)).toBe(false);
    l.record("ip", 20);
    expect(l.blocked("ip", 30)).toBe(true);
    expect(l.blocked("other", 30)).toBe(false);
    expect(l.blocked("ip", 1015)).toBe(false);
  });
});

describe("REQUIRE_PASSWORD_CHANGE switch", () => {
  it("is off unless it is exactly true (any case, spaces ignored)", () => {
    const old = process.env.REQUIRE_PASSWORD_CHANGE;
    try {
      delete process.env.REQUIRE_PASSWORD_CHANGE;
      expect(requirePasswordChange()).toBe(false);
      for (const v of ["", "false", "0", "yes", "1"]) {
        process.env.REQUIRE_PASSWORD_CHANGE = v;
        expect(requirePasswordChange(), v).toBe(false);
      }
      for (const v of ["true", "TRUE", " True "]) {
        process.env.REQUIRE_PASSWORD_CHANGE = v;
        expect(requirePasswordChange(), v).toBe(true);
      }
    } finally {
      if (old === undefined) delete process.env.REQUIRE_PASSWORD_CHANGE;
      else process.env.REQUIRE_PASSWORD_CHANGE = old;
    }
  });
  it("admin badges: 'Starting password' either way, wording and 'Must change' depend on the switch", () => {
    const u = { username: "ben", passwordHash: null as string | null, mustChangePassword: true, lockedUntil: null as Date | null };
    expect(signInStatus(u, new Date(), false)).toMatchObject({ label: "Starting password", detail: expect.stringMatching(/Not forced/) });
    expect(signInStatus(u, new Date(), true)).toMatchObject({ label: "Starting password", detail: expect.stringMatching(/must choose one/) });
    const own = { ...u, passwordHash: "scrypt$x" };
    expect(signInStatus(own, new Date(), false).label).toBe("Own password");
    expect(signInStatus(own, new Date(), true).label).toBe("Must change");
  });
});

describe("session rules", () => {
  const base = { active: true, mustChangePassword: false, sessionsValidAfter: null as Date | null };
  const prev = process.env.REQUIRE_PASSWORD_CHANGE;
  process.env.REQUIRE_PASSWORD_CHANGE = "true"; // pending only exists while the switch is on (see the switch tests above)
  afterAll(() => {
    if (prev === undefined) delete process.env.REQUIRE_PASSWORD_CHANGE;
    else process.env.REQUIRE_PASSWORD_CHANGE = prev;
  });
  it("ok / pending / invalid", () => {
    expect(sessionState(base, 1000)).toBe("ok");
    expect(sessionState({ ...base, mustChangePassword: true }, 1000)).toBe("pending");
    expect(sessionState({ ...base, active: false }, 1000)).toBe("invalid");
    expect(sessionState(undefined, 1000)).toBe("invalid");
    expect(sessionState({ ...base, sessionsValidAfter: new Date(2000) }, 1000)).toBe("invalid");
    expect(sessionState({ ...base, sessionsValidAfter: new Date(2000) }, 2000)).toBe("ok");
  });
  it("generic messages, IP detection, no secrets in audit copies", () => {
    expect(loginFailureMessage("invalid")).toBe("Username or password is incorrect.");
    expect(loginFailureMessage("not_configured")).toBe("Username or password is incorrect.");
    expect(clientIp((n) => ({ "x-forwarded-for": "1.2.3.4, 10.0.0.1" })[n])).toBe("1.2.3.4");
    expect(clientIp((n) => ({ "x-real-ip": "5.6.7.8", "x-forwarded-for": "1.2.3.4" })[n])).toBe("5.6.7.8");
    expect(clientIp(() => null)).toBe("unknown");
    const s = withoutSecrets({ id: 1, name: "A", passwordHash: "scrypt$...", lockedUntil: null, failedLogins: 2, sessionsValidAfter: null });
    expect(s).toEqual({ id: 1, name: "A" });
  });
});
