// ─── KARIXO ANALYTICS SERVICE ─────────────────────────────────────────────

interface AnalyticsEvent {
  name: string;
  category: string;
  data?: Record<string, unknown>;
  timestamp: string;
}

type AnalyticsCallback = (event: AnalyticsEvent) => void;

class AnalyticsService {
  private events: AnalyticsEvent[] = [];
  private listeners: AnalyticsCallback[] = [];
  private enabled = true;

  track(name: string, category: string, data?: Record<string, unknown>) {
    if (!this.enabled) return;

    const event: AnalyticsEvent = {
      name,
      category,
      data,
      timestamp: new Date().toISOString(),
    };

    this.events.push(event);
    if (this.events.length > 500) {
      this.events = this.events.slice(-500);
    }

    this.listeners.forEach((cb) => cb(event));

    // Events are process-local diagnostics only. The production admin
    // dashboard derives analytics from persisted business tables; there is no
    // unauthenticated /api/analytics ingestion endpoint or external event sink.
  }

  subscribe(callback: AnalyticsCallback): () => void {
    this.listeners.push(callback);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== callback);
    };
  }

  // Business metrics tracking
  trackRegistration(userId: string) {
    this.track("registration", "user", { userId });
  }

  trackRequestCreated(requestId: string, categoryId: string) {
    this.track("request_created", "request", { requestId, categoryId });
  }

  trackOfferSent(offerId: string, requestId: string) {
    this.track("offer_sent", "offer", { offerId, requestId });
  }

  trackOfferAccepted(offerId: string, requestId: string) {
    this.track("offer_accepted", "offer", { offerId, requestId });
  }

  trackPaymentCompleted(transactionId: string, amount: number) {
    this.track("payment_completed", "payment", { transactionId, amount });
  }

  trackServiceCompleted(requestId: string) {
    this.track("service_completed", "service", { requestId });
  }

  trackReviewSubmitted(reviewId: string, rating: number) {
    this.track("review_submitted", "review", { reviewId, rating });
  }

  getEvents(category?: string): AnalyticsEvent[] {
    return category
      ? this.events.filter((e) => e.category === category)
      : [...this.events];
  }

  setEnabled(enabled: boolean) {
    this.enabled = enabled;
  }

  clear() {
    this.events = [];
  }
}

export const analyticsService = new AnalyticsService();
