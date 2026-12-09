// ─── KARIXO AUTH SERVICE ──────────────────────────────────────────────────
import { apiService, type ApiResponse } from "./apiService";
import { loggerService } from "./loggerService";
import type { AuthEntryKey } from "@/core/auth/entries";

export interface User {
  id: string;
  phone: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  avatarUrl?: string;
  role: UserRole;
  isActive: boolean;
  isVerified: boolean;
}

export type UserRole =
  | "guest"
  | "client"
  | "specialist"
  | "moderator"
  | "support_agent"
  | "financial_manager"
  | "admin"
  | "super_admin";

export interface AuthState {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
}

type AuthCallback = (state: AuthState) => void;

// apiService preserves the raw JSON body. These security routes explicitly
// return { success, data }; unwrap only here so flat auth endpoints are unchanged.
interface SecurityEnvelope<T> {
  success: boolean;
  data: T;
}

function securityPayload<T>(res: ApiResponse<SecurityEnvelope<T>>): T | undefined {
  return res.success && res.data?.success === true ? res.data.data : undefined;
}

class AuthService {
  private state: AuthState = {
    user: null,
    isAuthenticated: false,
    isLoading: true,
  };
  private listeners: AuthCallback[] = [];

  constructor() {
    this.loadSession();
  }

  private notify() {
    this.listeners.forEach((cb) => cb({ ...this.state }));
  }

  subscribe(callback: AuthCallback): () => void {
    this.listeners.push(callback);
    callback({ ...this.state });
    return () => {
      this.listeners = this.listeners.filter((l) => l !== callback);
    };
  }

  getState(): AuthState {
    return { ...this.state };
  }

  async loadSession() {
    this.state.isLoading = true;
    this.notify();
    try {
      const res = await apiService.get<{ user: User }>("/auth/session");
      if (res.success && res.data?.user) {
        this.state.user = res.data.user;
        this.state.isAuthenticated = true;
      }
    } catch {
      // Not authenticated
    } finally {
      this.state.isLoading = false;
      this.notify();
    }
  }

  async requestOtp(phone: string): Promise<{ success: boolean; message: string }> {
    const res = await apiService.post("/auth/otp/request", { phone });
    if (res.success) {
      loggerService.info("OTP requested", { phone });
    }
    return {
      success: res.success,
      message: res.message || (res.success ? "کد تایید ارسال شد" : res.error || "خطا در ارسال کد"),
    };
  }

  async verifyOtp(
    phone: string,
    code: string,
    totp?: string
  ): Promise<{ success: boolean; message: string; user?: User }> {
    const res = await apiService.post<{ user: User }>("/auth/otp/verify", {
      phone,
      code,
      ...(totp ? { totp } : {}),
    });
    if (res.success && res.data) {
      // Session is an HttpOnly cookie — no token to store client-side.
      // The browser sends the cookie automatically on subsequent requests.
      this.state.user = res.data.user;
      this.state.isAuthenticated = true;
      this.notify();
      loggerService.info("User authenticated", { userId: res.data.user.id });
    }
    return {
      success: res.success,
      message: res.message || (res.success ? "ورود موفقیت‌آمیز بود" : res.error || "کد نامعتبر است"),
      user: res.data?.user,
    };
  }

  async loginWithPassword(
    phone: string,
    password: string
  ): Promise<{ success: boolean; message: string }> {
    const res = await apiService.post<{ user: User }>("/auth/login", {
      phone,
      password,
    });
    if (res.success && res.data) {
      // Session is an HttpOnly cookie — no token to store client-side.
      this.state.user = res.data.user;
      this.state.isAuthenticated = true;
      this.notify();
    }
    return {
      success: res.success,
      message: res.message || (res.success ? "ورود موفقیت‌آمیز بود" : res.error || "اطلاعات ورود نامعتبر است"),
    };
  }

  async register(data: {
    phone: string;
    password?: string;
    firstName?: string;
    lastName?: string;
    role?: UserRole;
  }): Promise<{ success: boolean; message: string }> {
    const res = await apiService.post<{ user: User }>("/auth/register", data);
    if (res.success && res.data) {
      // Session is an HttpOnly cookie — no token to store client-side.
      this.state.user = res.data.user;
      this.state.isAuthenticated = true;
      this.notify();
      loggerService.info("User registered", { userId: res.data.user.id });
    }
    return {
      success: res.success,
      message: res.message || (res.success ? "ثبت‌نام با موفقیت انجام شد" : res.error || "خطا در ثبت‌نام"),
    };
  }

  async logout(): Promise<void> {
    await apiService.post("/auth/logout").catch(() => {});
    apiService.setToken(null);
    this.state.user = null;
    this.state.isAuthenticated = false;
    this.notify();
    loggerService.info("User logged out");
  }

  hasPermission(requiredRoles: UserRole[]): boolean {
    if (!this.state.user) return false;
    if (requiredRoles.includes("guest")) return true;
    return requiredRoles.includes(this.state.user.role);
  }

  isRole(role: UserRole): boolean {
    return this.state.user?.role === role;
  }

  async updateProfile(data: Partial<User>): Promise<{ success: boolean }> {
    const res = await apiService.patch<User>("/auth/profile", data);
    if (res.success && res.data) {
      this.state.user = { ...this.state.user!, ...res.data };
      this.notify();
      return { success: true };
    }
    return { success: false };
  }

  // ── P10: recovery codes / TOTP / sessions ────────────────────────────────

  /** How many usable recovery codes remain (never the codes themselves). */
  async getRecoveryCodesStatus(): Promise<{ success: boolean; activeCount?: number; error?: string }> {
    const res = await apiService.get<SecurityEnvelope<{ activeCount: number }>>("/auth/recovery/generate");
    const data = securityPayload(res);
    return {
      success: res.success,
      activeCount: data?.activeCount,
      error: res.error,
    };
  }

  /** Generates a fresh set of single-use codes — shown ONCE. */
  async generateRecoveryCodes(): Promise<{ success: boolean; codes?: string[]; message?: string }> {
    const res = await apiService.post<SecurityEnvelope<{ codes: string[] }>>("/auth/recovery/generate");
    const data = securityPayload(res);
    return {
      success: res.success,
      codes: data?.codes,
      message: res.message || res.error,
    };
  }

  /** Login with a backup recovery code (mirrors verifyOtp incl. session state). */
  async loginWithRecoveryCode(
    phone: string,
    code: string,
    totp?: string
  ): Promise<{ success: boolean; message: string; user?: User }> {
    const res = await apiService.post<SecurityEnvelope<{ user: User }>>("/auth/recovery/verify", {
      phone,
      code,
      ...(totp ? { totp } : {}),
    });
    const data = securityPayload(res);
    if (data?.user) {
      this.state.user = data.user;
      this.state.isAuthenticated = true;
      this.notify();
      loggerService.info("User authenticated via recovery code", { userId: data.user.id });
    }
    return {
      success: res.success,
      message: res.message || (res.success ? "ورود موفقیت‌آمیز بود" : res.error || "کد نامعتبر است"),
      user: data?.user,
    };
  }

  /** Starts staff TOTP enrollment — returns the one-time secret + otpauth URL. */
  async enrollTotp(
    label?: string
  ): Promise<{ success: boolean; secret?: string; otpauthUrl?: string; message?: string }> {
    const res = await apiService.post<SecurityEnvelope<{ secret: string; otpauthUrl: string }>>("/auth/totp/enroll", {
      ...(label ? { label } : {}),
    });
    const data = securityPayload(res);
    return {
      success: res.success,
      secret: data?.secret,
      otpauthUrl: data?.otpauthUrl,
      message: res.message || res.error,
    };
  }

  /** Confirms a TOTP code (activates a pending enrollment; tests an active one). */
  async verifyTotp(token: string): Promise<{ success: boolean; message?: string }> {
    const res = await apiService.post("/auth/totp/verify", { token });
    return { success: res.success, message: res.message || res.error };
  }

  /** Lists the current user's sessions (all devices). */
  async listSessions(): Promise<{ success: boolean; sessions?: SessionDevice[]; error?: string }> {
    const res = await apiService.get<SecurityEnvelope<SessionDevice[]>>("/auth/sessions");
    const data = securityPayload(res);
    return { success: res.success, sessions: Array.isArray(data) ? data : undefined, error: res.error };
  }

  /** Revokes ANOTHER of the user's sessions (current cannot self-revoke here). */
  async revokeSession(id: string): Promise<{ success: boolean; message?: string; error?: string }> {
    const res = await apiService.post(`/auth/sessions/${id}/revoke`);
    return { success: res.success, message: res.message, error: res.error };
  }

  // ── Phase 5: Passkey / WebAuthn ──────────────────────────────────────────

  /** Starts passkey registration — returns SimpleWebAuthn options JSON. */
  async beginWebAuthnRegistration(
    name?: string
  ): Promise<{ success: boolean; options?: unknown; rpID?: string; message?: string }> {
    const res = await apiService.post<SecurityEnvelope<{ options: unknown; rpID: string }>>("/auth/webauthn/register/options", {
      ...(name ? { name } : {}),
    });
    const data = securityPayload(res);
    return {
      success: res.success,
      options: data?.options,
      rpID: data?.rpID,
      message: res.message || res.error,
    };
  }

  /** Completes passkey registration (browser response). */
  async finishWebAuthnRegistration(
    response: unknown,
    name?: string
  ): Promise<{ success: boolean; credentialId?: string; message?: string }> {
    const res = await apiService.post<SecurityEnvelope<{ credentialId: string }>>("/auth/webauthn/register/verify", {
      response,
      ...(name ? { name } : {}),
    });
    const data = securityPayload(res);
    return { success: res.success, credentialId: data?.credentialId, message: res.message || res.error };
  }

  /**
   * Starts passwordless passkey login — returns SimpleWebAuthn options JSON.
   *
   * `entry` names the staff login screen the ceremony is performed on; the
   * server refuses to issue a passkey challenge on the public entry.
   */
  async beginWebAuthnLogin(
    next?: string | null,
    entry: AuthEntryKey = "admin"
  ): Promise<{ success: boolean; options?: unknown; rpID?: string; message?: string; loginPath?: string }> {
    const res = await apiService.post<SecurityEnvelope<{ options: unknown; rpID: string; loginPath?: string }>>("/auth/webauthn/login/options", {
      entry,
      ...(next ? { next } : {}),
    });
    const data = securityPayload(res);
    return {
      success: res.success,
      options: data?.options,
      rpID: data?.rpID,
      message: res.message || res.error,
      loginPath: data?.loginPath,
    };
  }

  /** Completes passwordless passkey login — creates the HttpOnly session. */
  async finishWebAuthnLogin(
    response: unknown,
    next?: string | null,
    entry: AuthEntryKey = "admin"
  ): Promise<{ success: boolean; user?: User; redirectPath?: string; message?: string; loginPath?: string }> {
    const res = await apiService.post<SecurityEnvelope<{ user: User; redirectPath: string; loginPath?: string }>>("/auth/webauthn/login/verify", {
      response,
      entry,
      ...(next ? { next } : {}),
    });
    const data = securityPayload(res);
    if (data?.user) {
      this.state.user = data.user;
      this.state.isAuthenticated = true;
      this.notify();
      loggerService.info("User authenticated via passkey", { userId: data.user.id });
    }
    return {
      success: res.success,
      user: data?.user,
      redirectPath: data?.redirectPath,
      loginPath: data?.loginPath,
      message: res.message || (res.success ? "ورود با کلید عبور موفقیت‌آمیز بود" : res.error || "ورود با کلید عبور ناموفق بود"),
    };
  }

  // ── Phase 7: sensitive-action step-up ─────────────────────────────────────

  /** Server-side step-up freshness status (UX hint only; writes re-check DB). */
  async getStepUpStatus(): Promise<{ success: boolean; fresh?: boolean; method?: string; expiresAt?: string | null; message?: string }> {
    const res = await apiService.get<SecurityEnvelope<{ fresh: boolean; method: string | null; expiresAt: string | null }>>("/auth/stepup/status");
    const data = securityPayload(res);
    return {
      success: res.success,
      fresh: data?.fresh,
      method: data?.method ?? undefined,
      expiresAt: data?.expiresAt,
      message: res.message || res.error,
    };
  }

  /** Establishes fresh assurance with a valid TOTP code. */
  async verifyTotpStepUp(token: string): Promise<{ success: boolean; message?: string }> {
    const res = await apiService.post("/auth/stepup/totp/verify", { token });
    return { success: res.success, message: res.message || res.error };
  }

  /** Starts a passkey step-up ceremony for admin/super_admin. */
  async beginStepUpWebAuthn(): Promise<{ success: boolean; options?: unknown; rpID?: string; message?: string }> {
    const res = await apiService.post<SecurityEnvelope<{ options: unknown; rpID: string }>>("/auth/stepup/webauthn/options", {});
    const data = securityPayload(res);
    return { success: res.success, options: data?.options, rpID: data?.rpID, message: res.message || res.error };
  }

  /** Completes a passkey step-up ceremony. */
  async finishStepUpWebAuthn(response: unknown): Promise<{ success: boolean; message?: string }> {
    const res = await apiService.post("/auth/stepup/webauthn/verify", { response });
    return { success: res.success, message: res.message || res.error };
  }

  /** Lists the caller's passkeys (metadata only). */
  async listWebAuthnCredentials(): Promise<{ success: boolean; credentials?: WebAuthnCredentialMeta[]; message?: string }> {
    const res = await apiService.get<SecurityEnvelope<{ credentials: WebAuthnCredentialMeta[] }>>("/auth/webauthn/credentials");
    const data = securityPayload(res);
    return { success: res.success, credentials: data?.credentials, message: res.message || res.error };
  }

  /** Revokes a passkey (soft delete — audit stays intact). */
  async revokeWebAuthnCredential(id: string): Promise<{ success: boolean; message?: string; error?: string }> {
    const res = await apiService.delete("/auth/webauthn/credentials", { body: { id } });
    return { success: res.success, message: res.message, error: res.error };
  }
}

export interface WebAuthnCredentialMeta {
  id: string;
  name: string | null;
  deviceType: string;
  backedUp: boolean;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface SessionDevice {
  id: string;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  revokedAt: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  isCurrent: boolean;
}

export const authService = new AuthService();
