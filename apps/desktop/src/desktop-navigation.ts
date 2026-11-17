import type { DesktopState } from "./desktop-state";

export interface DesktopProductWindowPort {
  isDestroyed(): boolean;
  currentUrl(): string;
  sendState(state: DesktopState): void;
  loadFrontend(url: string): Promise<void>;
}

export function isTrustedFrontendDocumentUrl(
  candidateUrl: string,
  frontendOrigin: string,
): boolean {
  try {
    const candidate = new URL(candidateUrl);
    const expected = new URL(frontendOrigin);
    return (
      (expected.protocol === "http:" || expected.protocol === "https:") &&
      !expected.username &&
      !expected.password &&
      expected.port.length > 0 &&
      !candidate.username &&
      !candidate.password &&
      candidate.protocol === expected.protocol &&
      candidate.hostname === expected.hostname &&
      candidate.port === expected.port &&
      candidate.origin === expected.origin
    );
  } catch {
    return false;
  }
}

export class DesktopWindowStatePresenter {
  private frontendNavigation: Promise<void> | null = null;

  constructor(
    private readonly window: DesktopProductWindowPort,
    private readonly frontendOrigin: string,
    private readonly legacyAcceptanceMode: boolean,
    private readonly onNavigationFailure: () => void,
    private readonly recoveryUrl?: string,
  ) {}

  present(state: DesktopState): void {
    if (this.window.isDestroyed()) return;
    this.window.sendState(state);
    if (
      state.phase === "recoverable_error" &&
      this.recoveryUrl &&
      isTrustedFrontendDocumentUrl(
        this.window.currentUrl(),
        this.frontendOrigin,
      ) &&
      !this.frontendNavigation
    ) {
      this.frontendNavigation = this.window
        .loadFrontend(this.recoveryUrl)
        .catch(() => undefined)
        .finally(() => {
          this.frontendNavigation = null;
        });
      return;
    }
    if (
      state.phase !== "ready" ||
      this.legacyAcceptanceMode ||
      isTrustedFrontendDocumentUrl(
        this.window.currentUrl(),
        this.frontendOrigin,
      ) ||
      this.frontendNavigation
    ) {
      return;
    }
    this.frontendNavigation = this.window
      .loadFrontend(this.frontendOrigin)
      .catch(() => {
        this.onNavigationFailure();
      })
      .finally(() => {
        this.frontendNavigation = null;
      });
  }
}
